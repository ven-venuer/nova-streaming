#!/usr/bin/env node

import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const EXCLUDED_EXTENSIONS = new Set([
  '.mp4', '.m4s', '.m4v', '.m4a', '.webm', '.mov', '.avi', '.mkv',
  '.ts', '.aac', '.mp3', '.ogg', '.wav', '.vtt', '.srt',
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.ico',
  '.woff', '.woff2', '.ttf', '.otf',
  '.css', '.js', '.mjs', '.map', '.json', '.html', '.htm',
]);

const MANIFEST_PATH_PATTERN = /(?:^|\/)(?:m|manifest|master|playlist)(?:\/|\.|$)|(?:manifest|master|playlist)/i;
const SNIFFABLE_CONTENT_TYPES = ['text/plain', 'application/octet-stream', 'binary/octet-stream'];

let shuttingDown = false;

function isManifestUrl(urlString) {
  const lower = urlString.toLowerCase();
  return lower.includes('.m3u8') || /\.m3u(?:[?#&/]|$)/.test(lower);
}

function printUsage() {
  console.error(`Usage: node hls-listener.js <url> [options]

Options:
  --headless            Run Chromium in headless mode (default: headed)
  --click <selector>    CSS selector to click after page load to trigger playback
  --no-auto-click       Disable automatic clicking of the largest <video> element
  --exit-on-found       Close the browser and exit once the first manifest is logged
  --all                 Continue logging all unique matching manifest URLs
  --timeout <ms>        Navigation timeout in ms (also post-load search window with --exit-on-found; default: 30000)
  -h, --help            Show this help message

Examples:
  node hls-listener.js https://example.com/player
  node hls-listener.js https://example.com/player --click "video" --exit-on-found
  node hls-listener.js https://example.com/player --headless --exit-on-found
`);
}

function parseCliArgs() {
  const { values, positionals } = parseArgs({
    options: {
      headless: { type: 'boolean', default: false },
      click: { type: 'string' },
      'no-auto-click': { type: 'boolean', default: false },
      'exit-on-found': { type: 'boolean', default: false },
      all: { type: 'boolean', default: false },
      timeout: { type: 'string', default: '30000' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  });

  if (values.help || positionals.length === 0) {
    printUsage();
    process.exit(values.help ? 0 : 1);
  }

  let targetUrl;
  try {
    const parsed = new URL(positionals[0]);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('URL must use http:// or https://');
    }
    targetUrl = parsed.toString();
  } catch (err) {
    console.error(`Error: Invalid URL "${positionals[0]}": ${err.message}`);
    process.exit(1);
  }

  const timeout = Number.parseInt(values.timeout, 10);
  if (!Number.isFinite(timeout) || timeout <= 0) {
    console.error(`Error: Invalid --timeout value "${values.timeout}"`);
    process.exit(1);
  }

  return {
    url: targetUrl,
    headless: values.headless,
    clickSelector: values.click ?? null,
    autoClick: !values['no-auto-click'],
    exitOnFound: values['exit-on-found'],
    logAll: values.all,
    timeout,
  };
}

function isExcludedStaticAsset(urlString) {
  if (isManifestUrl(urlString)) {
    return false;
  }

  try {
    const { pathname } = new URL(urlString);
    const lowerPath = pathname.toLowerCase();
    const lastDot = lowerPath.lastIndexOf('.');
    if (lastDot === -1) return false;
    const ext = lowerPath.slice(lastDot);
    return EXCLUDED_EXTENSIONS.has(ext);
  } catch {
    return false;
  }
}

function matchesManifestRequest(request) {
  const url = request.url();
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    return false;
  }

  if (isManifestUrl(url)) {
    return true;
  }

  if (isExcludedStaticAsset(url)) {
    return false;
  }

  const resourceType = request.resourceType();
  const isMediaNetworkType =
    resourceType === 'xhr' || resourceType === 'fetch' || resourceType === 'media';

  if (!isMediaNetworkType) {
    return false;
  }

  // Only inspect the Accept header; never read or log cookies or auth headers.
  const accept = (request.headers()['accept'] || '').toLowerCase();
  if (accept.includes('mpegurl')) {
    return true;
  }

  try {
    const { pathname } = new URL(url);
    if (MANIFEST_PATH_PATTERN.test(pathname)) {
      return true;
    }
  } catch {
    // Ignore malformed URLs
  }

  return false;
}

function matchesManifestResponse(response) {
  const url = response.url();
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    return false;
  }

  if (isExcludedStaticAsset(url)) {
    return false;
  }

  // Only inspect Content-Type; never log cookies or auth headers.
  const contentType = (response.headers()['content-type'] || '').toLowerCase();
  return (
    contentType.includes('application/vnd.apple.mpegurl') ||
    contentType.includes('application/x-mpegurl') ||
    contentType.includes('mpegurl')
  );
}

function shouldSniffResponseBody(response) {
  if (response.status() < 200 || response.status() >= 300) return false;

  const url = response.url();
  if (!url.startsWith('http://') && !url.startsWith('https://')) return false;
  if (isExcludedStaticAsset(url)) return false;

  const resourceType = response.request().resourceType();
  if (resourceType !== 'xhr' && resourceType !== 'fetch' && resourceType !== 'media') {
    return false;
  }

  const contentType = (response.headers()['content-type'] || '').toLowerCase();
  if (!contentType) return true;
  return SNIFFABLE_CONTENT_TYPES.some((allowed) => contentType.startsWith(allowed));
}

async function responseLooksLikeManifest(response) {
  if (!shouldSniffResponseBody(response)) return false;

  const contentLength = Number(response.headers()['content-length'] || 0);
  if (Number.isFinite(contentLength) && contentLength > 512 * 1024) return false;

  try {
    const text = await response.text();
    return text.trimStart().startsWith('#EXTM3U');
  } catch {
    return false;
  }
}

async function clickSelectorAcrossFrames(page, selector, waitMs = 8000, shouldStop = () => false) {
  const deadline = Date.now() + waitMs;

  while (Date.now() < deadline && !shouldStop()) {
    for (const frame of page.frames()) {
      if (shouldStop()) return false;
      try {
        const locator = frame.locator(selector).first();
        if ((await locator.count()) > 0 && (await locator.isVisible())) {
          await locator.click({ timeout: 3000 });
          console.error(`[hls-listener] Clicked selector: ${selector}`);
          return true;
        }
      } catch {
        // Frame may have navigated or detached; try next frame
      }
    }
    try {
      await page.waitForTimeout(400);
    } catch {
      return false;
    }
  }

  if (!shouldStop()) {
    console.error(`[hls-listener] Selector "${selector}" not found or not visible within ${waitMs}ms.`);
  }
  return false;
}

async function clickLargestVideoElement(page, waitMs = 6000, shouldStop = () => false) {
  const deadline = Date.now() + waitMs;

  while (Date.now() < deadline && !shouldStop()) {
    let best = null;

    for (const frame of page.frames()) {
      if (shouldStop()) return false;
      try {
        const videos = frame.locator('video');
        const count = await videos.count();
        for (let i = 0; i < count; i += 1) {
          const box = await videos.nth(i).boundingBox();
          if (box && box.width > 0 && box.height > 0) {
            const area = box.width * box.height;
            if (!best || area > best.area) {
              best = { area, box, locator: videos.nth(i) };
            }
          }
        }
      } catch {
        // Ignore detached or cross-origin frames that fail inspection
      }
    }

    if (best) {
      if (shouldStop()) return false;
      try {
        await page.mouse.click(
          best.box.x + best.box.width / 2,
          best.box.y + best.box.height / 2,
        );
        console.error(
          `[hls-listener] Auto-clicked largest <video> (${Math.round(best.box.width)}x${Math.round(best.box.height)})`,
        );
        return true;
      } catch {
        try {
          await best.locator.click({ force: true, timeout: 3000 });
          return true;
        } catch {
          // Retry until deadline
        }
      }
    }

    try {
      await page.waitForTimeout(500);
    } catch {
      return false;
    }
  }

  return false;
}

async function main() {
  const config = parseCliArgs();

  const browser = await chromium.launch({
    headless: config.headless,
  });

  const context = await browser.newContext();
  const page = await context.newPage();

  const requestTimestamps = new WeakMap();
  const seenUrls = new Set();
  let foundFirst = false;
  let closing = false;
  let searchTimer = null;

  async function shutdown(exitCode = 0) {
    if (closing) return;
    closing = true;
    shuttingDown = true;
    if (searchTimer) clearTimeout(searchTimer);
    try {
      await browser.close();
    } catch {
      // Browser may already be closed
    }
    process.exit(exitCode);
  }

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  browser.on('disconnected', () => {
    if (!closing) {
      closing = true;
      shuttingDown = true;
      process.exit(0);
    }
  });

  function reportManifest(url, timestamp) {
    if (seenUrls.has(url)) return;
    if (foundFirst && !config.logAll) return;

    seenUrls.add(url);
    foundFirst = true;

    process.stdout.write(`Manifest URL: ${url}\nTimestamp: ${timestamp}\n`);

    if (config.exitOnFound) {
      void shutdown(0);
    }
  }

  page.on('request', (request) => {
    const timestamp = new Date().toISOString();
    requestTimestamps.set(request, timestamp);

    if (matchesManifestRequest(request)) {
      reportManifest(request.url(), timestamp);
    }
  });

  page.on('response', (response) => {
    if (matchesManifestResponse(response)) {
      const timestamp =
        requestTimestamps.get(response.request()) ?? new Date().toISOString();
      reportManifest(response.url(), timestamp);
      return;
    }

    if (shouldSniffResponseBody(response)) {
      void responseLooksLikeManifest(response)
        .then((isManifest) => {
          if (!isManifest) return;
          const timestamp =
            requestTimestamps.get(response.request()) ?? new Date().toISOString();
          reportManifest(response.url(), timestamp);
        })
        .catch(() => {});
    }
  });

  console.error(`[hls-listener] Opening ${config.url} (${config.headless ? 'headless' : 'headed'})...`);

  try {
    await page.goto(config.url, {
      waitUntil: 'domcontentloaded',
      timeout: config.timeout,
    });
  } catch (err) {
    if (!closing) {
      console.error(`[hls-listener] Navigation warning: ${err.message}`);
    }
  }

  if (closing) return;

  if (config.exitOnFound && !foundFirst) {
    searchTimer = setTimeout(() => {
      if (foundFirst || closing) return;
      console.error(`[hls-listener] No HLS manifest detected within ${config.timeout}ms.`);
      void shutdown(2);
    }, config.timeout);
  }

  if (!foundFirst || config.logAll) {
    if (config.clickSelector) {
      await clickSelectorAcrossFrames(page, config.clickSelector, 8000, () => closing);
    } else if (config.autoClick) {
      await clickLargestVideoElement(page, 6000, () => closing);
    }
  }

  if (closing) return;

  if (config.exitOnFound) {
    console.error('[hls-listener] Waiting for HLS manifest request (Ctrl+C to stop)...');
  } else {
    console.error('[hls-listener] Listening for HLS manifest requests. Close the browser or press Ctrl+C to exit.');
  }
}

main().catch((err) => {
  if (shuttingDown) {
    process.exit(0);
  }
  console.error(`[hls-listener] Fatal error: ${err.message}`);
  process.exit(1);
});
