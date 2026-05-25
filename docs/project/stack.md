# Stack

Stack-level decisions and the reasoning behind them. Code is the record of *what* is loaded and *how* it's wired; this doc is the record of *why* the stack looks the way it does.

## Runtime model

Chromium-only HTML/CSS/JS app served from `file://` (or any static host). No build step, no bundler, no package manager. Scripts are loaded as classic `<script>` tags in the order declared in `honey-dashboard.html`; cross-file state is shared via `window.*` (see `js/state.js` header for the rationale). ES modules are deliberately avoided because they don't work over `file://`.

Persistence is the File System Access API against a user-connected `data/` folder containing NDJSON `.txt` files. There is no server, no IndexedDB fallback, no LocalStorage fallback — the app refuses to run unconnected.

## Dependencies

The project's default posture is **zero external runtime dependencies** so the app loads and operates with no network. Each dependency added against that default needs a justification recorded here.

| Dependency        | Loaded via                                  | Why it's here                                                                                                                                                                                                                                              |
| ---               | ---                                         | ---                                                                                                                                                                                                                                                        |
| Chart.js 4.4.7    | jsDelivr CDN `<script>` in the HTML head, pinned with a `sha384` SRI hash and `crossorigin="anonymous"` | Powers the Analytics charts (Sales line + per-segment bar; Cyclical Patterns day-of-week / month-of-year bar). Vendoring it into the repo would complicate version updates and bloat the diff for what is effectively a leaf rendering library. The cost is a one-time CDN fetch (browser-cached thereafter); data stays fully local. SRI is non-optional here because the page holds a File System Access write handle — a compromised CDN response would otherwise run arbitrary JS with read/write access to the user's `data/` folder. When bumping the version, recompute the hash (e.g. `curl … \| openssl dgst -sha384 -binary \| openssl base64 -A`). |

### Consequences

- **Offline-on-first-load is no longer guaranteed.** Once Chart.js is cached the app loads offline; the very first load on a given browser profile needs network. Data reads/writes remain entirely local in all cases.
- New dependencies should be weighed against this same tradeoff. Prefer vendoring small utilities; reserve CDN loads for larger libraries where update cadence matters.

## How to update this doc

Update `stack.md` when a stack-level decision changes: a new runtime dependency is added or removed, the runtime model shifts (e.g. introducing a build step, switching off `file://`, adding a server), or the rationale behind an existing decision needs to be revised. Routine version bumps of an already-listed dependency do not require an update unless the reasoning changed.
