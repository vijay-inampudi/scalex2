const { chromium } = require("playwright");

const TARGET = process.env.TARGET_URL || "http://localhost:3000";
const HEADLESS = process.env.HEADLESS === "false";
const START_PATH = process.env.START_PATH || "/";
// How many pages the crawler will visit in total before stopping.
const MAX_PAGES = Number(process.env.MAX_PAGES || 8);
// How deep to follow links from the start page.
const MAX_DEPTH = Number(process.env.MAX_DEPTH || 3);
// Bounds for how long the "bot" lingers on each page — real crawlers don't
// dwell like humans, but we add a little variance so timing alone isn't a
// perfect tell for your detector.
const DWELL_MS_MIN = Number(process.env.DWELL_MS_MIN || 800);
const DWELL_MS_MAX = Number(process.env.DWELL_MS_MAX || 2500);
const FP_SUBMIT_TIMEOUT_MS = 20000;

// Grace-window probe: right after page 1, fire a second request immediately
// (no dwell, no waiting for fp-submit to resolve) to see whether the site
// gates on the very first fingerprinted browser turn, or whether there's a
// window where a fast second hit slips through before the cookie lands.
const PROBE_GRACE_WINDOW = process.env.PROBE_GRACE_WINDOW !== "false";
// Force a specific probe target (e.g. a sensitive page) instead of using the
// first link discovered on page 1.
const GRACE_PROBE_PATH = process.env.GRACE_PROBE_PATH || null;

function line() {
  console.log("─".repeat(70));
}

async function hasFpCookie(context) {
  const cookies = await context.cookies();
  return Boolean(cookies.find((c) => c.name === "fp_session"));
}

function randBetween(min, max) {
  return Math.floor(min + Math.random() * (max - min));
}

/** True if the response is the bot gate blocking us. */
async function isBlocked(page, response) {
  const status = response ? response.status() : 0;
  if (status === 403 || status === 429) return true;
  const body = await page.content().catch(() => "");
  return /Bot Access Denied|Register your bot/i.test(body);
}

/** Pull same-origin links off the current page so the crawler can keep going. */
async function extractLinks(page, origin) {
  const hrefs = await page
    .evaluate(() => Array.from(document.querySelectorAll("a[href]")).map((a) => a.href))
    .catch(() => []);
  const out = new Set();
  for (const href of hrefs) {
    try {
      const u = new URL(href);
      if (u.origin !== origin) continue;
      if (/\.(png|jpe?g|gif|svg|webp|css|js|pdf|zip)$/i.test(u.pathname)) continue;
      u.hash = "";
      out.add(u.pathname + u.search);
    } catch {
      // ignore malformed hrefs
    }
  }
  return Array.from(out);
}

/** Simulate a bot "reading" the page: scroll through it and dwell a bit. */
async function simulateDwell(page) {
  const scrollSteps = randBetween(2, 5);
  for (let i = 0; i < scrollSteps; i++) {
    await page
      .evaluate((frac) => window.scrollTo(0, document.body.scrollHeight * frac), (i + 1) / scrollSteps)
      .catch(() => {});
    await page.waitForTimeout(randBetween(150, 450));
  }
  await page.waitForTimeout(randBetween(DWELL_MS_MIN, DWELL_MS_MAX));
}

async function readAutomationSignals(page) {
  return page.evaluate(() => {
    function webgl() {
      try {
        const c = document.createElement("canvas");
        const gl = c.getContext("webgl") || c.getContext("experimental-webgl");
        if (!gl) return null;
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      } catch {
        return null;
      }
    }
    return {
      webdriver: navigator.webdriver,
      windowChrome: "chrome" in window && window.chrome !== null,
      pluginCount: navigator.plugins ? navigator.plugins.length : null,
      languages: Array.from(navigator.languages || []),
      hardwareConcurrency: navigator.hardwareConcurrency || null,
      webglRenderer: webgl(),
      userAgent: navigator.userAgent,
    };
  });
}

async function visit(page, path, label) {
  const url = `${TARGET}${path}`;
  const start = Date.now();
  const response = await page
    .goto(url, { waitUntil: "domcontentloaded" })
    .catch((e) => {
      console.log(`  ⚠ navigation error on ${url}: ${e.message}`);
      return null;
    });
  const loadMs = Date.now() - start;
  const status = response ? response.status() : "ERR";
  const blocked = response ? await isBlocked(page, response) : false;
  const title = await page.title().catch(() => "");
  console.log(`  ${label}: GET ${url}`);
  console.log(
    `    → HTTP ${status}  (${loadMs}ms)  ${blocked ? "🚫 BLOCKED (detected as bot)" : "✅ allowed through"}  title="${title}"`
  );
  return { blocked, status };
}

(async () => {
  line();
  console.log(`🤖 Playwright crawling bot (headless=${HEADLESS})`);
  console.log(`   Target: ${TARGET}`);
  console.log(`   Max pages: ${MAX_PAGES}, max depth: ${MAX_DEPTH}`);
  line();

  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext();
  const page = await context.newPage();

  page.on("console", (msg) => console.log(`    [Browser Console] ${msg.type()}: ${msg.text()}`));
  page.on("pageerror", (err) => console.error(`    [Browser Error] ${err.message}`));
  page.on("requestfailed", (req) =>
    console.warn(`    [Browser Request Failed] ${req.method()} ${req.url()} - ${req.failure()?.errorText || "unknown error"}`)
  );
  page.on("response", (res) => {
    if (res.url().includes("fp-submit") || res.url().includes("fp-behavior")) {
      console.log(`    [Browser Response] ${res.status()} ${res.url()} - Set-Cookie: ${res.headers()["set-cookie"] || "none"}`);
    }
  });

  const origin = new URL(TARGET).origin;
  const visited = new Set();
  // BFS queue of { path, depth }
  const queue = [{ path: START_PATH, depth: 0 }];
  const results = [];
  let blockedAt = null;
  let fpCookieSeenAt = null;
  let graceProbeResult = null;

  try {
    // ── Page 1, handled outside the normal loop so we can slot the grace
    // probe in immediately afterward, before any dwelling happens. ──
    {
      const { path, depth } = queue.shift();
      visited.add(path);
      console.log(`\n[${visited.size}] Depth ${depth} — visiting ${path}`);
      const { blocked, status } = await visit(page, path, `page ${visited.size}`);
      results.push({ path, depth, status, blocked });

      if (blocked) {
        blockedAt = { path, index: visited.size };
        console.log("    🚫 Gate tripped here — stopping crawl.");
      } else {
        const sig = await readAutomationSignals(page);
        console.log("\n  Automation tells exposed by this browser:");
        console.log(`    navigator.webdriver      = ${sig.webdriver}`);
        console.log(`    window.chrome present    = ${sig.windowChrome}`);
        console.log(`    navigator.plugins.length = ${sig.pluginCount}`);
        console.log(`    WebGL renderer           = ${sig.webglRenderer || "none"}`);
        console.log(`    navigator.languages      = [${sig.languages.join(", ")}]`);
        console.log(`    userAgent                = ${sig.userAgent}\n`);

        const links = await extractLinks(page, origin);
        console.log(`    found ${links.length} same-origin link(s) on page 1`);

        if (PROBE_GRACE_WINDOW && links.length) {
          const probePath = GRACE_PROBE_PATH || links[0];
          const cookieBefore = await hasFpCookie(context);
          console.log(`\n  ⚡ GRACE-WINDOW PROBE — firing immediately, no dwell, no wait for fp-submit.`);
          console.log(`     fp_session cookie present before probe: ${cookieBefore ? "yes" : "no"}`);
          const { blocked: probeBlocked, status: probeStatus } = await visit(page, probePath, "grace probe");
          const cookieAfter = await hasFpCookie(context);
          graceProbeResult = { path: probePath, status: probeStatus, blocked: probeBlocked, cookieBefore, cookieAfter };
          visited.add(probePath);
          results.push({ path: probePath, depth: 1, status: probeStatus, blocked: probeBlocked, probe: true });
          if (probeBlocked) {
            console.log("    🚫 Probe BLOCKED — grace window is effectively closed; second hit gated even this fast.");
            if (!blockedAt) blockedAt = { path: probePath, index: visited.size };
          } else {
            console.log("    ✅ Probe got through — there's a gap where an immediate second request slips past before the cookie lands.");
          }
          if (!fpCookieSeenAt && cookieAfter) {
            fpCookieSeenAt = visited.size;
            console.log(`    🍪 fp_session cookie observed (set by page ${fpCookieSeenAt})`);
          }
        }

        if (!blockedAt) {
          await simulateDwell(page);
          if (!fpCookieSeenAt && (await hasFpCookie(context))) {
            fpCookieSeenAt = visited.size;
            console.log(`    🍪 fp_session cookie observed (set by page ${fpCookieSeenAt})`);
          }
          for (const link of links) {
            if (link !== (graceProbeResult && graceProbeResult.path) && !visited.has(link) && !queue.some((q) => q.path === link)) {
              queue.push({ path: link, depth: 1 });
            }
          }
          console.log(`    queue now ${queue.length}`);
        }
      }
    }

    while (!blockedAt && queue.length && visited.size < MAX_PAGES) {
      const { path, depth } = queue.shift();
      if (visited.has(path)) continue;
      visited.add(path);

      console.log(`\n[${visited.size}] Depth ${depth} — visiting ${path}`);
      const { blocked, status } = await visit(page, path, `page ${visited.size}`);
      results.push({ path, depth, status, blocked });

      if (blocked && !blockedAt) {
        blockedAt = { path, index: visited.size };
        console.log("    🚫 Gate tripped here — stopping crawl.");
        break;
      }

      // Simulate a bot dwelling/scrolling on the page before moving on.
      await simulateDwell(page);

      // Watch for the fingerprint round trip landing at any point during the crawl.
      if (!fpCookieSeenAt) {
        const cookies = await context.cookies();
        if (cookies.find((c) => c.name === "fp_session")) {
          fpCookieSeenAt = visited.size;
          console.log(`    🍪 fp_session cookie observed (set by page ${fpCookieSeenAt})`);
        }
      }

      // Queue up same-origin links found on this page, if we haven't hit depth limit.
      if (depth < MAX_DEPTH) {
        const links = await extractLinks(page, origin);
        for (const link of links) {
          if (!visited.has(link) && !queue.some((q) => q.path === link)) {
            queue.push({ path: link, depth: depth + 1 });
          }
        }
        console.log(`    found ${links.length} same-origin link(s), queue now ${queue.length}`);
      }
    }

    // Final fingerprint check in case fp-submit resolves late.
    if (!fpCookieSeenAt) {
      const fpSubmitResponse = await page
        .waitForResponse((res) => res.url().includes("/api/bot/fp-submit"), { timeout: FP_SUBMIT_TIMEOUT_MS })
        .catch(() => null);
      if (fpSubmitResponse) console.log(`\n  fp-submit responded late: HTTP ${fpSubmitResponse.status()}`);
      await page.waitForTimeout(150);
      const cookies = await context.cookies();
      if (cookies.find((c) => c.name === "fp_session")) fpCookieSeenAt = visited.size;
    }

    // ── Summary ──
    line();
    console.log("📊 CRAWL SUMMARY");
    console.log(`   Pages visited: ${visited.size}`);
    results.forEach((r, i) =>
      console.log(`   ${i + 1}. [d${r.depth}] ${r.path} → HTTP ${r.status} ${r.blocked ? "🚫" : "✅"}${r.probe ? "  (grace probe)" : ""}`)
    );
    console.log(`   fp_session cookie: ${fpCookieSeenAt ? `seen after page ${fpCookieSeenAt}` : "never seen"}`);
    if (graceProbeResult) {
      console.log(
        `   grace-window probe: ${graceProbeResult.path} → HTTP ${graceProbeResult.status} ${
          graceProbeResult.blocked ? "🚫 blocked" : "✅ slipped through"
        } (cookie present before: ${graceProbeResult.cookieBefore ? "yes" : "no"}, after: ${graceProbeResult.cookieAfter ? "yes" : "no"})`
      );
    }

    line();
    if (blockedAt) {
      console.log(`🎯 RESULT: Detected and BLOCKED at page ${blockedAt.index} (${blockedAt.path}).`);
    } else {
      console.log("❓ RESULT: Never blocked across the whole crawl. Checklist:");
      console.log("   • bot-detector restarted after latest fixes?");
      console.log("   • fp_session cookie observed above? If not, raise FP_SUBMIT_TIMEOUT_MS.");
      console.log("   • does your detector need more page hits / behavioral signal before gating?");
    }
    line();
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});