import { chromium } from 'playwright-core';
import { chromiumArgs, getChromiumExecutablePath, patchBrowserEnvironment } from '../lib/chromium-runtime.js';

const DEFAULT_CHROMIUM_PACK_URL =
  'https://github.com/Sparticuz/chromium/releases/download/v131.0.1/chromium-v131.0.1-pack.tar';

export default async function handler(req, res) {
  let browser;
  try {
    const packUrl = process.env.CHROMIUM_PACK_URL || DEFAULT_CHROMIUM_PACK_URL;
    const executablePath = await getChromiumExecutablePath(packUrl);
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: [...chromiumArgs, '--disable-blink-features=AutomationControlled'],
    });
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      locale: 'en-US',
    });
    const page = await context.newPage();
    if (req.query?.patch === '1') {
      await patchBrowserEnvironment(page);
    }
    const env = await page.evaluate(() => {
      const out = {};
      out.userAgent = navigator.userAgent;
      out.platform = navigator.platform;
      out.vendor = navigator.vendor;
      out.language = navigator.language;
      out.languages = navigator.languages;
      out.webdriver = navigator.webdriver;
      out.hardwareConcurrency = navigator.hardwareConcurrency;
      out.deviceMemory = navigator.deviceMemory;
      out.maxTouchPoints = navigator.maxTouchPoints;
      out.pluginsLength = navigator.plugins.length;
      out.mimeTypesLength = navigator.mimeTypes.length;
      out.hasChrome = typeof window.chrome !== 'undefined';
      out.chromeKeys = typeof window.chrome === 'object' && window.chrome ? Object.keys(window.chrome) : null;
      out.hasMediaDevices = typeof navigator.mediaDevices !== 'undefined';
      out.hasNotification = typeof window.Notification !== 'undefined';
      out.hasGpu = typeof navigator.gpu !== 'undefined';
      out.connection = navigator.connection
        ? { effectiveType: navigator.connection.effectiveType, rtt: navigator.connection.rtt, downlink: navigator.connection.downlink }
        : null;
      out.screen = { width: screen.width, height: screen.height, colorDepth: screen.colorDepth, availWidth: screen.availWidth, availHeight: screen.availHeight };
      out.window = { innerWidth: window.innerWidth, innerHeight: window.innerHeight, outerWidth: window.outerWidth, outerHeight: window.outerHeight, devicePixelRatio: window.devicePixelRatio };
      out.hasFocus = document.hasFocus();
      out.visibilityState = document.visibilityState;
      try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
        if (gl) {
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          out.webgl = ext
            ? { vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL), renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) }
            : { vendor: gl.getParameter(gl.VENDOR), renderer: gl.getParameter(gl.RENDERER) };
        } else out.webgl = null;
      } catch (e) { out.webgl = 'error: ' + String(e); }
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        out.audio = AC ? { sampleRate: new AC().sampleRate, state: new AC().state } : null;
      } catch (e) { out.audio = 'error: ' + String(e); }
      out.hasWorker = typeof Worker !== 'undefined';
      out.hasWasm = typeof WebAssembly !== 'undefined';
      out.hasCrypto = typeof crypto !== 'undefined' && !!crypto.subtle;
      out.hasSharedArrayBuffer = typeof SharedArrayBuffer !== 'undefined';
      out.crossOriginIsolated = window.crossOriginIsolated;
      out.permissionsState = null;
      out.userAgentData = navigator.userAgentData
        ? { brands: navigator.userAgentData.brands, mobile: navigator.userAgentData.mobile, platform: navigator.userAgentData.platform }
        : null;
      return out;
    });
    return res.json({ env, args: chromiumArgs });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  } finally {
    if (browser) {
      await Promise.race([
        browser.close().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
    }
  }
}
