import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'store.json');

function freshStats() {
  return {
    since: new Date().toISOString(),
    giftsWrapped: 0,
    giftsOpened: 0,
    thanksNotes: 0,
  };
}

let state = { gifts: {}, events: [], handledEvents: [], stats: freshStats() };
let saveTimer = null;

export function loadStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    state = {
      gifts: parsed.gifts || {},
      events: parsed.events || [],
      handledEvents: parsed.handledEvents || [],
      stats: {
        ...freshStats(),
        ...(parsed.stats || {}),
      },
    };
    if (!parsed.stats || !parsed.stats.since) {
      state.stats = freshStats();
      saveStoreNow();
    }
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

export function countGifts() {
  return Object.keys(state.gifts).length;
}

const GALLERY_TEST_NAMES = new Set(['smoke', 'test', 'webhook', 'fly', 'tada']);

export function listGifts(limit = 12) {
  return Object.values(state.gifts)
    .filter((g) => !g.hidden && g.source !== 'test'
      && !GALLERY_TEST_NAMES.has(String(g.recipient || '').toLowerCase())
      && !GALLERY_TEST_NAMES.has(String(g.sender || '').toLowerCase()))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, limit)
    .map(publicGift);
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
  return {
    since: state.stats.since,
    giftsWrapped: state.stats.giftsWrapped || 0,
    giftsOpened: state.stats.giftsOpened || 0,
    thanksNotes: state.stats.thanksNotes || 0,
  };
}

export function bumpStat(key, by = 1) {
  if (!(key in state.stats)) return;
  state.stats[key] = (state.stats[key] || 0) + by;
  saveStore();
}

export function markGiftOpened(gift) {
  if (!gift) return null;
  if (!gift.openedAt) {
    const at = Date.now();
    updateGift(gift.id, { openedAt: at });
    if (gift.source === 'public') bumpStat('giftsOpened', 1);
    return at;
  }
  return gift.openedAt;
}

export function addThankYouNote(gift, { from, message }) {
  const note = {
    id: `ty_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    from,
    message,
    at: Date.now(),
  };
  const thanks = [note, ...(gift.thanks || [])].slice(0, 20);
  updateGift(gift.id, { thanks });
  if (gift.source === 'public') bumpStat('thanksNotes', 1);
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
