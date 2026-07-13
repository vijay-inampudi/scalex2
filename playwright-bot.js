/**
 * playwright-bot.js — Automation-vs-human demo for the bot-detector + EverShop stack.
 *
 * What this demonstrates
 * ──────────────────────
 * A real Chrome window and this Playwright browser hit the SAME pages, but the
 * bot-detector's Layer 3 (browser-environment fingerprint) tells them apart:
 *
 *   Real Chrome     → navigator.webdriver=false, real GPU, window.chrome present,
 *                     plugins present            → classified HUMAN → allowed
 *   Playwright bot  → navigator.webdriver=true, SwiftShader/headless GPU,
 *                     window.chrome absent, 0 plugins → DEFINITIVE BOT → blocked
 *
 * How the block happens (two-step, by design)
 * ───────────────────────────────────────────
 *   1. First navigation: only HTTP headers are known yet → the detector can't be
 *      sure → the request is ALLOWED (the bot "evades" initial detection).
 *   2. The injected /api/bot/fp-collect.js runs in the page, reads the browser
 *      environment, POSTs it to the detector, which stores the verdict and sets
 *      an fp_session cookie.
 *   3. Next navigation carries that cookie → detector returns isBot:1 → EverShop's
 *      bot gate serves 403 "Bot Access Denied / Register your bot".
 *
 * So the script deliberately DWELLS on page 1 (~2.5s) to let the fingerprint be
 * collected before navigating again — otherwise the cookie isn't set in time.
 *
 * Run
 * ───
 *   node playwright-bot.js              # headless (default) — strongest bot signals
 *   HEADLESS=false node playwright-bot.js   # headed — still webdriver=true → still a bot
 *
 * Prereqs: EverShop on http://localhost:3000 and the bot-detector on :3443, both running.
 */

const { chromium } = require('playwright');

const TARGET = process.env.TARGET_URL || 'http://localhost:3000';
const HEADLESS = process.env.HEADLESS !== 'false';
const PAGE1 = '/';
const PAGE2 = '/men';
const DWELL_MS = 2500; // give fp-collect.js time to fingerprint + set the cookie

function line() {
  console.log('─'.repeat(70));
}

/** True if the response is the bot gate blocking us. */
async function isBlocked(page, response) {
  const status = response ? response.status() : 0;
  if (status === 403 || status === 429) return true;
  // The gate also returns a branded HTML page; check its content as a fallback.
  const body = await page.content().catch(() => '');
  return /Bot Access Denied|Register your bot/i.test(body);
}

async function visit(page, path, label) {
  const url = `${TARGET}${path}`;
  const response = await page.goto(url, { waitUntil: 'domcontentloaded' }).catch((e) => {
    console.log(`  ⚠ navigation error: ${e.message}`);
    return null;
  });
  const status = response ? response.status() : 'ERR';
  const blocked = response ? await isBlocked(page, response) : false;
  console.log(`  ${label}: GET ${url}`);
  console.log(`    → HTTP ${status}  ${blocked ? '🚫 BLOCKED (detected as bot)' : '✅ allowed through'}`);
  return blocked;
}

/** Read the automation tells straight out of the page — the same things fp-collect.js sends. */
async function readAutomationSignals(page) {
  return page.evaluate(() => {
    function webgl() {
      try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
        if (!gl) return null;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      } catch {
        return null;
      }
    }
    return {
      webdriver: navigator.webdriver,
      windowChrome: 'chrome' in window && window.chrome !== null,
      pluginCount: navigator.plugins ? navigator.plugins.length : null,
      languages: Array.from(navigator.languages || []),
      hardwareConcurrency: navigator.hardwareConcurrency || null,
      webglRenderer: webgl(),
      userAgent: navigator.userAgent,
    };
  });
}

(async () => {
  line();
  console.log(`🤖 Playwright automation bot  (headless=${HEADLESS})`);
  console.log(`   Target: ${TARGET}`);
  line();

  const browser = await chromium.launch({ headless: HEADLESS });
  // One context = one cookie jar, so the fp_session cookie persists between navigations.
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    // ── Step 1 — first navigation (expected to slip past header-only detection) ──
    console.log('\n[1] First navigation — before the browser has been fingerprinted:');
    const blocked1 = await visit(page, PAGE1, 'home');

    // ── Show exactly what gives this browser away ──
    const sig = await readAutomationSignals(page);
    console.log('\n[2] Automation tells exposed by this browser (Layer 3 reads these):');
    console.log(`    navigator.webdriver      = ${sig.webdriver}   ${sig.webdriver ? '← dead giveaway (real Chrome = false)' : ''}`);
    console.log(`    window.chrome present    = ${sig.windowChrome} ${sig.windowChrome ? '' : '← real Chrome has it'}`);
    console.log(`    navigator.plugins.length = ${sig.pluginCount}  ${sig.pluginCount === 0 ? '← headless default (real Chrome ≥ 3)' : ''}`);
    console.log(`    WebGL renderer           = ${sig.webglRenderer || 'none'}`);
    console.log(`    navigator.languages      = [${sig.languages.join(', ')}]`);
    console.log(`    userAgent                = ${sig.userAgent}`);

    // ── Step 3 — dwell so fp-collect.js can fingerprint us and set the cookie ──
    console.log(`\n[3] Waiting ${DWELL_MS}ms for /api/bot/fp-collect.js to fingerprint the browser…`);
    await page.waitForTimeout(DWELL_MS);
    const cookies = await context.cookies();
    const fp = cookies.find((c) => c.name === 'fp_session');
    console.log(`    fp_session cookie set: ${fp ? 'yes ✅ (browser fingerprint recorded)' : 'no ⚠ (fingerprint not stored yet)'}`);

    // ── Step 4 — navigate again; now the cookie carries the bot verdict ──
    console.log('\n[4] Second navigation — the fingerprint verdict now travels with the request:');
    const blocked2 = await visit(page, PAGE2, 'men ');

    // ── Verdict ──
    line();
    if (blocked2) {
      console.log('🎯 RESULT: Playwright was DETECTED and BLOCKED after fingerprinting.');
      console.log('   (First hit slipped through; the second was gated once webdriver=true was seen.)');
    } else if (blocked1) {
      console.log('🎯 RESULT: Playwright was BLOCKED immediately.');
    } else {
      console.log('❓ RESULT: Not blocked. Checklist:');
      console.log('   • bot-detector restarted after the latest fixes? (ts-node caches old code)');
      console.log('   • EverShop up on :3000 and bot-detector on :3443?');
      console.log('   • fp_session cookie showed "yes" above? If "no", increase DWELL_MS.');
    }
    console.log('\n💡 Compare: open ' + TARGET + ' in a normal Chrome window —');
    console.log('   webdriver=false + real GPU + plugins → classified human → never gated.');
    line();
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
