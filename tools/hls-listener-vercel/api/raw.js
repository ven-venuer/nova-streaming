const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.85 Safari/537.36';
const EMBED = 'https://cinesrc.st/embed/movie/550?color=%23e50914&autoplay=true&muted=true';

async function timedFetch(label, url, options, cookieJar) {
  const started = Date.now();
  try {
    const headers = {
      'user-agent': UA,
      accept: '*/*',
      referer: EMBED,
      origin: 'https://cinesrc.st',
      ...(cookieJar ? { cookie: cookieJar } : {}),
      ...(options.headers || {}),
    };
    const response = await fetch(url, { ...options, headers, signal: AbortSignal.timeout(25000) });
    const text = await response.text();
    const setCookie = response.headers.getSetCookie?.() || [];
    return {
      label,
      ms: Date.now() - started,
      status: response.status,
      length: text.length,
      setCookieNames: setCookie.map((c) => c.split('=')[0]),
      bodyStart: text.slice(0, 160).replace(/\s+/g, ' '),
    };
  } catch (err) {
    return { label, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) };
  }
}

export default async function handler(req, res) {
  const steps = [];
  let cookieJar = '';

  const absorb = async (label, url, options) => {
    const started = Date.now();
    try {
      const headers = {
        'user-agent': UA,
        accept: '*/*',
        referer: EMBED,
        origin: 'https://cinesrc.st',
        ...(cookieJar ? { cookie: cookieJar } : {}),
        ...(options.headers || {}),
      };
      const response = await fetch(url, { ...options, headers, signal: AbortSignal.timeout(25000) });
      const text = await response.text();
      const setCookie = response.headers.getSetCookie?.() || [];
      const pairs = setCookie.map((c) => c.split(';')[0].trim()).filter(Boolean);
      if (pairs.length) cookieJar = [cookieJar, ...pairs].filter(Boolean).join('; ');
      steps.push({
        label,
        ms: Date.now() - started,
        status: response.status,
        length: text.length,
        setCookieNames: setCookie.map((c) => c.split('=')[0]),
        bodyStart: text.slice(0, 120).replace(/\s+/g, ' '),
      });
    } catch (err) {
      steps.push({ label, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) });
    }
  };

  await absorb('embed', EMBED, { method: 'GET', headers: { accept: 'text/html,*/*' } });
  await absorb('bootstrap', 'https://cinesrc.st/api/c/bootstrap', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  await absorb('issue', 'https://cinesrc.st/api/c/issue', { method: 'GET' });
  await absorb('pk', 'https://cinesrc.st/api/c/pk', { method: 'GET' });
  await absorb('stage2', 'https://cinesrc.st/api/c/stage2/issue', { method: 'GET' });

  return res.json({ steps, cookieHeaderLength: cookieJar.length });
}
