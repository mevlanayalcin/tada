import crypto from 'node:crypto';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8090';
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || '';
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
check('GET / 200 + new tagline', index.status === 200 && indexHtml.includes("Don't send money.") && indexHtml.includes('Send a gift.'));
check('landing has sandbox truth tag + receipt slot + stats strip', indexHtml.includes('sandbox-tag') && indexHtml.includes('receiptSlot') && indexHtml.includes('statsStrip'));
check('landing retired old tagline', !indexHtml.includes('actually spends'));

const beforeStats = await json('/api/stats');
check('GET /api/stats returns counters', beforeStats.status === 200 && typeof beforeStats.body?.stats?.giftsWrapped === 'number');

const t1 = Date.now();
const created = await json('/api/gifts', {
  method: 'POST',
  headers: { 'X-Tada-Smoke': '1' },
  body: JSON.stringify({ amount: 25, design: 'birthday', recipient: 'Smoke', sender: 'Test', message: 'Smoke note' }),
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
check('giver note saved on gift', gift?.message === 'Smoke note');
check('payment receipt fields: simulated + solana + USDC', gift?.payment?.simulated === true && gift?.payment?.network === 'solana' && gift?.payment?.currency === 'USDC' && gift?.payment?.status === 'completed');
check('steps logged real Vibed calls', (gift?.steps || []).length >= 3 && gift.steps.every((s) => s.ok), (gift?.steps || []).map((s) => s.path).join(' → '));

const afterSmokeStats = await json('/api/stats');
check('smoke gift excluded from public counters', afterSmokeStats.body?.stats?.giftsWrapped === beforeStats.body?.stats?.giftsWrapped, `wrapped ${beforeStats.body?.stats?.giftsWrapped} -> ${afterSmokeStats.body?.stats?.giftsWrapped}`);

const got = await json(`/api/gifts/${gift.id}`);
check('GET /api/gifts/:id 200 + stats included', got.status === 200 && got.body?.gift?.id === gift.id && Boolean(got.body?.stats));

const giftPage = await fetch(`${BASE}/gift/${gift.id}`);
const giftPageHtml = await giftPage.text();
check('GET /gift/:id 200 html', giftPage.status === 200 && giftPageHtml.includes('gift.js'));
check('gift page retired old tagline', !giftPageHtml.includes('actually spends'));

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

/* public counters + recipient loop (skippable on production to keep public counters clean) */
const SKIP_COUNTERS = process.env.SKIP_COUNTER_TEST === '1';
if (!SKIP_COUNTERS) {
const pub = await json('/api/gifts', {
  method: 'POST',
  body: JSON.stringify({ amount: 25, design: 'thankyou', recipient: 'Ada', sender: 'Mevlana' }),
});
const pubGift = pub.body?.gift;
check('public gift creation works', pub.status === 201 && Boolean(pubGift?.id));
if (pubGift) {
  const s1 = await json('/api/stats');
  check('public gift increments giftsWrapped', s1.body?.stats?.giftsWrapped === beforeStats.body?.stats?.giftsWrapped + 1, `wrapped=${s1.body?.stats?.giftsWrapped}`);
  const opened1 = await json(`/api/gifts/${pubGift.id}/opened`, { method: 'POST', body: '{}' });
  const opened2 = await json(`/api/gifts/${pubGift.id}/opened`, { method: 'POST', body: '{}' });
  const s2 = await json('/api/stats');
  check('opened counts unique link opens once', opened1.status === 200 && opened2.status === 200 && s2.body?.stats?.giftsOpened === s1.body?.stats?.giftsOpened + 1, `opened=${s2.body?.stats?.giftsOpened}`);
  const thanks = await json(`/api/gifts/${pubGift.id}/thanks`, { method: 'POST', body: JSON.stringify({ from: 'Ada', message: 'Thank you so much!' }) });
  const s3 = await json('/api/stats');
  check('thank-you note saved + counted', thanks.status === 201 && thanks.body?.note?.message === 'Thank you so much!' && s3.body?.stats?.thanksNotes === s2.body?.stats?.thanksNotes + 1, `thanks=${s3.body?.stats?.thanksNotes}`);
  const emptyThanks = await json(`/api/gifts/${pubGift.id}/thanks`, { method: 'POST', body: JSON.stringify({ message: '   ' }) });
  check('empty thank-you note rejected 400', emptyThanks.status === 400 && emptyThanks.body?.error?.code === 'EMPTY_NOTE');
  const gotPub = await json(`/api/gifts/${pubGift.id}`);
  check('gift exposes openedAt + thanks', Boolean(gotPub.body?.gift?.openedAt) && gotPub.body?.gift?.thanks?.[0]?.message === 'Thank you so much!');

  const own = (await json('/api/gifts', { method: 'POST', body: JSON.stringify({ amount: 30, design: 'newyear', recipient: 'Lena', sender: 'Omar', message: 'Just for Lena' }) })).body?.gift;
  const s4 = (await json('/api/stats')).body.stats;
  await json(`/api/gifts/${own.id}/opened`, { method: 'POST', headers: { 'X-Tada-Role': 'giver' }, body: '{}' });
  await json(`/api/gifts/${own.id}/thanks`, { method: 'POST', headers: { 'X-Tada-Role': 'giver' }, body: JSON.stringify({ message: 'trying the box' }) });
  const s5 = (await json('/api/stats')).body.stats;
  check('giver preview is not counted as opened or thanked', s5.giftsOpened === s4.giftsOpened && s5.thanksNotes === s4.thanksNotes, `opened=${s5.giftsOpened} thanks=${s5.thanksNotes}`);

  await json(`/api/gifts/${own.id}/simulate-spend`, { method: 'POST', body: JSON.stringify({ amount_usd: 4.5, merchant: 'LOST UPDATE' }) });
  await json(`/api/gifts/${own.id}/simulate-spend`, { method: 'POST', body: JSON.stringify({ amount_usd: 2, merchant: 'CORNER BAKERY' }) });
  await new Promise((r) => setTimeout(r, 1500));
  const kept = (await json(`/api/gifts/${own.id}`)).body.gift;
  check('confirmed purchases survive a stale sandbox read', kept.card.balance === 23.5 && kept.transactions.filter((t) => t.amount < 0).length === 2, `balance=$${kept.card.balance} purchases=${kept.transactions.filter((t) => t.amount < 0).length}`);

  const demo = (await json('/api/gifts', { method: 'POST', headers: { 'X-Tada-Role': 'builder' }, body: JSON.stringify({ amount: 25, recipient: 'Sam', sender: 'Mevlana' }) })).body?.gift;
  const s6 = (await json('/api/stats')).body.stats;
  check('builder demo is not counted as usage', Boolean(demo?.id) && s6.giftsWrapped === s5.giftsWrapped, `wrapped=${s6.giftsWrapped}`);

  const wall = await json('/api/gallery');
  const wallText = JSON.stringify(wall.body);
  check('gallery hides visitor names, note and link', ![pubGift.id, own.id, 'Lena', 'Omar', 'Just for Lena'].some((s) => wallText.includes(s)) && wall.body.gifts.some((g) => !g.id));
  check('gallery links builder demos', wall.body.gifts.some((g) => g.id === demo.id && g.sender === 'Mevlana'));
}
} else {
  check('counter loop skipped on production (SKIP_COUNTER_TEST=1)', true);
}

const gallery = await json('/api/gallery');
check('GET /api/gallery 200 + excludes smoke gift', gallery.status === 200 && Array.isArray(gallery.body?.gifts) && !gallery.body.gifts.some((g) => g.id === gift.id));

const missing = await json('/api/gifts/does-not-exist');
check('GET unknown gift 404 JSON', missing.status === 404 && missing.body?.error?.code === 'GIFT_NOT_FOUND');

const badAmount = await json('/api/gifts', { method: 'POST', body: JSON.stringify({ amount: 2 }) });
check('POST bad amount 400', badAmount.status === 400 && badAmount.body?.error?.code === 'BAD_AMOUNT');

const nf = await fetch(BASE + '/definitely-not-a-page');
check('Unknown page serves friendly 404', nf.status === 404 && (await nf.text()).includes('Nothing wrapped here'));

/* webhook signature checks */
const badWebhook = await json('/api/webhooks/vibed', {
  method: 'POST',
  headers: { 'X-Vibed-Signature': 'deadbeef' },
  body: JSON.stringify({ id: 'smoke-bad-' + Date.now(), type: 'test.ping', data: {} }),
});
check('Webhook rejects bad signature when secret set', WEBHOOK_SECRET ? badWebhook.status === 401 : [200, 401].includes(badWebhook.status), `status=${badWebhook.status}`);
if (WEBHOOK_SECRET) {
  const raw = JSON.stringify({ id: 'smoke-good-' + Date.now(), type: 'test.ping', data: { livemode: false } });
  const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
  const res = await fetch(BASE + '/api/webhooks/vibed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Vibed-Signature': sig, 'X-Vibed-Event': 'test.ping' },
    body: raw,
  });
  check('Webhook accepts valid HMAC signature', res.status === 200, `status=${res.status}`);
}

console.log(`\n${results.length - failed}/${results.length} checks passed in ${Date.now() - t0}ms`);
if (failed) process.exit(1);
