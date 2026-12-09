# Trawl

**Trawl** is a local-only login-state workflow tool for web scraping engineers.

It turns a logged-in browser session into runnable crawler code. Cookies, real request headers, API responses, structured page data, field paths and export templates all live in one 360px popup. Nothing is uploaded.

> Not another cookie plugin. Trawl connects the whole handoff from browser session to working scraper.

## Screenshots

<p align="center">
  <img src="docs/screenshots/popup-light.png" width="360" alt="Trawl popup in light mode">
  <img src="docs/screenshots/popup-dark.png" width="360" alt="Trawl popup in dark mode">
</p>

The interface follows the system color scheme automatically.

## Features

### Cookie capture

- Reads cookies for the active tab with `chrome.cookies.getAll({ url })`
- Includes `HttpOnly`, `Secure`, `Domain`, `Path`, and expiration metadata
- Exports to JSON, cookie header string, Netscape `cookies.txt`, Playwright `storage_state`, and crawler templates

### Real request capture

- Uses `chrome.debugger` with the CDP `Network` domain, not `webRequest`
- Captures XHR and Fetch requests with:
  - URL and method
  - Request headers and `postData`
  - Response headers, status, and response body
- Automatically marks signed headers such as `authorization`, `x-sign`, `x-csrf-token`, and `x-api-key`
- Automatically marks login-state cookies
- Keeps the latest captured requests in a compact picker so you can choose the exact API call to export

### Structured page data

The content script automatically extracts:

- `<script type="application/ld+json">`
- `window.__NEXT_DATA__`
- `window.__NUXT__`
- HTML tables as two-dimensional arrays
- Repeated card lists detected by DOM structure
- Meta tags
- Field paths for saved Recipes

### Ten export formats

| Format | Best for | Output |
| --- | --- | --- |
| cURL | Terminal reproduction | `.sh` |
| Python requests | Scraping with `Session` | `.py` |
| Python httpx | Async-capable HTTP client with proxy env support | `.py` |
| Playwright | Browser context with `storage_state` | `.py` |
| Scrapy | Spider `start_requests` | `.py` |
| JS fetch | Browser or Node.js fetch | `.js` |
| Raw JSON | Full local data bundle | `.json` |
| Headers Text | Manual API testing | `.txt` |
| cookies.txt | curl / yt-dlp | `.txt` |
| pandas | Turning captured data into DataFrames | `.py` |

### Download or copy

- `Copy` writes the generated output to the system clipboard
- `Download` saves directly to the browser default download folder
- `Save As...` opens the native save dialog so you can choose the location
- File names are generated automatically, for example `trawl-requests.py` or `trawl-curl.sh`

If your browser setting is "Ask where to save each file before downloading", both download buttons may open the save dialog. That is browser behavior.

### Local sessions

- `Save Session` stores cookies, selected request, structured data, and field paths in `chrome.storage.local`
- `Restore` brings the session back after closing the popup
- No account, cloud sync, telemetry, or external API is used

## Browser compatibility

Trawl is built as a Manifest V3 Chromium extension and uses standard `chrome.*` extension APIs.

| Browser | Status |
| --- | --- |
| Google Chrome | Supported |
| Microsoft Edge | Supported |
| Brave / Vivaldi / other Chromium browsers | Generally supported |
| Firefox | Not supported yet |

The same extension package can be loaded unpacked in Chrome or Edge. In Chromium-based browsers, the extension API namespace is still `chrome.*`, so no separate code base is required.

For Chrome Web Store publication, note that the `debugger` permission requires a clear justification because it enables CDP request capture. This is expected for Trawl's core feature.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome, or `edge://extensions` in Edge.
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the project root folder containing `manifest.json`.
6. Pin Trawl to the toolbar if desired.

There is no build step and no npm dependency required to run the extension.

## Usage

1. Open the website you want to scrape and make sure you are logged in.
2. Click the Trawl icon.
3. Click **CAPTURE**.
4. Go back to the page and trigger the target API call through normal browsing.
5. Reopen Trawl.
6. Click the **REQUEST** row to open the request picker.
7. Select the request you want.
8. Choose an **EXPORT FORMAT**.
9. Use one of the following:
   - **Copy** on a row to copy that specific data type
   - **Download** to save the generated file to the default folder
   - **Save As...** to choose the save location
10. Optionally click **Save Session** to keep the cookie snapshot, request, structured data, and field paths for later.

### What gets exported by the download buttons

| Selected format | Downloaded content |
| --- | --- |
| `cookies.txt` | Cookie snapshot |
| `pandas` | Structured data to DataFrame code |
| `Raw JSON` | Full bundle: cookies, request, response, data, paths |
| All other formats | Currently selected request as runnable code |

## Permissions

| Permission | Why Trawl needs it |
| --- | --- |
| `cookies` | Read `HttpOnly` and `Secure` cookies that `document.cookie` cannot access |
| `debugger` | Attach CDP to capture real request and response details |
| `storage` | Save sessions and remember the selected export format |
| `activeTab` | Work with the current tab only |
| `scripting` | Inject the content script if it was not present when the page loaded |
| `downloads` | Save generated files locally |
| `<all_urls>` | Read cookies, page data, and requests on pages the user actively visits |

## Project structure

```text
trawl/
├── manifest.json
├── popup.html
├── popup.css
├── popup.js
├── background.js       # service worker: adapts CDP and messages into events
├── content.js
├── exporters.js
├── lib/
│   ├── events.js       # the event contract
│   ├── bus.js          # in-process event bus
│   └── analysis.js     # pure request analysis (flags, summaries)
├── processors/
│   ├── store.js        # owns the captured-request list
│   ├── bodies.js       # reads request/response payloads from the debugger
│   └── session.js      # durable sessions in chrome.storage.local
├── icons/
├── tools/
└── tests/
```

`exporters.js` contains all ten code generators and is kept separate so every format can be unit tested.

### Architecture, in five lines

```text
Style: event-driven inside one process (MV3 service worker, no broker).
Drivers: a slow body fetch must not stall the CDP stream, and new exporters must plug in without edits.
Given up: no event ordering guarantee beyond subscriber order, and no replay across worker restarts.
Boundaries: only processors/store.js mutates the request list; only background.js translates CDP; every processor event is advertised even with no subscriber.
Re-evaluate if: capture moves to a backend, or events must survive a worker restart.
```

`background.js` no longer captures anything itself. It translates CDP events and popup messages into two families of events on an in-process bus:

- **initiating** — `capture.started`, `capture.stopped`, `network.request`, `network.headers`, `network.response`, `network.response-headers`, `network.finished`, `network.failed`. These come from the browser or from a command.
- **processing** — `store.captured`, `store.updated`, `store.dropped`, `body.captured`, `body.skipped`, `session.saved`, `session.cleared`. These advertise what a processor did.

Every processing event fires even when nothing listens, which is the extension hook: a future badge counter or live-file writer subscribes and the emitter never learns about it. A handler that throws or rejects is recorded in `bus.failures()` and cannot break the other handlers or the emitter.

## Development and tests

Install nothing. The repository is zero-dependency.

Run syntax checks and all automated tests:

```powershell
npm run verify
```

The test suite covers:

- CDP request, response, and security-flag capture
- Session save, load, and clear
- Structured data extraction
- Field path generation
- All ten export formats
- Generated Python syntax
- Download target and file name mapping
- Event bus error isolation and late-subscriber behaviour (`tests/events.test.mjs`)
- Store eviction, header merging, body-read failures, session events

Manual acceptance cases are in:

```text
tests/MANUAL_TEST_CASES.md
```

## Privacy and limitations

- All processing happens locally in the browser extension.
- Trawl makes no outbound network requests.
- Captured requests are kept in memory until the capture is stopped. Use **Save Session** to persist them.
- Response bodies are capped at 200,000 characters.
- Restricted browser pages such as `chrome://extensions` cannot expose page data.
- Another DevTools client or extension attaching the debugger may stop the active capture.
- Browser fetch cannot manually set a `Cookie` header, so the generated JS fetch code uses `credentials: "include"` instead.

## License

MIT. See [LICENSE](LICENSE).


### Safe export

Copy, Download and Save As start in safe-template mode each time the popup
opens. The template preserves a standard HTTP method and uses an
`example.invalid` endpoint. Captured URLs, cookies, headers, bodies and
structured page data are omitted. Enable **Include captured values** in the
popup to export the original capture for local use. The popup previews the
data categories excluded from the template and flags the risk of raw export.

Saved sessions can be removed with **Clear saved**. Sessions older than
24 hours are discarded on restore.
