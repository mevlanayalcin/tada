export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function fmtMoney(n) {
  const v = Number(n || 0);
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function timeAgo(ts) {
  const sec = Math.max(1, Math.round((Date.now() - Number(ts)) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.round(hr / 24)}d ago`;
}

export function shortTime(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  } catch {
    return '';
  }
}

export function formatNumber(num) {
  return String(num || '').replace(/\s/g, '').replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function cardHeadline(g) {
  const name = g.recipient || 'friend';
  switch (g.design) {
    case 'thankyou': return `Thank you, ${name}.`;
    case 'newyear': return `New year, new card, ${name}.`;
    case 'justbecause': return `Just because, ${name}.`;
    case 'birthday':
    default: return `Happy birthday, ${name}!`;
  }
}

export function giftCardHTML(g, { compact = false, animate = false, bump = false } = {}) {
  const design = ['birthday', 'thankyou', 'newyear', 'justbecause'].includes(g.design) ? g.design : 'birthday';
  const balance = g.card?.balance ?? g.amount;
  const last4 = g.card?.last4 || '••••';
  const frozen = Boolean(g.card?.frozen);
  const wallet = !g.livemode
    ? 'Sandbox · demo funds'
    : (g.card?.walletMethod === 'link' ? 'Apple Pay ready' : 'Online card');
  return `
    <div class="gcard gcard--${design}${compact ? ' gcard--compact' : ''}${animate ? ' animate-in' : ''}${frozen ? ' is-frozen' : ''}">
      <div class="gcard-pattern" aria-hidden="true"></div>
      <div class="gcard-top">
        <span class="gcard-brand">tada<span class="spark">✦</span></span>
        <span class="gcard-kind">VIRTUAL CARD</span>
      </div>
      <div class="gcard-mid">
        <div class="gcard-headline">${esc(cardHeadline(g))}</div>
        <div class="gcard-amount${bump ? ' bump' : ''}">$${fmtMoney(balance)}</div>
      </div>
      <div class="gcard-bottom">
        <div class="gcard-num">•••• •••• •••• ${esc(last4)}</div>
        <div class="gcard-meta">
          <span>${g.sender ? `From ${esc(g.sender)}` : 'Vibed virtual card'}</span>
          <span class="gcard-wallet">${wallet}</span>
        </div>
      </div>
      ${frozen ? '<div class="gcard-frozen">FROZEN</div>' : ''}
    </div>`;
}

export function paymentReceiptHTML(g) {
  const p = g?.payment;
  if (!p) return '';
  const sandbox = !g.livemode || p.simulated;
  const rows = [
    ['Payment ID', p.id || '—'],
    ['Status', p.status || g.status || '—'],
    ['Gift amount', `$${fmtMoney(g.amount)}`],
  ];
  if (p.priceUsd != null) rows.push(['Total charged', `$${fmtMoney(p.priceUsd)}`]);
  rows.push(['Network', `${p.currency || 'USDC'} on Solana${sandbox ? ' (sandbox)' : ''}`]);
  if (!sandbox && p.payAddress) rows.push(['Pay address', p.payAddress]);
  const liveLinks = [];
  if (!sandbox && p.checkoutUrl) liveLinks.push(`<a class="receipt-link" href="${esc(p.checkoutUrl)}" target="_blank" rel="noopener">checkout ↗</a>`);
  if (!sandbox && p.solanaPayUrl) liveLinks.push(`<a class="receipt-link" href="${esc(p.solanaPayUrl)}" target="_blank" rel="noopener">Solana Pay ↗</a>`);
  if (!sandbox && p.signature) liveLinks.push(`<a class="receipt-link" href="https://solscan.io/tx/${encodeURIComponent(p.signature)}" target="_blank" rel="noopener">Solscan ↗</a>`);
  return `<div class="receipt ${sandbox ? 'receipt--sandbox' : 'receipt--live'}">
    <div class="receipt-head"><span>USDC ON SOLANA</span><span class="receipt-stamp">${sandbox ? 'SANDBOX · DEMO FUNDS' : 'LIVE'}</span></div>
    <div class="receipt-title">Payment receipt</div>
    ${rows.map(([k, v]) => `<div class="receipt-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('')}
    ${sandbox
      ? '<div class="receipt-note">Simulated payment: no on-chain transaction. In live mode the giver pays real USDC on Solana through Vibed\'s checkout.</div>'
      : `<div class="receipt-note">Paid in USDC on Solana${liveLinks.length ? ' · ' + liveLinks.join(' · ') : ''}</div>`}
  </div>`;
}

export function txListHTML(transactions, { highlightId = null } = {}) {
  if (!transactions || !transactions.length) return '';
  return transactions.map((t) => {
    const neg = Number(t.amount) < 0;
    const cls = t.id === highlightId ? ' class="tx-new"' : '';
    return `<li${cls}>
      <div>
        <div class="tx-desc">${esc(t.description)}</div>
        <div class="tx-date">${esc(shortTime(t.date))} · ${esc(t.type || 'purchase')} · ${esc(t.status || 'success')}</div>
      </div>
      <div class="tx-amt ${neg ? 'neg' : 'pos'}">${neg ? '−' : '+'}$${fmtMoney(Math.abs(Number(t.amount)))}</div>
    </li>`;
  }).join('');
}

export function eventsHTML(events) {
  if (!events || !events.length) {
    return '<li><span class="ev-summary" style="color:var(--ink-soft);font-weight:500">Waiting for Vibed webhooks… try a demo purchase or reveal.</span></li>';
  }
  return events.map((e) => `<li>
    <span class="ev-type">${esc(e.type)}</span>
    <span class="ev-summary">${esc(e.summary)}</span>
    <span class="ev-time">${esc(shortTime(e.createdAt))}</span>
  </li>`).join('');
}

function readLocal(key) {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}

function writeLocal(key, value) {
  try { localStorage.setItem(key, value); } catch { return; }
}

const wrappedHere = () => readLocal('tada_wrapped').split(',').filter(Boolean);

if (new URLSearchParams(location.search).has('builder')) writeLocal('tada_role', 'builder');

export function rememberWrapped(id) {
  writeLocal('tada_wrapped', [id, ...wrappedHere()].slice(0, 50).join(','));
}

function viewerRole(giftId) {
  if (readLocal('tada_role') === 'builder') return 'builder';
  return wrappedHere().includes(giftId) ? 'giver' : 'visitor';
}

export async function api(path, opts = {}) {
  const giftId = path.match(/^\/api\/gifts\/([^/]+)/)?.[1];
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'X-Tada-Role': viewerRole(giftId), ...(opts.headers || {}) },
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.code = data?.error?.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

export function confetti(count = 110) {
  if (typeof window === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = document.getElementById('confettiCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const colors = ['#FFD84A', '#FF5F45', '#8EF0C4', '#C9B8FF', '#FFFFFF', '#2C3BFF'];
  const parts = Array.from({ length: count }, () => ({
    x: window.innerWidth * (0.5 + (Math.random() - 0.5) * 0.42),
    y: window.innerHeight * 0.36 + (Math.random() - 0.5) * 80,
    vx: (Math.random() - 0.5) * 10,
    vy: -7 - Math.random() * 9,
    g: 0.3 + Math.random() * 0.16,
    size: 6 + Math.random() * 9,
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.26,
    color: colors[Math.floor(Math.random() * colors.length)],
    shape: Math.random() < 0.35 ? 'circle' : 'rect',
  }));
  const start = performance.now();
  const dur = 1600;
  function frame(now) {
    const t = now - start;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const p of parts) {
      p.vy += p.g;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      p.vx *= 0.995;
      ctx.globalAlpha = Math.max(0, 1 - t / dur);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
      }
      ctx.restore();
    }
    if (t < dur) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
  requestAnimationFrame(frame);
}

export function shareUrl(text, url) {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}
