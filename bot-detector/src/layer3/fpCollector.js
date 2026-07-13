(function () {
  "use strict";

  var PAGE_LOAD_TIME = Date.now();

  // ─── Utilities ───────────────────────────────────────────────────────────────

  function simpleHash(str) {
    var hash = 0;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      hash = (hash << 5) - hash + ch;
      hash = hash & hash;
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function safeRun(fn, fallback) {
    try {
      return fn();
    } catch (e) {
      return fallback;
    }
  }

  // ─── Phase 1: Static environment signals ─────────────────────────────────────

  function getCanvasHash() {
    return safeRun(function () {
      var canvas = document.createElement("canvas");
      canvas.width = 200;
      canvas.height = 50;
      var ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.textBaseline = "top";
      ctx.font = "14px Arial";
      ctx.fillStyle = "#f60";
      ctx.fillRect(125, 1, 62, 20);
      ctx.fillStyle = "#069";
      ctx.fillText("BotTest \uD83D\uDD0D", 2, 15);
      ctx.fillStyle = "rgba(102, 204, 0, 0.7)";
      ctx.fillText("BotTest \uD83D\uDD0D", 4, 17);
      return canvas.toDataURL();
    }, null);
  }

  function getWebGLInfo() {
    return safeRun(
      function () {
        var canvas = document.createElement("canvas");
        var gl =
          canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
        if (!gl) return { renderer: null, vendor: null, hash: null };
        var ext = gl.getExtension("WEBGL_debug_renderer_info");
        var renderer = ext
          ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
          : gl.getParameter(gl.RENDERER);
        var vendor = ext
          ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)
          : gl.getParameter(gl.VENDOR);
        gl.clearColor(0.2, 0.4, 0.8, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        var pixels = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return {
          renderer: renderer || null,
          vendor: vendor || null,
          hash: simpleHash(Array.from(pixels).join(",") + renderer + vendor),
        };
      },
      { renderer: null, vendor: null, hash: null }
    );
  }

  function getAudioHash(callback) {
    safeRun(
      function () {
        var AudioContextClass =
          window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) {
          callback(null);
          return;
        }
        var ctx;
        try {
          ctx = new AudioContextClass();
        } catch (e) {
          callback(null);
          return;
        }
        if (ctx.state === "suspended") {
          ctx.close();
          callback(null);
          return;
        }
        var oscillator = ctx.createOscillator();
        var analyser = ctx.createAnalyser();
        var gain = ctx.createGain();
        var scriptProc = ctx.createScriptProcessor(4096, 1, 1);
        var done = false;
        gain.gain.value = 0;
        oscillator.type = "triangle";
        oscillator.frequency.value = 10000;
        oscillator.connect(analyser);
        analyser.connect(scriptProc);
        scriptProc.connect(gain);
        gain.connect(ctx.destination);
        scriptProc.onaudioprocess = function (e) {
          if (done) return;
          done = true;
          var out = e.inputBuffer.getChannelData(0);
          var sum = 0;
          for (var i = 0; i < Math.min(100, out.length); i++)
            sum += Math.abs(out[i]);
          oscillator.disconnect();
          scriptProc.disconnect();
          analyser.disconnect();
          gain.disconnect();
          ctx.close();
          callback(sum === 0 ? "silent" : simpleHash(sum.toFixed(10)));
        };
        oscillator.start(0);
        setTimeout(function () {
          if (!done) {
            done = true;
            ctx.close();
            callback(null);
          }
        }, 800);
      },
      function () {
        callback(null);
      }
    );
  }

  function getDetectedFonts() {
    return safeRun(function () {
      var fonts = [
        "Arial",
        "Helvetica",
        "Times New Roman",
        "Times",
        "Courier New",
        "Courier",
        "Verdana",
        "Georgia",
        "Palatino",
        "Garamond",
        "Bookman",
        "Comic Sans MS",
        "Trebuchet MS",
        "Arial Black",
        "Impact",
        "Tahoma",
        "Calibri",
        "Cambria",
        "Consolas",
        "Lucida Console",
        "Segoe UI",
        "Roboto",
        "Open Sans",
        "Helvetica Neue",
        "Menlo",
        "Monaco",
        "Ubuntu",
        "Liberation Sans",
        "DejaVu Sans",
        "Noto Sans",
      ];
      var canvas = document.createElement("canvas");
      var ctx = canvas.getContext("2d");
      if (!ctx) return [];
      ctx.font = "16px monospace";
      var baseW = ctx.measureText("mmmmmmmmmmlli").width;
      return fonts.filter(function (f) {
        ctx.font = "16px " + f + ", monospace";
        return ctx.measureText("mmmmmmmmmmlli").width !== baseW;
      });
    }, []);
  }

  function getBotGlobals() {
    var checks = [
      "__webdriver_evaluate",
      "__selenium_evaluate",
      "__webdriver_script_fn",
      "__$webdriverAsyncExecutor",
      "__lastWatirAlert",
      "calledSelenium",
      "_phantom",
      "callPhantom",
      "__nightmare",
      "domAutomation",
      "domAutomationController",
      "__driver_evaluate",
      "__webdriver_unwrapped",
      "__fxdriver_unwrapped",
      "__selenium_unwrapped",
    ];
    return checks.filter(function (g) {
      return safeRun(function () {
        return g in window;
      }, false);
    });
  }

  function getTimingPrecision() {
    return safeRun(function () {
      var samples = [];
      var base = performance.now();
      for (var i = 0; i < 100; i++) {
        var t = performance.now() - base;
        if (t > 0) samples.push(t);
        if (samples.length >= 5) break;
      }
      return samples.length ? Math.min.apply(null, samples) : null;
    }, null);
  }

  function getNotificationsPermission(callback) {
    safeRun(
      function () {
        if (!navigator.permissions) {
          callback(null);
          return;
        }
        navigator.permissions
          .query({ name: "notifications" })
          .then(function (r) {
            callback(r.state);
          })
          .catch(function () {
            callback(null);
          });
      },
      function () {
        callback(null);
      }
    );
  }

  // ─── Phase 2: Behavioral signal collector ────────────────────────────────────
  //
  // Observes what happens in the browser for 5 seconds after page load.
  // Listens to mouse, scroll, click, and keyboard events — extracting
  // PATTERNS (timing, distance, curvature) not content (no coordinates, no keystrokes).

  function startBehavioralObservation() {
    var obs = {
      // Mouse
      mouseMoveCount: 0, // total mousemove events
      mousePathDistance: 0, // total pixel distance traveled
      mouseCurveScore: 0, // accumulated curvature (humans curve, bots teleport)
      mouseVelocitySamples: [], // px/ms per segment (for variance)
      firstMouseMoveMs: null, // ms after page load when first mousemove fired

      // Scroll
      scrollEventCount: 0,
      scrollTotalPx: 0, // total pixels scrolled
      scrollVelocitySamples: [], // px/ms per scroll event (humans smooth, bots jump)
      firstScrollMs: null,

      // Click anatomy
      clickCount: 0,
      clickDurations: [], // mousedown→mouseup durations in ms (humans 80-200ms)
      firstClickMs: null,

      // Keyboard
      keydownCount: 0,
      keyIntervalSamples: [], // gaps between consecutive keydowns in ms
      lastKeydownTime: null,
      firstKeyMs: null,

      // Input/form events
      focusCount: 0, // times user focused an input
      blurCount: 0, // times user blurred an input
      inputEventCount: 0, // actual input events (typing)

      // Interaction summary
      hadAnyInteraction: false, // did the user do ANYTHING?
      firstInteractionMs: null, // ms after load until first ANY interaction
    };

    var lastMouseX = null,
      lastMouseY = null,
      lastMouseTime = null;
    var mouseDownTime = null;

    // ── Mouse movement ────────────────────────────────────────────────────────
    document.addEventListener(
      "mousemove",
      function (e) {
        var now = Date.now();
        if (obs.firstMouseMoveMs === null) {
          obs.firstMouseMoveMs = now - PAGE_LOAD_TIME;
          if (obs.firstInteractionMs === null)
            obs.firstInteractionMs = obs.firstMouseMoveMs;
          obs.hadAnyInteraction = true;
        }
        obs.mouseMoveCount++;

        if (lastMouseX !== null) {
          var dx = e.clientX - lastMouseX;
          var dy = e.clientY - lastMouseY;
          var dt = now - lastMouseTime;
          var dist = Math.sqrt(dx * dx + dy * dy);
          obs.mousePathDistance += dist;

          // Curvature: how much the path deviates from a straight line.
          // We approximate by comparing consecutive segment angles.
          // Bots move in perfectly straight lines (curvature ≈ 0).
          // Humans curve naturally (curvature > 0).
          if (dist > 2 && dt > 0) {
            var angle = Math.atan2(dy, dx);
            if (obs._lastAngle !== undefined) {
              var delta = Math.abs(angle - obs._lastAngle);
              if (delta > Math.PI) delta = 2 * Math.PI - delta; // wrap
              obs.mouseCurveScore += delta;
            }
            obs._lastAngle = angle;
            obs.mouseVelocitySamples.push(dist / dt);
          }
        }

        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
        lastMouseTime = now;
      },
      { passive: true }
    );

    // ── Scroll ────────────────────────────────────────────────────────────────
    var lastScrollY = window.scrollY,
      lastScrollTime = Date.now();
    document.addEventListener(
      "scroll",
      function () {
        var now = Date.now();
        var scrollY = window.scrollY;
        var dy = Math.abs(scrollY - lastScrollY);
        var dt = now - lastScrollTime;

        if (obs.firstScrollMs === null) {
          obs.firstScrollMs = now - PAGE_LOAD_TIME;
          if (obs.firstInteractionMs === null)
            obs.firstInteractionMs = obs.firstScrollMs;
          obs.hadAnyInteraction = true;
        }
        obs.scrollEventCount++;
        obs.scrollTotalPx += dy;
        if (dt > 0 && dy > 0) obs.scrollVelocitySamples.push(dy / dt);

        lastScrollY = scrollY;
        lastScrollTime = now;
      },
      { passive: true }
    );

    // ── Click anatomy ─────────────────────────────────────────────────────────
    // Measures the DURATION of each click: mousedown → mouseup.
    // Real humans: 80–250ms. Bots: <5ms (they fire all events in one tick).
    document.addEventListener(
      "mousedown",
      function () {
        mouseDownTime = Date.now();
      },
      { passive: true }
    );

    document.addEventListener(
      "mouseup",
      function () {
        var now = Date.now();
        if (obs.firstClickMs === null) {
          obs.firstClickMs = now - PAGE_LOAD_TIME;
          if (obs.firstInteractionMs === null)
            obs.firstInteractionMs = obs.firstClickMs;
          obs.hadAnyInteraction = true;
        }
        obs.clickCount++;
        if (mouseDownTime !== null) {
          obs.clickDurations.push(now - mouseDownTime);
          mouseDownTime = null;
        }
      },
      { passive: true }
    );

    // ── Keyboard timing ───────────────────────────────────────────────────────
    // Measures gaps between consecutive keydown events in ms.
    // Human typing: 80–300ms between keys with natural variance.
    // Bot typing (page.type()): often uniform 50ms or 0ms (paste).
    // We capture INTERVALS, not which keys were pressed.
    document.addEventListener(
      "keydown",
      function () {
        var now = Date.now();
        if (obs.firstKeyMs === null) {
          obs.firstKeyMs = now - PAGE_LOAD_TIME;
          if (obs.firstInteractionMs === null)
            obs.firstInteractionMs = obs.firstKeyMs;
          obs.hadAnyInteraction = true;
        }
        obs.keydownCount++;
        if (obs.lastKeydownTime !== null) {
          obs.keyIntervalSamples.push(now - obs.lastKeydownTime);
        }
        obs.lastKeydownTime = now;
      },
      { passive: true }
    );

    // ── Input / focus / blur ──────────────────────────────────────────────────
    // Real users focus a field, type into it, then blur.
    // Bots often call element.value = 'x' directly — no focus, no blur, no input events.
    document.addEventListener(
      "focus",
      function (e) {
        if (
          e.target &&
          (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")
        ) {
          obs.focusCount++;
          obs.hadAnyInteraction = true;
        }
      },
      { passive: true, capture: true }
    );

    document.addEventListener(
      "blur",
      function (e) {
        if (
          e.target &&
          (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")
        ) {
          obs.blurCount++;
        }
      },
      { passive: true, capture: true }
    );

    document.addEventListener(
      "input",
      function () {
        obs.inputEventCount++;
      },
      { passive: true }
    );

    return obs;
  }

  // ── Summarise collected behavioral data into a flat payload ──────────────────

  function summarizeBehavior(obs, durationMs) {
    // Variance helper — high variance = human, near-zero variance = bot
    function variance(arr) {
      if (arr.length < 2) return null;
      var mean =
        arr.reduce(function (a, b) {
          return a + b;
        }, 0) / arr.length;
      var sq = arr.map(function (x) {
        return (x - mean) * (x - mean);
      });
      return (
        sq.reduce(function (a, b) {
          return a + b;
        }, 0) / arr.length
      );
    }

    // Click duration stats
    var avgClickDuration = null,
      minClickDuration = null;
    if (obs.clickDurations.length > 0) {
      avgClickDuration =
        obs.clickDurations.reduce(function (a, b) {
          return a + b;
        }, 0) / obs.clickDurations.length;
      minClickDuration = Math.min.apply(null, obs.clickDurations);
    }

    // Key interval stats
    var keyIntervalVariance = variance(obs.keyIntervalSamples);
    var avgKeyInterval = null;
    if (obs.keyIntervalSamples.length > 0) {
      avgKeyInterval =
        obs.keyIntervalSamples.reduce(function (a, b) {
          return a + b;
        }, 0) / obs.keyIntervalSamples.length;
    }

    // Mouse velocity variance
    var mouseVelocityVariance = variance(obs.mouseVelocitySamples);

    // Scroll velocity variance
    var scrollVelocityVariance = variance(obs.scrollVelocitySamples);

    return {
      observationWindowMs: durationMs,

      // Mouse
      mouseMoveCount: obs.mouseMoveCount,
      mousePathDistancePx: Math.round(obs.mousePathDistance),
      mouseCurveScore: parseFloat(obs.mouseCurveScore.toFixed(4)),
      mouseVelocityVariance:
        mouseVelocityVariance !== null
          ? parseFloat(mouseVelocityVariance.toFixed(4))
          : null,
      firstMouseMoveMs: obs.firstMouseMoveMs,

      // Scroll
      scrollEventCount: obs.scrollEventCount,
      scrollTotalPx: Math.round(obs.scrollTotalPx),
      scrollVelocityVariance:
        scrollVelocityVariance !== null
          ? parseFloat(scrollVelocityVariance.toFixed(4))
          : null,
      firstScrollMs: obs.firstScrollMs,

      // Click
      clickCount: obs.clickCount,
      avgClickDurationMs:
        avgClickDuration !== null
          ? parseFloat(avgClickDuration.toFixed(1))
          : null,
      minClickDurationMs: minClickDuration,
      firstClickMs: obs.firstClickMs,

      // Keyboard
      keydownCount: obs.keydownCount,
      avgKeyIntervalMs:
        avgKeyInterval !== null ? parseFloat(avgKeyInterval.toFixed(1)) : null,
      keyIntervalVarianceMs:
        keyIntervalVariance !== null
          ? parseFloat(keyIntervalVariance.toFixed(2))
          : null,
      firstKeyMs: obs.firstKeyMs,

      // Form interaction
      inputFocusCount: obs.focusCount,
      inputBlurCount: obs.blurCount,
      inputEventCount: obs.inputEventCount,

      // Summary
      hadAnyInteraction: obs.hadAnyInteraction,
      firstInteractionMs: obs.firstInteractionMs,
    };
  }

  // ─── Phase 1: collect static + submit ────────────────────────────────────────

  function runPhase1(audioHash, notifPermission) {
    var webgl = getWebGLInfo();

    var payload = {
      // Static environment
      canvasHash: getCanvasHash(),
      webglRenderer: webgl.renderer,
      webglVendor: webgl.vendor,
      webglHash: webgl.hash,
      jsUserAgent: safeRun(function () {
        return navigator.userAgent;
      }, null),
      platform: safeRun(function () {
        return navigator.platform;
      }, null),
      language: safeRun(function () {
        return navigator.language;
      }, null),
      languages: safeRun(function () {
        return Array.from(navigator.languages || []);
      }, []),
      hardwareConcurrency: safeRun(function () {
        return navigator.hardwareConcurrency || null;
      }, null),
      deviceMemory: safeRun(function () {
        return navigator.deviceMemory || null;
      }, null),
      screenResolution: safeRun(function () {
        return screen.width + "x" + screen.height;
      }, null),
      devicePixelRatio: safeRun(function () {
        return window.devicePixelRatio || null;
      }, null),
      maxTouchPoints: safeRun(function () {
        return navigator.maxTouchPoints != null
          ? navigator.maxTouchPoints
          : null;
      }, null),
      timezone: safeRun(function () {
        return Intl.DateTimeFormat().resolvedOptions().timeZone;
      }, null),
      fontsDetected: getDetectedFonts(),
      pluginCount: safeRun(function () {
        return navigator.plugins ? navigator.plugins.length : null;
      }, null),
      audioHash: audioHash,
      webdriverPresent: safeRun(function () {
        return !!navigator.webdriver;
      }, false),
      chromePresentInWindow: safeRun(function () {
        return "chrome" in window && window.chrome !== null;
      }, false),
      notificationsPermission: notifPermission,
      timingPrecision: getTimingPrecision(),
      botGlobalsDetected: getBotGlobals(),
      // Behavioral will come in Phase 2
      behavioralSignals: null,
    };

    fetch("/api/fp-submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      credentials: "same-origin",
    }).catch(function () {});
  }

  // ─── Phase 2: submit behavioral signals ──────────────────────────────────────

  function runPhase2(obs) {
    var durationMs = Date.now() - PAGE_LOAD_TIME;
    var behavioral = summarizeBehavior(obs, durationMs);

    fetch("/api/fp-behavior", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ behavioralSignals: behavioral }),
      credentials: "same-origin", // sends the fp_session cookie set by Phase 1
    }).catch(function () {});
  }

  // ─── Entry point ─────────────────────────────────────────────────────────────

  function run() {
    // Start behavioral observation immediately (needs 5s of events)
    var obs = startBehavioralObservation();

    // Phase 1 — static fingerprint (async, ~200ms)
    var audioHash = null;
    var notifPermission = null;
    var pending = 2;

    function onAsync() {
      pending--;
      if (pending === 0) runPhase1(audioHash, notifPermission);
    }

    getAudioHash(function (h) {
      audioHash = h;
      onAsync();
    });
    getNotificationsPermission(function (p) {
      notifPermission = p;
      onAsync();
    });

    // Phase 2 — behavioral (after 5 seconds)
    setTimeout(function () {
      runPhase2(obs);
    }, 5000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", run);
  } else {
    setTimeout(run, 100);
  }
})();
