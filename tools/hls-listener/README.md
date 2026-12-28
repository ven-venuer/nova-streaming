# HLS Listener CLI

A standalone Node.js + Playwright (Chromium) CLI tool for passively observing and logging HLS (`.m3u8` / `mpegurl`) manifest network request URLs from any web page passed at runtime.

## Features

- Launches Chromium in **headed** mode by default (`--headless` optional).
- Passively listens to outgoing requests and response metadata to detect:
  - URLs containing `.m3u8` or `.m3u`
  - `xhr`/`fetch`/`media` requests with `mpegurl` in `Accept` or manifest path patterns (`/m/`, `manifest`, `master`, `playlist`)
  - Responses with `application/vnd.apple.mpegurl` or `application/x-mpegurl`
  - Extensionless manifests served as `text/plain` or `application/octet-stream` whose body starts with `#EXTM3U`
- Filters out static media/ad assets (`.mp4`, `.m4s`, `.ts`, `.webm`, images, fonts, etc.) unless they explicitly match `.m3u8`/`.m3u`.
- Optionally clicks a configured CSS selector (`--click "<selector>"`) or auto-clicks the largest visible `<video>` element after DOM load to initialize MSE/HLS players.
- Never reads, logs, or exports cookies, auth headers, or local storage, and never downloads media segments.

## Installation

```bash
cd tools/hls-listener
npm install
npx playwright install chromium
```

## Usage

```bash
node hls-listener.js <url> [options]
```

### Options

| Flag | Description |
| --- | --- |
| `--headless` | Run Chromium in headless mode (default: headed) |
| `--click <selector>` | Click a specific CSS selector after DOM load (e.g., `--click "video"`) |
| `--no-auto-click` | Disable automatic clicking of the largest `<video>` element |
| `--exit-on-found` | Close the browser and exit cleanly immediately after logging the first manifest (`exit 2` if the timeout expires first) |
| `--all` | Keep logging all unique matching manifest URLs |
| `--timeout <ms>` | Navigation timeout in milliseconds; with `--exit-on-found`, also the post-load search window before exiting with `exit 2` (default: `30000`) |
| `-h, --help` | Show usage help |

### Examples

```bash
# Open in headed Chromium and auto-click the largest <video> element
node hls-listener.js https://example.com/player

# Click a specific selector and exit immediately after the first manifest is captured
node hls-listener.js https://example.com/player --click ".player-video" --exit-on-found

# Run headless and capture the first manifest
node hls-listener.js https://example.com/player --headless --exit-on-found
```

### Output Format

```text
Manifest URL: <url>
Timestamp: <ISO time>
```
