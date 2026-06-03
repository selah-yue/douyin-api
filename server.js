/**
 * 抖音数据代理服务
 * 用法: node server.js
 * 启动后访问: http://localhost:3000
 */

const http = require("http");
const https = require("https");
const url = require("url");

const PORT = 3000;

// 通用 Headers，模拟浏览器请求
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "zh-CN,zh;q=0.9",
  Referer: "https://www.douyin.com/",
};

// 解析短链接，获取真实 URL
function resolveShortUrl(shortUrl) {
  return new Promise((resolve, reject) => {
    const parsedUrl = url.parse(shortUrl);
    const options = {
      hostname: parsedUrl.hostname,
      path: parsedUrl.path,
      method: "GET",
      headers: HEADERS,
    };

    const req = https.request(options, (res) => {
      if (res.statusCode === 301 || res.statusCode === 302) {
        resolve(res.headers.location);
      } else {
        resolve(shortUrl);
      }
    });

    req.on("error", reject);
    req.setTimeout(8000, () => {
      req.destroy();
      reject(new Error("短链解析超时"));
    });
    req.end();
  });
}

// 从 URL 提取视频 ID
function extractVideoId(videoUrl) {
  const match = videoUrl.match(/video\/(\d+)/);
  return match ? match[1] : null;
}

// 请求抖音视频详情接口
function fetchDouyinData(awemeId) {
  return new Promise((resolve, reject) => {
    const apiUrl = `https://www.iesdouyin.com/web/api/v2/aweme/iteminfo/?item_ids=${awemeId}`;
    const parsedUrl = url.parse(apiUrl);

    const options = {
      hostname: parsedUrl.hostname,
      path: parsedUrl.path,
      method: "GET",
      headers: {
        ...HEADERS,
        Referer: `https://www.douyin.com/video/${awemeId}`,
      },
    };

    https
      .get(options, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            const json = JSON.parse(data);
            resolve(json);
          } catch (e) {
            reject(new Error("解析抖音响应失败: " + data.slice(0, 200)));
          }
        });
      })
      .on("error", reject)
      .setTimeout(10000, function () {
        this.destroy();
        reject(new Error("请求抖音超时"));
      });
  });
}

// 解析并格式化视频数据
function parseVideoData(json) {
  const item = json?.item_list?.[0];
  if (!item) throw new Error("未找到视频数据，视频可能已删除或设为私密");

  const stat = item.statistics || {};
  const author = item.author || {};

  return {
    // 视频基本信息
    video_id: item.aweme_id,
    title: item.desc || "",
    tags: (item.text_extra || [])
      .filter((t) => t.hashtag_name)
      .map((t) => "#" + t.hashtag_name)
      .join(" "),
    cover: item.video?.cover?.url_list?.[0] || "",
    duration: Math.round((item.video?.duration || 0) / 1000) + "秒",
    create_time: new Date(item.create_time * 1000).toLocaleString("zh-CN"),

    // 互动数据
    play_count: stat.play_count || 0,
    like_count: stat.digg_count || 0,
    comment_count: stat.comment_count || 0,
    collect_count: stat.collect_count || 0,
    share_count: stat.share_count || 0,

    // 作者信息
    author_name: author.nickname || "",
    author_id: author.unique_id || author.short_id || "",
    author_followers: author.follower_count || 0,
  };
}

// 主处理函数
async function handleRequest(videoUrl) {
  let finalUrl = videoUrl.trim();

  // 1. 如果是短链接，先解析重定向
  if (finalUrl.includes("v.douyin.com")) {
    console.log("  ↳ 检测到短链，正在解析...");
    finalUrl = await resolveShortUrl(finalUrl);
    console.log("  ↳ 真实链接:", finalUrl);
  }

  // 2. 提取视频 ID
  const videoId = extractVideoId(finalUrl);
  if (!videoId) throw new Error("无法从链接中提取视频ID，请检查链接格式");
  console.log("  ↳ 视频ID:", videoId);

  // 3. 请求抖音接口
  console.log("  ↳ 正在获取视频数据...");
  const raw = await fetchDouyinData(videoId);

  // 4. 解析数据
  return parseVideoData(raw);
}

// HTTP 服务器
const server = http.createServer(async (req, res) => {
  // 允许飞书脚本跨域请求
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  if (req.method === "OPTIONS") {
    res.writeHead(200);
    res.end();
    return;
  }

  const parsedUrl = url.parse(req.url, true);

  // 健康检查接口
  if (parsedUrl.pathname === "/ping") {
    res.writeHead(200);
    res.end(JSON.stringify({ status: "ok", message: "抖音代理服务运行中 ✅" }));
    return;
  }

  // 视频数据接口: GET /video?url=xxxxx
  if (parsedUrl.pathname === "/video" && req.method === "GET") {
    const videoUrl = parsedUrl.query.url;

    if (!videoUrl) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: "缺少 url 参数" }));
      return;
    }

    console.log("\n📥 收到请求:", decodeURIComponent(videoUrl));

    try {
      const data = await handleRequest(decodeURIComponent(videoUrl));
      console.log("  ✅ 成功:", data.title?.slice(0, 30));
      res.writeHead(200);
      res.end(JSON.stringify({ success: true, data }));
    } catch (err) {
      console.error("  ❌ 失败:", err.message);
      res.writeHead(500);
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: "接口不存在" }));
});

server.listen(PORT, () => {
  console.log("╔════════════════════════════════════════╗");
  console.log("║   抖音数据代理服务已启动 🚀              ║");
  console.log(`║   地址: http://localhost:${PORT}           ║`);
  console.log("║   测试: http://localhost:3000/ping      ║");
  console.log("╚════════════════════════════════════════╝");
  console.log("\n等待飞书表格请求...\n");
});
