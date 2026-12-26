import {
  $, $$, esc, fmtMoney, timeAgo, giftCardHTML, txListHTML,
  formatNumber, api, confetti, shareUrl, paymentReceiptHTML, rememberWrapped,
} from './ui.js';

const state = {
  config: null,
  design: 'birthday',
  amount: 25,
  gift: null,
  busy: false,
  pollTimer: null,
  spendHighlight: null,
};

const els = {
  form: $('#composerForm'),
  progress: $('#progress'),
  progressSteps: $('#progressSteps'),
  progressName: $('#progressName'),
  result: $('#composerResult'),
  cardSlot: $('#cardSlot'),
  receiptSlot: $('#receiptSlot'),
  revealTitle: $('#revealTitle'),
  resultTag: $('#resultTag'),
  openGiftLink: $('#openGiftLink'),
  shareGiftLink: $('#shareGiftLink'),
  copyLinkBtn: $('#copyLinkBtn'),
  againBtn: $('#againBtn'),
  revealBtn: $('#revealBtn'),
  walletBtn: $('#walletBtn'),
  spendBtn: $('#spendBtn'),
  freezeBtn: $('#freezeBtn'),
  revealOut: $('#revealOut'),
  walletOut: $('#walletOut'),
  txList: $('#txList'),
  apiLog: $('#apiLog'),
  apiLogList: $('#apiLogList'),
  error: $('#composerError'),
  wrapBtn: $('#wrapBtn'),
  modeBadge: $('#modeBadge'),
  navMode: $('#navMode'),
  priceGet: $('#priceGet'),
  pricePay: $('#pricePay'),
  priceSub: $('#priceSub'),
  recipient: $('#recipient'),
  sender: $('#sender'),
  note: $('#note'),
  amountInput: $('#amountInput'),
  livePayment: $('#livePayment'),
  resultActions: $('#resultActions'),
  resultTools: $('#resultTools'),
};

function currentAmount() {
  const raw = Number(els.amountInput.value);
  if (!Number.isFinite(raw)) return state.amount;
  return Math.min(500, Math.max(10, Math.round(raw)));
}

function computeQuote(amount) {
  const p = state.config?.pricing;
  const cardIssue = Number(p?.card_issue_usd ?? 20.1);
  const feePct = Number(p?.topup_fee_percent ?? 3);
  const fixed = Number(p?.topup_fixed_fee_usd ?? 0);
  const fee = Math.round(((amount * feePct) / 100 + fixed) * 100) / 100;
  return { amount, cardIssue, feePct, fee, total: Math.round((cardIssue + amount + fee) * 100) / 100 };
}

function updatePrice() {
  const amount = currentAmount();
  const name = (els.recipient.value || 'Sam').trim() || 'Sam';
  const q = computeQuote(amount);
  els.priceGet.textContent = `${name} gets $${fmtMoney(amount)}`;
  els.pricePay.textContent = `${state.config?.mode === 'live' ? 'Total' : 'Simulated total'} $${fmtMoney(q.total)}`;
  els.priceSub.textContent = `$${fmtMoney(q.cardIssue)} new virtual card + ${q.feePct}% load${state.config?.mode === 'live' ? '' : ' · simulated USDC in sandbox'}`;
}

function setDesign(design) {
  state.design = design;
  $$('.design').forEach((b) => {
    const on = b.dataset.design === design;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}

function setAmount(amount) {
  state.amount = amount;
  els.amountInput.value = String(amount);
  $$('.amount[data-amount]').forEach((b) => {
    const on = Number(b.dataset.amount) === amount;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  updatePrice();
}

function showError(msg) {
  els.error.textContent = msg;
  els.error.hidden = false;
}

function clearError() {
  els.error.hidden = true;
  els.error.textContent = '';
}

function setProgressStep(index) {
  $$('#progressSteps li').forEach((li) => {
    const i = Number(li.dataset.step);
    li.classList.toggle('is-done', i < index);
    li.classList.toggle('is-active', i === index);
  });
}

function startProgress(name) {
  els.progressName.textContent = name;
  els.progress.hidden = false;
  els.form.hidden = true;
  els.result.hidden = true;
  els.apiLog.hidden = true;
  setProgressStep(0);
  clearInterval(state.progressTimer);
  let step = 0;
  state.progressTimer = setInterval(() => {
    step = Math.min(step + 1, 3);
    setProgressStep(step);
  }, 380);
}

function stopProgress() {
  clearInterval(state.progressTimer);
  $$('#progressSteps li').forEach((li) => {
    li.classList.remove('is-active');
    li.classList.add('is-done');
  });
}

function resetComposer() {
  clearInterval(state.pollTimer);
  state.gift = null;
  els.form.hidden = false;
  els.progress.hidden = true;
  els.result.hidden = true;
  els.apiLog.hidden = true;
  els.revealOut.hidden = true;
  els.walletOut.hidden = true;
  els.livePayment.hidden = true;
  els.livePayment.innerHTML = '';
  if (els.receiptSlot) els.receiptSlot.innerHTML = '';
  clearError();
  els.wrapBtn.disabled = false;
  els.wrapBtn.querySelector('.btn-label').textContent = 'Wrap it';
  updatePrice();
  fetchGallery();
}

function renderCard({ animate = false, bump = false } = {}) {
  if (!state.gift) return;
  els.cardSlot.innerHTML = giftCardHTML(state.gift, { animate, bump });
}

function renderTx(highlightId = null) {
  const txs = state.gift?.transactions || [];
  if (!txs.length) {
    els.txList.innerHTML = '';
    return;
  }
  els.txList.innerHTML = txListHTML(txs, { highlightId });
}

function renderApiLog(gift) {
  const steps = gift?.steps || [];
  if (!steps.length) {
    els.apiLog.hidden = true;
    return;
  }
  els.apiLog.hidden = false;
  els.apiLogList.innerHTML = steps.map((s) => `
    <li>
      <span class="m">${esc(s.method)}</span>
      <span>${esc(s.path)}</span>
      <span class="ms">${esc(s.ms)}ms ✓</span>
    </li>`).join('');
}

function updateToolsState() {
  const g = state.gift;
  if (!g) return;
  const frozen = Boolean(g.card?.frozen);
  els.freezeBtn.textContent = frozen ? 'Unfreeze card' : 'Freeze card';
  els.freezeBtn.classList.toggle('is-on', frozen);
  const balance = Number(g.card?.balance ?? 0);
  els.spendBtn.disabled = balance < 4.5;
  els.spendBtn.textContent = g.transactions?.some((t) => Number(t.amount) < 0)
    ? 'Demo: simulate another $4.50 coffee'
    : 'Demo: simulate a $4.50 coffee';
  const wallet = g.card?.walletMethod;
  els.walletBtn.hidden = wallet === 'none';
  els.walletBtn.textContent = g.livemode ? 'Add to Apple Pay / Google Pay' : 'Preview wallet link (sandbox)';
}

function showResult(gift) {
  state.gift = gift;
  els.form.hidden = true;
  els.progress.hidden = true;
  els.livePayment.hidden = true;
  els.livePayment.innerHTML = '';
  els.result.hidden = false;
  els.error.hidden = true;
  if (els.resultTools) els.resultTools.hidden = false;
  if (els.resultActions) els.resultActions.hidden = false;
  els.revealOut.hidden = true;
  els.walletOut.hidden = true;
  els.revealOut.innerHTML = '';
  els.walletOut.innerHTML = '';

  const name = gift.recipient || 'Sam';
  els.revealTitle.textContent = gift.livemode ? `${name}'s card is live` : `${name}'s sandbox card is ready`;
  els.resultTag.textContent = gift.livemode ? 'GIFT READY' : 'SANDBOX DEMO · CARD CANNOT SPEND';
  renderCard({ animate: true });
  if (els.receiptSlot) els.receiptSlot.innerHTML = paymentReceiptHTML(gift);
  renderTx();
  renderApiLog(gift);
  updateToolsState();

  const url = `${location.origin}/gift/${gift.id}`;
  els.openGiftLink.href = `/gift/${gift.id}`;
  els.openGiftLink.innerHTML = `Open ${esc(name)}'s gift page <span aria-hidden="true">→</span>`;
  els.shareGiftLink.href = shareUrl(
    `I just wrapped a gift with Tada — a virtual card in a gift link, built on @vibedcards white-label Cards API for the @solana hackathon. Try the sandbox demo:`,
    url,
  );
  confetti(120);
  fetchGallery();
  fetchStats();
  const composer = document.getElementById('composer');
  if (composer && typeof composer.scrollIntoView === 'function') {
    setTimeout(() => composer.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }
}

function showLivePayment(gift) {
  state.gift = gift;
  els.form.hidden = true;
  els.progress.hidden = true;
  els.result.hidden = false;
  els.cardSlot.innerHTML = giftCardHTML(gift, { animate: true });
  els.revealTitle.textContent = 'Almost wrapped — pay in USDC';
  els.resultTag.textContent = 'WAITING FOR USDC';
  els.resultTools.hidden = true;
  els.resultActions.hidden = true;
  els.txList.innerHTML = '';
  els.apiLog.hidden = true;
  const p = gift.payment || {};
  els.livePayment.hidden = false;
  els.livePayment.innerHTML = `
    <h3>Send $${fmtMoney(p.payAmount ?? 0)} in USDC on Solana</h3>
    <p>The card is issued and loaded automatically as soon as the payment lands. This page updates itself.</p>
    <div class="pay-row">
      ${p.checkoutUrl ? `<a class="btn btn-primary btn-small" href="${esc(p.checkoutUrl)}" target="_blank" rel="noopener">Open Vibed checkout ↗</a>` : ''}
      ${p.solanaPayUrl ? `<a class="btn btn-ghost btn-small" href="${esc(p.solanaPayUrl)}">Solana Pay link</a>` : ''}
    </div>
    <p style="margin-top:10px">Payment address: <code>${esc(p.payAddress || '')}</code></p>
    <p>Status: <strong id="livePayStatus">${esc(gift.status)}</strong></p>`;
  startPolling(gift.id, true);
}

async function pollGift(giftId, liveMode = false) {
  try {
    const { gift } = await api(`/api/gifts/${giftId}`);
    if (!state.gift || state.gift.id !== giftId) return;
    state.gift = gift;
    if (gift.status === 'ready' || gift.status === 'activating') {
      if (liveMode) {
        stopPolling();
        els.resultTools.hidden = false;
        els.resultActions.hidden = false;
        showResult(gift);
      }
    } else if (liveMode && gift.status === 'awaiting_payment') {
      const statusEl = $('#livePayStatus');
      if (statusEl) statusEl.textContent = 'waiting for USDC…';
    }
  } catch { /* keep polling */ }
}

function startPolling(giftId, liveMode = false) {
  stopPolling();
  state.pollTimer = setInterval(() => pollGift(giftId, liveMode), liveMode ? 2000 : 5000);
}

function stopPolling() {
  clearInterval(state.pollTimer);
  state.pollTimer = null;
}

async function wrapGift(event) {
  event.preventDefault();
  if (state.busy) return;
  clearError();
  const amount = currentAmount();
  if (!Number.isFinite(amount) || amount < 10 || amount > 500) {
    showError('Pick an amount between $10 and $500.');
    return;
  }
  const recipient = (els.recipient.value || 'Sam').trim().slice(0, 28) || 'Sam';
  const sender = (els.sender.value || 'A friend').trim().slice(0, 28) || 'A friend';
  const message = (els.note?.value || '').trim().slice(0, 140);
  state.busy = true;
  els.wrapBtn.disabled = true;
  els.wrapBtn.querySelector('.btn-label').textContent = 'Wrapping…';
  startProgress(recipient);
  try {
    const { gift } = await api('/api/gifts', {
      method: 'POST',
      body: JSON.stringify({ amount, design: state.design, recipient, sender, message }),
    });
    rememberWrapped(gift.id);
    stopProgress();
    await new Promise((r) => setTimeout(r, 260));
    if (gift.status === 'ready' || gift.card) {
      showResult(gift);
      startPolling(gift.id, false);
    } else if (gift.status === 'awaiting_payment') {
      showLivePayment(gift);
    } else {
      throw new Error('The gift could not be wrapped. Try again.');
    }
  } catch (err) {
    stopProgress();
    els.progress.hidden = true;
    els.form.hidden = false;
    els.wrapBtn.disabled = false;
    els.wrapBtn.querySelector('.btn-label').textContent = 'Wrap it';
    showError(err.message || 'Something went wrong while wrapping the gift.');
  } finally {
    state.busy = false;
  }
}

async function onReveal() {
  if (!state.gift) return;
  els.revealOut.hidden = false;
  els.revealOut.innerHTML = '<p style="margin:0;color:var(--ink-soft)">Reading card details…</p>';
  try {
    const { card } = await api(`/api/gifts/${state.gift.id}/reveal`, { method: 'POST', body: '{}' });
    if (card.detailsUrl) {
      els.revealOut.innerHTML = `
        <div><strong>Secure card page</strong></div>
        <p class="tool-note">Vibed returned a single-use secure page for these details.</p>
        <a class="btn btn-ghost btn-small" href="${esc(card.detailsUrl)}" target="_blank" rel="noopener">Open card details ↗</a>`;
      return;
    }
    const num = formatNumber(card.number || '');
    els.revealOut.innerHTML = `
      <div class="card-details-grid">
        <div><div class="cd-label">Card number</div><div class="cd-val">${esc(num)}</div></div>
        <div><div class="cd-label">Expiry</div><div class="cd-val">${esc(card.expiry || '—')}</div></div>
        <div><div class="cd-label">CVV</div><div class="cd-val">${esc(card.cvv || '—')}</div></div>
      </div>
      <div class="tool-note">${card.livemode ? 'Only share these with the gift recipient.' : 'Sandbox demo card — dummy details that cannot pay anywhere.'}</div>`;
  } catch (err) {
    els.revealOut.innerHTML = `<p style="margin:0;color:#8A1A0C;font-weight:600">${esc(err.message)}</p>`;
  }
}

async function onWallet() {
  if (!state.gift) return;
  els.walletOut.hidden = false;
  els.walletOut.innerHTML = '<p style="margin:0;color:var(--ink-soft)">Creating a fresh wallet link…</p>';
  try {
    const res = await api(`/api/gifts/${state.gift.id}/wallet-code`, { method: 'POST', body: '{}' });
    els.walletOut.innerHTML = `
      <div class="wallet-flex">
        ${res.qr ? `<img src="${res.qr}" alt="QR code for the wallet link" width="108" height="108">` : ''}
        <div class="wallet-info">
          <p>${res.livemode ? 'Scan with the phone or open the link to add the card to Apple Pay / Google Pay.' : 'Sandbox test wallet link — points to example.com and cannot add a card anywhere. In live mode this returns a real Apple Pay / Google Pay link.'}</p>
          ${res.walletLink ? `<a class="btn btn-ghost btn-small" href="${esc(res.walletLink)}" target="_blank" rel="noopener">Open wallet link ↗</a>` : ''}
          ${res.walletLink ? `<code class="wallet-link" style="margin-top:8px">${esc(res.walletLink)}</code>` : ''}
        </div>
      </div>`;
  } catch (err) {
    els.walletOut.innerHTML = `<p style="margin:0;color:#8A1A0C;font-weight:600">${esc(err.message)}</p>`;
  }
}

async function onSpend() {
  if (!state.gift || state.busy) return;
  state.busy = true;
  els.spendBtn.disabled = true;
  try {
    const res = await api(`/api/gifts/${state.gift.id}/simulate-spend`, {
      method: 'POST',
      body: JSON.stringify({ amount_usd: 4.5, merchant: 'BLUE BOTTLE COFFEE' }),
    });
    state.gift.card = res.card;
    state.gift.transactions = [res.transaction, ...(state.gift.transactions || []).filter((t) => t.id !== res.transaction.id)];
    renderCard({ bump: true });
    renderTx(res.transaction.id);
    updateToolsState();
    confetti(36);
  } catch (err) {
    els.revealOut.hidden = false;
    els.revealOut.innerHTML = `<p style="margin:0;color:#8A1A0C;font-weight:600">${esc(err.message)}</p>`;
  } finally {
    state.busy = false;
  }
}

async function onFreeze() {
  if (!state.gift || state.busy) return;
  state.busy = true;
  const frozen = Boolean(state.gift.card?.frozen);
  try {
    const res = await api(`/api/gifts/${state.gift.id}/${frozen ? 'unfreeze' : 'freeze'}`, { method: 'POST', body: '{}' });
    state.gift.card = res.card;
    renderCard();
    updateToolsState();
  } catch (err) {
    els.revealOut.hidden = false;
    els.revealOut.innerHTML = `<p style="margin:0;color:#8A1A0C;font-weight:600">${esc(err.message)}</p>`;
  } finally {
    state.busy = false;
  }
}

function fmtSince(iso) {
  try {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return '26 Dec 2026';
  }
}

async function fetchStats() {
  try {
    const { stats } = await api('/api/stats');
    if (!stats) return;
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val); };
    set('statWrapped', stats.giftsWrapped ?? 0);
    set('statOpened', stats.giftsOpened ?? 0);
    set('statThanks', stats.thanksNotes ?? 0);
    set('statSince', `since ${fmtSince(stats.since)}`);
    $('#statsStrip').hidden = !stats.giftsWrapped;
  } catch { /* counters are optional */ }
}

async function fetchGallery() {
  const wrap = $('#gallery');
  if (!wrap) return;
  try {
    const { gifts } = await api('/api/gallery');
    if (!gifts.length) {
      wrap.innerHTML = '<div class="gallery-empty">No sandbox gifts yet — yours can be the first.</div>';
      return;
    }
    wrap.innerHTML = gifts.slice(0, 8).map((g) => {
      const tag = g.id ? `a href="/gift/${esc(g.id)}"` : 'div';
      return `
      <${tag} class="gallery-item">
        <div class="gallery-mini mini-${esc(g.design)}"></div>
        <div class="gallery-meta"><span>${g.id ? esc(g.recipient) : 'Visitor gift'} · $${esc(g.amount)}</span><span>${esc(timeAgo(g.createdAt))}</span></div>
        <div class="gallery-sub">${g.id ? `from ${esc(g.sender)} · builder demo` : 'names and note hidden'}</div>
      </${g.id ? 'a' : 'div'}>`;
    }).join('');
  } catch {
    wrap.innerHTML = '<div class="gallery-empty">Gallery is taking a quick nap.</div>';
  }
}

function wire() {
  $$('.design').forEach((b) => b.addEventListener('click', () => setDesign(b.dataset.design)));
  $$('.amount[data-amount]').forEach((b) => b.addEventListener('click', () => setAmount(Number(b.dataset.amount))));
  els.amountInput.addEventListener('input', () => {
    $$('.amount[data-amount]').forEach((b) => {
      b.classList.toggle('is-active', Number(b.dataset.amount) === Number(els.amountInput.value));
      b.setAttribute('aria-checked', Number(b.dataset.amount) === Number(els.amountInput.value) ? 'true' : 'false');
    });
    updatePrice();
  });
  els.amountInput.addEventListener('blur', () => {
    els.amountInput.value = String(currentAmount());
    updatePrice();
  });
  els.recipient.addEventListener('input', updatePrice);
  els.form.addEventListener('submit', wrapGift);
  els.revealBtn.addEventListener('click', onReveal);
  els.walletBtn.addEventListener('click', onWallet);
  els.spendBtn.addEventListener('click', onSpend);
  els.freezeBtn.addEventListener('click', onFreeze);
  els.againBtn.addEventListener('click', resetComposer);
  els.copyLinkBtn.addEventListener('click', async () => {
    if (!state.gift) return;
    const url = `${location.origin}/gift/${state.gift.id}`;
    try {
      await navigator.clipboard.writeText(url);
      els.copyLinkBtn.textContent = 'Copied!';
      setTimeout(() => { els.copyLinkBtn.textContent = 'Copy link'; }, 1600);
    } catch {
      els.copyLinkBtn.textContent = url;
    }
  });
}

async function init() {
  wire();
  try {
    const cfg = await api('/api/config');
    state.config = cfg;
    const label = cfg.mode === 'live' ? 'Live · USDC' : 'Sandbox demo';
    els.modeBadge.textContent = cfg.mode === 'live' ? 'Live' : 'Sandbox';
    els.modeBadge.classList.toggle('is-live', cfg.mode === 'live');
    els.navMode.textContent = label;
  } catch {
    els.modeBadge.textContent = 'Sandbox';
  }
  setAmount(25);
  updatePrice();
  fetchGallery();
  fetchStats();
}

init();
