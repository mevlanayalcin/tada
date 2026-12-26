import {
  $, esc, fmtMoney, giftCardHTML, txListHTML, eventsHTML,
  formatNumber, api, confetti, shareUrl, paymentReceiptHTML,
} from './ui.js';

const state = {
  id: null,
  gift: null,
  events: [],
  opened: false,
  busy: false,
  pollTimer: null,
  walletOpen: false,
  revealOpen: false,
  walletData: null,
  revealData: null,
  walletError: null,
  revealError: null,
  thanksError: null,
  thanksSent: false,
};

const stage = $('#giftStage');

function giftUrl() { return `${location.origin}/gift/${state.id}`; }

function envelopeSVG() {
  return `
  <svg class="gift-envelope" viewBox="0 0 320 230" role="img" aria-label="A wrapped gift">
    <rect x="34" y="58" width="252" height="150" rx="20" fill="#FF5F45" stroke="#14122B" stroke-width="6"/>
    <g transform="rotate(-4 160 120)">
      <rect x="76" y="28" width="168" height="106" rx="14" fill="#FFD84A" stroke="#14122B" stroke-width="6"/>
      <text x="96" y="80" font-family="Bricolage Grotesque, DM Sans, sans-serif" font-weight="800" font-size="36" fill="#14122B">tada</text>
      <circle cx="214" cy="62" r="12" fill="#2C3BFF" stroke="#14122B" stroke-width="5"/>
    </g>
    <path d="M34 78 L160 156 L286 78 L286 188 Q286 208 266 208 L54 208 Q34 208 34 188 Z" fill="#FF5F45" stroke="#14122B" stroke-width="6" stroke-linejoin="round"/>
    <path d="M34 78 L160 156 L286 78" fill="none" stroke="#14122B" stroke-width="6" stroke-linejoin="round"/>
    <circle cx="160" cy="156" r="30" fill="#FFD84A" stroke="#14122B" stroke-width="6"/>
    <path d="M160 142 l4.5 9.5 10.5 1.4 -7.6 7.3 1.9 10.3 -9.3 -5 -9.3 5 1.9 -10.3 -7.6 -7.3 10.5 -1.4z" fill="#14122B"/>
  </svg>`;
}

function renderError(message) {
  stage.innerHTML = `
    <div class="gift-error">
      <span class="step-tag">HMM</span>
      <h1>That gift isn't here.</h1>
      <p>${esc(message || 'The link may be old, or the sandbox was reset.')}</p>
      <a class="btn btn-primary" href="/">Wrap a fresh gift <span aria-hidden="true">→</span></a>
    </div>`;
}

function markOpened() {
  if (!state.id) return Promise.resolve();
  return api(`/api/gifts/${state.id}/opened`, { method: 'POST', body: '{}' }).catch(() => {});
}

function renderIntro() {
  const g = state.gift;
  const ready = g.status === 'ready' || g.status === 'activating';
  const waiting = g.status === 'awaiting_payment';
  stage.innerHTML = `
    <div class="gift-intro">
      ${envelopeSVG()}
      <span class="gift-kicker">A GIFT FOR ${esc((g.recipient || 'YOU').toUpperCase())}</span>
      <h1>${esc(g.sender)} wrapped you a gift.</h1>
      <div class="gift-amount-preview">$${fmtMoney(g.amount)} · sandbox demo funds</div>
      <p>${esc(g.recipient)}, open it to preview the virtual card, the wallet link, and send a thank-you. No wallet or crypto knowledge needed to open it.</p>
      ${g.message ? `<div class="gift-message">“${esc(g.message)}”</div>` : ''}
      ${ready
        ? `<button class="btn btn-primary gift-open-btn" id="openGiftBtn" type="button">Open your gift <span aria-hidden="true">→</span></button>`
        : waiting
          ? `<span class="gift-ready-badge"><span class="dot"></span>Waiting for the USDC payment…</span><p>This page opens the gift automatically once the payment lands.</p>`
          : `<span class="gift-ready-badge"><span class="dot"></span>This gift is ${esc(g.status)}</span>`}
      ${!g.livemode ? `<p class="gift-sandbox-note">Sandbox · demo funds — this card can't spend and no USDC moves. Real gifts would issue a real Vibed virtual card.</p>` : ''}
    </div>`;
  const btn = $('#openGiftBtn');
  if (btn) {
    btn.addEventListener('click', async () => {
      state.opened = true;
      history.replaceState(null, '', `${location.pathname}#open`);
      markOpened();
      renderReveal({ animate: true, celebrate: true });
    });
  }
}

function renderToolOuts() {
  const revealOut = $('#revealOut');
  const walletOut = $('#walletOut');
  if (!revealOut || !walletOut) return;
  if (state.revealOpen) {
    revealOut.hidden = false;
    if (state.revealError) {
      revealOut.innerHTML = `<p style="margin:0;color:#8A1A0C;font-weight:600">${esc(state.revealError)}</p>`;
    } else if (!state.revealData) {
      revealOut.innerHTML = '<p style="margin:0;color:var(--ink-soft)">Reading card details…</p>';
    } else {
      const c = state.revealData;
      if (c.detailsUrl) {
        revealOut.innerHTML = `
          <div><strong>Secure card page</strong></div>
          <p class="tool-note">Vibed returned a single-use secure page for these details.</p>
          <a class="btn btn-ghost btn-small" href="${esc(c.detailsUrl)}" target="_blank" rel="noopener">Open card details ↗</a>`;
      } else {
        revealOut.innerHTML = `
          <div class="card-details-grid">
            <div><div class="cd-label">Card number</div><div class="cd-val">${esc(formatNumber(c.number || ''))}</div></div>
            <div><div class="cd-label">Expiry</div><div class="cd-val">${esc(c.expiry || '—')}</div></div>
            <div><div class="cd-label">CVV</div><div class="cd-val">${esc(c.cvv || '—')}</div></div>
          </div>
          <div class="tool-note">${c.livemode ? 'Only share these with yourself — it is your card.' : 'Sandbox demo card — dummy details that cannot pay anywhere.'}</div>`;
      }
    }
  } else {
    revealOut.hidden = true;
    revealOut.innerHTML = '';
  }
  if (state.walletOpen) {
    walletOut.hidden = false;
    if (state.walletError) {
      walletOut.innerHTML = `<p style="margin:0;color:#8A1A0C;font-weight:600">${esc(state.walletError)}</p>`;
    } else if (!state.walletData) {
      walletOut.innerHTML = '<p style="margin:0;color:var(--ink-soft)">Creating a fresh wallet link…</p>';
    } else {
      const w = state.walletData;
      walletOut.innerHTML = `
        <div class="wallet-flex">
          ${w.qr ? `<img src="${w.qr}" alt="QR code for the wallet link" width="108" height="108">` : ''}
          <div class="wallet-info">
            <p>${w.livemode ? 'Scan with your phone or open the link to add the card to Apple Pay / Google Pay.' : 'Sandbox test wallet link — points to example.com and cannot add a card anywhere. In live mode this returns a real Apple Pay / Google Pay link.'}</p>
            ${w.walletLink ? `<a class="btn btn-ghost btn-small" href="${esc(w.walletLink)}" target="_blank" rel="noopener">Open wallet link ↗</a>` : ''}
            ${w.walletLink ? `<code class="wallet-link" style="margin-top:8px">${esc(w.walletLink)}</code>` : ''}
          </div>
        </div>`;
    }
  } else {
    walletOut.hidden = true;
    walletOut.innerHTML = '';
  }
}

function thanksListHTML(g) {
  const notes = g.thanks || [];
  if (!notes.length) return '';
  return notes.map((n) => `<li class="thanks-item"><strong>${esc(n.from)}</strong> wrote: “${esc(n.message)}”</li>`).join('');
}

function renderReveal({ animate = false, celebrate = false, bump = false } = {}) {
  const g = state.gift;
  if (!g) return;
  const frozen = Boolean(g.card?.frozen);
  const wallet = g.card?.walletMethod;
  const sandbox = !g.livemode;
  stage.innerHTML = `
    <div class="gift-reveal-head">
      <div>
        <span class="step-tag">${sandbox ? 'SANDBOX DEMO · CARD CANNOT SPEND' : 'GIFT UNWRAPPED'}</span>
        <h2>${esc(g.recipient)}, it's yours.</h2>
      </div>
      <span class="gift-ready-badge"><span class="dot"></span>${frozen ? 'Frozen' : 'Active'}</span>
    </div>
    <div class="gift-card-slot" id="giftCardSlot">${giftCardHTML(g, { animate, bump })}</div>
    ${sandbox ? '<div class="sandbox-tag sandbox-tag--gift"><span class="tag-hole" aria-hidden="true"></span><div><strong>Sandbox · demo funds.</strong> This card can\'t spend and no USDC moves. Live mode is built to issue real Vibed virtual cards.</div></div>' : ''}
    <div id="giftReceiptSlot">${paymentReceiptHTML(g)}</div>
    <div class="gift-actions">
      ${wallet !== 'none' ? `<button class="chip-btn" id="walletBtn" type="button">${sandbox ? 'Preview wallet link (sandbox)' : 'Add to Apple Pay / Google Pay'}</button>` : ''}
      <button class="chip-btn" id="revealBtn" type="button">Show card details</button>
      <button class="chip-btn" id="spendBtn" type="button" ${Number(g.card?.balance ?? 0) < 4.5 ? 'disabled' : ''}>${sandbox ? 'Demo: simulate a $4.50 coffee' : 'Demo: buy a $4.50 coffee'}</button>
      <button class="chip-btn ${frozen ? 'is-on' : ''}" id="freezeBtn" type="button">${frozen ? 'Unfreeze card' : 'Freeze card'}</button>
      <button class="chip-btn" id="copyGiftBtn" type="button">Copy gift link</button>
    </div>
    <div class="tool-out" id="revealOut" hidden></div>
    <div class="tool-out" id="walletOut" hidden></div>
    <div class="gift-section-title">Card activity</div>
    <ul class="tx-list" id="txList">${txListHTML(g.transactions || [])}</ul>
    <div class="gift-section-title"><span class="dot"></span>Live Vibed events</div>
    <ul class="gift-events" id="eventsList">${eventsHTML(state.events)}</ul>
    <div class="thanks-box">
      <div class="gift-section-title" style="margin-top:0">Say thanks</div>
      <ul class="thanks-list" id="thanksList">${thanksListHTML(g)}</ul>
      <form class="thanks-form" id="thanksForm" autocomplete="off">
        <input id="thanksFrom" type="text" maxlength="28" value="${esc(g.recipient || '')}" placeholder="Your name" aria-label="Your name">
        <input id="thanksMessage" type="text" maxlength="140" placeholder="Write a short thank-you note…" aria-label="Thank-you note">
        <button class="btn btn-primary btn-small" type="submit" id="thanksBtn">Send note</button>
      </form>
      <div class="thanks-note" id="thanksMsg" aria-live="polite"></div>
    </div>
    <div class="live-cta">Want a real gift? <a href="https://x.com/birmorvanpir" target="_blank" rel="noopener">Tell me on X ↗</a></div>
    <div class="live-cta">Would you use this? Tada is in the Vibed Hackathon. <a href="https://vibed.cards/hackathon#projects" target="_blank" rel="noopener">See it on the voting list ↗</a></div>
    <div class="gift-share-row">
      <a class="link-quiet" id="shareGiftBtn" href="${esc(shareUrl(
        'Someone sent me a gift with Tada — a virtual card in a gift link, built on @vibedcards white-label Cards API for the @solana hackathon. See the sandbox demo:',
        giftUrl(),
      ))}" target="_blank" rel="noopener">Share on X ↗</a>
      <a class="link-quiet" href="/">Wrap one for someone else →</a>
    </div>
    ${!g.livemode ? `<p class="gift-sandbox-note">Sandbox demo card · dummy details, simulated payment · ${esc(g.id)}</p>` : ''}`;

  const walletBtn = $('#walletBtn');
  if (walletBtn) walletBtn.addEventListener('click', onWallet);
  $('#revealBtn')?.addEventListener('click', onReveal);
  $('#spendBtn')?.addEventListener('click', onSpend);
  $('#freezeBtn')?.addEventListener('click', onFreeze);
  $('#copyGiftBtn')?.addEventListener('click', onCopyLink);
  $('#thanksForm')?.addEventListener('submit', onThanks);
  renderToolOuts();
  if (celebrate) confetti(130);
}

function patchReveal() {
  const g = state.gift;
  if (!g || !state.opened) return;
  const slot = $('#giftCardSlot');
  if (slot) slot.innerHTML = giftCardHTML(g);
  const receipt = $('#giftReceiptSlot');
  if (receipt) receipt.innerHTML = paymentReceiptHTML(g);
  const tx = $('#txList');
  if (tx) tx.innerHTML = txListHTML(g.transactions || []);
  const ev = $('#eventsList');
  if (ev) ev.innerHTML = eventsHTML(state.events);
  const th = $('#thanksList');
  if (th) th.innerHTML = thanksListHTML(g);
  const freezeBtn = $('#freezeBtn');
  if (freezeBtn) {
    const frozen = Boolean(g.card?.frozen);
    freezeBtn.textContent = frozen ? 'Unfreeze card' : 'Freeze card';
    freezeBtn.classList.toggle('is-on', frozen);
  }
  const spendBtn = $('#spendBtn');
  if (spendBtn) spendBtn.disabled = Number(g.card?.balance ?? 0) < 4.5 || state.busy;
  const badge = stage.querySelector('.gift-ready-badge');
  if (badge) badge.innerHTML = `<span class="dot"></span>${g.card?.frozen ? 'Frozen' : 'Active'}`;
}

function applyData(data) {
  const prev = state.gift;
  state.gift = data.gift;
  state.events = data.events || [];
  if (!prev) {
    if (state.opened) renderReveal({ animate: false });
    else renderIntro();
    return;
  }
  if (state.opened) {
    const changed = JSON.stringify(prev.card) !== JSON.stringify(state.gift.card)
      || JSON.stringify(prev.transactions) !== JSON.stringify(state.gift.transactions)
      || JSON.stringify(prev.thanks) !== JSON.stringify(state.gift.thanks)
      || prev.status !== state.gift.status;
    if (changed) patchReveal();
    else {
      const ev = $('#eventsList');
      if (ev) ev.innerHTML = eventsHTML(state.events);
    }
  } else {
    const wasReady = prev.status === 'ready' || prev.status === 'activating';
    const isReady = state.gift.status === 'ready' || state.gift.status === 'activating';
    if (!wasReady || isReady !== wasReady || prev.status !== state.gift.status) renderIntro();
  }
}

async function onReveal() {
  if (!state.gift) return;
  state.revealOpen = true;
  state.revealError = null;
  state.revealData = null;
  renderToolOuts();
  try {
    const { card } = await api(`/api/gifts/${state.id}/reveal`, { method: 'POST', body: '{}' });
    state.revealData = card;
  } catch (err) {
    state.revealError = err.message;
  }
  renderToolOuts();
}

async function onWallet() {
  if (!state.gift) return;
  state.walletOpen = true;
  state.walletError = null;
  state.walletData = null;
  renderToolOuts();
  try {
    const res = await api(`/api/gifts/${state.id}/wallet-code`, { method: 'POST', body: '{}' });
    state.walletData = res;
  } catch (err) {
    state.walletError = err.message;
  }
  renderToolOuts();
}

async function onSpend() {
  if (!state.gift || state.busy) return;
  state.busy = true;
  const btn = $('#spendBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await api(`/api/gifts/${state.id}/simulate-spend`, {
      method: 'POST',
      body: JSON.stringify({ amount_usd: 4.5, merchant: 'BLUE BOTTLE COFFEE' }),
    });
    state.gift.card = res.card;
    state.gift.transactions = [res.transaction, ...(state.gift.transactions || []).filter((t) => t.id !== res.transaction.id)];
    const slot = $('#giftCardSlot');
    if (slot) slot.innerHTML = giftCardHTML(state.gift, { bump: true });
    const tx = $('#txList');
    if (tx) tx.innerHTML = txListHTML(state.gift.transactions, { highlightId: res.transaction.id });
    confetti(40);
  } catch (err) {
    state.revealOpen = true;
    state.revealError = err.message;
    renderToolOuts();
  } finally {
    state.busy = false;
    const sb = $('#spendBtn');
    if (sb) {
      sb.disabled = Number(state.gift.card?.balance ?? 0) < 4.5;
      sb.textContent = state.gift.transactions?.some((t) => Number(t.amount) < 0)
        ? 'Demo: simulate another $4.50 coffee'
        : 'Demo: simulate a $4.50 coffee';
    }
  }
}

async function onFreeze() {
  if (!state.gift || state.busy) return;
  state.busy = true;
  const frozen = Boolean(state.gift.card?.frozen);
  try {
    const res = await api(`/api/gifts/${state.id}/${frozen ? 'unfreeze' : 'freeze'}`, { method: 'POST', body: '{}' });
    state.gift.card = res.card;
    patchReveal();
  } catch (err) {
    state.revealOpen = true;
    state.revealError = err.message;
    renderToolOuts();
  } finally {
    state.busy = false;
  }
}

async function onCopyLink() {
  try {
    await navigator.clipboard.writeText(giftUrl());
    const btn = $('#copyGiftBtn');
    if (btn) {
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = 'Copy gift link'; }, 1600);
    }
  } catch {
    const msg = $('#thanksMsg');
    if (msg) msg.textContent = giftUrl();
  }
}

async function onThanks(event) {
  event.preventDefault();
  if (!state.gift || state.busy) return;
  const from = ($('#thanksFrom')?.value || '').trim();
  const message = ($('#thanksMessage')?.value || '').trim();
  const msgEl = $('#thanksMsg');
  if (!message) {
    if (msgEl) msgEl.textContent = 'Write a short thank-you note first.';
    return;
  }
  state.busy = true;
  const btn = $('#thanksBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await api(`/api/gifts/${state.id}/thanks`, {
      method: 'POST',
      body: JSON.stringify({ from, message }),
    });
    state.gift.thanks = res.thanks || [];
    const th = $('#thanksList');
    if (th) th.innerHTML = thanksListHTML(state.gift);
    const input = $('#thanksMessage');
    if (input) input.value = '';
    if (msgEl) msgEl.textContent = 'Thank-you note sent.';
  } catch (err) {
    if (msgEl) msgEl.textContent = err.message || 'Could not send the note.';
  } finally {
    state.busy = false;
    if (btn) btn.disabled = false;
  }
}

async function refresh() {
  try {
    const data = await api(`/api/gifts/${state.id}`);
    applyData(data);
  } catch (err) {
    if (err.status === 404 && !state.gift) renderError(err.message);
  }
}

async function init() {
  const m = location.pathname.match(/^\/gift\/([^/]+)/);
  state.id = m ? decodeURIComponent(m[1]) : null;
  state.opened = location.hash === '#open' || new URLSearchParams(location.search).get('open') === '1';
  if (!state.id) {
    renderError('No gift id in this link.');
    return;
  }
  try {
    const data = await api(`/api/gifts/${state.id}`);
    state.gift = data.gift;
    state.events = data.events || [];
    document.title = `${state.gift.sender} sent ${state.gift.recipient} a gift — Tada`;
    if (state.opened && (state.gift.status === 'ready' || state.gift.status === 'activating')) {
      markOpened();
      renderReveal({ animate: true });
    } else {
      renderIntro();
    }
  } catch (err) {
    renderError(err.status === 404 ? 'That gift link does not exist — it may have been mistyped.' : err.message);
    return;
  }
  state.pollTimer = setInterval(() => {
    if (document.hidden) return;
    refresh();
  }, state.gift.status === 'awaiting_payment' ? 2000 : 4000);
}

init();
