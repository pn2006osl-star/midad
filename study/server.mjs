import { createServer } from "node:http";
import worker from "./ai-worker.js";

const MAX_BODY_BYTES = 800_000;
const PORT = Number(process.env.PORT || 10000);
const env = process.env;

function sendPlain(res, status, body, contentType = "text/plain; charset=utf-8") {
  const bytes = Buffer.from(body);
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": String(bytes.length),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(bytes);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body too large");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://localhost");

    if (req.method === "GET" && url.pathname === "/healthz") {
      return sendPlain(res, 200, JSON.stringify({ status: "ok", service: "mushaghibi-ai" }), "application/json; charset=utf-8");
    }

    if (req.method === "GET" && url.pathname === "/readyz") {
      const missing = ["APP_ACCESS_TOKEN", "AI_API_KEY", "AI_MODEL", "ALLOWED_ORIGIN"].filter((key) => !env[key]);
      const status = missing.length ? 503 : 200;
      return sendPlain(res, status, JSON.stringify({
        status: missing.length ? "needs_configuration" : "ready",
        missing
      }), "application/json; charset=utf-8");
    }

    const body = ["GET", "HEAD"].includes(req.method || "GET") ? undefined : await readBody(req);
    const headers = new Headers();
    for (const name of ["content-type", "authorization", "origin", "content-length"]) {
      const value = req.headers[name];
      if (typeof value === "string") headers.set(name, value);
    }

    const request = new Request(new URL(req.url || "/", `http://${req.headers.host || "localhost"}`), {
      method: req.method || "GET",
      headers,
      body
    });

    const response = await worker.fetch(request, env);
    const responseHeaders = {};
    for (const [name, value] of response.headers.entries()) {
      if (!["content-length", "transfer-encoding", "connection"].includes(name.toLowerCase())) {
        responseHeaders[name] = value;
      }
    }
    const responseBody = Buffer.from(await response.arrayBuffer());
    responseHeaders["Content-Length"] = String(responseBody.length);
    res.writeHead(response.status, responseHeaders);
    res.end(responseBody);
  } catch (error) {
    const status = Number(error?.statusCode) || 500;
    sendPlain(res, status, status === 413 ? "Request body too large" : "Internal server error");
  }
});

server.requestTimeout = 100_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 5_000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Mushaghibi AI service listening on port ${PORT}`);
});
