const BASE = process.env.BASE_URL || 'http://127.0.0.1:8090';
let failed = 0;
const results = [];

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function json(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

const t0 = Date.now();
const health = await json('/api/health');
check('GET /api/health 200 + ok', health.status === 200 && health.body?.ok === true, `${Date.now() - t0}ms, mode=${health.body?.mode}`);
check('health exposes mode + vibedKey configured', Boolean(health.body?.mode) && health.body?.vibedKey === 'configured');

const config = await json('/api/config');
check('GET /api/config 200 + pricing quote', config.status === 200 && Number(config.body?.quote?.totalUsd) > 0, `quote $${config.body?.quote?.totalUsd}`);

const index = await fetch(BASE + '/');
const indexHtml = await index.text();
check('GET / 200 + title', index.status === 200 && indexHtml.includes('Send a gift that actually spends'));

const t1 = Date.now();
const created = await json('/api/gifts', {
  method: 'POST',
  body: JSON.stringify({ amount: 25, design: 'birthday', recipient: 'Smoke', sender: 'Test' }),
});
const createMs = Date.now() - t1;
const gift = created.body?.gift;
check('POST /api/gifts 201 + ready card', created.status === 201 && gift?.status === 'ready' && Boolean(gift?.card?.last4), `${createMs}ms, status=${created.status}, last4=${gift?.card?.last4}, balance=$${gift?.card?.balance}`);
if (!gift) {
  console.log('  response:', JSON.stringify(created.body).slice(0, 600));
  console.log(`\n${results.length - failed}/${results.length} checks passed (aborted: no gift)`);
  process.exit(1);
}
check('card is sandbox (livemode false)', gift?.livemode === false);
check('steps logged real Vibed calls', (gift?.steps || []).length >= 3 && gift.steps.every((s) => s.ok), (gift?.steps || []).map((s) => s.path).join(' → '));

const got = await json(`/api/gifts/${gift.id}`);
check('GET /api/gifts/:id 200', got.status === 200 && got.body?.gift?.id === gift.id);

const giftPage = await fetch(`${BASE}/gift/${gift.id}`);
const giftPageHtml = await giftPage.text();
check('GET /gift/:id 200 html', giftPage.status === 200 && giftPageHtml.includes('gift.js'));

const reveal = await json(`/api/gifts/${gift.id}/reveal`, { method: 'POST', body: '{}' });
check('POST reveal returns dummy number', reveal.status === 200 && Boolean(reveal.body?.card?.number) && Boolean(reveal.body?.card?.cvv), `****${reveal.body?.card?.last4}`);

const wallet = await json(`/api/gifts/${gift.id}/wallet-code`, { method: 'POST', body: '{}' });
check('POST wallet-code returns link + QR', wallet.status === 200 && Boolean(wallet.body?.walletLink) && String(wallet.body?.qr || '').startsWith('data:image/png'), wallet.body?.walletLink?.slice(0, 40));

const spend = await json(`/api/gifts/${gift.id}/simulate-spend`, { method: 'POST', body: JSON.stringify({ amount_usd: 4.5, merchant: 'BLUE BOTTLE COFFEE' }) });
check('POST simulate-spend debits $4.50', spend.status === 200 && spend.body?.balance === 20.5 && spend.body?.transaction?.amount === -4.5, `balance=$${spend.body?.balance}`);

const frozen = await json(`/api/gifts/${gift.id}/freeze`, { method: 'POST', body: '{}' });
check('POST freeze', frozen.status === 200 && frozen.body?.card?.frozen === true);
const unfrozen = await json(`/api/gifts/${gift.id}/unfreeze`, { method: 'POST', body: '{}' });
check('POST unfreeze', unfrozen.status === 200 && unfrozen.body?.card?.frozen === false);

const gallery = await json('/api/gallery');
check('GET /api/gallery includes gift', gallery.status === 200 && gallery.body?.gifts?.some((g) => g.id === gift.id));

const missing = await json('/api/gifts/does-not-exist');
check('GET unknown gift 404 JSON', missing.status === 404 && missing.body?.error?.code === 'GIFT_NOT_FOUND');

const badAmount = await json('/api/gifts', { method: 'POST', body: JSON.stringify({ amount: 2 }) });
check('POST bad amount 400', badAmount.status === 400 && badAmount.body?.error?.code === 'BAD_AMOUNT');

const nf = await fetch(BASE + '/definitely-not-a-page');
check('Unknown page serves friendly 404', nf.status === 404 && (await nf.text()).includes('Nothing wrapped here'));

const webhook = await json('/api/webhooks/vibed', { method: 'POST', body: JSON.stringify({ id: 'smoke-' + Date.now(), type: 'test.ping', data: {} }) });
check('Webhook endpoint answers', webhook.status === 200 || webhook.status === 401, `status=${webhook.status} (401 expected when secret is set)`);

console.log(`\n${results.length - failed}/${results.length} checks passed in ${Date.now() - t0}ms`);
if (failed) process.exit(1);
