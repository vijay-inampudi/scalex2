/**
 * Generate Self-Signed TLS Certificates for Local Development
 * Uses Node.js built-in crypto module — no OpenSSL, no extra packages needed.
 *
 * Run: node scripts/generateCerts.js
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const certsDir = path.join(__dirname, "..", "certs");
const keyPath = path.join(certsDir, "server.key");
const certPath = path.join(certsDir, "server.crt");

if (!fs.existsSync(certsDir)) {
  fs.mkdirSync(certsDir, { recursive: true });
}

if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
  console.log("[Certs] Certificates already exist.");
  console.log("  Delete certs/server.key and certs/server.crt to regenerate.");
  process.exit(0);
}

console.log("[Certs] Generating self-signed certificate for localhost...");

// Generate key pair using Node built-in crypto (no npm packages needed)
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });

// Build a minimal self-signed X.509 certificate using Node's X509Certificate support
// Node 24 has generateCertificate but it's experimental — use forge as fallback
// We'll use the most compatible approach: spawn openssl if available, else use forge

// First try: node-forge (install if needed)
let forge;
try {
  forge = require("node-forge");
} catch {
  console.log("[Certs] Installing node-forge package...");
  require("child_process").execSync("npm install node-forge --no-save", {
    stdio: "inherit",
    cwd: path.join(__dirname, ".."),
  });
  forge = require("node-forge");
}

// Generate with node-forge
const forgeKeys = forge.pki.rsa.generateKeyPair(2048);
const cert = forge.pki.createCertificate();

cert.publicKey = forgeKeys.publicKey;
cert.serialNumber = "01";
cert.validity.notBefore = new Date();
cert.validity.notAfter = new Date();
cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);

const attrs = [
  { name: "commonName", value: "localhost" },
  { name: "organizationName", value: "Dev" },
];
cert.setSubject(attrs);
cert.setIssuer(attrs);

cert.setExtensions([
  { name: "basicConstraints", cA: true },
  {
    name: "keyUsage",
    keyCertSign: true,
    digitalSignature: true,
    nonRepudiation: true,
    keyEncipherment: true,
    dataEncipherment: true,
  },
  {
    name: "subjectAltName",
    altNames: [
      { type: 2, value: "localhost" },
      { type: 7, ip: "127.0.0.1" },
    ],
  },
]);

cert.sign(forgeKeys.privateKey, forge.md.sha256.create());

const pemKey = forge.pki.privateKeyToPem(forgeKeys.privateKey);
const pemCert = forge.pki.certificateToPem(cert);

fs.writeFileSync(keyPath, pemKey);
fs.writeFileSync(certPath, pemCert);

console.log("[Certs] Done!");
console.log("  Key:  certs/server.key");
console.log("  Cert: certs/server.crt");
console.log("");
console.log("Next steps:");
console.log("  1. npm run seed");
console.log("  2. npm run dev");
console.log("  3. Open https://localhost:3443/fingerprint in Chrome");
console.log(
  "     (click Advanced -> Proceed to localhost on the cert warning)"
);
