'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workerPath = path.resolve(__dirname, '..', 'study', 'ai-worker.js');
const source = fs.readFileSync(workerPath, 'utf8').replace(/\bexport default\s*\{/, 'return {');

const upstreamCalls = [];
async function fakeFetch(url, options) {
  const body = JSON.parse(options.body);
  upstreamCalls.push({ url, headers: options.headers, body });
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ speech: 'تم تحليل السبورة', elements: [] }) } }]
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

const worker = new Function('fetch', 'Response', source)(fakeFetch, Response);
const env = {
  APP_ACCESS_TOKEN: 'test-access-token',
  AI_API_KEY: 'provider-secret-must-stay-server-side',
  AI_MODEL: 'vision-capable-test-model',
  ALLOWED_ORIGIN: 'https://student.example'
};

function makeRequest({ method = 'POST', body = {}, token = 'test-access-token', origin = 'https://student.example', contentLength } = {}) {
  const raw = JSON.stringify(body);
  const headers = {
    Origin: origin,
    Authorization: token ? 'Bearer ' + token : '',
    'Content-Length': String(contentLength === undefined ? raw.length : contentLength)
  };
  return {
    method,
    headers: { get: name => headers[name] || headers[name.toLowerCase()] || '' },
    text: async () => raw
  };
}

(async () => {
  const preflight = await worker.fetch(makeRequest({ method: 'OPTIONS' }), env);
  assert.equal(preflight.status, 204, 'CORS preflight should be accepted for the configured origin');

  const invalidJsonRoot = await worker.fetch(makeRequest({ body: null }), env);
  assert.equal(invalidJsonRoot.status, 400, 'JSON null must be rejected as a malformed request object');
  const invalidJsonArray = await worker.fetch(makeRequest({ body: ['hello'] }), env);
  assert.equal(invalidJsonArray.status, 400, 'JSON arrays must be rejected as malformed request objects');

  const unauthorized = await worker.fetch(makeRequest({ token: 'wrong-token', body: { message: 'hello' } }), env);
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json()).error, 'رمز الوصول غير صحيح.');

  const wrongOrigin = await worker.fetch(makeRequest({ origin: 'https://not-allowed.example', body: { message: 'hello' } }), env);
  assert.equal(wrongOrigin.status, 403, 'unconfigured origins must be rejected');

  const missingOriginConfig = await worker.fetch(makeRequest(), {
    APP_ACCESS_TOKEN: env.APP_ACCESS_TOKEN,
    AI_API_KEY: env.AI_API_KEY,
    AI_MODEL: env.AI_MODEL
  });
  assert.equal(missingOriginConfig.status, 403, 'the worker must fail closed until ALLOWED_ORIGIN is configured');

  const oversized = await worker.fetch(makeRequest({ body: { message: 'hello' }, contentLength: 900001 }), env);
  assert.equal(oversized.status, 413, 'oversized requests must be rejected before provider forwarding');

  const vision = await worker.fetch(makeRequest({
    body: {
      mode: 'whiteboard',
      message: 'اقرأ خطوات الحل وراجعها.',
      images: ['data:image/jpeg;base64,AAAA', 'data:image/png;base64,BBBB'],
      context: 'نص دراسي تجريبي'
    }
  }), env);
  assert.equal(vision.status, 200);
  const visionBody = await vision.json();
  assert.match(visionBody.reply, /تم تحليل السبورة/);
  assert.equal(upstreamCalls.length, 1, 'only the authorized vision request should reach the provider');
  assert.match(upstreamCalls[0].url, /chat\/completions$/);
  assert.equal(upstreamCalls[0].headers.Authorization, 'Bearer provider-secret-must-stay-server-side');
  const sentMessage = upstreamCalls[0].body.messages.at(-1);
  assert.ok(Array.isArray(sentMessage.content), 'vision requests should use multimodal message content');
  assert.equal(sentMessage.content.filter(part => part.type === 'image_url').length, 2, 'all attached board images must reach the vision model');
  assert.ok(!JSON.stringify(upstreamCalls[0].body).includes('provider-secret-must-stay-server-side'), 'provider API key must not appear in request body');

  console.log('PASS: AI worker rejects invalid tokens, origins and oversized requests');
  console.log('PASS: AI worker forwards whiteboard images to vision models without exposing provider key');
  const cloudflareCalls = [];
  const cloudflareEnv = {
    ALLOWED_ORIGIN: 'https://student.example',
    AI: {
      run: async (model, input) => {
        cloudflareCalls.push({ model, input });
        return { response: JSON.stringify({ speech: 'شرح مجاني من Cloudflare', steps: [] }) };
      }
    }
  };
  const cloudflareVision = await worker.fetch(makeRequest({
    token: '',
    body: {
      mode: 'whiteboard',
      message: 'اشرح ما كتبته.',
      images: ['data:image/jpeg;base64,AAAA', 'data:image/png;base64,BBBB']
    }
  }), cloudflareEnv);
  assert.equal(cloudflareVision.status, 200, 'Cloudflare Workers AI should work without a paid provider API key or app token');
  assert.match((await cloudflareVision.json()).reply, /شرح مجاني من Cloudflare/);
  assert.equal(cloudflareCalls.length, 1);
  assert.equal(cloudflareCalls[0].model, '@cf/google/gemma-4-26b-a4b-it');
  const cfMessage = cloudflareCalls[0].input.messages.at(-1);
  assert.ok(Array.isArray(cfMessage.content));
  assert.equal(cfMessage.content.filter(part => part.type === 'image_url').length, 2, 'Cloudflare AI receives the board and attached images together');
  console.log('PASS: Cloudflare Workers AI handles text and multiple whiteboard images without an OpenAI API key');

  console.log('ALL MUSHAGHIBI AI WORKER QA TESTS PASSED');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});