# HLS Manifest Inspector (Vercel)

A standalone, generic Web UI + Vercel Serverless Function (`GET /api/hls`) that launches serverless headless Chromium (`playwright-core` + `@sparticuz/chromium-min`) and passively logs the first `.m3u8` / `mpegurl` manifest request URL and ISO timestamp for any runtime URL.

## Project Structure

- `public/index.html` — Single-page Web UI for entering a URL, optional click selector, and timeout, then viewing/copying results.
- `api/hls.js` — Vercel Node.js Serverless Function that performs passive network inspection.
- `dev-server.js` — Zero-dependency local server for testing the UI and API without the Vercel CLI.
- `vercel.json` — Function duration (`60s`) and memory (`1024 MB`) configuration.
- `package.json` — Dependencies (`playwright-core` pinned to `1.49.1` to match the Chromium 131 runtime bundled by `@sparticuz/chromium-min@131.0.1`).

## Run Locally

```bash
cd tools/hls-listener-vercel
npm install
node dev-server.js
```

On Windows, `dev-server.js` auto-detects an installed Chrome/Edge binary. Then open <http://localhost:3456>.

After a manifest is found, **Play in NOVA** opens the NOVA app at `http://localhost:5173/?stream=...` so the stream plays through NOVA Native / `NovaPlayer` and `/api/hls-proxy`. Override the app URL with `?app=https://your-nova-app/`.

## Deploy to Vercel (Free Hobby Tier)

```bash
cd tools/hls-listener-vercel
npm install
npx vercel
```

For production:

```bash
npx vercel --prod
```

## Optional Environment Variables

- `CHROMIUM_PACK_URL` — Override the default `@sparticuz/chromium-min` release tarball URL.
- `CHROME_EXECUTABLE_PATH` — For local development with `vercel dev`, point this to your local Chrome/Chromium binary path.

## API Usage

```text
GET /api/hls?url=<encoded_url>&click=<optional_selector>&autoClick=true&timeout=20000
```

Response (`200 OK`):

```json
{
  "manifestUrl": "https://cdn.example.com/path/master.m3u8",
  "timestamp": "2026-12-28T14:15:00.000Z"
}
```
