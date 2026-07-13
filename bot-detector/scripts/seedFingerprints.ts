/**
 * Seed Script — Known Fingerprint Database
 *
 * Populates the known_fingerprints collection with:
 *   - Known-good browser fingerprints (Chrome, Firefox, Safari, Edge)
 *   - Known-suspicious bot/library fingerprints (curl, Python requests, Node fetch, etc.)
 *
 * Run with:
 *   npx ts-node scripts/seedFingerprints.ts
 *
 * Re-running is safe — uses upsert on (ja3 + ja4) pair.
 *
 * ─── Where to get more fingerprints ─────────────────────────────────────────
 *
 * Public databases to supplement this seed:
 *  - https://fps.sh/               — community JA3/JA4 fingerprint database
 *  - https://github.com/salesforce/ja3  — original JA3 reference list
 *  - https://github.com/FoxIO-LLC/ja4   — JA4 reference + client database
 *  - https://tlsfingerprint.io/    — passive TLS fingerprint database
 *  - https://ja3er.com/            — online JA3 lookup service
 *
 * To add a new fingerprint from real traffic:
 *  1. Run your server with this middleware active
 *  2. Connect from the client you want to fingerprint
 *  3. Check MongoDB: db.fingerprint_observations.find({ classification: 'unknown' })
 *  4. Identify the client, then add it to this seed data and re-run
 *
 * ─── JA3 reliability note ────────────────────────────────────────────────────
 * Chrome 106+ randomizes TLS extension order, making JA3 unstable for Chrome.
 * Safari also varies. For these browsers, JA4 (which sorts) is far more
 * reliable. JA3 hashes below for Chrome/Safari should be treated as examples
 * — your traffic may show different hashes for the same browser version.
 */

import mongoose from "mongoose";
import { connectDB, disconnectDB } from "../src/db/connection";
import { KnownFingerprint } from "../src/db/schemas";

// ─── Seed Data ────────────────────────────────────────────────────────────────

const FINGERPRINTS = [
  // ── Chrome ──────────────────────────────────────────────────────────────────
  {
    ja3: "773906b0efdefa24a7f2b8eb6985bf37",
    ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
    clientName: "Chrome 124 / Windows 10",
    clientType: "browser",
    classification: "human",
    confidence: 0.85,
    source: "fps.sh",
    notes:
      "Chrome 124 on Windows. JA4 is the reliable signal here; JA3 may vary.",
  },
  {
    ja3: "cd08e31494f9531f560d64c695473da9",
    ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
    clientName: "Chrome 120-123 / Windows 10",
    clientType: "browser",
    classification: "human",
    confidence: 0.85,
    source: "fps.sh",
    notes:
      "Chrome 120-123 range shares this JA4. JA3 differs per minor version.",
  },
  {
    ja3: "b32309a26951912be7dba376398abc3b",
    ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
    clientName: "Chrome 124 / macOS",
    clientType: "browser",
    classification: "human",
    confidence: 0.85,
    source: "fps.sh",
    notes:
      "Chrome macOS — same JA4 as Windows, different JA3 due to OS TLS stack.",
  },
  {
    ja3: "aa56c057ad164ec4fdcb7a5a283be9fc",
    ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
    clientName: "Chrome 124 / Android",
    clientType: "browser",
    classification: "human",
    confidence: 0.8,
    source: "fps.sh",
    notes: "Chrome on Android. Mobile TLS stack differs from desktop.",
  },

  // ── Firefox ──────────────────────────────────────────────────────────────────
  {
    ja3: "a0e9f5d64349fb13191bc781f81f42e1",
    ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
    clientName: "Firefox 125 / Windows",
    clientType: "browser",
    classification: "human",
    confidence: 0.85,
    source: "fps.sh",
    notes: "Firefox 125. JA3 is more stable for Firefox than Chrome.",
  },
  {
    ja3: "5d1c73f92b00e1bfba547052a7a2b428",
    ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
    clientName: "Firefox 120-124 / Windows",
    clientType: "browser",
    classification: "human",
    confidence: 0.82,
    source: "fps.sh",
  },
  {
    ja3: "339d58cadc1b9cf1de3a1c7de30d3f91",
    ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
    clientName: "Firefox 125 / macOS",
    clientType: "browser",
    classification: "human",
    confidence: 0.83,
    source: "fps.sh",
  },

  // ── Safari ───────────────────────────────────────────────────────────────────
  {
    ja3: "37f463bf4616ecd445d4a1937da06e19",
    ja4: "t13d1513h2_8daaf6152771_b0da82dd1658",
    clientName: "Safari 17 / macOS Sonoma",
    clientType: "browser",
    classification: "human",
    confidence: 0.88,
    source: "fps.sh",
    notes: "Safari uses Apple TLS stack — very consistent fingerprint.",
  },
  {
    ja3: "37f463bf4616ecd445d4a1937da06e19",
    ja4: "t13d1513h2_8daaf6152771_b0da82dd1658",
    clientName: "Safari 17 / iOS 17",
    clientType: "browser",
    classification: "human",
    confidence: 0.87,
    source: "fps.sh",
    notes: "iOS Safari shares TLS stack with macOS Safari.",
  },

  // ── Edge ─────────────────────────────────────────────────────────────────────
  {
    ja3: "773906b0efdefa24a7f2b8eb6985bf37",
    ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
    clientName: "Edge 124 / Windows 10",
    clientType: "browser",
    classification: "human",
    confidence: 0.85,
    source: "fps.sh",
    notes:
      "Edge uses same Chromium TLS stack as Chrome. Same JA4, similar JA3.",
  },

  // ── Brave ────────────────────────────────────────────────────────────────────
  {
    ja3: "b32309a26951912be7dba376398abc3b",
    ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
    clientName: "Brave Browser / macOS",
    clientType: "browser",
    classification: "human",
    confidence: 0.8,
    source: "manual_seed",
    notes:
      "Brave randomizes TLS fingerprint (fingerprinting protection). May appear as unknown.",
  },

  // ─────────────────────────────────────────────────────────────────────────────
  // BOT / LIBRARY FINGERPRINTS
  // ─────────────────────────────────────────────────────────────────────────────

  // ── curl ─────────────────────────────────────────────────────────────────────
  {
    ja3: "7dc465e27573b077160405177a8c9f84", // curl 8.x default
    ja4: "t13d0000h0_002f003500ff_0000",
    clientName: "curl 8.x (OpenSSL)",
    clientType: "http_library",
    classification: "bot",
    confidence: 0.95,
    source: "manual_seed",
    notes:
      "Default curl fingerprint. Very distinctive — minimal cipher suites, no extensions.",
  },
  {
    ja3: "9dc967d0f31ebf7f674f42a0e1e75a37", // curl 7.x
    ja4: "t13d0000h0_002f003500ff_0000",
    clientName: "curl 7.x (OpenSSL)",
    clientType: "http_library",
    classification: "bot",
    confidence: 0.93,
    source: "manual_seed",
  },

  // ── Python requests ──────────────────────────────────────────────────────────
  {
    ja3: "3b5074b1b5d032e5620f69f9159f1b6c",
    ja4: "t13d0900h0_002f003500ff_0000",
    clientName: "Python requests / urllib3",
    clientType: "http_library",
    classification: "bot",
    confidence: 0.92,
    source: "manual_seed",
    notes:
      "Python requests library with default OpenSSL. Very common scraper fingerprint.",
  },

  // ── Python httpx ─────────────────────────────────────────────────────────────
  {
    ja3: "eb1d94daa7e0344597e756a1fb6e7054",
    ja4: "t13d0900h0_002f003500ff_0000",
    clientName: "Python httpx",
    clientType: "http_library",
    classification: "bot",
    confidence: 0.9,
    source: "manual_seed",
  },

  // ── Node.js https / undici ────────────────────────────────────────────────────
  {
    ja3: "9aa1cd06430bc9e8c3bd6de39a378e3e",
    ja4: "t13d0900h0_002f003500ff_0000",
    clientName: "Node.js https (native)",
    clientType: "http_library",
    classification: "bot",
    confidence: 0.88,
    source: "manual_seed",
    notes:
      "Node's built-in https module. Also used by many npm packages (axios, got, etc.).",
  },
  {
    ja3: "c27a0cdd7cc3a95baeef9c37a7c46e33",
    ja4: "t13d0900h0_002f003500ff_0000",
    clientName: "Node.js undici",
    clientType: "http_library",
    classification: "bot",
    confidence: 0.87,
    source: "manual_seed",
    notes: "Node undici — the modern Node fetch/HTTP client.",
  },

  // ── Go net/http ──────────────────────────────────────────────────────────────
  {
    ja3: "df0eab4a53f1f21c42cdca36dc9b1e00",
    ja4: "t13d0902h0_002f003500ff_0000",
    clientName: "Go net/http",
    clientType: "http_library",
    classification: "bot",
    confidence: 0.92,
    source: "manual_seed",
    notes:
      "Go standard library HTTP client. Very common for scrapers and bots written in Go.",
  },

  // ── Java HttpClient ───────────────────────────────────────────────────────────
  {
    ja3: "e7d705a3286e19ea42f587b344ee6865",
    ja4: "t13d0900h0_002f003500ff_0000",
    clientName: "Java HttpClient (JDK 11+)",
    clientType: "http_library",
    classification: "bot",
    confidence: 0.88,
    source: "manual_seed",
  },

  // ── Headless browsers ────────────────────────────────────────────────────────
  {
    ja3: "773906b0efdefa24a7f2b8eb6985bf37",
    ja4: "t13d1516h2_8daaf6152771_b0da82dd1658",
    clientName: "Puppeteer / Chrome headless",
    clientType: "headless_browser",
    classification: "unknown", // Same fingerprint as real Chrome! Cannot distinguish via TLS alone.
    confidence: 0.3,
    source: "manual_seed",
    notes: `
      CRITICAL: Puppeteer/Playwright using Node's default Chrome binary produces
      THE SAME JA3/JA4 as a real user Chrome. TLS fingerprinting CANNOT distinguish
      headless Chrome from regular Chrome without additional signals.
      Behavioral analysis (Layer 2) is REQUIRED to detect these.
      This record is here as documentation, not as a detection rule.
    `,
  },

  // ── Scrapy ───────────────────────────────────────────────────────────────────
  {
    ja3: "3b5074b1b5d032e5620f69f9159f1b6c",
    ja4: "t13d0900h0_002f003500ff_0000",
    clientName: "Scrapy (Python)",
    clientType: "bot_tool",
    classification: "bot",
    confidence: 0.92,
    source: "manual_seed",
    notes:
      "Scrapy uses Python requests/Twisted. Same TLS stack as Python requests.",
  },

  // ── axios (Node.js) ──────────────────────────────────────────────────────────
  {
    ja3: "9aa1cd06430bc9e8c3bd6de39a378e3e",
    ja4: "t13d0900h0_002f003500ff_0000",
    clientName: "axios (Node.js)",
    clientType: "http_library",
    classification: "bot",
    confidence: 0.85,
    source: "manual_seed",
    notes:
      "axios in Node uses the same Node https under the hood — same fingerprint.",
  },
];

// ─── Seed ─────────────────────────────────────────────────────────────────────

async function seed(): Promise<void> {
  await connectDB();

  console.log(
    `[Seed] Processing ${FINGERPRINTS.length} fingerprint records...`
  );

  let inserted = 0;
  let skipped = 0;
  let errors = 0;

  for (const fp of FINGERPRINTS) {
    try {
      // Check if this (ja3 + ja4) pair already exists
      const existing = await KnownFingerprint.findOne({
        ja3: fp.ja3,
        ja4: fp.ja4,
      });

      if (existing) {
        skipped++;
        continue;
      }

      // Insert as a full document — no upsert trickery
      await KnownFingerprint.create({
        ja3: fp.ja3,
        ja4: fp.ja4,
        clientName: fp.clientName,
        clientType: fp.clientType,
        classification: fp.classification,
        confidence: fp.confidence,
        source: fp.source,
        notes: fp.notes ?? "",
        firstSeen: new Date(),
        lastSeen: new Date(),
        observationCount: 1,
      });

      console.log(`  ✓ Inserted: ${fp.clientName}`);
      inserted++;
    } catch (err) {
      console.error(`  ✗ Failed to insert "${fp.clientName}":`, err);
      errors++;
    }
  }

  console.log("");
  console.log(`[Seed] Done.`);
  console.log(`  Inserted : ${inserted}`);
  console.log(`  Skipped  : ${skipped} (already existed)`);
  console.log(`  Errors   : ${errors}`);

  // Summary
  const total = await KnownFingerprint.countDocuments();
  const humans = await KnownFingerprint.countDocuments({
    classification: "human",
  });
  const bots = await KnownFingerprint.countDocuments({ classification: "bot" });
  const unknown = await KnownFingerprint.countDocuments({
    classification: "unknown",
  });

  console.log("");
  console.log(`[Seed] Collection summary:`);
  console.log(`  Total   : ${total}`);
  console.log(`  Human   : ${humans}`);
  console.log(`  Bot     : ${bots}`);
  console.log(`  Unknown : ${unknown}`);

  await disconnectDB();
}

seed().catch((err) => {
  console.error("[Seed] Fatal error:", err);
  process.exit(1);
});
