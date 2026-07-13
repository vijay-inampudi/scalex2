/**
 * Socket chain debugger
 * Run: node scripts/debugSocket.js
 * Then open https://localhost:3444 in browser
 * This tells us exactly which property holds the raw socket on your Node version
 */

const fs = require("fs");
const net = require("net");
const https = require("https");
const path = require("path");

const certsDir = path.join(__dirname, "..", "certs");
const tlsOpts = {
  key: fs.readFileSync(path.join(certsDir, "server.key")),
  cert: fs.readFileSync(path.join(certsDir, "server.crt")),
  pauseOnConnect: true,
};

const httpsServer = https.createServer(tlsOpts, (req, res) => {
  const sock = req.socket;
  console.log("\n=== Socket chain on your Node version ===");
  console.log("req.socket type       :", sock.constructor.name);
  console.log(
    "req.socket._parent    :",
    sock._parent?.constructor?.name ?? "undefined"
  );
  console.log(
    "req.socket.socket     :",
    sock.socket?.constructor?.name ?? "undefined"
  );
  console.log(
    "req.socket._handle    :",
    sock._handle?.constructor?.name ?? "undefined"
  );

  // Check where our FP_KEY would be found
  const FP_KEY = global.__FP_KEY;
  if (FP_KEY) {
    console.log("FP_KEY on sock         :", !!sock[FP_KEY]);
    console.log("FP_KEY on sock._parent :", !!sock._parent?.[FP_KEY]);
    console.log("FP_KEY on sock.socket  :", !!sock.socket?.[FP_KEY]);
  }

  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify(
      {
        nodeVersion: process.version,
        socketType: sock.constructor.name,
        hasParent: !!sock._parent,
        parentType: sock._parent?.constructor?.name ?? null,
        hasSocket: !!sock.socket,
        socketType2: sock.socket?.constructor?.name ?? null,
      },
      null,
      2
    )
  );
});

const FP_KEY = Symbol("fp");
global.__FP_KEY = FP_KEY;

const tcpServer = net.createServer({ pauseOnConnect: true }, (rawSocket) => {
  rawSocket.once("data", (chunk) => {
    console.log("[TCP] Got first chunk, size:", chunk.length);
    rawSocket[FP_KEY] = { test: true }; // store marker
    rawSocket.unshift(chunk);
    httpsServer.emit("connection", rawSocket);
  });
  rawSocket.on("error", () => {});
  rawSocket.resume();
});

tcpServer.listen(3444, () => {
  console.log("Debug server at https://localhost:3444");
  console.log("Open that URL in your browser, then check this terminal");
});
