import http from 'node:http';
import worker from './ai-worker.js';

const PORT = Number(process.env.PORT || 10000);
const MAX_BODY_BYTES = 850_000;

function sendJson(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': payload.length
  });
  res.end(payload);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error('Request body too large');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const server = http.createServer(async (incoming, outgoing) => {
  try {
    const host = incoming.headers.host || 'localhost';
    const protocol = incoming.headers['x-forwarded-proto'] || 'http';
    const url = new URL(incoming.url || '/', `${protocol}://${host}`);

    if (incoming.method === 'GET' && url.pathname === '/healthz') {
      return sendJson(outgoing, 200, {
        ok: true,
        service: 'mushaghibi-ai',
        configured: {
          accessToken: Boolean(process.env.APP_ACCESS_TOKEN),
          apiKey: Boolean(process.env.AI_API_KEY),
          model: Boolean(process.env.AI_MODEL),
          allowedOrigin: Boolean(process.env.ALLOWED_ORIGIN)
        }
      });
    }

    const headers = new Headers();
    for (const [key, value] of Object.entries(incoming.headers)) {
      if (value === undefined || ['host', 'connection', 'content-length', 'transfer-encoding'].includes(key.toLowerCase())) continue;
      if (Array.isArray(value)) value.forEach(item => headers.append(key, item));
      else headers.set(key, String(value));
    }

    const hasBody = !['GET', 'HEAD'].includes(incoming.method || 'GET');
    const body = hasBody ? await readBody(incoming) : undefined;
    const request = new Request(url, {
      method: incoming.method,
      headers,
      ...(body && body.length ? { body, duplex: 'half' } : {})
    });

    const response = await worker.fetch(request, process.env);
    const responseHeaders = {};
    response.headers.forEach((value, key) => { responseHeaders[key] = value; });
    const responseBody = Buffer.from(await response.arrayBuffer());
    outgoing.writeHead(response.status, responseHeaders);
    outgoing.end(responseBody);
  } catch (error) {
    if (!outgoing.headersSent) {
      sendJson(outgoing, error.statusCode || 500, {
        error: error.statusCode === 413 ? 'حجم الطلب أكبر من الحد المسموح.' : 'حدث خطأ داخلي في خدمة المعلّم.'
      });
    } else {
      outgoing.destroy();
    }
  }
});

server.requestTimeout = 100_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 5_000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Mushaghibi AI service listening on ${PORT}`);
});
