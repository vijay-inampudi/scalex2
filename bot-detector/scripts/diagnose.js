/* Diagnostic: inspect behavior sessions + live /api/detect verdict for Chrome */
const mongoose = require("mongoose");
const https = require("https");

async function main() {
  await mongoose.connect("mongodb://localhost:27017/bot_detection");
  const db = mongoose.connection.db;

  console.log("=== behavior_sessions (all) ===");
  const sessions = await db.collection("behaviorsessions").find({}).toArray();
  for (const s of sessions) {
    console.log({
      ip: s.ip,
      requestCount: s.requestCount,
      requestsLastMinute: s.requestsLastMinute,
      minRequestGapMs: s.minRequestGapMs,
      uniqueUserAgentCount: s.uniqueUserAgentCount,
      uniquePathCount: s.uniquePathCount,
      hitHoneypot: s.hitHoneypot,
      behaviorClassification: s.behaviorClassification,
      behaviorConfidence: s.behaviorConfidence,
    });
  }

  console.log("\n=== last 10 request_observations ===");
  const obs = await db
    .collection("requestobservations")
    .find({})
    .sort({ timestamp: -1 })
    .limit(10)
    .toArray();
  for (const o of obs) {
    console.log(
      `${o.method} ${o.path} ip=${o.ip} hdr=${o.headerClassification} beh=${o.behaviorClassification} combined=${o.combinedClassification}(${Math.round((o.combinedConfidence || 0) * 100)}%)`
    );
  }

  await mongoose.disconnect();

  // Live call to /api/detect with realistic Chrome navigation headers
  const chromeHeaders = {
    host: "localhost:3000",
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "accept-encoding": "gzip, deflate, br, zstd",
    "accept-language": "en-US,en;q=0.9",
    "sec-ch-ua": '"Google Chrome";v="126", "Chromium";v="126", "Not.A/Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    "sec-fetch-site": "none",
    "sec-fetch-user": "?1",
    "upgrade-insecure-requests": "1",
    connection: "keep-alive",
  };

  const payload = JSON.stringify({
    ip: "::1",
    headers: chromeHeaders,
    cookies: {},
    method: "GET",
    path: "/",
  });

  console.log("\n=== live POST /api/detect (Chrome navigation) ===");
  await new Promise((resolve) => {
    const req = https.request(
      {
        hostname: "localhost",
        port: 3443,
        path: "/api/detect",
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) },
        rejectUnauthorized: false,
      },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            console.log(JSON.stringify(JSON.parse(data), null, 2));
          } catch {
            console.log("raw:", data);
          }
          resolve();
        });
      }
    );
    req.on("error", (e) => {
      console.log("request error:", e.message);
      resolve();
    });
    req.write(payload);
    req.end();
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
