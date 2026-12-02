import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { validate } from './server/tritonai.mjs';
const contract = JSON.parse(await readFile(new URL('./app/ai-contract.json', import.meta.url), 'utf8'));

const PORT = Number(process.env.PORT || 8765);
const MODEL = process.env.TRITONAI_MODEL || 'api-glm-5.3-flash';
const API_URL = process.env.TRITONAI_BASE_URL || 'https://tritonai-api.ucsd.edu/v1';
const API_KEY = process.env.TRITONAI_API_KEY;
const RATE_LIMIT = Number(process.env.RATE_LIMIT || 20);
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 900000);
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || '');
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || 'https://vcot-events.github.io/dfp-chatbot';

if (!API_KEY) {
  console.error('Set TRITONAI_API_KEY before starting the server.');
  process.exit(1);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const SYSTEM_PROMPT = contract.prompt;

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

function applyCors(request, response) {
  if (request.headers.origin === ALLOWED_ORIGIN) {
    response.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    response.setHeader('Vary', 'Origin');
  }
}

const rateLimitBuckets = new Map();

function getClientIp(request) {
  if (TRUST_PROXY) {
    const forwarded = request.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
  }
  return request.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(ip) {
  const now = Date.now();
  const bucket = rateLimitBuckets.get(ip);
  if (!bucket || bucket.resetAt <= now) {
    rateLimitBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  bucket.count += 1;
  if (bucket.count <= RATE_LIMIT) {
    return { allowed: true, retryAfterSeconds: 0 };
  }
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  };
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, bucket] of rateLimitBuckets) {
    if (bucket.resetAt <= now) rateLimitBuckets.delete(ip);
  }
}, 60000);

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  return history.slice(-8)
    .filter(item => item && typeof item === 'object')
    .map(item => ({
      role: item.role === 'user' ? 'user' : 'assistant',
      content: String(item.content || '').slice(0, 4000),
    }));
}

async function chatCompletion(payload) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const upstream = await fetch(`${API_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.2,
        max_tokens: 1200,
        messages: payload.messages,
      }),
      signal: controller.signal,
    });
    if (!upstream.ok) {
      const detail = await upstream.text();
      throw new Error(`Gateway returned ${upstream.status}`);
    }
    const result = await upstream.json();
    const reply = result.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply.trim()) {
      throw new Error('The Gateway returned an empty response.');
    }
    return validate(JSON.parse(reply));
  } finally {
    clearTimeout(timeout);
  }
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === 'OPTIONS' && request.url === '/api/chat') {
      applyCors(request, response);
      if (response.getHeader('Access-Control-Allow-Origin')) {
        response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        response.setHeader('Access-Control-Max-Age', '86400');
        return response.writeHead(204).end();
      }
      return json(response, 403, { error: 'Origin not allowed.' });
    }
    if (request.method === 'POST' && request.url === '/api/chat') {
      applyCors(request, response);
      const clientIp = getClientIp(request);
      const limit = checkRateLimit(clientIp);
      if (!limit.allowed) {
        response.setHeader('Retry-After', String(limit.retryAfterSeconds));
        return json(response, 429, {
          error: `Too many requests. Please try again in ${limit.retryAfterSeconds} seconds.`,
        });
      }

      const rawBody = await new Promise((resolve, reject) => {
        let body = '';
        request.on('data', chunk => {
          body += chunk;
          if (body.length > 50000) {
            reject(new Error('Request too large'));
            request.destroy();
          }
        });
        request.on('end', () => resolve(body));
        request.on('error', reject);
      });

      const input = JSON.parse(rawBody || '{}');
      if (!input || typeof input !== 'object' || typeof input.message !== 'string') return json(response, 400, {error:'A message is required.'});
      const message = input.message.trim();
      if (!message) return json(response, 400, { error: 'A message is required.' });
      if (message.length > 2000) return json(response, 413, { error: 'Message is too long.' });

      const context = input.context || {};
      const activeProgram = ['staff','faculty','student'].includes(context.program) ? context.program : null;
      const pendingIntent = ['requirements','applications','benefits','commitment','overview'].includes(context.pendingIntent) ? context.pendingIntent : null;
      const messages = [
        {role:'system',content:SYSTEM_PROMPT},
        {role:'user',content:JSON.stringify({message,context:{program:activeProgram,pendingIntent}})},
      ];

      try {
        const reply = await chatCompletion({ messages });
        return json(response, 200, { ...reply, engine: 'tritonai', model: MODEL });
      } catch (error) {
        console.error('AI Gateway request failed');
        return json(response, 502, { error: 'The AI Gateway could not complete this request.' });
      }
    }

    if (request.method === 'GET' && request.url === '/api/health') return json(response,200,{ok:true});
    if (request.method !== 'GET' || !['/','/index.html'].includes(request.url)) return json(response,404,{error:'Not found.'});
    const file = await readFile(new URL('./index.html',import.meta.url));
    response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    response.end(file);
  } catch (error) {
    const status = error.message === 'Request too large' ? 413 : 400;
    json(response, status, { error: 'Invalid request.' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Dialogue for Peace AI chatbot running at http://localhost:${PORT}`);
  console.log(`Model: ${MODEL}`);
  console.log(`AI request limit: ${RATE_LIMIT} per ${Math.round(RATE_LIMIT_WINDOW_MS / 60000)} minutes per IP`);
});
