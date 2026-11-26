# Trawl v0.2 Manual Test Cases

All UI strings are English. Run these in Edge/Chrome after `edge://extensions` → **Load unpacked** → select the project root.

| ID | Case | Steps | Expected result |
| --- | --- | --- | --- |
| TC-01 | Load extension | Load unpacked, check extension card, open popup | No load errors; popup is 360px wide; header reads `TRAWL` and `COOKIE · HEADER · DATA`; no version label, shadows or emoji |
| TC-02 | Theme | Toggle OS light/dark mode and reopen popup | Colors follow `prefers-color-scheme`; dividers remain 1px; primary button inverts correctly |
| TC-03 | Cookie capture | Log in to a site, click `CAPTURE` | `cookieCount` shows `N items`; hovering shows captured domains; HttpOnly/Secure cookies are included |
| TC-04 | Cookie export | Set format to `cookies.txt`, click `Copy` on COOKIES row | Clipboard starts with `# Netscape HTTP Cookie File`; HttpOnly rows use `#HttpOnly_` prefix |
| TC-05 | Request capture | With capture active, trigger a login-protected XHR/fetch, reopen popup | Request dot turns green; `requestInfo` shows `METHOD /path`; clicking the REQUEST row lists the request with status and `SIGNED` when auth headers exist |
| TC-06 | Request selection | Open request list, pick an older request, click `Copy` | `Request selected` appears; exported content matches the selected request, not merely the newest one |
| TC-07 | Response capture | Capture an API returning JSON, choose `Raw JSON`, click REQUEST `Copy` | JSON contains `request.headers`, `request.postData`, `responseHeaders`, and `responseBody`; nothing is uploaded |
| TC-08 | Structured data | Open a page with JSON-LD, Next.js/Nuxt data, tables and card lists; click `CAPTURE` | `dataInfo` shows source count and path count; `Copy Data` emits all detected sources and field paths |
| TC-09 | cURL export | Capture POST with headers/body, choose `cURL`, copy | Code starts with `curl -X POST`, preserves captured headers and `--data-raw`, and is shell-quoted |
| TC-10 | Python/JS frameworks | Repeat for requests, httpx, Playwright, Scrapy, JS fetch | Each output is syntactically valid for its language; requests/httpx include cookies and headers; httpx reads proxy env; Playwright uses `storage_state`; fetch omits the forbidden `Cookie` header |
| TC-11 | Session persistence | Click `Save Session`, close popup, reopen, click `Restore` | Cookies, selected request, structured data and paths are restored from `chrome.storage.local` |
| TC-12 | Restricted pages | Open `chrome://extensions` or a Web Store page and click `CAPTURE` | Counters show `blocked`/`unavailable`; popup does not crash and no debugger error is thrown |
| TC-13 | Debugger conflict | While capturing, open DevTools or let another extension attach the debugger | Capture stops gracefully; button returns to `CAPTURE`; already captured requests remain copyable |
| TC-14 | Local-only check | Open extension service worker DevTools → Network while exporting | No external network request originates from the extension |
| TC-15 | Format memory | Select `pandas`, close and reopen popup | Selected format remains `pandas` |
| TC-16 | Default download | Choose `Python requests`, click `Download` | File `trawl-requests.py` appears in the browser default download folder; status shows `Download started: trawl-requests.py`; file content matches the selected request export |
| TC-17 | Choose location | Choose `cURL`, click `Save As...` | OS save dialog opens; choosing a path writes `trawl-curl.sh` there; cancelling creates no file |
| TC-18 | Download other targets | Choose `cookies.txt` then `Raw JSON`, click `Download` for each | Files are named `trawl-cookies_txt.txt` and `trawl-json.json`; cookies file uses Netscape format and JSON file contains cookies, request and data |
