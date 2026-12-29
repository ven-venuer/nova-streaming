import { chromium as playwrightChromium } from 'playwright-core';
import { chromiumArgs, getChromiumExecutablePath, patchBrowserEnvironment } from '../lib/chromium-runtime.js';

const DEFAULT_CHROMIUM_PACK_URL =
  'https://github.com/Sparticuz/chromium/releases/download/v131.0.1/chromium-v131.0.1-pack.tar';

const EXCLUDED_EXTENSIONS = new Set([
  '.mp4', '.m4s', '.m4v', '.m4a', '.webm', '.mov', '.avi', '.mkv',
  '.ts', '.aac', '.mp3', '.ogg', '.wav', '.vtt', '.srt',
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.ico',
  '.woff', '.woff2', '.ttf', '.otf',
  '.css', '.js', '.mjs', '.map', '.json', '.html', '.htm',
]);

const MANIFEST_PATH_PATTERN =
  /(?:^|\/)(?:m|manifest|master|playlist)(?:\/|\.|$)|(?:manifest|master|playlist)/i;
const SNIFFABLE_CONTENT_TYPES = ['text/plain', 'application/octet-stream', 'binary/octet-stream'];

function withTimeout(promise, ms, fallback) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    Promise.resolve(promise)
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

function isManifestUrl(urlString) {
  const lower = urlString.toLowerCase();
  return lower.includes('.m3u8') || /\.m3u(?:[?#&/]|$)/.test(lower);
}

function isPrivateOrLocalHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // Block private IPv4 ranges (10/8, 127/8, 169.254/16, 172.16/12, 192.168/16)
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }

  // Block IPv6 link-local / unique-local
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }

  return false;
}

function validateTargetUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { error: 'Missing "url" query parameter.' };
  }

  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { error: 'URL must use http:// or https://.' };
    }
    if (isPrivateOrLocalHost(parsed.hostname)) {
      return { error: 'Local or private network URLs are not allowed.' };
    }
    return { url: parsed.toString() };
  } catch {
    return { error: 'Invalid "url" query parameter. Must be a valid http:// or https:// URL.' };
  }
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
    return EXCLUDED_EXTENSIONS.has(lowerPath.slice(lastDot));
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

  // Only inspect Accept header; never read or log cookies or auth headers.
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
  const status = response.status();
  if (status < 200 || status >= 300) return false;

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

function stripBingeapiAntiDebug(html) {
  const marker = '(function(){function Y(V,j)';
  const markerIndex = html.indexOf(marker);
  if (markerIndex === -1) return html;
  const start = html.lastIndexOf('<script>', markerIndex);
  const end = html.indexOf('</script>', markerIndex);
  if (start === -1 || end === -1) return html;
  return html.slice(0, start) + html.slice(end + '</script>'.length);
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

async function clickSelectorAcrossFrames(page, selector, waitMs = 5000, shouldStop = () => false) {
  const deadline = Date.now() + waitMs;

  while (Date.now() < deadline && !shouldStop()) {
    for (const frame of page.frames()) {
      if (shouldStop()) return false;
      try {
        const locator = frame.locator(selector).first();
        if ((await locator.count()) > 0 && (await locator.isVisible())) {
          await locator.click({ timeout: 2500 });
          return true;
        }
      } catch {
        // Try next frame
      }
    }
    try {
      await page.waitForTimeout(350);
    } catch {
      return false;
    }
  }

  return false;
}

async function clickLargestVideoElement(page, waitMs = 12000, shouldStop = () => false) {
  const deadline = Date.now() + waitMs;
  const staticVideoExt = /\.(?:mp4|webm|mov|m4v)(?:[?#]|$)/i;

  // Give SPAs a brief moment to mount the main player before scanning
  try {
    await page.waitForTimeout(1500);
  } catch {
    return false;
  }

  while (Date.now() < deadline && !shouldStop()) {
    let bestMse = null;
    let bestFallback = null;

    for (const frame of page.frames()) {
      if (shouldStop()) return false;
      try {
        const videos = frame.locator('video');
        const count = await videos.count();
        for (let i = 0; i < count; i += 1) {
          const locator = videos.nth(i);
          const box = await locator.boundingBox();
          if (box && box.width > 0 && box.height > 0) {
            const area = box.width * box.height;
            const src = await locator
              .evaluate((el) => el.currentSrc || el.getAttribute('src') || '')
              .catch(() => '');
            const isStaticPromo = staticVideoExt.test(src);
            const candidate = { area, box, locator };

            if (!isStaticPromo) {
              if (!bestMse || area > bestMse.area) {
                bestMse = candidate;
              }
            } else if (!bestFallback || area > bestFallback.area) {
              bestFallback = candidate;
            }
          }
        }
      } catch {
        // Ignore detached/inaccessible frames
      }
    }

    const best = bestMse || (Date.now() + 2500 >= deadline ? bestFallback : null);

    if (best) {
      if (shouldStop()) return false;
      try {
        await page.mouse.click(
          best.box.x + best.box.width / 2,
          best.box.y + best.box.height / 2,
        );
      } catch {
        try {
          await best.locator.click({ force: true, timeout: 2500 });
        } catch {
          // Continue to play() fallback
        }
      }

      try {
        await best.locator.evaluate((el) => {
          if (typeof el.play === 'function') {
            el.muted = true;
            return el.play().catch(() => {});
          }
        });
      } catch {
        // Ignore if cross-origin or detached
      }
      return true;
    }

    try {
      await page.waitForTimeout(500);
    } catch {
      return false;
    }
  }

  return false;
}

async function clickTurnstileCheckbox(page, waitMs = 5000, shouldStop = () => false) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline && !shouldStop()) {
    for (const frame of page.frames()) {
      if (shouldStop()) return false;
      if (!frame.url().includes('challenges.cloudflare.com')) continue;
      const selectors = ['input[type="checkbox"]', '.cb-lb', 'label', 'body'];
      for (const selector of selectors) {
        try {
          const locator = frame.locator(selector).first();
          if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) {
            await locator.click({ timeout: 1200 });
            return true;
          }
        } catch {
          // Try the next selector/frame
        }
      }
    }
    try {
      await page.waitForTimeout(700);
    } catch {
      return false;
    }
  }
  return false;
}

async function launchBrowser({ relaxIsolation = false } = {}) {
  if (process.env.CHROME_EXECUTABLE_PATH) {
    return playwrightChromium.launch({
      headless: true,
      executablePath: process.env.CHROME_EXECUTABLE_PATH,
    });
  }

  const packUrl = process.env.CHROMIUM_PACK_URL || DEFAULT_CHROMIUM_PACK_URL;
  const executablePath = await getChromiumExecutablePath(packUrl);

  // Cloudflare Turnstile needs a real cross-origin iframe process; the default
  // serverless flags (--single-process, site isolation disabled) break it.
  const args = relaxIsolation
    ? chromiumArgs
        .filter((arg) => arg !== '--single-process' && arg !== '--no-zygote' && arg !== '--disable-site-isolation-trials')
        .map((arg) =>
          arg.startsWith('--disable-features=')
            ? `--disable-features=${arg
                .slice('--disable-features='.length)
                .split(',')
                .filter((feature) => feature !== 'IsolateOrigins' && feature !== 'site-per-process')
                .join(',')}`
            : arg,
        )
    : chromiumArgs;

  const launched = await playwrightChromium.launch({
    headless: true,
    executablePath,
    args: [...args, '--disable-blink-features=AutomationControlled'],
  });
  return launched;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed. Use GET.' });
  }

  const validation = validateTargetUrl(req.query?.url);
  if (validation.error) {
    return res.status(400).json({ error: validation.error });
  }

  const targetUrl = validation.url;
  const clickSelector =
    typeof req.query?.click === 'string' && req.query.click.trim()
      ? req.query.click.trim()
      : null;
  const autoClick = req.query?.autoClick !== 'false';

  const parsedTimeout = Number.parseInt(String(req.query?.timeout ?? '20000'), 10);
  const timeoutMs = Number.isFinite(parsedTimeout)
    ? Math.min(Math.max(parsedTimeout, 5000), 45000)
    : 20000;

  const targetHostname = new URL(targetUrl).hostname;
  const useStealth =
    /(^|\.)vidnest\.fun$/i.test(targetHostname) || /(^|\.)bingeapi\.st$/i.test(targetHostname);
  const startedAt = Date.now();

  let browser;
  try {
    browser = await launchBrowser({ relaxIsolation: /(^|\.)bingeapi\.st$/i.test(targetHostname) });
    const context = await browser.newContext({
      ...(useStealth
        ? {
            userAgent:
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.85 Safari/537.36',
          }
        : {}),
      viewport: { width: 1920, height: 1080 },
      locale: 'en-US',
    });
    context.setDefaultTimeout(4000);
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    await patchBrowserEnvironment(page);

    if (useStealth) {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      });
      try {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.setUserAgentOverride', {
          userAgent:
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.85 Safari/537.36',
          acceptLanguage: 'en-US,en;q=0.9',
          platform: 'Win32',
          userAgentMetadata: {
            brands: [
              { brand: 'Google Chrome', version: '131' },
              { brand: 'Chromium', version: '131' },
              { brand: 'Not_A Brand', version: '24' },
            ],
            fullVersionList: [
              { brand: 'Google Chrome', version: '131.0.6778.85' },
              { brand: 'Chromium', version: '131.0.6778.85' },
              { brand: 'Not_A Brand', version: '24.0.0.0' },
            ],
            brand: 'Google Chrome',
            version: '131',
            fullVersion: '131.0.6778.85',
            platform: 'Windows',
            platformVersion: '10.0.0',
            architecture: 'x86',
            model: '',
            mobile: false,
          },
        });
      } catch {
        // CDP override unavailable; continue with context user agent
      }
    }

    const requestTimestamps = new WeakMap();
    let requestCount = 0;
    let clicked = false;
    let resolveManifest;
    let settled = false;

    const manifestPromise = new Promise((resolve) => {
      resolveManifest = (result) => {
        if (!settled) {
          settled = true;
          resolve(result);
        }
      };
    });

    const failedRequests = [];
    const consoleErrors = [];
    const requestUrls = [];
    const responseLog = [];
    let gotoStatus = null;

    page.on('requestfailed', (request) => {
      if (failedRequests.length < 12) {
        failedRequests.push({
          url: request.url().slice(0, 240),
          error: request.failure()?.errorText ?? 'unknown',
        });
      }
    });
    page.on('console', (message) => {
      if (message.type() === 'error' && consoleErrors.length < 8) {
        consoleErrors.push(message.text().slice(0, 240));
      }
    });
    page.on('pageerror', (error) => {
      if (consoleErrors.length < 8) {
        consoleErrors.push((error?.message ?? String(error)).slice(0, 240));
      }
    });

    page.on('request', (request) => {
      requestCount += 1;
      const timestamp = new Date().toISOString();
      requestTimestamps.set(request, timestamp);
      if (requestUrls.length < 80) {
        requestUrls.push(`${Date.now() - startedAt}ms ${request.method()} ${request.url().slice(0, 200)}`);
      }

      if (matchesManifestRequest(request)) {
        resolveManifest({ manifestUrl: request.url(), timestamp });
      }
    });

    page.on('response', (response) => {
      if (responseLog.length < 80) {
        responseLog.push(`${Date.now() - startedAt}ms ${response.status()} ${response.url().slice(0, 200)}`);
      }

      if (matchesManifestResponse(response)) {
        const timestamp =
          requestTimestamps.get(response.request()) ?? new Date().toISOString();
        resolveManifest({ manifestUrl: response.url(), timestamp });
        return;
      }

      if (shouldSniffResponseBody(response)) {
        void responseLooksLikeManifest(response)
          .then((isManifest) => {
            if (!isManifest) return;
            const timestamp =
              requestTimestamps.get(response.request()) ?? new Date().toISOString();
            resolveManifest({ manifestUrl: response.url(), timestamp });
          })
          .catch(() => {});
      }
    });

    const timeoutTimer = setTimeout(() => {
      resolveManifest(null);
    }, timeoutMs);

    const blockedHosts = [
      'a.cineflix.st',
      'a2.cineflix.st',
      'usrpubtrk.com',
      'adexchangerapid.com',
      'www.google-analytics.com',
      'www.googletagmanager.com',
      'static.cloudflareinsights.com',
      'api.theintrodb.org',
      'sub.wyzie.io',
      'sub.vdrk.site',
      'takeinternet.com',
      'doubleclick.net',
      'googlesyndication.com',
    ];
    await page.route('**/*', async (route) => {
      const request = route.request();
      let hostname = '';
      try {
        hostname = new URL(request.url()).hostname.toLowerCase();
      } catch {
        hostname = '';
      }
      // BingeAPI's embed page ships an anti-debug inline script that redirects
      // automated browsers to google.com; strip it so the player can load.
      if (hostname === 'bingeapi.st' && request.resourceType() === 'document') {
        try {
          const response = await route.fetch();
          const body = stripBingeapiAntiDebug(await response.text());
          await route.fulfill({ response, body });
        } catch {
          await route.continue().catch(() => {});
        }
        return;
      }
      const blockedHost = blockedHosts.some(
        (host) => hostname === host || hostname.endsWith(`.${host}`),
      );
      const isManifestLike = /\.m3u8($|\?|#)/i.test(request.url());
      const blockedType = !isManifestLike && ['image', 'font', 'media'].includes(request.resourceType());
      if (blockedHost || blockedType) {
        void route.abort().catch(() => {});
      } else {
        void route.continue().catch(() => {});
      }
    });

    let gotoError = null;
    try {
      const navigationResponse = await page.goto(targetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: Math.min(timeoutMs, 25000),
      });
      gotoStatus = navigationResponse?.status() ?? null;
    } catch (err) {
      gotoError = err instanceof Error ? err.message : String(err);
      // Page may still have issued manifest requests even if navigation timed out
    }

    if (!settled) {
      const clickWindow = Math.min(12000, Math.max(4000, timeoutMs - 3000));
      const triggerTask = (
        clickSelector
          ? clickSelectorAcrossFrames(page, clickSelector, clickWindow, () => settled)
          : autoClick && /(^|\.)bingeapi\.st$/i.test(targetHostname)
            ? Promise.all([
                clickTurnstileCheckbox(page, clickWindow, () => settled),
                clickLargestVideoElement(page, clickWindow, () => settled),
              ]).then(([turnstileClicked, videoClicked]) => turnstileClicked || videoClicked)
            : autoClick
              ? clickLargestVideoElement(page, clickWindow, () => settled)
              : Promise.resolve(false)
      )
        .then((didClick) => {
          clicked = didClick;
        })
        .catch(() => {});

      await Promise.race([manifestPromise, triggerTask]);
    }

    const result = await manifestPromise;
    clearTimeout(timeoutTimer);

    if (!result) {
      const pageTitle = await withTimeout(page.title(), 1500, '');
      const frameUrls = page.frames().map((frame) => frame.url()).slice(0, 12);
      const bodyText = await withTimeout(
        page.evaluate(() => (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 500)),
        1500,
        '',
      );
      const videoCounts = await Promise.all(
        page.frames().map((frame) => withTimeout(frame.locator('video').count(), 1500, 0)),
      );
      const videoCount = videoCounts.reduce((total, count) => total + count, 0);

      return res.status(404).json({
        error: 'No HLS manifest request detected before timeout.',
        timeoutMs,
        diagnostics: {
          finalUrl: page.url(),
          pageTitle,
          videoCount,
          clicked,
          requestCount,
          gotoError,
          gotoStatus,
          frameUrls,
          bodyText,
          failedRequests,
          consoleErrors,
          requestUrls,
          responseLog,
        },
      });
    }

    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({
      error: 'Failed to inspect page.',
      details: err instanceof Error ? err.message : 'Unknown error',
    });
  } finally {
    if (browser) {
      await Promise.race([
        browser.close().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
    }
  }
}
