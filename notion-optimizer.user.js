// ==UserScript==
// @name         Notion Optimizer
// @namespace    https://github.com/overwrite249-art/notion-optimizer-userscript
// @homepageURL  https://github.com/overwrite249-art/notion-optimizer-userscript
// @downloadURL  https://raw.githubusercontent.com/overwrite249-art/notion-optimizer-userscript/main/notion-optimizer.user.js
// @updateURL    https://raw.githubusercontent.com/overwrite249-art/notion-optimizer-userscript/main/notion-optimizer.user.js
// @version      1.0.0
// @description  Makes Notion lighter: blocks telemetry/analytics beacons, strips debug flags, trims the performance buffer, optional reduced motion, async image decoding. Settings panel: Alt+Shift+O.
// @author       overwrite
// @match        https://app.notion.com/*
// @match        https://www.notion.so/*
// @match        https://*.notion.site/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @noframes     false
// ==/UserScript==

/*
 * How it works (from analysing Notion's production bundles):
 *  - Statsig experiment SDK logs exposures to  exp.notion.com/v1/rgstr  (+ statsigapi.net/v1/sdk_exception)
 *  - "applecart" frontend telemetry batches events/spans to  /api/v3/etFrontend  every 5 s
 *  - Logs are shipped to Splunk  http-inputs-notion.splunkcloud.com
 *  - Sentry SDK is lazy-loaded (createSentryErrorReporter-*.js) and posts to *.sentry.io
 *  - Several localStorage debug switches (__enableDebugStoreMap, __rerenderDefenderFender, ...)
 *    turn on expensive dev instrumentation if they're ever left set.
 *  - Spans are mirrored to performance.mark/measure, which grows forever in long sessions.
 * None of these are needed for Notion to work. Feature-flag *initialisation* (exp.notion.com/v1/initialize)
 * is deliberately NOT blocked, because the app needs it.
 */
(function () {
  'use strict';
  if (window.__notionOptimizer) return;
  window.__notionOptimizer = true;

  // ---------------------------------------------------------------- settings
  var KEY = 'notion-optimizer:settings';
  var DEFAULTS = {
    blockTelemetry: true,     // fake-succeed analytics / logging / error-reporting requests
    blockSentry: true,        // stop the lazy Sentry SDK from sending reports
    cleanDebugFlags: true,    // remove leftover dev/debug switches from localStorage
    trimPerfBuffer: true,     // periodically clear performance marks/measures
    asyncImages: true,        // decoding="async" + loading="lazy" on images
    reduceMotion: false,      // near-instant transitions & animations
    blockIntercom: false,     // block the support chat widget (breaks "Help" chat)
    stats: true               // keep a counter of what was blocked (shown in panel)
  };
  var settings = (function () {
    try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(KEY) || '{}')); }
    catch (e) { return Object.assign({}, DEFAULTS); }
  })();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) {} }

  var blocked = { total: 0, byRule: {} };
  function count(rule) {
    if (!settings.stats) return;
    blocked.total++;
    blocked.byRule[rule] = (blocked.byRule[rule] || 0) + 1;
  }

  // ---------------------------------------------------------------- rules
  var RULES = [
    { id: 'statsig-log',   on: 'blockTelemetry', test: /\/\/exp\.notion\.(com|so)\/v1\/rgstr/ },
    { id: 'statsig-exc',   on: 'blockTelemetry', test: /\/\/(api\.)?statsigapi\.net\/v1\/(sdk_exception|rgstr|log_event)/ },
    { id: 'etFrontend',    on: 'blockTelemetry', test: /\/api\/v3\/etFrontend\b/ },
    { id: 'splunk',        on: 'blockTelemetry', test: /\/\/http-inputs-notion\.splunkcloud\.com\// },
    { id: 'segment',       on: 'blockTelemetry', test: /\/\/(api|cdn)\.segment\.(io|com)\// },
    { id: 'amplitude',     on: 'blockTelemetry', test: /\/\/api2?\.amplitude\.com\// },
    { id: 'datadog',       on: 'blockTelemetry', test: /\/\/browser-intake-[a-z0-9.-]*datadoghq\.(com|eu)\// },
    { id: 'track-api',     on: 'blockTelemetry', test: /\/api\/v3\/(trackSegmentEvent|logClientMetrics|logEvents?)\b/ },
    { id: 'sentry',        on: 'blockSentry',    test: /\/\/[a-z0-9.-]*\.?(ingest\.)?([a-z]+\.)?sentry\.io\/api\// },
    { id: 'intercom',      on: 'blockIntercom',  test: /\/\/([a-z0-9-]+\.)?(intercom\.io|intercomcdn\.com|intercomassets\.com)\// }
  ];
  function match(url) {
    if (!url) return null;
    var u = String(url);
    for (var i = 0; i < RULES.length; i++) {
      var r = RULES[i];
      if (settings[r.on] && r.test.test(u)) return r.id;
    }
    return null;
  }
  function urlOf(input) {
    try {
      if (typeof input === 'string') return input;
      if (input && typeof input.url === 'string') return input.url;   // Request
      if (input && typeof input.href === 'string') return input.href; // URL
    } catch (e) {}
    return String(input);
  }
  function fakeBody(rule) {
    // etFrontend / statsig callers check JSON success; an empty object is accepted by both.
    return rule === 'statsig-log' ? '{"success":true}' : '{}';
  }

  // ---------------------------------------------------------------- fetch
  var nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    var patchedFetch = function fetch(input, init) {
      var rule = match(urlOf(input));
      if (rule) {
        count(rule);
        return Promise.resolve(new Response(fakeBody(rule), {
          status: 200, headers: { 'Content-Type': 'application/json' }
        }));
      }
      return nativeFetch.apply(this, arguments);
    };
    try { patchedFetch.toString = function () { return nativeFetch.toString(); }; } catch (e) {}
    window.fetch = patchedFetch;
  }

  // ---------------------------------------------------------------- sendBeacon
  if (navigator.sendBeacon) {
    var nativeBeacon = navigator.sendBeacon.bind(navigator);
    try {
      navigator.sendBeacon = function sendBeacon(url, data) {
        var rule = match(url);
        if (rule) { count(rule); return true; }
        return nativeBeacon(url, data);
      };
    } catch (e) {}
  }

  // ---------------------------------------------------------------- XHR
  var XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    var open = XHR.prototype.open, send = XHR.prototype.send;
    XHR.prototype.open = function (method, url) {
      this.__noRule = match(url);
      return open.apply(this, arguments);
    };
    XHR.prototype.send = function () {
      var rule = this.__noRule;
      if (!rule) return send.apply(this, arguments);
      count(rule);
      var xhr = this, body = fakeBody(rule);
      try {
        Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
        Object.defineProperty(xhr, 'status', { value: 200, configurable: true });
        Object.defineProperty(xhr, 'statusText', { value: 'OK', configurable: true });
        Object.defineProperty(xhr, 'responseText', { value: body, configurable: true });
        Object.defineProperty(xhr, 'response', { value: body, configurable: true });
      } catch (e) {}
      queueMicrotask(function () {
        try { xhr.dispatchEvent(new Event('readystatechange')); } catch (e) {}
        try { xhr.dispatchEvent(new ProgressEvent('load')); } catch (e) {}
        try { xhr.dispatchEvent(new ProgressEvent('loadend')); } catch (e) {}
      });
    };
  }

  // ---------------------------------------------------------------- script tags (Intercom widget etc.)
  if (settings.blockIntercom) {
    var srcDesc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
    if (srcDesc && srcDesc.set) {
      Object.defineProperty(HTMLScriptElement.prototype, 'src', {
        configurable: true, enumerable: srcDesc.enumerable,
        get: srcDesc.get,
        set: function (v) {
          var rule = match(v);
          if (rule) { count(rule); this.type = 'javascript/blocked'; }
          return srcDesc.set.call(this, v);
        }
      });
    }
  }

  // ---------------------------------------------------------------- debug flags
  if (settings.cleanDebugFlags) {
    ['__enableDebugStoreMap', '__useComprehensiveStoreMap', '__rerenderDefenderFender',
     '__useSlowComponentNameLookup', 'devFeatureIntentOverride', 'debug'].forEach(function (k) {
      try { if (localStorage.getItem(k) !== null) localStorage.removeItem(k); } catch (e) {}
    });
  }

  // ---------------------------------------------------------------- performance buffer
  if (settings.trimPerfBuffer && window.performance && performance.clearMarks) {
    setInterval(function () {
      try {
        // Measures are read synchronously right after creation (e.g. rqf.* timers),
        // so clearing on an interval never breaks a reader.
        performance.clearMarks();
        performance.clearMeasures();
        if (performance.clearResourceTimings) performance.clearResourceTimings();
      } catch (e) {}
    }, 60000);
  }

  // ---------------------------------------------------------------- CSS
  var css = '';
  if (settings.reduceMotion) {
    css += '*,*::before,*::after{animation-duration:1ms!important;animation-delay:0ms!important;' +
           'transition-duration:1ms!important;transition-delay:0ms!important;scroll-behavior:auto!important}';
  }
  function injectCSS() {
    if (!css) return;
    var s = document.createElement('style');
    s.id = 'notion-optimizer-css';
    s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  }

  // ---------------------------------------------------------------- images
  function tuneImg(img) {
    if (img.__noTuned) return;
    img.__noTuned = true;
    if (!img.hasAttribute('decoding')) img.decoding = 'async';
    if (!img.hasAttribute('loading') && !img.complete) img.loading = 'lazy';
  }
  function startImageObserver() {
    if (!settings.asyncImages || !window.MutationObserver) return;
    var pending = [], scheduled = false;
    var idle = window.requestIdleCallback || function (cb) { return setTimeout(cb, 50); };
    function flush() {
      scheduled = false;
      var nodes = pending; pending = [];
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!n.isConnected) continue;
        if (n.tagName === 'IMG') tuneImg(n);
        else if (n.getElementsByTagName) {
          var imgs = n.getElementsByTagName('img');
          for (var j = 0; j < imgs.length; j++) tuneImg(imgs[j]);
        }
      }
    }
    new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var added = muts[i].addedNodes;
        for (var j = 0; j < added.length; j++) if (added[j].nodeType === 1) pending.push(added[j]);
      }
      if (pending.length && !scheduled) { scheduled = true; idle(flush, { timeout: 500 }); }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  // ---------------------------------------------------------------- settings panel (Alt+Shift+O)
  var LABELS = {
    blockTelemetry: 'Block telemetry & analytics',
    blockSentry: 'Block Sentry error reporting',
    cleanDebugFlags: 'Clean leftover debug flags',
    trimPerfBuffer: 'Trim performance buffer every 60 s',
    asyncImages: 'Async image decoding / lazy loading',
    reduceMotion: 'Reduce motion (instant animations)',
    blockIntercom: 'Block Intercom support widget',
    stats: 'Count blocked requests'
  };
  function togglePanel() {
    var old = document.getElementById('notion-optimizer-panel');
    if (old) { old.remove(); return; }
    var p = document.createElement('div');
    p.id = 'notion-optimizer-panel';
    p.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;width:300px;padding:14px 16px;' +
      'background:#fff;color:#37352f;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.25);' +
      'font:13px/1.5 ui-sans-serif,system-ui,-apple-system,sans-serif';
    var h = document.createElement('div');
    h.style.cssText = 'font-weight:600;font-size:14px;margin-bottom:8px';
    h.textContent = 'Notion Optimizer';
    p.appendChild(h);
    Object.keys(DEFAULTS).forEach(function (k) {
      var l = document.createElement('label');
      l.style.cssText = 'display:flex;gap:8px;align-items:center;cursor:pointer;margin:3px 0';
      var c = document.createElement('input');
      c.type = 'checkbox'; c.checked = !!settings[k];
      c.onchange = function () { settings[k] = c.checked; save(); note.textContent = 'Saved - reload Notion to apply.'; };
      l.appendChild(c); l.appendChild(document.createTextNode(LABELS[k] || k));
      p.appendChild(l);
    });
    var st = document.createElement('div');
    st.style.cssText = 'margin-top:8px;color:#787774;white-space:pre-wrap';
    var lines = Object.keys(blocked.byRule).map(function (r) { return '  ' + r + ': ' + blocked.byRule[r]; });
    st.textContent = 'Blocked this session: ' + blocked.total + (lines.length ? '\n' + lines.join('\n') : '');
    p.appendChild(st);
    var note = document.createElement('div');
    note.style.cssText = 'margin-top:6px;color:#2383e2';
    p.appendChild(note);
    var close = document.createElement('button');
    close.textContent = 'Close';
    close.style.cssText = 'margin-top:8px;padding:3px 10px;border:1px solid #ddd;border-radius:6px;background:#f7f7f5;cursor:pointer';
    close.onclick = function () { p.remove(); };
    p.appendChild(close);
    document.body.appendChild(p);
  }
  window.addEventListener('keydown', function (e) {
    if (e.altKey && e.shiftKey && (e.code === 'KeyO')) { e.preventDefault(); togglePanel(); }
  }, true);
  window.notionOptimizer = { settings: settings, blocked: blocked, panel: togglePanel };

  // ---------------------------------------------------------------- boot
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { injectCSS(); startImageObserver(); }, { once: true });
  } else { injectCSS(); startImageObserver(); }
})();
