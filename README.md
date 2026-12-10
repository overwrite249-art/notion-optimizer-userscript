# Notion Optimizer (Tampermonkey userscript)

A lightweight userscript that makes the Notion web app (`app.notion.com`, `www.notion.so`, `*.notion.site`) leaner by cutting background work that the app doesn't need to function.

**[➜ Install](https://raw.githubusercontent.com/overwrite249-art/notion-optimizer-userscript/main/notion-optimizer.user.js)** (with Tampermonkey / Violentmonkey installed)

## What it does

| Optimization | Default | Why |
|---|---|---|
| Block telemetry & analytics | ✅ on | Notion batches frontend events/spans to `/api/v3/etFrontend` every 5 s, logs Statsig exposures to `exp.notion.com/v1/rgstr`, and ships logs to Splunk. Requests are answered locally with a fake `200`, so no retries or errors. |
| Block Sentry error reporting | ✅ on | The Sentry SDK is lazy-loaded and reports to `*.sentry.io`. |
| Clean leftover debug flags | ✅ on | Removes `__enableDebugStoreMap`, `__useComprehensiveStoreMap`, `__rerenderDefenderFender`, `__useSlowComponentNameLookup`, `devFeatureIntentOverride`, `debug` from localStorage — each enables expensive dev instrumentation if left set. |
| Trim performance buffer | ✅ on | Notion mirrors every span into `performance.mark/measure`; in long sessions this buffer grows without bound. Cleared every 60 s. |
| Async image decoding / lazy loading | ✅ on | Adds `decoding="async"` and `loading="lazy"` to images (batched in idle time). |
| Reduce motion | ⬜ off | Makes transitions/animations near-instant. |
| Block Intercom widget | ⬜ off | Stops the support chat widget (disables the in-app help chat). |

Feature-flag initialisation (`exp.notion.com/v1/initialize`) and all real data APIs (`syncRecordValues*`, `getAppConfig`, etc.) are **never** blocked.

## Settings

Press **Alt + Shift + O** in Notion to open the settings panel (also shows how many requests were blocked this session). Changes apply after reloading. From the console: `notionOptimizer.blocked`.

## Notes

- Runs at `document-start` in the page context so it can patch `fetch`, `XMLHttpRequest` and `navigator.sendBeacon` before Notion's bundles load.
- Doesn't modify or redistribute any Notion code — it only filters network calls and adds CSS/attributes.
- Not affiliated with Notion. If something breaks, toggle options off in the panel.

See [ANALYSIS.md](ANALYSIS.md) for what was found in the bundles.
