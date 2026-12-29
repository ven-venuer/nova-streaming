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

export function getChromiumExecutablePath(packUrl) {
  if (!chromiumPathPromise) {
    chromiumPathPromise = resolveChromiumExecutablePath(packUrl).catch((error) => {
      chromiumPathPromise = null;
      throw error;
    });
  }

  return chromiumPathPromise;
}
