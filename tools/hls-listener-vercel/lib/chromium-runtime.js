import { existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';

process.env.AWS_LAMBDA_JS_RUNTIME ??= 'nodejs20.x';

const require = createRequire(import.meta.url);
const chromium = require('@sparticuz/chromium-min');

const SHARED_LIBRARY_PATHS = ['/tmp/al2023/lib/libnss3.so', '/tmp/al2/lib/libnss3.so'];

let chromiumPathPromise = null;

export const chromiumArgs = chromium.args;

async function resolveChromiumExecutablePath(packUrl) {
  const hasSharedLibraries = SHARED_LIBRARY_PATHS.some((filePath) => existsSync(filePath));

  if (!hasSharedLibraries && existsSync('/tmp/chromium')) {
    rmSync('/tmp/chromium', { force: true });
  }

  return chromium.executablePath(packUrl);
}

export async function patchBrowserEnvironment(page) {
  await page.addInitScript(() => {
    try {
      if (!window.chrome) {
        Object.defineProperty(window, 'chrome', {
          value: { loadTimes: () => {}, csi: () => {}, app: {} },
          configurable: true,
        });
      }
    } catch {}
    try {
      const plugins = [
        { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
        { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai', description: 'Portable Document Format' },
        { name: 'Native Client', filename: 'internal-nacl-plugin', description: 'Native Client Executable' },
        {
          name: 'Widevine Content Decryption Module',
          filename: 'widevinecdm.dll',
          description: 'Enables Widevine licenses for playback of HTML audio/video content. (version: 4.10.2891.0)',
        },
      ];
      plugins.item = (index) => plugins[index] ?? null;
      plugins.namedItem = (name) => plugins.find((plugin) => plugin.name === name) ?? null;
      plugins.refresh = () => {};
      Object.defineProperty(navigator, 'plugins', { get: () => plugins, configurable: true });

      const mimeTypes = [
        { type: 'application/pdf', suffixes: 'pdf', description: 'Portable Document Format', enabledPlugin: plugins[1] },
        {
          type: 'application/x-google-chrome-pdf',
          suffixes: 'pdf',
          description: 'Portable Document Format',
          enabledPlugin: plugins[1],
        },
      ];
      mimeTypes.item = (index) => mimeTypes[index] ?? null;
      mimeTypes.namedItem = (type) => mimeTypes.find((mime) => mime.type === type) ?? null;
      Object.defineProperty(navigator, 'mimeTypes', { get: () => mimeTypes, configurable: true });
    } catch {}
    try {
      Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8, configurable: true });
    } catch {}
    try {
      if (typeof SharedArrayBuffer !== 'undefined') {
        Object.defineProperty(window, 'SharedArrayBuffer', { value: undefined, configurable: true });
      }
    } catch {}
    try {
      const original = WebGLRenderingContext.prototype.getParameter;
      WebGLRenderingContext.prototype.getParameter = function getParameter(parameter) {
        if (parameter === 37445) return 'Google Inc. (Intel)';
        if (parameter === 37446) {
          return 'ANGLE (Intel, Intel(R) UHD Graphics (0x00009BC4) Direct3D11 vs_5_0 ps_5_0, D3D11)';
        }
        return original.call(this, parameter);
      };
    } catch {}
  });
}

export function getChromiumExecutablePath(packUrl) {
  if (!chromiumPathPromise) {
    chromiumPathPromise = resolveChromiumExecutablePath(packUrl).catch((error) => {
      chromiumPathPromise = null;
      throw error;
    });
  }

  return chromiumPathPromise;
}
