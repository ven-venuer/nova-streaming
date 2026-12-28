import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3456);
const INDEX_PATH = path.join(__dirname, 'public', 'index.html');

// Auto-detect local Chrome/Edge on Windows if CHROME_EXECUTABLE_PATH is not set
if (!process.env.CHROME_EXECUTABLE_PATH && process.platform === 'win32') {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      process.env.CHROME_EXECUTABLE_PATH = candidate;
      break;
    } catch {
      // Try next
    }
  }
}

function createVercelRes(nodeRes) {
  let statusCode = 200;
  return {
    setHeader(name, value) {
      nodeRes.setHeader(name, value);
    },
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      nodeRes.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
      nodeRes.end(JSON.stringify(payload));
    },
  };
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (parsedUrl.pathname === '/' || parsedUrl.pathname === '/index.html') {
    const html = await fs.readFile(INDEX_PATH, 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  if (parsedUrl.pathname === '/api/hls') {
    try {
      const { default: handler } = await import('./api/hls.js');
      const query = Object.fromEntries(parsedUrl.searchParams.entries());
      await handler({ method: req.method, query }, createVercelRes(res));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          error: 'Local API handler error. Run "npm install" in tools/hls-listener-vercel first.',
          details: err instanceof Error ? err.message : String(err),
        }),
      );
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`HLS Manifest Inspector UI running at http://localhost:${PORT}`);
});
