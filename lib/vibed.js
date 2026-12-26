import crypto from 'node:crypto';

const DEFAULT_BASE = 'https://vibed.cards/api/v1';

export function vibedBase() {
  return (process.env.VIBED_API_BASE || DEFAULT_BASE).replace(/\/+$/, '');
}

export function vibedKey() {
  return process.env.VIBED_API_KEY || '';
}

export function isLiveMode() {
  return vibedKey().startsWith('vbd_live_');
}

export function hasVibedKey() {
  return Boolean(vibedKey());
}

async function call(method, path, { body, idempotencyKey, timeoutMs = 15000 } = {}) {
  const key = vibedKey();
  if (!key) {
    const err = new Error('Vibed API key is not configured on the server');
    err.status = 503;
    err.code = 'VIBED_NOT_CONFIGURED';
    throw err;
  }
  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const started = Date.now();
  let res;
  try {
    res = await fetch(`${vibedBase()}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (cause) {
    const isTimeout = cause?.name === 'TimeoutError' || cause?.name === 'AbortError';
    const reason = cause?.cause?.code || cause?.message || 'network';
    const err = new Error(isTimeout ? 'Vibed API did not answer in time' : `Vibed API connection failed (${reason})`);
    err.status = isTimeout ? 504 : 502;
    err.code = isTimeout ? 'VIBED_TIMEOUT' : 'VIBED_NETWORK';
    err.network = true;
    err.cause = cause;
    throw err;
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Vibed API error (${res.status})`);
    err.status = res.status;
    err.code = data?.error?.code || 'VIBED_ERROR';
    err.data = data;
    err.retryAfter = res.headers.get('retry-after');
    throw err;
  }
  return { data, ms: Date.now() - started };
}

async function withRetry(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err.network || err.status === 503 || err.status === 502 || err.status === 504) {
      const wait = Math.min(Number(err.retryAfter) || 1, 3) * 1000;
      await new Promise((r) => setTimeout(r, wait));
      return fn();
    }
    throw err;
  }
}

function freshKey(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const vibed = {
  pricing: () => withRetry(() => call('GET', '/pricing')),
  balance: () => withRetry(() => call('GET', '/balance')),
  createPayment: (body, idempotencyKey) =>
    withRetry(() => call('POST', '/payments', { body, idempotencyKey })),
  getPayment: (id) => withRetry(() => call('GET', `/payments/${encodeURIComponent(id)}`)),
  sandboxPayPayment: (id) =>
    withRetry(() => call('POST', `/sandbox/payments/${encodeURIComponent(id)}/pay`, {
      body: {},
      idempotencyKey: `pay-${id}`,
    })),
  getCard: (id, reveal = false) =>
    withRetry(() => call('GET', `/cards/${encodeURIComponent(id)}${reveal ? '?reveal=true' : ''}`)),
  sandboxActivate: (id) =>
    withRetry(() => call('POST', `/sandbox/cards/${encodeURIComponent(id)}/activate`, {
      body: {},
      idempotencyKey: `activate-${id}`,
    })),
  walletCode: (id) => {
    const key = freshKey(`wallet-${id}`);
    return withRetry(() => call('POST', `/cards/${encodeURIComponent(id)}/wallet-code`, { body: {}, idempotencyKey: key }));
  },
  freeze: (id) => {
    const key = freshKey(`freeze-${id}`);
    return withRetry(() => call('POST', `/cards/${encodeURIComponent(id)}/freeze`, { body: {}, idempotencyKey: key }));
  },
  unfreeze: (id) => {
    const key = freshKey(`unfreeze-${id}`);
    return withRetry(() => call('POST', `/cards/${encodeURIComponent(id)}/unfreeze`, { body: {}, idempotencyKey: key }));
  },
  transactions: (id) => withRetry(() => call('GET', `/cards/${encodeURIComponent(id)}/transactions`)),
  sandboxTransaction: (id, body) => {
    const key = freshKey(`tx-${id}`);
    return withRetry(() => call('POST', `/sandbox/cards/${encodeURIComponent(id)}/transactions`, { body, idempotencyKey: key }));
  },
  sandboxReset: () => {
    const key = freshKey('reset');
    return call('POST', '/sandbox/reset', { body: {}, idempotencyKey: key });
  },
};

export function verifyWebhookSignature(rawBody, signature, secret) {
  if (!secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature || ''), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
