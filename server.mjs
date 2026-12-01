import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const PORT = Number(process.env.PORT || 8765);
const MODEL = process.env.TRITONAI_MODEL || 'api-glm-5.3-flash';
const API_URL = process.env.TRITONAI_BASE_URL || 'https://tritonai-api.ucsd.edu/v1';
const API_KEY = process.env.TRITONAI_API_KEY;
const RATE_LIMIT = Number(process.env.RATE_LIMIT || 20);
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 900000);
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || '');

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

const SYSTEM_PROMPT = [
  'You are the Dialogue for Peace information assistant for UC San Diego.',
  'Use only the program facts supplied in the current request.',
  'Be concise, courteous, and factual.',
  'Never decide whether a person is eligible, qualified, welcome, admitted, or excluded.',
  'Always point users to the published requirements instead of judging their circumstances.',
  'Never provide or repeat discriminatory, harassing, hateful, or exclusionary content.',
  'Do not invent application deadlines, accommodations, complaint procedures, guarantees, or institutional policy.',
  'For concerns, accommodations, or costs, direct the user to Vanessa Haro at vlharo@ucsd.edu.',
].join(' ');

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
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
    return reply.trim();
  } finally {
    clearTimeout(timeout);
  }
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === 'POST' && request.url === '/api/chat') {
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
      const message = String(input.message || '').trim();
      if (!message) return json(response, 400, { error: 'A message is required.' });
      if (message.length > 2000) return json(response, 413, { error: 'Message is too long.' });

      const context = input.context || {};
      const knowledge = String(context.knowledge || '').slice(0, 16000);
      const history = sanitizeHistory(context.history || []);
      const activeProgram = ['staff', 'faculty', 'student'].includes(context.program)
        ? context.program
        : null;

      const messages = [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'system', content: `Verified program facts:\n${knowledge}` },
        { role: 'system', content: `Current selected program: ${activeProgram || 'none'}` },
        ...history,
        { role: 'user', content: message },
      ];

      try {
        const reply = await chatCompletion({ messages });
        return json(response, 200, { reply, model: MODEL });
      } catch (error) {
        console.error(error);
        return json(response, 502, { error: 'The AI Gateway could not complete this request.' });
      }
    }

    const pathname = new URL(request.url, 'http://localhost').pathname;
    const filePath = pathname === '/' ? '/index.html' : pathname;
    if (filePath.includes('..') || !Object.hasOwn(MIME_TYPES, extname(filePath))) {
      return json(response, 404, { error: 'Not found.' });
    }

    const file = await readFile(join(process.cwd(), filePath));
    response.writeHead(200, { 'Content-Type': MIME_TYPES[extname(filePath)] });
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
