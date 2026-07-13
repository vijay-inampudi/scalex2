/**
 * Minimal test - plain HTTP first to verify Express works,
 * then we'll add TLS on top.
 * Run: node scripts/testServer.js
 * Then open: http://localhost:3080
 */
const http = require("http");
const express = require("express");

const app = express();
app.get("/", (req, res) =>
  res.json({ status: "ok", message: "Express works!" })
);
app.get("/fingerprint", (req, res) =>
  res.json({ status: "ok", message: "Route works!" })
);

const server = http.createServer(app);
server.listen(3080, () => {
  console.log("Plain HTTP server at http://localhost:3080");
  console.log("Open http://localhost:3080 in browser to confirm Express works");
  console.log("Open http://localhost:3080/fingerprint to confirm route works");
});
