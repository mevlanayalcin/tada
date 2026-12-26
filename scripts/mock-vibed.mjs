/* Minimal offline mock of the Vibed Cards API for tests. No secrets, no network. */
import http from 'node:http';

const PORT = Number(process.argv[2] || 8099);
const state = {
  payments: new Map(),
  cards: new Map(),
  seq: 0,
  balance: 1000,
};
const round2 = (n) => Math.round(n * 100) / 100;
const nextId = (prefix) => `${prefix}_${Date.now().toString(36)}${(state.seq += 1).toString(36)}`;

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function cardPayload(card, reveal = false) {
  const out = {
    id: card.id,
    status: card.status,
    client_ref: card.client_ref,
    name: card.name,
    email: card.email,
    type: card.type || 'standard',
    wallet_method: 'link',
    first_topup_min_usd: 10,
    created_at: card.created_at,
    frozen: Boolean(card.frozen),
    livemode: false,
  };
  if (card.last4) {
    out.last4 = card.last4;
    out.balance_usd = round2(card.balance);
  }
  if (reveal && card.last4) {
    out.expiry = '12/29';
    out.number = `000000000000${card.last4}`;
    out.cvv = '000';
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const path = url.pathname;
  let raw = '';
  for await (const chunk of req) raw += chunk;
  let body = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { return send(res, 400, { error: { code: 'BAD_JSON', message: 'bad json' } }); }
  if (req.method === 'GET' && path === '/api/v1/pricing') {
    return send(res, 200, {
      currency: 'USD', card_issue_usd: 20.1, topup_fee_percent: 3, topup_fixed_fee_usd: 0,
      topup_min_usd: 9, topup_max_usd: null, close_fee_usd: 0,
      online_card: { card_issue_usd: 10.05, topup_fee_percent: 3.8, topup_fixed_fee_usd: 0.1, topup_min_usd: 5 },
    });
  }
  if (req.method === 'GET' && path === '/api/v1/balance') {
    return send(res, 200, { balance_usd: state.balance, livemode: false });
  }
  if (req.method === 'POST' && path === '/api/v1/payments') {
    const amount = Number(body.amount_usd || 0);
    const price = round2(20.1 + amount * 1.03);
    const payment = {
      id: nextId('pay_test'), object: 'payment', status: 'waiting', purpose: body.type || 'card',
      card_type: body.card_type || 'standard', card_id: null, client_ref: body.client_ref || null,
      amount_usd: amount, price_usd: price, fee_usd: 0, pay_amount: price, pay_currency: 'USDC',
      pay_network: 'solana', pay_address: 'SANDBOX-no-real-address', checkout_url: null,
      solana_pay_url: null, received_usdc: 0, expires_at: new Date(Date.now() + 86400000).toISOString(),
      created_at: new Date().toISOString(), error: null, livemode: false,
      _phone: body.phone || null, _name: body.name || 'Tada gift', _email: body.email || 'gift@tada.gift',
    };
    state.payments.set(payment.id, payment);
    const { _phone, _name, _email, ...pub } = payment;
    return send(res, 200, pub);
  }
  let m = path.match(/^\/api\/v1\/sandbox\/payments\/([^/]+)\/pay$/);
  if (req.method === 'POST' && m) {
    const payment = state.payments.get(decodeURIComponent(m[1]));
    if (!payment) return send(res, 404, { error: { code: 'PAYMENT_NOT_FOUND', message: 'no payment' } });
    if (!payment.card_id) {
      const cardId = nextId('pp_test');
      const last4 = String(1000 + Math.floor(Math.random() * 9000)).slice(-4);
      state.cards.set(cardId, {
        id: cardId, status: 'active', client_ref: payment.client_ref, name: payment._name, email: payment._email,
        type: 'standard', wallet_method: 'link', created_at: new Date().toISOString(), frozen: false,
        last4, balance: payment.amount_usd, transactions: [{
          id: nextId('tx_test'), description: 'Top up', amount_usd: payment.amount_usd, currency: 'USD',
          type: 'topup', status: 'success', decline_reason: null, date: new Date().toISOString(),
        }],
      });
      payment.card_id = cardId;
      payment.status = 'completed';
      payment.received_usdc = payment.pay_amount;
    }
    const { _phone, _name, _email, ...pub } = payment;
    return send(res, 200, pub);
  }
  m = path.match(/^\/api\/v1\/sandbox\/cards\/([^/]+)\/activate$/);
  if (req.method === 'POST' && m) {
    const card = state.cards.get(decodeURIComponent(m[1]));
    if (!card) return send(res, 404, { error: { code: 'CARD_NOT_FOUND', message: 'no card' } });
    card.active = true;
    return send(res, 200, cardPayload(card));
  }
  m = path.match(/^\/api\/v1\/cards\/([^/]+)$/);
  if (req.method === 'GET' && m) {
    const card = state.cards.get(decodeURIComponent(m[1]));
    if (!card) return send(res, 404, { error: { code: 'CARD_NOT_FOUND', message: 'no card' } });
    return send(res, 200, cardPayload(card, url.searchParams.get('reveal') === 'true'));
  }
  m = path.match(/^\/api\/v1\/cards\/([^/]+)\/transactions$/);
  if (req.method === 'GET' && m) {
    const card = state.cards.get(decodeURIComponent(m[1]));
    if (!card) return send(res, 404, { error: { code: 'CARD_NOT_FOUND', message: 'no card' } });
    return send(res, 200, { data: [...card.transactions].reverse(), livemode: false });
  }
  m = path.match(/^\/api\/v1\/cards\/([^/]+)\/wallet-code$/);
  if (req.method === 'POST' && m) {
    const card = state.cards.get(decodeURIComponent(m[1]));
    if (!card) return send(res, 404, { error: { code: 'CARD_NOT_FOUND', message: 'no card' } });
    return send(res, 200, { id: card.id, status: 'link', wallet_link: `https://example.com/sandbox-wallet-link/${card.id}`, livemode: false });
  }
  m = path.match(/^\/api\/v1\/cards\/([^/]+)\/(freeze|unfreeze)$/);
  if (req.method === 'POST' && m) {
    const card = state.cards.get(decodeURIComponent(m[1]));
    if (!card) return send(res, 404, { error: { code: 'CARD_NOT_FOUND', message: 'no card' } });
    card.frozen = m[2] === 'freeze';
    return send(res, 200, { id: card.id, status: card.frozen ? 'frozen' : 'active', livemode: false });
  }
  m = path.match(/^\/api\/v1\/sandbox\/cards\/([^/]+)\/transactions$/);
  if (req.method === 'POST' && m) {
    const card = state.cards.get(decodeURIComponent(m[1]));
    if (!card) return send(res, 404, { error: { code: 'CARD_NOT_FOUND', message: 'no card' } });
    const amount = round2(Number(body.amount_usd || 0));
    const tx = {
      id: nextId('tx_test'), description: body.merchant || 'Demo merchant', amount_usd: -amount, currency: 'USD',
      type: 'purchase', status: body.outcome === 'declined' ? 'declined' : 'success',
      decline_reason: body.outcome === 'declined' ? 'insufficient_funds' : null, date: new Date().toISOString(),
    };
    if (body.merchant === 'LOST UPDATE') return send(res, 200, { card_id: card.id, transaction: tx, balance_usd: round2(card.balance - amount), livemode: false });
    if (tx.status === 'success') card.balance = round2(card.balance - amount);
    card.transactions.push(tx);
    return send(res, 200, { card_id: card.id, transaction: tx, balance_usd: card.balance, livemode: false });
  }
  if (req.method === 'POST' && path === '/api/v1/sandbox/reset') {
    state.cards.clear();
    state.payments.clear();
    state.balance = 1000;
    return send(res, 200, { balance_usd: 1000, livemode: false });
  }
  return send(res, 404, { error: { code: 'NOT_FOUND', message: `mock: no route ${req.method} ${path}` } });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock-vibed listening on http://127.0.0.1:${PORT}/api/v1`);
});
