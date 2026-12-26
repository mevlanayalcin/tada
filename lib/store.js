import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'store.json');

const PUBLIC_LAUNCH = '2026-12-26T17:05:14.000Z';

function freshStats() {
  return { since: new Date().toISOString() };
}

let state = { gifts: {}, events: [], handledEvents: [], stats: freshStats() };
let saveTimer = null;

function relabelPreLaunchGifts() {
  const launch = Date.parse(PUBLIC_LAUNCH);
  for (const gift of Object.values(state.gifts)) {
    if (gift.source !== 'test' && (gift.createdAt || 0) < launch) gift.source = 'builder';
  }
  if (Date.parse(state.stats.since) < launch) state.stats.since = PUBLIC_LAUNCH;
}

export function loadStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    state = {
      gifts: parsed.gifts || {},
      events: parsed.events || [],
      handledEvents: parsed.handledEvents || [],
      stats: { since: parsed.stats?.since || freshStats().since },
    };
    relabelPreLaunchGifts();
    saveStoreNow();
  } catch {
    state = { gifts: {}, events: [], handledEvents: [], stats: freshStats() };
  }
  return state;
}

export function saveStoreNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(state));
  } catch {
    /* ephemeral disk: in-memory state still serves the demo */
  }
}

function saveStore() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveStoreNow();
  }, 150);
}

export function createGift(gift) {
  state.gifts[gift.id] = gift;
  saveStore();
  return gift;
}

export function getGift(id) {
  return state.gifts[id] || null;
}

export function updateGift(id, patch) {
  const gift = state.gifts[id];
  if (!gift) return null;
  Object.assign(gift, patch);
  saveStore();
  return gift;
}

export function findGiftByCardId(cardId) {
  return Object.values(state.gifts).find((g) => g.cardId === cardId) || null;
}

const GALLERY_TEST_NAMES = new Set(['smoke', 'test', 'webhook', 'fly', 'tada']);

export function listGifts(limit = 12) {
  const demosShown = new Set();
  return Object.values(state.gifts)
    .filter((g) => g.cardId && !g.hidden && g.source !== 'test'
      && !GALLERY_TEST_NAMES.has(String(g.recipient || '').toLowerCase())
      && !GALLERY_TEST_NAMES.has(String(g.sender || '').toLowerCase()))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .filter((g) => g.source !== 'builder' || (!demosShown.has(g.design) && demosShown.add(g.design)))
    .slice(0, limit)
    .map((g) => ({ ...publicGift(g), source: g.source }));
}

export function addEvent(event) {
  state.events.unshift(event);
  state.events = state.events.slice(0, 250);
  saveStore();
}

export function listEvents(limit = 30, giftId = null) {
  const items = giftId ? state.events.filter((e) => e.giftId === giftId) : state.events;
  return items.slice(0, limit);
}

export function wasEventHandled(id) {
  return state.handledEvents.includes(id);
}

export function markEventHandled(id) {
  if (!state.handledEvents.includes(id)) {
    state.handledEvents.push(id);
    state.handledEvents = state.handledEvents.slice(-400);
    saveStore();
  }
}

/* ---------- honest sandbox activity counters ---------- */

export function publicStats() {
  const gifts = Object.values(state.gifts).filter((g) => g.source === 'public' && g.cardId);
  return {
    since: state.stats.since,
    giftsWrapped: gifts.length,
    giftsOpened: gifts.filter((g) => g.openedAt).length,
    thanksNotes: gifts.flatMap((g) => g.thanks || []).filter((note) => note.role === 'visitor').length,
  };
}

export function markGiftOpened(gift, role) {
  if (role === 'visitor' && !gift.openedAt) updateGift(gift.id, { openedAt: Date.now() });
  return gift.openedAt;
}

export function addThankYouNote(gift, { from, message, role }) {
  const note = {
    id: `ty_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    from,
    message,
    role,
    at: Date.now(),
  };
  const thanks = [note, ...(gift.thanks || [])].slice(0, 20);
  updateGift(gift.id, { thanks });
  return note;
}

export function publicGift(gift) {
  if (!gift) return null;
  return {
    id: gift.id,
    design: gift.design,
    amount: gift.amount,
    recipient: gift.recipient,
    sender: gift.sender,
    message: gift.message,
    status: gift.status,
    livemode: gift.livemode,
    createdAt: gift.createdAt,
    openedAt: gift.openedAt || null,
    thanks: gift.thanks || [],
    cardId: gift.cardId,
    paymentId: gift.paymentId,
    card: gift.card || null,
    transactions: gift.transactions || [],
    steps: gift.steps || [],
    pricing: gift.pricing || null,
    payment: gift.payment || null,
    stale: Boolean(gift.stale),
  };
}
