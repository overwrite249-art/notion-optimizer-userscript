# Bundle analysis (Dec 2026 build)

Bundles analysed: `app-e6073a9967a69072.js`, `ClientFramework-efd42ed79c0c565d.js`, `frontend-embeds/agent-settings-embed-BPXqrdOI.js`, `contentPreview`, `SidebarShortcutDraggableList`, and chunks `12399`, `22832`, `38572`, `53619`, `63064`, `72191`, `76886`, `86729` (~3.5 MB minified total; agent-settings-embed alone is 2.1 MB).

## Background network traffic found
- **Statsig** experiments SDK — `exp.notion.com/v1/` (initialize, rgstr) and `statsigapi.net/v1/sdk_exception`. Event queue up to 100, flushed on an interval and via `sendBeacon` on unload.
- **"applecart" telemetry** — `/api/v3/etFrontend`, `flushIntervalMs: 5e3` (every 5 s), plus OpenTelemetry-style spans mirrored to `performance.mark/measure`.
- **Splunk** — `https://http-inputs-notion.splunkcloud.com/services/collector/raw`.
- **Sentry** — `createSentryErrorReporter-*.js` lazy-imported after a "light" error buffer captures `window.onerror` / `unhandledrejection`.

## Other findings
- localStorage debug switches read at startup: `__enableDebugStoreMap`, `__useComprehensiveStoreMap`, `__rerenderDefenderFender`, `__useSlowComponentNameLookup`, `devFeatureIntentOverride`, `debug`, `__console*`.
- Several `setInterval` timers (Statsig flush, clock ticks every 30 s, telemetry batch).
- OPFS page cache (`OPFS:PageCache:BootupRegistry:config`) and OPFS-stored experiment cache (`frontend-experiments`) — left untouched since they speed up boot.

## Why not "rewrite the bundles"?
The bundles are content-hashed, served by Notion and change on every deploy, so replacing them from a userscript would break on the next release (and they're Notion's proprietary code, so they aren't republished here). The script instead optimises around them.
