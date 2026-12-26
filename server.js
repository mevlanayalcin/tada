import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import {
  vibed,
  isLiveMode,
  hasVibedKey,
  verifyWebhookSignature,
} from './lib/vibed.js';
import {
  loadStore,
  createGift,
  getGift,
  updateGift,
  findGiftByCardId,
  listGifts,
  listEvents,
  addEvent,
  wasEventHandled,
  markEventHandled,
  publicGift,
  publicStats,
  markGiftOpened,
  addThankYouNote,
} from './lib/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const app = express();
const startedAt = Date.now();

const DESIGNS = {
  birthday: { name: 'Birthday', headline: 'Happy birthday' },
  thankyou: { name: 'Thank you', headline: 'Thank you' },
  newyear: { name: 'New year', headline: 'New year, new card' },
  justbecause: { name: 'Just because', headline: 'Just because' },
};
const AMOUNTS = [25, 50, 100];
const MIN_AMOUNT = 10;
const MAX_AMOUNT = 500;
const DEMO_PHONE = '+14155550123';

loadStore();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({
  limit: '64kb',
  verify: (req, _res, buf) => { req.rawBody = buf; },
}));

/* ---------- helpers ---------- */

function round2(n) { return Math.round(Number(n) * 100) / 100; }

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function snapshotCard(card) {
  return {
    id: card.id,
    status: card.status,
    last4: card.last4 || null,
    expiry: card.expiry || null,
    balance: typeof card.balance_usd === 'number' ? card.balance_usd : null,
    frozen: Boolean(card.frozen),
    walletMethod: card.wallet_method || 'none',
    type: card.type || 'standard',
    activationPending: Boolean(card.activation_pending),
    livemode: Boolean(card.livemode),
  };
}

function formatTx(tx) {
  return {
    id: tx.id,
    description: tx.description || tx.merchant || 'Card transaction',
    amount: Number(tx.amount_usd ?? 0),
    type: tx.type || 'purchase',
    status: tx.status || 'success',
    declineReason: tx.decline_reason || null,
    date: tx.date || new Date().toISOString(),
  };
}

function giftClientRef(giftId) { return `tada_${giftId}`; }

function apiError(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

/* ---------- rate limit for demo gift creation ---------- */
const rateBuckets = new Map();
const CREATE_LIMIT = Number(process.env.RATE_LIMIT_PER_10MIN || 8);
function allowCreate(ip) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const list = (rateBuckets.get(ip) || []).filter((t) => now - t < windowMs);
  if (list.length >= CREATE_LIMIT) {
    rateBuckets.set(ip, list);
    return false;
  }
  list.push(now);
  rateBuckets.set(ip, list);
  if (rateBuckets.size > 5000) rateBuckets.clear();
  return true;
}

/* ---------- sandbox balance guard ---------- */
let balanceCache = { at: 0, value: null };
async function ensureSandboxBalance() {
  if (balanceCache.value !== null && Date.now() - balanceCache.at < 45000) return balanceCache.value;
  const { data } = await vibed.balance();
  balanceCache = { at: Date.now(), value: data.balance_usd };
  if (data.balance_usd < 60) {
    const { data: reset } = await vibed.sandboxReset();
    balanceCache = { at: Date.now(), value: reset.balance_usd ?? 1000 };
    addEvent({
      id: `reset-${Date.now()}`,
      type: 'sandbox.reset',
      verified: true,
      giftId: null,
      createdAt: new Date().toISOString(),
      summary: 'Sandbox balance refilled to $1,000 (fake money)',
    });
  }
  return balanceCache.value;
}

/* ---------- pricing ---------- */
let pricingCache = { at: 0, data: null };
async function getPricing() {
  if (pricingCache.data && Date.now() - pricingCache.at < 5 * 60 * 1000) return pricingCache.data;
  const { data } = await vibed.pricing();
  pricingCache = { at: Date.now(), data };
  return data;
}
function quoteFromPricing(pricing, amount) {
  const cardIssue = Number(pricing?.card_issue_usd ?? 20.1);
  const feePct = Number(pricing?.topup_fee_percent ?? 3);
  const fixed = Number(pricing?.topup_fixed_fee_usd ?? 0);
  const topupFee = round2((amount * feePct) / 100 + fixed);
  return {
    amount: round2(amount),
    cardIssueUsd: round2(cardIssue),
    topupFeePercent: feePct,
    topupFeeUsd: topupFee,
    totalUsd: round2(cardIssue + amount + topupFee),
  };
}

/* ---------- gift creation ---------- */

async function createSandboxGift({ giftId, amount, design, recipient, sender, message, phone, email }) {
  const steps = [];
  const runStep = async (label, method, pathLabel, fn) => {
    const started = Date.now();
    const result = await fn();
    steps.push({ label, method, path: pathLabel, ok: true, ms: Date.now() - started });
    return result;
  };

  await ensureSandboxBalance();

  const { data: payment } = await runStep(
    'Create USDC payment on Solana',
    'POST', '/api/v1/payments',
    () => vibed.createPayment({
      type: 'card',
      amount_usd: amount,
      client_ref: giftClientRef(giftId),
      email: email || 'gift@tada.gift',
      name: `Tada gift for ${recipient}`.slice(0, 50),
      phone: phone || DEMO_PHONE,
      card_type: 'standard',
    }, `gift-${giftId}-pay`),
  );

  let pay = payment;
  if (payment.livemode === false) {
    const { data: paid } = await runStep(
      'Confirm USDC payment (sandbox)',
      'POST', `/api/v1/sandbox/payments/${payment.id}/pay`,
      () => vibed.sandboxPayPayment(payment.id),
    );
    pay = paid;
  }

  const cardId = pay.card_id || payment.card_id;
  if (!cardId) {
    return { status: 'awaiting_payment', payment, cardId: null, steps, pricing: quoteFromPricing(await getPricing(), amount) };
  }

  let card = null;
  if (payment.livemode === false) {
    const { data: activated } = await runStep(
      'Switch card on (sandbox)',
      'POST', `/api/v1/sandbox/cards/${cardId}/activate`,
      () => vibed.sandboxActivate(cardId),
    );
    if (activated && typeof activated.balance_usd === 'number' && activated.last4) {
      card = activated;
    }
  }

  if (!card) {
    const { data: fetched } = await runStep(
      'Read virtual card',
      'GET', `/api/v1/cards/${cardId}`,
      () => vibed.getCard(cardId),
    );
    card = fetched;
  }

  const transactions = [{
    id: `topup-${pay.id || payment.id}`,
    description: 'Top up',
    amount,
    type: 'topup',
    status: 'success',
    declineReason: null,
    date: new Date().toISOString(),
  }];

  return {
    status: 'ready',
    payment: pay,
    cardId,
    card: snapshotCard(card),
    transactions,
    steps,
    pricing: {
      priceUsd: pay.price_usd ?? payment.price_usd,
      payAmount: pay.pay_amount ?? payment.pay_amount,
      feeUsd: pay.fee_usd ?? payment.fee_usd,
    },
  };
}

/* ---------- routes: config & health ---------- */

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'tada',
    mode: isLiveMode() ? 'live' : 'sandbox',
    vibedKey: hasVibedKey() ? 'configured' : 'missing',
    webhookSecret: process.env.VIBED_WEBHOOK_SECRET ? 'configured' : 'missing',
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    time: new Date().toISOString(),
  });
});
app.get('/healthz', (_req, res) => res.status(200).send('ok'));

app.get('/api/config', async (_req, res) => {
  let pricing = null;
  let quote = null;
  try {
    pricing = await getPricing();
    quote = quoteFromPricing(pricing, 25);
  } catch { /* the composer still works without the quote */ }
  res.json({
    mode: isLiveMode() ? 'live' : 'sandbox',
    designs: Object.entries(DESIGNS).map(([id, d]) => ({ id, name: d.name, headline: d.headline })),
    amounts: AMOUNTS,
    minAmount: MIN_AMOUNT,
    maxAmount: MAX_AMOUNT,
    quote,
    pricing,
  });
});

app.get('/api/quote', async (req, res) => {
  const amount = Number(req.query.amount);
  if (!Number.isFinite(amount) || amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
    return apiError(res, 400, 'BAD_AMOUNT', `Amount must be between $${MIN_AMOUNT} and $${MAX_AMOUNT}.`);
  }
  try {
    const pricing = await getPricing();
    res.json({ quote: quoteFromPricing(pricing, Math.round(amount)), mode: isLiveMode() ? 'live' : 'sandbox' });
  } catch (err) {
    apiError(res, 502, 'PRICING_UNAVAILABLE', 'Could not read Vibed pricing right now.');
  }
});

/* ---------- routes: gifts ---------- */

function roleOf(req) {
  const role = req.get('x-tada-role');
  return role === 'builder' || role === 'giver' ? role : 'visitor';
}

app.post('/api/gifts', async (req, res) => {
  const body = req.body || {};
  const amount = Math.round(Number(body.amount));
  if (!Number.isFinite(amount) || amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
    return apiError(res, 400, 'BAD_AMOUNT', `Gift amount must be between $${MIN_AMOUNT} and $${MAX_AMOUNT}.`);
  }
  const design = DESIGNS[body.design] ? body.design : 'birthday';
  const recipient = cleanText(body.recipient, 28) || 'Sam';
  const sender = cleanText(body.sender, 28) || 'A friend';
  const message = cleanText(body.message, 140);
  const email = cleanText(body.email, 120);
  const phone = cleanText(body.phone, 24);

  const ip = (req.ip || req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
  const smoke = req.get('x-tada-smoke') === '1';
  if (!allowCreate(ip)) {
    return apiError(res, 429, 'RATE_LIMITED', 'That is a lot of gifts! Try again in a few minutes.');
  }
  if (!hasVibedKey()) {
    return apiError(res, 503, 'VIBED_NOT_CONFIGURED', 'The Vibed API key is not configured on this server.');
  }

  const testNames = new Set(['smoke', 'test', 'webhook', 'fly', 'tada']);
  const source = smoke || testNames.has(recipient.toLowerCase()) || testNames.has(sender.toLowerCase())
    ? 'test'
    : roleOf(req) === 'builder' ? 'builder' : 'public';

  const giftId = `g_${crypto.randomBytes(5).toString('hex')}`;
  const gift = createGift({
    id: giftId,
    design,
    amount,
    recipient,
    sender,
    message,
    phone: phone || null,
    email: email || null,
    createdAt: Date.now(),
    status: 'creating',
    livemode: isLiveMode(),
    source,
    openedAt: null,
    thanks: [],
    cardId: null,
    paymentId: null,
    card: null,
    transactions: [],
    steps: [],
    pricing: null,
    payment: null,
    stale: false,
  });

  try {
    let result;
    try {
      result = await createSandboxGift({
        giftId, amount, design, recipient, sender, message,
        phone: phone || undefined, email: email || undefined,
      });
    } catch (firstErr) {
      if (firstErr.status && firstErr.status >= 400 && firstErr.status < 500) throw firstErr;
      await new Promise((r) => setTimeout(r, 1200));
      result = await createSandboxGift({
        giftId, amount, design, recipient, sender, message,
        phone: phone || undefined, email: email || undefined,
      });
    }
    const live = result.payment?.livemode !== false;
    const payment = result.payment
      ? {
          id: result.payment.id,
          status: result.payment.status,
          checkoutUrl: result.payment.checkout_url || null,
          solanaPayUrl: result.payment.solana_pay_url || null,
          payAddress: result.payment.pay_address || null,
          payAmount: result.payment.pay_amount ?? null,
          priceUsd: result.payment.price_usd ?? null,
          expiresAt: result.payment.expires_at || null,
          livemode: live,
          simulated: !live,
          network: result.payment.pay_network || 'solana',
          currency: result.payment.pay_currency || 'USDC',
          signature: result.payment.signature || result.payment.tx_signature || result.payment.transaction_signature || null,
        }
      : null;
    updateGift(giftId, {
      status: result.status,
      livemode: live,
      paymentId: payment?.id || null,
      cardId: result.cardId || null,
      card: result.card || null,
      transactions: result.transactions || [],
      steps: result.steps || [],
      pricing: result.pricing || null,
      payment,
    });
    return res.status(201).json({ gift: publicGift(getGift(giftId)), stats: publicStats() });
  } catch (err) {
    updateGift(giftId, { status: 'failed' });
    addEvent({
      id: `err-${Date.now()}`,
      type: 'gift.failed',
      verified: true,
      giftId,
      createdAt: new Date().toISOString(),
      summary: err.message || 'Gift creation failed',
    });
    const status = err.status && err.status >= 400 && err.status < 600 ? 502 : 500;
    return apiError(res, status, err.code || 'GIFT_FAILED', err.message || 'Could not wrap this gift right now.');
  }
});

const spendVersion = new Map();
const spendInFlight = new Set();

function withConfirmedSpends(gift, card, transactions) {
  const missing = (gift.spends || []).filter((s) => !transactions.some((t) => t.id === s.id));
  if (!missing.length) return { card, transactions };
  return {
    card: { ...card, balance: round2((card.balance ?? 0) + missing.reduce((sum, s) => sum + s.amount, 0)) },
    transactions: [...missing, ...transactions].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)),
  };
}

async function refreshGift(gift) {
  if (!gift || spendInFlight.has(gift.id)) return gift;
  const now = Date.now();
  if (gift._lastRefresh && now - gift._lastRefresh < 1200) return gift;
  gift._lastRefresh = now;
  const version = spendVersion.get(gift.id);

  if (!gift.cardId && gift.paymentId && gift.status === 'awaiting_payment') {
    try {
      const { data: payment } = await vibed.getPayment(gift.paymentId);
      if (payment.status === 'completed' && payment.card_id) {
        const payPatch = {
          ...(gift.payment || {}),
          status: payment.status,
          signature: payment.signature || payment.tx_signature || payment.transaction_signature || gift.payment?.signature || null,
        };
        updateGift(gift.id, { cardId: payment.card_id, status: 'ready', payment: payPatch });
        gift.cardId = payment.card_id;
      } else if (['failed', 'expired', 'underpaid'].includes(payment.status)) {
        updateGift(gift.id, { status: payment.status, payment: { ...(gift.payment || {}), status: payment.status } });
      }
    } catch { /* keep polling */ }
  }

  if (gift.cardId) {
    let transactions = gift.transactions || [];
    try {
      const { data: txData } = await vibed.transactions(gift.cardId);
      transactions = (txData.data || []).map(formatTx);
    } catch { /* keep last known transactions */ }
    try {
      const { data: card } = await vibed.getCard(gift.cardId);
      if (spendVersion.get(gift.id) !== version) return getGift(gift.id);
      const snap = snapshotCard(card);
      const status = card.status === 'failed' ? 'failed' : snap.activationPending ? 'activating' : 'ready';
      updateGift(gift.id, { ...withConfirmedSpends(gift, snap, transactions), status, stale: false });
    } catch (err) {
      if (err.status === 404) updateGift(gift.id, { stale: true });
    }
  }
  return getGift(gift.id);
}

app.get('/api/gifts/:id', async (req, res) => {
  let gift = getGift(req.params.id);
  if (!gift) return apiError(res, 404, 'GIFT_NOT_FOUND', 'That gift link does not exist.');
  try { gift = await refreshGift(gift); } catch { /* return last snapshot */ }
  res.json({ gift: publicGift(gift), events: listEvents(12, gift.id), stats: publicStats() });
});

app.post('/api/gifts/:id/opened', (req, res) => {
  const gift = getGift(req.params.id);
  if (!gift) return apiError(res, 404, 'GIFT_NOT_FOUND', 'That gift link does not exist.');
  const openedAt = markGiftOpened(gift, roleOf(req));
  res.json({ openedAt, stats: publicStats() });
});

app.post('/api/gifts/:id/thanks', (req, res) => {
  const gift = getGift(req.params.id);
  if (!gift) return apiError(res, 404, 'GIFT_NOT_FOUND', 'That gift link does not exist.');
  const message = cleanText(req.body?.message, 140);
  if (!message) return apiError(res, 400, 'EMPTY_NOTE', 'Write a short thank-you note first.');
  const from = cleanText(req.body?.from, 28) || gift.recipient || 'A friend';
  const note = addThankYouNote(gift, { from, message, role: roleOf(req) });
  res.status(201).json({ note, thanks: getGift(gift.id).thanks || [], stats: publicStats() });
});

app.get('/api/stats', (_req, res) => {
  res.json({ stats: publicStats() });
});

app.post('/api/gifts/:id/reveal', async (req, res) => {
  const gift = getGift(req.params.id);
  if (!gift) return apiError(res, 404, 'GIFT_NOT_FOUND', 'That gift link does not exist.');
  if (!gift.cardId) return apiError(res, 409, 'CARD_NOT_READY', 'The card is not ready yet.');
  try {
    const { data: card } = await vibed.getCard(gift.cardId, true);
    res.json({
      card: {
        number: card.number || null,
        cvv: card.cvv || null,
        expiry: card.expiry || null,
        detailsUrl: card.details_url || null,
        last4: card.last4 || gift.card?.last4 || null,
        livemode: Boolean(card.livemode),
      },
    });
  } catch (err) {
    if (err.status === 409) return apiError(res, 409, 'CARD_NOT_ACTIVE', 'The card is still switching on. Try again in a moment.');
    if (err.status === 404) return apiError(res, 404, 'CARD_NOT_FOUND', 'The demo card was reset. Wrap a fresh gift to try again.');
    apiError(res, 502, 'REVEAL_FAILED', err.message || 'Could not read card details.');
  }
});

app.post('/api/gifts/:id/wallet-code', async (req, res) => {
  const gift = getGift(req.params.id);
  if (!gift) return apiError(res, 404, 'GIFT_NOT_FOUND', 'That gift link does not exist.');
  if (!gift.cardId) return apiError(res, 409, 'CARD_NOT_READY', 'The card is not ready yet.');
  try {
    const { data } = await vibed.walletCode(gift.cardId);
    const link = data.wallet_link;
    let qr = null;
    if (link) {
      qr = await QRCode.toDataURL(link, {
        margin: 1,
        width: 320,
        color: { dark: '#14122B', light: '#FFFFFF' },
      });
    }
    res.json({ walletLink: link || null, qr, livemode: Boolean(data.livemode) });
  } catch (err) {
    if (err.status === 409) return apiError(res, 409, 'CARD_NOT_ACTIVE', err.message || 'The card is still switching on.');
    apiError(res, 502, 'WALLET_FAILED', err.message || 'Could not create an Apple Pay / Google Pay link.');
  }
});

app.post('/api/gifts/:id/simulate-spend', async (req, res) => {
  const gift = getGift(req.params.id);
  if (!gift) return apiError(res, 404, 'GIFT_NOT_FOUND', 'That gift link does not exist.');
  if (gift.livemode) return apiError(res, 403, 'SANDBOX_ONLY', 'Spend simulation is only available on sandbox demo cards.');
  if (!gift.cardId) return apiError(res, 409, 'CARD_NOT_READY', 'The card is not ready yet.');
  const amount = round2(Number(req.body?.amount_usd ?? 4.5));
  const merchant = cleanText(req.body?.merchant, 40) || 'BLUE BOTTLE COFFEE';
  if (!Number.isFinite(amount) || amount <= 0 || amount > 50) {
    return apiError(res, 400, 'BAD_AMOUNT', 'Demo purchase must be between $0.01 and $50.');
  }
  if (spendInFlight.has(gift.id)) return apiError(res, 409, 'SPEND_IN_PROGRESS', 'One purchase at a time. Try again in a second.');
  const balance = Number(gift.card?.balance ?? 0);
  if (amount > balance) {
    return apiError(res, 400, 'INSUFFICIENT_FUNDS', 'The demo card does not have enough balance for that purchase.');
  }
  spendInFlight.add(gift.id);
  spendVersion.set(gift.id, (spendVersion.get(gift.id) || 0) + 1);
  try {
    const { data } = await vibed.sandboxTransaction(gift.cardId, {
      amount_usd: amount,
      merchant,
      outcome: 'approved',
    });
    const tx = formatTx(data.transaction || {
      id: `tx_${Date.now()}`,
      description: merchant,
      amount_usd: -amount,
      type: 'purchase',
      status: 'success',
      date: new Date().toISOString(),
    });
    const existing = (gift.transactions || []).filter((t) => t.id !== tx.id);
    const cardSnap = { ...(gift.card || {}), balance: round2(balance - amount) };
    updateGift(gift.id, {
      card: cardSnap,
      transactions: [tx, ...existing],
      spends: [tx, ...(gift.spends || [])],
      _lastRefresh: Date.now(),
    });
    addEvent({
      id: `local-${tx.id}`,
      type: 'card.transaction',
      verified: true,
      giftId: gift.id,
      createdAt: new Date().toISOString(),
      summary: `${tx.description} · $${Math.abs(tx.amount).toFixed(2)} approved`,
    });
    res.json({ transaction: tx, balance: cardSnap.balance, card: cardSnap });
  } catch (err) {
    if (err.status === 404) return apiError(res, 404, 'CARD_NOT_FOUND', 'The demo card was reset. Wrap a fresh gift to try again.');
    apiError(res, 502, 'SPEND_FAILED', err.message || 'Could not simulate that purchase.');
  } finally {
    spendInFlight.delete(gift.id);
  }
});

app.post('/api/gifts/:id/freeze', async (req, res) => {
  const gift = getGift(req.params.id);
  if (!gift?.cardId) return apiError(res, 404, 'GIFT_NOT_FOUND', 'That gift link does not exist.');
  try {
    await vibed.freeze(gift.cardId);
    const cardSnap = { ...(gift.card || {}), frozen: true, status: 'frozen' };
    updateGift(gift.id, { card: cardSnap });
    res.json({ card: cardSnap });
  } catch (err) {
    if (err.status === 404) return apiError(res, 404, 'CARD_NOT_FOUND', 'The demo card was reset. Wrap a fresh gift to try again.');
    apiError(res, 502, 'FREEZE_FAILED', err.message || 'Could not freeze the card.');
  }
});

app.post('/api/gifts/:id/unfreeze', async (req, res) => {
  const gift = getGift(req.params.id);
  if (!gift?.cardId) return apiError(res, 404, 'GIFT_NOT_FOUND', 'That gift link does not exist.');
  try {
    await vibed.unfreeze(gift.cardId);
    const cardSnap = { ...(gift.card || {}), frozen: false, status: 'active' };
    updateGift(gift.id, { card: cardSnap });
    res.json({ card: cardSnap });
  } catch (err) {
    if (err.status === 404) return apiError(res, 404, 'CARD_NOT_FOUND', 'The demo card was reset. Wrap a fresh gift to try again.');
    apiError(res, 502, 'UNFREEZE_FAILED', err.message || 'Could not unfreeze the card.');
  }
});

app.get('/api/gifts/:id/events', (req, res) => {
  const gift = getGift(req.params.id);
  if (!gift) return apiError(res, 404, 'GIFT_NOT_FOUND', 'That gift link does not exist.');
  res.json({ events: listEvents(20, gift.id) });
});

app.get('/api/gallery', (_req, res) => {
  res.json({
    gifts: listGifts(8).map((g) => ({
      design: g.design,
      amount: g.amount,
      createdAt: g.createdAt,
      livemode: g.livemode,
      status: g.status,
      ...(g.source === 'builder' ? { id: g.id, recipient: g.recipient, sender: g.sender } : {}),
    })),
  });
});

/* ---------- webhook ---------- */

function summarizeEvent(type, data) {
  switch (type) {
    case 'card.transaction': {
      const tx = data.transaction || data;
      const amount = Math.abs(Number(tx.amount_usd ?? data.amount_usd ?? 0)).toFixed(2);
      return `${tx.description || data.merchant || 'Card transaction'} · $${amount} ${tx.status || data.outcome || 'event'}`;
    }
    case 'card.issued':
      return `Card issued · ${data.card_id || data.id || ''}`.trim();
    case 'topup.completed':
      return `Top-up completed · $${Number(data.amount_usd ?? 0).toFixed(2)}`;
    case 'payment.completed':
      return `Payment completed · card ${data.payment?.card_id || data.card_id || ''}`.trim();
    case 'payment.failed':
    case 'payment.expired':
    case 'payment.underpaid':
    case 'topup.failed':
      return `${type} · ${data.error?.message || data.error || 'see dashboard'}`;
    case 'card.otp':
      return `Verification code · ${data.kind || '3-D Secure'}`;
    default:
      return `${type}`;
  }
}

app.post('/api/webhooks/vibed', async (req, res) => {
  const raw = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
  const signature = req.get('x-vibed-signature') || '';
  const secret = process.env.VIBED_WEBHOOK_SECRET || '';
  const verified = secret ? verifyWebhookSignature(raw, signature, secret) : false;
  if (secret && !verified) {
    return apiError(res, 401, 'BAD_SIGNATURE', 'Invalid webhook signature.');
  }
  const evt = req.body || {};
  const type = evt.type || req.get('x-vibed-event') || 'unknown';
  if (evt.id && wasEventHandled(evt.id)) {
    return res.json({ ok: true, duplicate: true });
  }
  if (evt.id) markEventHandled(evt.id);
  const data = evt.data || {};
  let gift = null;
  const clientRef = data.client_ref || data.payment?.client_ref || data.card?.client_ref;
  if (clientRef && String(clientRef).startsWith('tada_')) gift = getGift(String(clientRef).slice(5));
  if (!gift && data.card_id) gift = findGiftByCardId(data.card_id);
  if (!gift && data.payment?.card_id) gift = findGiftByCardId(data.payment.card_id);

  addEvent({
    id: evt.id || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    verified: secret ? verified : null,
    giftId: gift?.id || null,
    createdAt: new Date().toISOString(),
    summary: summarizeEvent(type, data),
    livemode: data.livemode ?? evt.livemode ?? null,
  });

  if (gift) {
    if (type === 'payment.completed' && (data.payment?.card_id || data.card_id)) {
      updateGift(gift.id, {
        cardId: data.payment?.card_id || data.card_id,
        status: 'ready',
      });
    }
    if (type === 'card.transaction' && data.transaction) {
      const tx = formatTx(data.transaction);
      const existing = (gift.transactions || []).filter((t) => t.id !== tx.id);
      updateGift(gift.id, {
        transactions: [tx, ...existing],
        card: gift.card && typeof data.balance_usd === 'number'
          ? { ...gift.card, balance: data.balance_usd }
          : gift.card,
      });
    }
    if (type !== 'card.transaction') refreshGift(gift).catch(() => {});
  }
  res.json({ ok: true });
});

/* ---------- static & pages ---------- */

const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir, {
  index: false,
  etag: true,
  maxAge: 0,
  setHeaders: (res, filePath) => {
    if (/\.(mp4|png|woff2|svg)$/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=3600');
  },
}));
app.get('/gift/:id', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(publicDir, 'gift.html'));
});
app.get('/', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.use('/api', (_req, res) => apiError(res, 404, 'NOT_FOUND', 'No such API endpoint.'));
app.use((req, res) => {
  if (req.method === 'GET' && !req.path.includes('.')) {
    return res.status(404).sendFile(path.join(publicDir, '404.html'));
  }
  return res.status(404).type('text/plain').send('Not found');
});

app.listen(PORT, () => {
  console.log(`tada listening on :${PORT} (${isLiveMode() ? 'live' : 'sandbox'} mode)`);
  if (hasVibedKey()) getPricing().catch(() => {});
});
