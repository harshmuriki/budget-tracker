// ================= helpers =================
const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// One money format everywhere: $1,234.56
const fmt = (n) => (n < 0 ? '−' : '') + '$' + Math.abs(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Transactions: money in is "+$7.90", money out "$7.90"
const txAmt = (n) => (n < 0 ? '+' : '') + fmt(Math.abs(n));
const shortMoney = (n) => (n >= 1000 ? `$${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : `$${Math.round(n)}`);

// Bank text often arrives in capitals: "JANE DOE ON 12/02" -> "Jane Doe On 12/02"
const nice = (s) => (s && s === s.toUpperCase() && /[A-Z]{3}/.test(s) ? s.toLowerCase().replace(/(^|[\s/&(-])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : s || '');

const todayStr = () => new Date().toLocaleDateString('en-CA');
const monthName = (m, opts = { month: 'long', year: 'numeric' }) => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-US', opts);
const shortDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const shiftMonth = (m, n) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); };
// The year shows when it isn't this year, or always when asked (a list spanning several years)
const notThisYear = (d) => d.slice(0, 4) !== todayStr().slice(0, 4);
const dayLabel = (d, withYear = notThisYear(d)) => {
  const t = todayStr();
  const y = new Date(Date.now() - 864e5).toLocaleDateString('en-CA');
  if (d === t) return 'Today';
  if (d === y) return 'Yesterday';
  return new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: withYear ? 'numeric' : undefined });
};
const ago = (iso) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// lucide icons, 1.5 stroke
const ICONS = {
  overview: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  activity: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 8h8"/><path d="M8 12h8"/><path d="M8 16h5"/>',
  budgets: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  recurring: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/>',
  accounts: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  cards: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="m8 12 2.5 2.5L16 9"/>',
  settings: '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  sync: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  filter: '<path d="M3 6h18"/><path d="M7 12h10"/><path d="M10 18h4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="14" rx="1.5"/><rect width="7" height="7" x="3" y="14" rx="1.5"/>',
  investments: '<path d="M22 7 13.5 15.5 8.5 10.5 2 17"/><path d="M16 7h6v6"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  sort: '<path d="m3 16 4 4 4-4"/><path d="M7 20V4"/><path d="m21 8-4-4-4 4"/><path d="M17 4v16"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1"/>',
};
const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

// Each category gets one quiet color, used only as a small dot
const CAT_COLORS = {
  Dining: '#d38a3a', Groceries: '#6b9e5e', Shopping: '#c0628f', Transport: '#4f8fbf', Car: '#d06a3c', Travel: '#3a9c9c',
  Entertainment: '#8c74c9', Subscriptions: '#6d7fd4', 'Bills & Utilities': '#b8962f', Housing: '#94735a',
  Health: '#d0645d', 'Personal Care': '#c486b3', Education: '#5f927a', Services: '#7f8791', Home: '#a6805e',
  'Gifts & Charity': '#cf8080', Loans: '#7c7c8c', Fees: '#b25a5a', Other: '#8d8d8d', 'Zelle & Venmo': '#4f9e8f',
  Income: '#3fa877', Transfer: '#a2a6ad', Shared: '#b07cc6',
};
// Colors you picked for categories (Settings → Category colors) win over the built-in ones
let customCatColors = null;
const loadCatColors = async () => { customCatColors = await api('/api/category-colors'); };
const catColor = (c) => customCatColors?.[c] || CAT_COLORS[c] || '#8d8d8d';

// Your partner for shared expenses (Settings → Shared with partner): { name, since, zelleNames }, false when
// you don't track one, null until loaded. Her share of a charge is a split piece in the category Shared.
let partner = null;
let householdInfo = null;
const loadHousehold = async () => {
  householdInfo = await api('/api/household').catch(() => false);
};
const loadPartner = async () => {
  const { settings } = await api('/api/settings');
  partner = settings.partnerName ? { name: settings.partnerName, since: settings.partnerSince, zelleNames: settings.partnerZelleNames || '' } : false;
};
const SHARED = 'Shared';
// How a category reads in the split editor: Shared is "Jane's share"
const catName = (c) => (c === SHARED && partner ? `${partner.name}'s share` : c);
// Every category a transaction can take: spending, then Income and Transfer (and Shared while you track a partner)
const txCats = (categories) => [...categories, 'Income', 'Transfer', ...(partner ? [SHARED] : [])];
// The money between you and your partner in words: positive = she owes you
const owesLine = (name, balance) => (Math.abs(balance) < 0.005 ? 'All square'
  : balance > 0 ? `${name} owes you ${fmt(balance)}` : `You owe ${name} ${fmt(-balance)}`);

// Colors offered when you recolor a category or an account card (any other color via "Custom")
const PICK_COLORS = [
  '#d0645d', '#c8332e', '#d38a3a', '#c9a24a', '#b8962f', '#6b9e5e', '#06a35a', '#3fa877', '#3a9c9c', '#4f9e8f',
  '#4f8fbf', '#2f5bd3', '#6d7fd4', '#7c9cff', '#8c74c9', '#7b5cc7', '#c0628f', '#c486b3', '#94735a', '#8d8d8d', '#3a3a3d',
];
// Light colors need dark text on a card
const isLight = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 170;
};

/**
 * A sheet for picking a color. current: '#rrggbb' or null (the default).
 * preview(color) returns the HTML shown at the top; onSave(color or null) stores it.
 */
function openColorSheet({ title, sub, current, preview, onSave }) {
  let chosen = current;
  const custom = current && !PICK_COLORS.includes(current) ? current : '#7c9cff';
  const s = openSheet(`
    <div class="sheet-head"><span class="color-preview"></span><div class="grow"><div class="title ellipsis">${esc(title)}</div>${sub ? `<div class="meta">${esc(sub)}</div>` : ''}</div></div>
    <div class="sheet-label">Color</div>
    <div class="swatches" role="group" aria-label="Color">
      <button type="button" class="swatch auto" data-pick="">Default</button>
      ${PICK_COLORS.map((hex) => `<button type="button" class="swatch" data-pick="${hex}" style="background:${hex}" aria-label="${hex}"></button>`).join('')}
      <label class="swatch auto custom-color">Custom<input type="color" value="${custom}" aria-label="Custom color"></label>
    </div>
    <div style="height:20px"></div>
    <div style="display:flex;gap:8px"><button class="btn secondary" id="cancel" style="flex:1">Cancel</button><button class="btn" id="save" style="flex:2">Save</button></div>`);
  const show = () => {
    s.querySelector('.color-preview').innerHTML = preview(chosen);
    s.querySelectorAll('[data-pick]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.pick || null) === chosen)));
    s.querySelector('.custom-color').setAttribute('aria-pressed', String(Boolean(chosen) && !PICK_COLORS.includes(chosen)));
  };
  s.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { chosen = b.dataset.pick || null; show(); }));
  s.querySelector('.custom-color input').oninput = (e) => { chosen = e.target.value.toLowerCase(); show(); };
  s.querySelector('#cancel').onclick = closeSheet;
  s.querySelector('#save').onclick = async () => {
    try { await onSave(chosen); closeSheet(); toast('Saved'); } catch (e) { toast(e.message); }
  };
  show();
}
const dot = (c) => `<span class="dot" style="background:${catColor(c)}"></span>`;

// Solid tile colors you can pick for a merchant (white category icon on top)
const TILE_COLORS = [
  ['#06a35a', 'Green'], ['#2f5bd3', 'Blue'], ['#c8332e', 'Red'], ['#d9822b', 'Orange'],
  ['#7b5cc7', 'Purple'], ['#c2457f', 'Pink'], ['#2b2b2e', 'Black'],
];

// lucide icons per category, used when Plaid has no merchant logo
const CAT_ICONS = {
  Dining: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  Groceries: '<path d="m15 11-1 9"/><path d="m19 11-4-7"/><path d="M2 11h20"/><path d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"/><path d="M4.5 15.5h15"/><path d="m5 11 4-7"/><path d="m9 11 1 9"/>',
  Shopping: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  Transport: '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>',
  Car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  Travel: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  Entertainment: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
  Subscriptions: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  'Bills & Utilities': '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  Housing: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  Home: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  Health: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  'Personal Care': '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
  Education: '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  Services: '<rect width="20" height="14" x="2" y="7" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  'Gifts & Charity': '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  Loans: '<path d="M3 22h18"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M12 2 20 7H4z"/>',
  Fees: '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  Income: '<circle cx="12" cy="12" r="10"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 18V6"/>', // a paycheck: dollar in a circle
  'Zelle & Venmo': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>', // people
  Transfer: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  Shared: '<path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"/><path d="m15 9 6-6"/>', // split between two
  Other: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
};

// Plaid logos load through this app (same origin) so their pixels can be read
const logoSrc = (u) => {
  const m = /^https:\/\/plaid-(merchant|counterparty)-logos\.plaid\.com\/([\w.-]+)$/.exec(u);
  return m ? `/api/logo/${m[1][0]}/${m[2]}` : u;
};

// src -> "edge color|zoom" for logos that fill their whole image, '' for ones that need the white tile
const BLEED = new Map();
const BLEED_KEY = 'bleed2'; // bumped when the detection changes, so logos are checked again
try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(BLEED_KEY) || '{}'))) BLEED.set(k, v); } catch { /* no storage */ }
function saveBleed() {
  try { localStorage.setItem(BLEED_KEY, JSON.stringify(Object.fromEntries(BLEED))); } catch { /* no storage */ }
}
const bleedStyle = (v) => { const [color, zoom] = v.split('|'); return `--bleed:${color};--zoom:${zoom || 1.12}`; };

/**
 * A logo fills its image when all four edges are opaque just inside the corners. Some of these
 * (Staples) have rounded corners baked in on a white matte; for those, measure how far the matte
 * reaches into the corner and zoom just enough that it falls outside the tile's own rounded corner.
 */
window.logoLoaded = (img) => {
  const src = img.getAttribute('src');
  let v = BLEED.get(src);
  if (v === undefined) {
    v = '';
    try {
      const n = 48;
      const c = document.createElement('canvas');
      c.width = c.height = n;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0, n, n);
      const d = x.getImageData(0, 0, n, n).data;
      const px = (a, b) => { const i = (b * n + a) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
      const e = 2; const m = n / 2;
      const edges = [px(m, e), px(m, n - 1 - e), px(e, m), px(n - 1 - e, m), px(5, 5), px(n - 6, 5), px(5, n - 6), px(n - 6, n - 6)];
      if (edges.every((p) => p[3] > 240)) {
        const [r, g, b] = edges[0];
        const near = (p) => p[3] > 200 && Math.abs(p[0] - r) + Math.abs(p[1] - g) + Math.abs(p[2] - b) < 90;
        // walk in from each corner along the diagonal until the logo's own color starts
        let k = 0;
        const corners = [[0, 0, 1, 1], [n - 1, 0, -1, 1], [0, n - 1, 1, -1], [n - 1, n - 1, -1, -1]];
        for (const [cx, cy, sx, sy] of corners) {
          let j = 0;
          while (j < n / 2 && !near(px(cx + sx * j, cy + sy * j))) j++;
          k = Math.max(k, j);
        }
        // depth of the matte along the diagonal, as a share of the side; the tile's corner hides 0.115
        const depth = (k * Math.SQRT2) / n;
        const zoom = depth > 0.12 ? Math.min(1.45, 0.592 / (Math.SQRT1_2 - depth) + 0.04) : 1.12;
        v = `rgb(${r},${g},${b})|${Math.max(1.12, zoom).toFixed(2)}`;
      }
    } catch { /* cross-origin image: keep the white tile */ }
    BLEED.set(src, v);
    saveBleed();
  }
  const t = img.parentNode;
  if (v && t?.classList.contains('logo')) {
    t.classList.add('bleed');
    const [color, zoom] = v.split('|');
    t.style.setProperty('--bleed', color);
    t.style.setProperty('--zoom', zoom || 1.12);
  }
};

function tile(t) {
  // Your own icon image for this merchant (e.g. the app icon), filling the whole tile
  if (t.icon) {
    return `<div class="tile full"><img src="${esc(t.icon)}" alt="" loading="lazy" onerror="this.remove()"></div>`;
  }
  // A color you picked for this merchant: white category icon on a solid tile
  if (t.tile_color && /^#[0-9a-f]{6}$/i.test(t.tile_color)) {
    return `<div class="tile solid" style="background:${t.tile_color}"><svg class="i" viewBox="0 0 24 24" aria-hidden="true">${CAT_ICONS[t.category] || CAT_ICONS.Other}</svg></div>`;
  }
  // Plaid logos sit on solid white so transparent ones never show the page through;
  // app-icon style logos that fill their image get filled edge to edge instead (see logoLoaded)
  if (t.logo) {
    const src = logoSrc(t.logo);
    const known = BLEED.get(src);
    return `<div class="tile logo${known ? ' bleed' : ''}"${known ? ` style="${bleedStyle(known)}"` : ''}><img src="${esc(src)}" alt="" loading="lazy" onload="logoLoaded(this)" onerror="this.parentNode.classList.remove('logo');this.remove()"></div>`;
  }
  if (t.category) {
    const c = catColor(t.category);
    return `<div class="tile cat" style="--c:${c}"><svg class="i" viewBox="0 0 24 24" aria-hidden="true">${CAT_ICONS[t.category] || CAT_ICONS.Other}</svg></div>`;
  }
  return `<div class="tile">${esc((nice(t.merchant || t.name) || '?').trim()[0] || '?').toUpperCase()}</div>`;
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), 2600);
}

async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      method: opts.method || 'GET',
      headers: { Authorization: `Bearer ${store.get('pw') || ''}`, 'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) {
    // Behind Cloudflare Access an expired sign-in turns requests into a redirect to the login page,
    // which a fetch can't follow: reload so the page itself goes to that login (at most once a minute)
    let last = 0;
    try { last = Number(sessionStorage.getItem('access-reload')) || 0; } catch { /* no storage */ }
    if (navigator.onLine && Date.now() - last > 60000) {
      try { sessionStorage.setItem('access-reload', String(Date.now())); } catch { /* no storage */ }
      location.reload();
    }
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { store.set('pw', null); renderLogin(data.login); throw new Error('Wrong password'); }
  if (!res.ok) throw new Error(data.error || res.statusText || `Request failed (${res.status})`);
  return data;
}

const state = { month: null, cat: '', q: '', lastSync: null };

// ================= navigation =================
const NAV = [
  ['overview', 'Overview', '/'],
  ['activity', 'Activity', '/activity'],
  ['budgets', 'Budgets', '/budgets'],
  ['recurring', 'Recurring', '/recurring'],
  ['cards', 'Which card?', '/cards'],
  ['investments', 'Investments', '/investments'],
];
function renderNav(active) {
  const side = document.getElementById('side');
  const tabs = document.getElementById('tabs');
  side.hidden = false; tabs.hidden = false;
  side.querySelector('.side-nav').innerHTML = [...NAV, ['settings', 'Settings', '/settings']]
    .map(([k, label, href]) => `<a href="${href}" class="${k === active ? 'on' : ''}" ${k === active ? 'aria-current="page"' : ''}>${icon(k)}${label}</a>`).join('');
  // iPhone: Overview, Budgets, the center chooser (Activity, Recurring, Which card?), Investments, Settings; Accounts opens from Settings
  const tab = ([k, label, href]) => `<a href="${href}" class="${k === active ? 'on' : ''}" ${k === active ? 'aria-current="page"' : ''}>${icon(k)}<span>${label}</span></a>`;
  const hubOn = HUB.find(([k]) => k === active);
  tabs.innerHTML = [TABS[0], TABS[1]].map(tab).join('')
    + `<button type="button" id="hub-tab" class="hub ${hubOn ? 'on' : ''}" aria-haspopup="menu" aria-expanded="false" aria-label="${hubOn ? `${hubOn[1]}, choose a page` : 'Activity, Recurring, Which card?'}">
        <span class="hub-btn">${icon(hubOn ? hubOn[0] : 'grid')}</span><span>${hubOn ? hubOn[1] : 'Browse'}</span></button>`
    + [TABS[2], TABS[3]].map(tab).join('');
  document.getElementById('hub-tab').onclick = () => toggleHub(active);
  document.getElementById('side-sync').onclick = () => syncNow();
  paintSync();
}

const TABS = [
  ['overview', 'Overview', '/'],
  ['budgets', 'Budgets', '/budgets'],
  ['investments', 'Invest', '/investments'],
  ['settings', 'Settings', '/settings'],
];
const HUB = [
  ['activity', 'Activity', '/activity', 'Every transaction'],
  ['recurring', 'Recurring', '/recurring', 'Subscriptions and bills'],
  ['cards', 'Which card?', '/cards', 'Best card for a purchase'],
];

/** The center button's chooser: three big tiles that rise above the tab bar. */
function toggleHub(active) {
  const open = document.querySelector('.hub-menu:not(.closing)');
  const btn = document.getElementById('hub-tab');
  if (open) { closeHub(); return; }
  const back = document.createElement('div');
  back.className = 'hub-back';
  const menu = document.createElement('div');
  menu.className = 'hub-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = HUB.map(([k, label, href, sub]) => `<a role="menuitem" href="${href}" class="${k === active ? 'on' : ''}">
      <span class="hub-ic">${icon(k)}</span><b>${esc(label)}</b><span class="meta">${esc(sub)}</span></a>`).join('');
  document.body.append(back, menu);
  btn.setAttribute('aria-expanded', 'true');
  btn.classList.add('open');
  back.onclick = closeHub;
  menu.querySelectorAll('a').forEach((a) => (a.onclick = () => closeHub()));
  menu.querySelector('a').focus({ preventScroll: true });
  document.addEventListener('keydown', hubEsc);
}
function hubEsc(e) { if (e.key === 'Escape') closeHub(); }
function closeHub() {
  // fade and drop back toward the button, then remove (instantly when motion is reduced)
  document.querySelectorAll('.hub-menu:not(.closing), .hub-back:not(.closing)').forEach((el) => {
    if (reduceMotion()) { el.remove(); return; }
    el.classList.add('closing');
    setTimeout(() => el.remove(), 180);
  });
  const btn = document.getElementById('hub-tab');
  btn?.setAttribute('aria-expanded', 'false');
  btn?.classList.remove('open');
  document.removeEventListener('keydown', hubEsc);
}

function pageHead(title, { sub = '', right = '', back = '' } = {}) {
  return `${back ? `<a class="back" href="${back[1]}">${icon('left')}${esc(back[0])}</a>` : ''}
    <header class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<div class="sub small sec">${sub}</div>` : ''}</div>${right}</header>`;
}

/** Income for the month: total, how it compares, earned against spent, and where it came from. */
function incomeCard(ov) {
  const prevName = monthName(shiftMonth(ov.month, -1), { month: 'long' });
  const monthLong = monthName(ov.month, { month: 'long' });
  const diff = ov.income - ov.prevIncome;
  const compare = ov.prevIncome
    ? (ov.isCurrent ? `${fmt(ov.prevIncome)} in all of ${prevName}` : `<b class="${diff >= 0 ? 'pos' : 'neg'}">${fmt(Math.abs(diff))} ${diff >= 0 ? 'more' : 'less'}</b> than ${prevName}`)
    : ov.avgIncome ? `Usually ${fmt(ov.avgIncome)} a month` : '';
  const deposits = `/activity?cat=Income&month=${ov.month}`;

  // How the month's expected income is planned: Living, Bills and what's left to save (as on Budgets)
  const expected = ov.plannedIncome || ov.avgIncome || ov.prevIncome || 0;
  const next = (ov.expectedIncome || [])[0];
  const living = ov.buckets.find((b) => b.key === 'Living');
  const bills = ov.buckets.find((b) => b.key === 'Bills');
  const lv = living?.limit || 0; const bl = bills?.limit || 0;
  const save = expected - lv - bl;
  const pScale = Math.max(expected, lv + bl, 1);
  const seg = (v, color, label) => (v > 0 ? `<span style="width:${(v / pScale) * 100}%;background:${color}" title="${esc(label)} ${fmt(v)}"></span>` : '');
  const planBar = `
      <div class="plan-head small"><span class="sec">Expected income</span><b class="num">${fmt(expected)}</b></div>
      <div class="bi-bar" role="img" aria-label="Living ${fmt(lv)}, Bills ${fmt(bl)}, ${save >= 0 ? `left to save ${fmt(save)}` : `${fmt(-save)} short`} of ${fmt(expected)}">
        ${seg(lv, '#7c9cff', 'Living')}${seg(bl, '#c9a24a', 'Bills')}${seg(save, 'color-mix(in srgb, var(--pos) 55%, transparent)', 'Left to save')}
      </div>
      <div class="bi-key small sec"><span><i style="background:#7c9cff"></i>Living ${fmt(lv)}</span><span><i style="background:#c9a24a"></i>Bills ${fmt(bl)}</span>
        <span class="${save >= 0 ? '' : 'neg'}"><i style="background:color-mix(in srgb, var(--pos) 55%, transparent)"></i>${save >= 0 ? `Left to save ${fmt(save)}` : `Budgets exceed income by ${fmt(-save)}`}</span></div>
      <div class="meta inc-note">${ov.income >= expected ? 'All of it is in' : `${fmt(ov.income)} ${ov.isCurrent ? 'in so far' : 'came in'}${next && ov.isCurrent ? ` · paycheck around ${esc(shortDay(next.expectedDate))}` : ''}`}
        · ${ov.plannedIncome ? '<a href="/budgets">change</a>' : 'your usual income · <a href="/budgets">set yours</a>'}</div>`;

  // Living pace in one bar: Living spending fills it, a tick marks the pace for today
  // (the Living budget spread evenly over the month), and anything past the tick is striped red
  let pace = '';
  if (lv) {
    const day = ov.isCurrent ? ov.dayNum : ov.daysInMonth;
    const perDay = lv / ov.daysInMonth;
    const byToday = perDay * day;
    const spent = Math.max(0, living.spent);
    const sc = Math.max(byToday, spent, 1) * 1.08; // a little room past the furthest mark
    const within = Math.min(spent, byToday);
    const net = byToday - living.spent;
    pace = `
      <div class="pace-block">
        <div class="plan-head small"><span class="sec">Living ${ov.isCurrent ? 'pace' : 'spending'}</span><b class="num">${fmt(living.spent)} <span class="muted">/ ${fmt(byToday)}</span></b></div>
        <div class="pace-track" role="img" aria-label="Living spent ${fmt(living.spent)}, pace ${fmt(byToday)}">
          <span class="fill${spent > byToday ? '' : ' end'}" style="width:${(within / sc) * 100}%"></span>
          ${spent > byToday ? `<span class="over" style="left:${(byToday / sc) * 100}%;width:${((spent - byToday) / sc) * 100}%"></span>` : ''}
          <span class="tick" style="left:${(byToday / sc) * 100}%" title="${ov.isCurrent ? 'Pace for today' : 'Living budget'} ${fmt(byToday)}"></span>
        </div>
        <div class="flow-key small muted"><span><i style="background:var(--accent)"></i>Spent</span><span><i class="tick-key"></i>${ov.isCurrent ? 'Pace for today' : 'Budget'}</span>${spent > byToday ? '<span><i class="over-key-i"></i>Over pace</span>' : ''}</div>
        <div class="flow-net ${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? `${fmt(net)} under` : `${fmt(-net)} over`} ${ov.isCurrent ? 'the Living pace so far' : 'the Living budget'}</div>
        <div class="meta">Living ${fmt(lv)} ÷ ${ov.daysInMonth} days = ${fmt(perDay)} a day${ov.isCurrent ? ` · day ${ov.dayNum}` : ''}</div>
      </div>`;
  }

  return `<section class="card income tint-pos">
    <div class="card-head"><h2>Income</h2><a href="${deposits}">Deposits</a></div>
    <div class="card-foot">
      <div class="inc-fig num ${ov.income ? 'pos' : 'muted'}" data-count="${ov.income}">${fmt(ov.income)}</div>
      ${compare ? `<div class="small sec">${compare}</div>` : ''}
      ${expected ? planBar : ''}
      ${pace}
    </div>
    ${ov.incomeSources.length || (ov.expectedIncome || []).length ? `<div class="rows">${ov.incomeSources.map((r) => `
      <a href="/activity?merchant=${encodeURIComponent(r.merchant)}">${tile(r)}
        <span class="grow ellipsis">${esc(nice(r.merchant))}<span class="meta" style="display:block">${r.n} deposit${r.n > 1 ? 's' : ''} · last ${esc(shortDay(r.lastDate))}</span></span>
        <span class="amount in">+${fmt(r.amount)}</span></a>`).join('')}${(ov.expectedIncome || []).map((r) => `
      <a href="/activity?merchant=${encodeURIComponent(r.merchant)}" class="expected-row">${tile(r)}
        <span class="grow ellipsis">${esc(nice(r.merchant))}<span class="meta" style="display:block">Expected around ${esc(shortDay(r.expectedDate))} · like last month</span></span>
        <span class="amount muted">~${fmt(r.amount)}</span></a>`).join('')}</div>`
      : `<div class="card-foot small muted" style="padding-top:0">No income yet ${ov.isCurrent ? 'this month' : `in ${esc(monthLong)}`}</div>`}
  </section>`;
}

/**
 * The Overview's month control: arrows around a big month button that opens the picker,
 * with the dates covered underneath, and a way back to this month.
 */
function monthBar(ov, eyebrow = "") {
  const mShort = monthName(ov.month, { month: 'short' });
  const left = ov.daysInMonth - ov.dayNum;
  const range = ov.isCurrent
    ? `${mShort} 1${ov.dayNum > 1 ? ` – ${ov.dayNum}` : ''} · day ${ov.dayNum} of ${ov.daysInMonth}${left ? ` · ${left} day${left > 1 ? 's' : ''} left` : ' · last day'}`
    : `${mShort} 1 – ${ov.daysInMonth} · full month`;
  return `<header class="month-bar">
    <button class="icon-btn mb-arrow" data-m="-1" aria-label="Previous month">${icon('left')}</button>
    <button class="mb-title" id="month-pick" aria-haspopup="dialog" aria-label="${esc(monthName(ov.month))}, pick a month">
      ${eyebrow ? `<span class="mb-eyebrow">${esc(eyebrow)}</span>` : ""}
      <span class="mb-month"><h1>${esc(monthName(ov.month))}</h1>${icon('chevron', 'chev')}</span>
      <span class="mb-range">${esc(range)}</span>
    </button>
    <button class="icon-btn mb-arrow" data-m="1" aria-label="Next month" ${ov.isCurrent ? 'disabled' : ''}>${icon('right')}</button>
    ${ov.isCurrent ? '' : `<button class="btn secondary mb-now" id="this-month">${icon('calendar')}This month</button>`}
  </header>`;
}

/** Month picker: a year of months, each with what you spent and a bar to compare them. */
async function openMonthPicker(btn, current, onPick) {
  const { months, thisMonth } = await api('/api/months');
  const spentBy = Object.fromEntries(months.map((m) => [m.month, m.spent]));
  const firstMonth = months[0]?.month || thisMonth;
  let year = Number(current.slice(0, 4));
  const minYear = Number(firstMonth.slice(0, 4));
  const maxYear = Number(thisMonth.slice(0, 4));

  const body = () => {
    const inYear = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const max = Math.max(1, ...inYear.map((m) => spentBy[m] || 0));
    return `<div class="mp-head">
        <button class="icon-btn" data-y="-1" aria-label="Previous year" ${year <= minYear ? 'disabled' : ''}>${icon('left')}</button>
        <b>${year}</b>
        <button class="icon-btn" data-y="1" aria-label="Next year" ${year >= maxYear ? 'disabled' : ''}>${icon('right')}</button>
      </div>
      <div class="mp-grid">${inYear.map((m) => {
        const future = m > thisMonth;
        const spent = spentBy[m] || 0;
        const cls = [m === current ? 'sel' : '', m === thisMonth ? 'now' : '', !spent && !future ? 'empty' : ''].filter(Boolean).join(' ');
        return `<button type="button" class="${cls}" data-pick="${m}" ${future || m < firstMonth ? 'disabled' : ''} aria-pressed="${m === current}"
            aria-label="${esc(monthName(m))}${spent ? `, ${fmt(spent)} spent` : ''}">
          <span class="mp-name">${esc(monthName(m, { month: 'short' }))}</span>
          <span class="mp-spent">${future ? '' : spent ? fmtShort(spent) : '–'}</span>
          <span class="mp-bar"><span style="width:${(spent / max) * 100}%"></span></span>
        </button>`;
      }).join('')}</div>`;
  };

  const wire = (root, close) => {
    const paint = () => {
      root.querySelector('.mp-body').innerHTML = body();
      root.querySelectorAll('[data-y]').forEach((b) => (b.onclick = () => { year += Number(b.dataset.y); paint(); }));
      root.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { close(); onPick(b.dataset.pick === thisMonth ? null : b.dataset.pick); }));
      (root.querySelector('[data-pick].sel') || root.querySelector('[data-pick]:not([disabled])'))?.focus({ preventScroll: true });
    };
    paint();
  };

  // iPhone: bottom sheet. Desktop: popover under the month.
  if (window.matchMedia('(max-width: 899px)').matches) {
    const s = openSheet('<div class="sheet-head"><div class="grow"><div class="title">Pick a month</div></div></div><div class="mp-body"></div>');
    wire(s, () => closeSheet(true));
    return;
  }
  document.querySelector('.month-pop')?.remove();
  const pop = document.createElement('div');
  pop.className = 'menu month-pop';
  pop.innerHTML = '<div class="mp-body"></div>';
  btn.closest('.month-bar').append(pop);
  btn.setAttribute('aria-expanded', 'true');
  const close = () => {
    pop.remove(); btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', onEsc);
  };
  const outside = (e) => { if (!pop.contains(e.target) && !btn.contains(e.target)) close(); };
  const onEsc = (e) => { if (e.key === 'Escape') { close(); btn.focus(); } };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', onEsc);
  wire(pop, close);
}

// ================= sheet =================
function openSheet(html) {
  const s = document.getElementById('sheet'); const b = document.getElementById('sheet-backdrop');
  s.innerHTML = html; s.hidden = false; b.hidden = false;
  b.onclick = closeSheet;
  document.addEventListener('keydown', escClose);
  return s;
}
function escClose(e) { if (e.key === 'Escape') closeSheet(); }
function closeSheet(instant = false) {
  const s = document.getElementById('sheet'); const b = document.getElementById('sheet-backdrop');
  document.removeEventListener('keydown', escClose);
  if (s.hidden) return;
  const done = () => { s.hidden = true; b.hidden = true; s.classList.remove('closing'); b.classList.remove('closing'); };
  if (instant === true || reduceMotion()) return done();
  s.classList.add('closing'); b.classList.add('closing');
  setTimeout(done, 200);
}

// ================= login =================
// mode 'oidc': the server signs you in through Pocket ID; otherwise it asks for APP_PASSWORD
function renderLogin(mode) {
  document.getElementById('tabs').hidden = true;
  document.getElementById('side').hidden = true;
  if (mode === 'oidc') {
    const signIn = `/auth/login?next=${encodeURIComponent(location.pathname + location.search)}`;
    // straight to Pocket ID, except right after you signed out (else it would sign you back in)
    let signedOut = false;
    try { signedOut = sessionStorage.getItem('signed-out') === '1'; } catch { /* no storage */ }
    if (!signedOut) { location.replace(signIn); return; }
    $app.innerHTML = `<div class="login"><div class="card">
      <div class="brand"><span class="mark" aria-hidden="true"></span>Budget</div>
      <a class="btn full" href="${signIn}">Sign in with Pocket ID</a></div></div>`;
    $app.querySelector('a.btn').onclick = () => { try { sessionStorage.removeItem('signed-out'); } catch { /* no storage */ } };
    return;
  }
  $app.innerHTML = `<div class="login"><form class="card" id="login">
    <div class="brand"><span class="mark" aria-hidden="true"></span>Budget</div>
    <label for="pw">Password</label>
    <input id="pw" type="password" autocomplete="current-password" required>
    <button class="btn full" style="margin-top:16px">Open</button>
    <p id="err" class="small neg" style="margin:12px 0 0"></p></form></div>`;
  document.getElementById('login').onsubmit = async (e) => {
    e.preventDefault();
    store.set('pw', document.getElementById('pw').value);
    try { await api('/api/settings'); history.replaceState(null, '', '/'); route(); }
    catch (err) { document.getElementById('err').textContent = err.message; }
  };
}

// ================= overview =================
function niceMax(v) {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** The month chart: this month (accent) against last month (neutral). */
function drawSpendChart(el, ov, animate = false) {
  const W = Math.max(el.clientWidth, 280);
  const H = W < 560 ? 168 : 232;
  const pad = { l: 0, r: 44, t: 8, b: 24 };
  const days = ov.daysInMonth;
  const cur = ov.cumulative;
  const prev = ov.prevCumulative.slice(0, days);
  const max = niceMax(Math.max(...cur, ...prev, 50) * 1.05);
  // Big refunds can push the running total below zero; give the chart room underneath when they do
  const low = Math.min(0, ...cur, ...prev);
  const min = low < 0 ? -Math.ceil((-low * 1.05) / (max / 4)) * (max / 4) : 0;
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const x = (i) => pad.l + (i / (days - 1)) * iw;
  const y = (v) => pad.t + (1 - (v - min) / (max - min)) * ih;
  const line = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');

  let g = '';
  for (let v = min; v <= max + 0.01; v += max / 4) {
    g += `<line x1="${pad.l}" x2="${pad.l + iw}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="${Math.abs(v) < 0.01 && min < 0 ? 1.5 : 1}"/>`;
    g += `<text x="${W}" y="${y(v) + 4}" text-anchor="end">${v < 0 ? '−' : ''}${shortMoney(Math.abs(v))}</text>`;
  }
  const ticks = [1, 8, 15, 22, days];
  const mShort = monthName(ov.month, { month: 'short' });
  g += ticks.map((d, k) => `<text x="${x(d - 1)}" y="${H - 4}" text-anchor="${k === 0 ? 'start' : k === ticks.length - 1 ? 'end' : 'middle'}">${mShort} ${d}</text>`).join('');

  if (prev.length) g += `<path d="${line(prev)}" fill="none" stroke="var(--ink-3)" stroke-opacity="0.55" stroke-width="1.5" stroke-linejoin="round"/>`;
  if (cur.length) {
    const last = cur.length - 1;
    const a = animate ? ' area' : '';
    const e = animate ? ' end' : '';
    g += `<path class="${a}" d="${line(cur)} L${x(last)} ${y(0)} L${x(0)} ${y(0)} Z" fill="var(--accent)" fill-opacity="0.08"/>`;
    g += `<path class="cur-line" d="${line(cur)}" fill="none" stroke="var(--accent)" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (ov.isCurrent) {
      g += `<line class="${e}" x1="${x(last)}" x2="${x(last)}" y1="${pad.t}" y2="${y(min)}" stroke="var(--ink)" stroke-opacity="0.2" stroke-width="1"/>`;
    }
    g += `<circle class="${e}" cx="${x(last)}" cy="${y(cur[last])}" r="4" fill="var(--card)" stroke="var(--accent)" stroke-width="2.25"/>`;
  }
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Living spending through the month compared with last month">${g}</svg>`;
  const path = el.querySelector('.cur-line');
  if (animate && path) {
    path.style.setProperty('--len', Math.ceil(path.getTotalLength()) + 1);
    path.classList.add('draw');
  }

  // ---- hover / touch: show the running total on any day ----
  const svg = el.querySelector('svg');
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };
  const hover = mk('g', { class: 'hover', opacity: 0 });
  const guide = mk('line', { y1: pad.t, y2: y(min), stroke: 'var(--ink)', 'stroke-opacity': 0.35, 'stroke-width': 1 });
  const dPrev = mk('circle', { r: 3.5, fill: 'var(--card)', stroke: 'var(--ink-3)', 'stroke-width': 2 });
  const dCur = mk('circle', { r: 4.5, fill: 'var(--accent)', stroke: 'var(--card)', 'stroke-width': 2 });
  hover.append(guide, dPrev, dCur);
  svg.append(hover);
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  el.append(tip);

  const prevMonth = shiftMonth(ov.month, -1);
  const curName = monthName(ov.month, { month: 'short' });
  const prevName = monthName(prevMonth, { month: 'short' });
  const show = (clientX) => {
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    const i = Math.max(0, Math.min(days - 1, Math.round(((px - pad.l) / iw) * (days - 1))));
    const hx = x(i);
    guide.setAttribute('x1', hx); guide.setAttribute('x2', hx);
    const hasCur = i < cur.length;
    const hasPrev = i < prev.length;
    dCur.style.display = hasCur ? '' : 'none';
    dPrev.style.display = hasPrev ? '' : 'none';
    if (hasCur) { dCur.setAttribute('cx', hx); dCur.setAttribute('cy', y(cur[i])); }
    if (hasPrev) { dPrev.setAttribute('cx', hx); dPrev.setAttribute('cy', y(prev[i])); }
    hover.setAttribute('opacity', 1);
    tip.innerHTML = `<div class="tip-date">${curName} ${i + 1}</div>
      ${hasCur ? `<div class="tip-row"><i style="background:var(--accent)"></i><span>Living so far</span><b>${fmt(cur[i])}</b></div>` : `<div class="tip-row muted">Not reached yet</div>`}
      ${hasPrev ? `<div class="tip-row"><i style="background:var(--ink-3)"></i><span>${prevName} ${i + 1}</span><b>${fmt(prev[i])}</b></div>` : ''}`;
    tip.hidden = false;
    const left = (hx / W) * rect.width;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(rect.width - tw, left - tw / 2))}px`;
  };
  const hide = () => { hover.setAttribute('opacity', 0); tip.hidden = true; };
  svg.addEventListener('pointermove', (e) => show(e.clientX));
  svg.addEventListener('pointerdown', (e) => show(e.clientX));
  svg.addEventListener('pointerleave', hide);
  svg.style.touchAction = 'pan-y';
}

// Figures count up to their value (skipped when the user prefers less motion)
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function countUp(root = $app) {
  if (reduceMotion()) return;
  root.querySelectorAll('[data-count]').forEach((el) => {
    const to = Number(el.dataset.count);
    const t0 = performance.now();
    const dur = 700;
    const step = (now) => {
      const p = Math.min((now - t0) / dur, 1);
      el.textContent = fmt(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/**
 * One budget on the Overview, as a hierarchy: the budget (name, amount, bar) on top,
 * then what it covers in smaller rows. Living lists its groups; Bills lists its categories.
 */
function budgetBlock(b, ov) {
  const groups = ov.groups.filter((g) => g.bucket === b.key);
  const cats = groups.flatMap((g) => g.cats);
  const kids = b.key === 'Bills'
    ? cats.filter((c) => c.limit || c.spent).map((c) => ({ key: c.category, color: catColor(c.category), spent: c.spent, limit: c.limit, filter: c.category })).sort((a, b) => b.spent - a.spent || (b.limit || 0) - (a.limit || 0))
    : groups.filter((g) => g.overview !== false && (g.limit || g.spent)).map((g) => ({ ...g, filter: `group:${g.key}` }));
  const left = b.limit - b.spent;
  const pct = Math.max(0, Math.round((b.spent / b.limit) * 100));
  // Everything links to Activity for this month: the block to the whole budget, each row to its group or category
  const activity = (cat) => `/activity?cat=${encodeURIComponent(cat)}&month=${ov.month}`;
  const kidRow = (k) => {
    const r = k.limit ? k.spent / k.limit : 0;
    const over = k.limit && k.spent > k.limit;
    return `<li><a href="${activity(k.filter)}" aria-label="${esc(k.key)} in ${esc(monthName(ov.month))}">
      <span class="dot" style="background:${k.color}"></span><span class="kname ellipsis">${esc(k.key)}</span>
      <span class="kbar"><span style="width:${Math.max(0, Math.min(r, 1)) * 100}%;background:${over ? 'var(--neg)' : k.color}"></span></span>
      <span class="knum"><b class="${over ? 'neg' : k.spent < 0 ? 'pos' : ''}" ${k.spent < 0 ? 'title="More refunded than spent"' : ''}>${fmt(k.spent)}</b> / ${fmt(k.limit || 0)}</span></a></li>`;
  };
  return `<div class="bblock">
    <a class="bb-main" href="${activity(`bucket:${b.key}`)}" aria-label="${esc(b.key)} spending in ${esc(monthName(ov.month))}">
      <div class="bb-top">
        <span class="bb-name"><span class="dot" style="background:${b.color}"></span>${esc(b.key)}${icon('right', 'bb-go')}</span>
        <span class="bb-left ${left < 0 ? 'neg' : ''}">${fmt(Math.abs(left))} ${left < 0 ? 'over' : 'left'}</span>
      </div>
      <div class="bb-fig"><b>${fmt(b.spent)}</b><span> of ${fmt(b.limit)}</span><span class="bb-pct">${pct}%</span></div>
      ${splitBar({ key: b.key, spent: b.spent, limit: b.limit, cats }, true)}
    </a>
    ${kids.length ? `<ul class="bb-kids">${kids.map(kidRow).join('')}</ul>` : ''}
  </div>`;
}

/** A budget group row on the Overview: { key, color, spent, limit, cats } */
function budgetRow(g, ov) {
  const pct = g.limit ? g.spent / g.limit : 0;
  const gdot = `<span class="dot" style="background:${g.color}"></span>`;
  if (!g.limit) {
    return `<a href="/budgets">${gdot}<span class="grow">${esc(g.key)}<span class="meta" style="display:block">${esc(g.cats.map((c) => c.category).join(', '))}</span></span><span class="amount">${fmt(g.spent)}</span></a>`;
  }
  const status = pct >= 1 ? `<span class="neg">${fmt(g.spent - g.limit)} over</span>` : `${fmt(g.limit - g.spent)} left`;
  return `<a href="/budgets" class="budget-row">
    <div class="top"><span class="name">${gdot}${esc(g.key)}</span>
      <span class="amount">${fmt(g.spent)} <span class="muted">/ ${fmt(g.limit)}</span></span></div>
    ${splitBar(g)}
    <div class="under meta"><span>${status}</span><span>${Math.max(0, Math.round(pct * 100))}%</span></div></a>`;
}

/** Bar split into each category's share, against the group's limit */
function splitBar(g, thick = false) {
  // Categories with refunds can be negative; the bar draws only the positive ones, so it's
  // scaled to their sum (never to the net total, which would let the pieces run past the end)
  const parts = g.cats.filter((c) => c.spent > 0);
  const drawn = parts.reduce((s, c) => s + c.spent, 0);
  const denom = Math.max(g.limit || 0, drawn, 1);
  const over = g.limit && g.spent > g.limit;
  let left = 0;
  const segs = parts.map((c, i) => {
    const w = (c.spent / denom) * 100;
    const end = i === parts.length - 1; // the last piece rounds off the fill, full or not
    const s = `<span class="seg${end ? ' end' : ''}" style="left:${left}%;width:${w}%;background:${catColor(c.category)}" title="${esc(c.category)} ${fmt(c.spent)}"></span>`;
    left += w;
    return s;
  }).join('');
  // Over budget: a tick where the limit falls, and the part past it striped red
  const at = over ? (g.limit / denom) * 100 : 0;
  const limitMark = over ? `<span class="over-zone" style="left:${at}%" title="Over budget by ${fmt(g.spent - g.limit)}"></span>
    <span class="limit-mark" style="left:${at}%" title="Budget limit ${fmt(g.limit)}"></span>` : '';
  return `<div class="split ${thick ? 'thick' : ''} ${over ? 'is-over' : ''}" role="img" aria-label="${esc(g.key)}: ${fmt(g.spent)} of ${fmt(g.limit || 0)}">
    <span class="segs">${segs}</span>${limitMark}</div>
    ${over && thick ? `<div class="over-key"><i aria-hidden="true"></i>Over budget by ${fmt(g.spent - g.limit)}</div>` : ''}`;
}

/** Donut ring. segments: [{ value, color }]; limit sets a full circle. */
function ring({ size = 168, stroke = 14, limit = 0, segments = [], track = 'var(--raised)' }) {
  const c = size / 2;
  const r = (size - stroke) / 2;
  const C = 2 * Math.PI * r;
  const total = segments.reduce((s, x) => s + Math.max(x.value, 0), 0);
  const denom = Math.max(limit, total, 1);
  const gap = segments.filter((s) => s.value > 0).length > 1 ? 2.5 : 0;
  let off = 0;
  const arcs = segments.filter((s) => s.value > 0).map((s) => {
    const len = (s.value / denom) * C;
    const arc = `<circle class="ring-seg" style="--C:${C.toFixed(1)}" r="${r}" cx="${c}" cy="${c}" fill="none" stroke="${s.color}" stroke-width="${stroke}"
      stroke-dasharray="${Math.max(len - gap, 0.5).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"/>`;
    off += len;
    return arc;
  }).join('');
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <g transform="rotate(-90 ${c} ${c})"><circle r="${r}" cx="${c}" cy="${c}" fill="none" stroke="${track}" stroke-width="${stroke}"/>${arcs}</g></svg>`;
}

// "American Express Gold Card" -> "Amex Gold", "Adv SafeBalance Banking" -> "SafeBalance"
const shortAccount = (name) => (name || 'Account').replace(/american express/i, 'Amex').replace(/^adv\s+/i, '')
  .replace(/\s+rewards\s+visa(\s+signature)?$/i, '').replace(/\s+(card|banking)$/i, '').trim();

// Category as a tinted chip, the account as a tiny card in its Accounts-page color
function txMeta(t, showDate, withYear) {
  const c = catColor(t.category);
  // counted in another month's budget (a December rent share paid in November)
  const elsewhere = t.budget_date && t.budget_date.slice(0, 7) !== t.date.slice(0, 7);
  return `<span class="tx-meta">${showDate ? `<span class="tx-date">${esc(shortDay(t.date, withYear))}</span>` : ''}
    <span class="chip-cat" style="--c:${c}">${esc(t.split_of ? catName(t.category) : t.category)}</span>${t.label ? `<span class="chip-label">${icon('tag')}<span class="ellipsis">${esc(t.label)}</span></span>` : ''}${elsewhere ? `<span class="tx-date">counts in ${esc(monthName(t.budget_date.slice(0, 7), { month: 'short' }))}</span>` : ''}
    ${t.paid_now ? '<span class="tx-date">paid from bank</span>' : ''}${t.paid_back > 0 ? `<span class="tx-date">${esc(fmt(t.paid_back))} paid back</span>` : ''}${t.payback_hint ? `<span class="tag link">Link to ${esc(nice(t.payback_hint))}?</span>` : ''}${t.shared_entry ? '' : acctChip(t)}${t.payback_of && p2pOf(t) ? `<span class="tx-memo">${esc(nice(p2pOf(t).who))}</span>` : ''}${p2pOf(t)?.memo ? `<span class="tx-memo">“${esc(p2pOf(t).memo)}”</span>` : ''}</span>
    ${t.note ? `<span class="tx-note">${icon('note')}<span class="ellipsis">${esc(t.note)}</span></span>` : ''}`;
}

// "Earned 3% cash back ($1.20) on Savor · your best card for this", or what your best card would have earned instead
function rewardsLine(r) {
  const card = `${esc(r.card.name)} <span class="mono">····${esc(r.card.mask)}</span>`;
  const coded = r.coded ? ` · coded as ${esc(r.coded)}` : '';
  const earned = `Earned ${esc(r.card.text)} (${esc(fmt(r.earned))}) on ${card}`;
  return `<div class="tx-rewards ${r.better ? 'miss' : 'best'}">${icon('cards')}<span class="grow">${r.better
    ? `${earned}. <b>${esc(r.better.name)} <span class="mono">····${esc(r.better.mask)}</span></b> would have earned ${esc(r.better.text)}, ${esc(fmt(r.missed))} more${coded}`
    : `${earned} · about as good as your cards get here${coded}`}</span></div>`;
}

// Your own note on a transaction (a split charge has one note for the whole charge)
function noteField(note) {
  return `<label class="sheet-label" for="tx-note" style="display:block;margin-top:0">Note</label>
    <textarea id="tx-note" class="note-input" rows="2" maxlength="1000" placeholder="Add a note">${esc(note || '')}</textarea>
    <div style="height:16px"></div>`;
}

// Money someone sent you through Zelle, Venmo and the like: it can pay back a charge (src/index.js paybackZelle)
const P2P_RE = /\bzelle\b|\bvenmo\b|cash app|square cash|paypal|apple cash/i;
const isZelleIn = (t) => t.amount < 0 && !t.shared_entry && Boolean(t.payback_of || t.category === 'Zelle & Venmo' || p2pOf(t) || P2P_RE.test(`${t.merchant || ''} ${t.name || ''}`));

// Who a Zelle payment was from or to, and its note, from the bank's description:
//   ZELLE FROM JANE DOE ON 11/16 REF # WFCT22WQ6DT9 ELECTRICITY   (Wells Fargo, Bank of America, Chase)
//   Zelle payment from JANE DOE for "Rent"
//   JANE DOE ON 12/02   (Bank of America, money in, filed under Zelle & Venmo)
function p2pOf(t) {
  const name = (t.name || '').trim();
  let m = name.match(/^zelle (?:payment )?(from|to) (.+?) on \d{2}\/\d{2}(?:\s+ref\s*#\s*\S+)?\s*(.*)$/i);
  if (m) return { dir: m[1].toLowerCase(), who: m[2], memo: m[3].trim() };
  m = name.match(/^zelle (?:payment )?(from|to) (.+?)(?: for "([^"]*)")?$/i);
  if (m) return { dir: m[1].toLowerCase(), who: m[2], memo: (m[3] || '').trim() };
  m = (t.category === 'Zelle & Venmo' || t.category === SHARED) && name.match(/^([a-z][a-z .'-]*) on \d{2}\/\d{2}$/i);
  if (m) return { dir: t.amount < 0 ? 'from' : 'to', who: m[1], memo: '' };
  return null;
}

// The card or account a charge went on: a tiny card in its Accounts-page color, short name, last four
const acctChip = (t) => (t.account ? `<span class="chip-acct"><span class="mini-card ${cardStyle({ type: t.account_type, color: t.account_color }, t.account)}"${cardColor(t.account_color)} aria-hidden="true"></span><span class="ellipsis">${esc(shortAccount(t.account))}</span><span class="mask">${esc(t.mask || '')}</span></span>` : '');

// "Everyday Checking ····2636", but not when the name already ends in its last four ("... ...2636"), and no dots without them
const acctLabel = (name, mask) => {
  const n = (name || '').trim();
  const has = mask && n.endsWith(mask) && !/[0-9a-z]/i.test(n.charAt(n.length - mask.length - 1));
  return mask && !has ? `${n} ····${mask}` : n;
};

// What your partner paid shows as your share: "Dinner · paid by Jane" (its account is "Paid by Jane")
const paidByLine = (t) => `${nice(t.merchant || t.name)} · ${(t.account || 'Paid by your partner').replace(/^Paid/, 'paid')}`;

function txRow(t, { showDate = false, withYear } = {}) {
  return `<button class="row" data-id="${esc(t.id)}">${tile(t)}
    <span class="grow"><span class="title tx-title"><span class="ellipsis">${esc(t.shared_entry ? paidByLine(t) : t.payback_of ? `Paid back ${nice(t.payback_merchant || 'a charge')}` : p2pOf(t) ? `Zelle ${p2pOf(t).dir} ${nice(p2pOf(t).who)}` : nice(t.merchant || t.name))}</span>${t.pending ? '<span class="tag">pending</span>' : ''}${t.split_of ? '<span class="tag">Split</span>' : ''}${t.refunded_on ? '<span class="tag">refunded</span>' : ''}</span>
      ${txMeta(t, showDate, withYear)}</span>
    <span class="amount ${t.amount < 0 ? 'in' : ''}${t.refunded_on ? ' refunded' : ''}">${txAmt(t.amount)}</span></button>`;
}

// What's left in the Living budget, spread over the rest of the month (today included).
// Bills land on fixed dates, so only Living gets a daily amount.
function allowance(ov) {
  const living = ov.buckets.find((b) => b.key === 'Living');
  if (!ov.isCurrent || !living?.limit) return '';
  const daysLeft = ov.daysInMonth - ov.dayNum + 1;
  const left = living.limit - living.spent;
  if (left <= 0) {
    return `<div class="allowance over"><div class="label">Daily allowance</div><div class="figure-sm">$0<span>/day</span></div>
      <div class="meta">Living is ${fmt(-left)} over budget</div></div>`;
  }
  return `<div class="allowance"><div class="label">Daily allowance</div>
    <div class="figure-sm">${fmt(left / daysLeft)}<span>/day</span></div>
    <div class="meta">${fmt(left)} left in Living · ${daysLeft} day${daysLeft > 1 ? 's' : ''} to go</div></div>`;
}

// Living and Bills under the total spent, each against its own budget
function heroBudgets(ov) {
  const bs = ov.buckets.filter((b) => b.limit);
  if (!bs.length) return '';
  return `<ul class="hero-budgets">${bs.map((b) => {
    const over = b.spent > b.limit;
    const w = Math.max(0, Math.min(b.spent / b.limit, 1)) * 100;
    return `<li><a href="/activity?cat=${encodeURIComponent(`bucket:${b.key}`)}&month=${ov.month}" aria-label="${esc(b.key)}: ${fmt(b.spent)} of ${fmt(b.limit)}">
      <span class="hb-name"><span class="dot" style="background:${b.color}"></span>${esc(b.key)}</span>
      <span class="hb-bar"><span style="width:${w}%;background:${over ? 'var(--neg)' : b.color}"></span></span>
      <span class="knum"><b class="${over ? 'neg' : ''}">${fmt(b.spent)}</b> / ${fmt(b.limit)}</span></a></li>`;
  }).join('')}</ul>`;
}

// Who owes whom with your partner; opens the Shared page (history and "Jane paid…")
const sharedCard = (sh) => `<a class="card shared-card tint-violet" href="/shared" aria-label="${esc(owesLine(sh.name, sh.balance))}: open shared expenses">
    <span class="grow"><span class="small sec" style="display:block">Shared with ${esc(sh.name)}</span>
      <span class="shared-line ${sh.balance > 0.005 ? 'pos' : sh.balance < -0.005 ? 'neg' : ''}">${esc(owesLine(sh.name, sh.balance))}</span></span>${icon('right', 'chev')}</a>`;

async function renderOverview() {
  const [ov, rec, recent] = await Promise.all([
    api(`/api/overview${state.month ? `?month=${state.month}` : ''}`),
    api('/api/recurring'),
    api('/api/transactions?limit=6'),
  ]);
  state.month = ov.month;
  state.lastSync = ov.lastSync;
  renderNav('overview');

  // The trend below follows Living only (bills land on fixed dates), and so does this comparison
  const livingSpent = ov.buckets.find((b) => b.key === 'Living')?.spent || 0;
  const diff = livingSpent - ov.prevLivingToDate;
  const prevName = monthName(shiftMonth(ov.month, -1), { month: 'long' });
  const broken = ov.items.filter((i) => i.status !== 'ok');
  // Each budget (Bills, Living) is a parent block; what it covers is nested underneath
  const budgeted = ov.buckets.filter((b) => b.limit);
  const other = ov.groups.filter((g) => g.overview !== false && g.spent > 0 && !budgeted.some((b) => b.key === g.bucket));
  const today = todayStr();
  const in30 = new Date(Date.now() + 30 * 864e5).toLocaleDateString('en-CA');
  const soon = rec.items.filter((r) => r.nextDate && r.nextDate >= today && r.nextDate <= in30).sort((a, b) => (a.nextDate < b.nextDate ? -1 : 1)).slice(0, 5);
  const compare = ov.prevLivingToDate
    ? `Living: <b class="${diff > 0 ? 'neg' : 'pos'}">${fmt(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}</b> than ${prevName}${ov.isCurrent ? ` by ${monthName(shiftMonth(ov.month, -1), { month: 'short' })} ${Math.min(ov.dayNum, daysInMonthOf(shiftMonth(ov.month, -1)))}` : ''}`
    : `Nothing recorded for ${prevName}`;

  $app.innerHTML = `
    ${monthBar(ov)}
    ${broken.map((i) => `<div class="notice">${icon('alert')}<div class="grow"><b style="font-weight:500">${esc(i.institution)}</b> needs to reconnect
      <div class="meta">${esc(i.last_error || i.status)}</div></div><a class="btn secondary" href="/accounts">Fix</a></div>`).join('')}

    <div class="grid two fade-in">
      <div class="stack">
        <section class="card hero tint-accent">
          <div class="hero-top">
            <div><div class="label">Spent ${ov.isCurrent ? 'so far' : `in ${monthName(ov.month, { month: 'long' })}`}</div>
              <div class="figure"><span data-count="${ov.spent}">${fmt(ov.spent)}</span>${ov.totalBudget ? `<span class="of">of ${fmt(ov.totalBudget)}</span>` : ''}</div></div>
            ${allowance(ov)}
          </div>
          ${heroBudgets(ov)}
          <div class="compare small">${compare}</div>
          <div class="chart" id="chart"></div>
          <div class="legend"><span><i style="background:var(--accent)"></i>${esc(monthName(ov.month, { month: 'long' }))}</span>
            <span><i style="background:var(--ink-3);opacity:.55"></i>${esc(prevName)}</span></div>
        </section>

        ${incomeCard(ov)}

        <section class="card tint-violet">
          <div class="card-head"><h2>Budgets</h2><a href="/budgets">${budgeted.length ? 'Edit' : 'Set up'}</a></div>
          ${budgeted.length ? `<div class="bblocks">${budgeted.map((b) => budgetBlock(b, ov)).join('')}</div>`
            : `<div class="card-foot small sec">Set a Bills budget and a Living budget, and every category gets a limit automatically.</div>`}
          ${other.length ? `<div class="card-head" style="padding-top:20px"><h2 class="sec">${budgeted.length ? 'Not budgeted' : 'Spending by group'}</h2></div>
            <div class="rows">${other.map((c) => budgetRow(c, ov)).join('')}</div>` : ''}
        </section>
      </div>

      <div class="stack">
        ${ov.shared ? sharedCard(ov.shared) : ''}

        <section class="card tint-gold">
          <div class="card-head"><h2>Coming up</h2><a href="/recurring">${fmt(rec.monthlyTotal)}/mo</a></div>
          ${soon.length ? `<div class="rows">${soon.map((r) => `
            <a href="/activity?merchant=${encodeURIComponent(r.merchant)}"><span class="cal">${esc(monthName(r.nextDate.slice(0, 7), { month: 'short' }))}<b>${Number(r.nextDate.slice(8))}</b></span>
              <span class="grow ellipsis">${esc(nice(r.merchant))}<span class="meta" style="display:block">${esc(r.cadence)}${r.variable ? ", amount varies" : ""}</span></span>
              <span class="amount">${fmt(r.amount)}</span></a>`).join('')}</div>`
            : '<div class="card-foot small muted">No recurring charges due soon</div>'}
        </section>

        <section class="card tint-teal">
          <div class="card-head"><h2>Net worth</h2><a href="/accounts">Accounts</a></div>
          <div class="card-foot"><div class="amount" style="text-align:left;font-size:22px;line-height:28px">${fmt(ov.netWorth.total)}</div>
            <div class="meta" style="margin-top:4px">${fmt(ov.netWorth.assets)} assets · ${fmt(ov.netWorth.liabilities)} owed</div></div>
        </section>

        ${ov.topMerchants.length ? `<section class="card tint-pink">
          <div class="card-head"><h2>${householdInfo?.household ? 'Your bank purchases by merchant' : 'Top merchants'}</h2></div>
          <div class="rows">${ov.topMerchants.map((m) => `
            <a href="/activity?merchant=${encodeURIComponent(m.merchant)}">${tile(m)}<span class="grow ellipsis">${esc(nice(m.merchant))}
              <span class="meta" style="display:block">${m.n} purchase${m.n > 1 ? 's' : ''}</span></span><span class="amount">${fmt(m.spent)}</span></a>`).join('')}</div>
        </section>` : ''}

        <section class="card tint-orange">
          <div class="card-head"><h2>Recent</h2><a href="/activity">All activity</a></div>
          <div class="rows" id="recent">${recent.rows.map(txRow).join('')}</div>
        </section>
      </div>
    </div>`;

  const chartEl = document.getElementById('chart');
  drawSpendChart(chartEl, ov);
  window.onresize = () => { clearTimeout(window.__rz); window.__rz = setTimeout(() => chartEl.isConnected && drawSpendChart(chartEl, ov), 120); };
  const goMonth = (m) => { state.month = m; renderOverview(); };
  $app.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => goMonth(shiftMonth(ov.month, Number(b.dataset.m)))));
  document.getElementById('this-month')?.addEventListener('click', () => goMonth(null));
  document.getElementById('month-pick').onclick = (e) => openMonthPicker(e.currentTarget, ov.month, goMonth);
  bindTxRows(document.getElementById('recent'), recent.rows, renderOverview);
}

// Pull new transactions from the banks. quiet: automatic syncs only speak up when something changed.
let syncing = null;
async function syncNow({ quiet = false } = {}) {
  if (syncing) return syncing;
  state.syncing = true;
  paintSync();
  if (!quiet) toast('Syncing');
  syncing = (async () => {
    try {
      const r = await api('/api/sync', { method: 'POST' });
      state.lastSync = r.lastSync || new Date().toISOString();
      if (!quiet || r.added || r.errors.length) {
        toast(r.errors.length ? `Synced with problems: ${r.errors[0]}` : r.added ? `Synced · ${r.added} new` : 'Up to date');
      }
      if (!quiet || r.added) await route();
    } catch (e) { if (!quiet) toast(e.message); } finally {
      state.syncing = false; syncing = null; paintSync();
    }
  })();
  return syncing;
}

// Sidebar sync line: "Syncing…", "Synced 5 min ago" or "Sync now"
function paintSync() {
  const sync = document.getElementById('side-sync');
  if (!sync) return;
  sync.classList.toggle('is-syncing', Boolean(state.syncing));
  sync.disabled = Boolean(state.syncing);
  sync.innerHTML = `${icon('sync')}<span>${state.syncing ? 'Syncing…' : state.lastSync ? `Synced ${esc(ago(state.lastSync))}` : 'Sync now'}</span>`;
}

// Sync on its own when the app opens or comes back to the front and the data is over 30 minutes old,
// and every 30 minutes while it stays open. The server also syncs every 2 hours by itself.
const STALE_MS = 30 * 60 * 1000;
async function autoSync() {
  if (!store.get('pw') || document.hidden) return;
  if (state.lastSync === null) {
    try { state.lastSync = (await api('/api/status')).lastSync; } catch { return; }
    paintSync();
  }
  if (!state.lastSync || Date.now() - Date.parse(state.lastSync) > STALE_MS) syncNow({ quiet: true });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) autoSync(); });
setInterval(autoSync, 5 * 60 * 1000);
setInterval(paintSync, 60 * 1000); // keep "5 min ago" current

// The Activity tab (sidebar or tab bar) always opens the default view: plain /activity carries no
// filters. Already there with nothing in the URL but a half-typed search: render it fresh.
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('#side a[href="/activity"], #tabs a[href="/activity"], .hub-menu a[href="/activity"]');
  if (a && location.pathname === '/activity' && !location.search) { e.preventDefault(); route(); }
});

// Card border light: tell the hovered card where the mouse is (one listener for the whole app)
{
  let frame = 0; let last = null;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    last = e;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const card = last.target.closest?.('.card');
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${last.clientX - r.left}px`);
      card.style.setProperty('--my', `${last.clientY - r.top}px`);
    });
  }, { passive: true });
}

// ================= recurring =================
async function renderRecurring() {
  const rec = await api('/api/recurring');
  renderNav('recurring');
  const today = todayStr();
  // charges with no known next date sort last, under Later
  const upcoming = [...rec.items].sort((a, b) => (!a.nextDate ? 1 : !b.nextDate ? -1 : a.nextDate < b.nextDate ? -1 : 1));
  const in7 = new Date(Date.now() + 7 * 864e5).toLocaleDateString('en-CA');
  const groups = [
    ['Next 7 days', upcoming.filter((r) => r.nextDate && r.nextDate >= today && r.nextDate <= in7)],
    ['Later', upcoming.filter((r) => !r.nextDate || r.nextDate > in7)],
    ['Overdue or late', upcoming.filter((r) => r.nextDate && r.nextDate < today)],
  ].filter(([, list]) => list.length);

  $app.innerHTML = `${pageHead('Recurring', { sub: 'Subscriptions and bills found in your history' })}
    <div class="stats fade-in">
      <div class="card stat tint-gold"><div class="small sec">Per month</div><div class="figure" data-count="${rec.monthlyTotal}">${fmt(rec.monthlyTotal)}</div></div>
      <div class="card stat tint-teal"><div class="small sec">Per year</div><div class="figure" data-count="${rec.monthlyTotal * 12}">${fmt(rec.monthlyTotal * 12)}</div></div>
    </div>
    ${rec.items.length ? '<section class="card rcal tint-gold" id="rcal"></section>' : ''}
    ${groups.length ? groups.map(([label, list]) => `<div class="section-title">${label}</div>
      <section class="card"><div class="rows">${list.map((r) => `
        <div class="rec-row"><a href="/activity?merchant=${encodeURIComponent(r.merchant)}"><span class="cal">${r.nextDate ? `${esc(monthName(r.nextDate.slice(0, 7), { month: 'short' }))}<b>${Number(r.nextDate.slice(8))}</b>` : '<b>?</b>'}</span>
          ${tile(r, true)}
          <span class="grow ellipsis"><span class="title">${esc(nice(r.merchant))}</span>
            <span class="tx-meta"><span class="ellipsis">${esc(r.cadence)}${r.variable ? ', amount varies' : ''}${r.lastDate ? ` · last ${esc(shortDate(r.lastDate))}` : ''}</span>${acctChip(r)}</span></span>
          <span class="amount">${fmt(r.amount)}</span></a>
          <button class="icon-btn rec-hide" ${r.pinned ? 'data-unpin-rec' : 'data-hide-rec'}="${esc(r.merchant)}" aria-label="${esc(nice(r.merchant))} is not recurring" title="Not recurring">${icon('x')}</button></div>`).join('')}</div></section>`).join('')
      : '<section class="card empty">No recurring charges found yet</section>'}
    ${rec.hidden?.length ? `<div class="section-title">Marked not recurring</div>
      <section class="card"><div class="rows">${rec.hidden.map((m) => `
        <div><span class="grow ellipsis sec">${esc(nice(m))}</span><button class="btn quiet" data-unhide-rec="${esc(m)}">Show again</button></div>`).join('')}</div></section>` : ''}`;
  if (rec.items.length) recurringCalendar(document.getElementById('rcal'), rec.items);
  const setHidden = async (merchant, hidden) => {
    try {
      await api('/api/recurring/hidden', { method: 'PUT', body: { merchant, hidden } });
      toast(hidden ? `${nice(merchant)} won't show as recurring` : `${nice(merchant)} can show as recurring again`);
      renderRecurring();
    } catch (e) { toast(e.message); }
  };
  $app.querySelectorAll('[data-hide-rec]').forEach((b) => (b.onclick = () => setHidden(b.dataset.hideRec, true)));
  $app.querySelectorAll('[data-unhide-rec]').forEach((b) => (b.onclick = () => setHidden(b.dataset.unhideRec, false)));
  // one you marked recurring yourself just stops being marked
  $app.querySelectorAll('[data-unpin-rec]').forEach((b) => (b.onclick = async () => {
    try {
      await api('/api/recurring/pinned', { method: 'PUT', body: { merchant: b.dataset.unpinRec, pinned: false } });
      toast(`${nice(b.dataset.unpinRec)} is no longer marked recurring`); renderRecurring();
    } catch (e) { toast(e.message); }
  }));
}

// ---- Recurring calendar ----
const isoUTC = (d) => d.toISOString().slice(0, 10);

/** Dates a recurring charge lands on within one month, projected forward from its last charge. */
function chargeDates(r, month) {
  const [y, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const end = `${month}-${String(daysInMonthOf(month)).padStart(2, '0')}`;
  // projected from the last charge, else from the predicted next one; neither known: none shown
  const base = new Date(`${r.lastDate || r.nextDate}T00:00:00Z`);
  const out = [];
  if (Number.isNaN(base.getTime())) return out;
  for (let k = 0; k < 600; k++) {
    let d;
    const stepDays = { weekly: 7, 'every 2 weeks': 14, 'twice a month': 15 }[r.cadence];
    if (stepDays) d = new Date(base.getTime() + k * stepDays * 864e5);
    else {
      // monthly / yearly keep the same day of month, clamped to short months
      const months = r.cadence === 'yearly' ? 12 * k : k;
      const t = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + months, 1));
      const dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
      d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(base.getUTCDate(), dim)));
    }
    const s = isoUTC(d);
    if (s > end) break;
    if (s >= start) out.push(s);
  }
  return out;
}
const daysInMonthOf = (month) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

function recurringCalendar(el, items) {
  const today = todayStr();
  const thisMonth = today.slice(0, 7);
  let month = state.recMonth || thisMonth;
  let selected = null;

  const draw = () => {
    // every charge this month: { date, item, status: paid | due | late }
    const byDay = {};
    for (const r of items) {
      for (const date of chargeDates(r, month)) {
        const status = date <= r.lastDate ? 'paid' : date < today ? 'late' : 'due';
        (byDay[date] ||= []).push({ date, r, status });
      }
    }
    const all = Object.values(byDay).flat();
    const total = all.reduce((s, c) => s + c.r.amount, 0);
    const left = all.filter((c) => c.status !== 'paid').reduce((s, c) => s + c.r.amount, 0);
    if (!selected || selected.slice(0, 7) !== month) {
      // default: today if in this month, else the first day with a charge
      const days = Object.keys(byDay).sort();
      selected = month === thisMonth ? (days.find((d) => d >= today) || today) : (days[0] || `${month}-01`);
    }

    const [y, m] = month.split('-').map(Number);
    const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // Sunday first
    const dim = daysInMonthOf(month);
    let cells = '';
    for (let i = 0; i < lead; i++) cells += '<span class="cal-cell blank" aria-hidden="true"></span>';
    for (let d = 1; d <= dim; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
      const list = byDay[date] || [];
      const sum = list.reduce((s, c) => s + c.r.amount, 0);
      const allPaid = list.length && list.every((c) => c.status === 'paid');
      const anyLate = list.some((c) => c.status === 'late');
      const cls = ['cal-cell', list.length ? 'has' : '', date === today ? 'today' : '', date === selected ? 'sel' : '',
        date < today ? 'past' : '', allPaid ? 'paid' : '', anyLate ? 'late' : ''].filter(Boolean).join(' ');
      const label = `${monthName(month, { month: 'long' })} ${d}${list.length ? `, ${list.length} charge${list.length > 1 ? 's' : ''}, ${fmt(sum)}` : ''}`;
      cells += `<button type="button" class="${cls}" data-date="${date}" aria-pressed="${date === selected}" aria-label="${esc(label)}">
        <span class="cal-num">${d}</span>
        ${list.length ? `<span class="cal-dots">${list.slice(0, 3).map((c) => calMark(c.r)).join('')}${list.length > 3 ? `<i class="more">+${list.length - 3}</i>` : ''}</span>
          <span class="cal-sum">${fmtShort(sum)}</span>` : ''}
      </button>`;
    }

    const sel = (byDay[selected] || []).sort((a, b) => b.r.amount - a.r.amount);
    const statusTag = (s) => (s === 'paid' ? `<span class="rtag paid">${icon('check')}Paid</span>` : s === 'late' ? '<span class="rtag late">Not seen yet</span>' : '<span class="rtag due">Upcoming</span>');
    el.innerHTML = `
      <div class="rcal-head">
        <div><h2>${esc(monthName(month))}</h2>
          <div class="meta">${all.length ? `${all.length} charge${all.length > 1 ? 's' : ''} · ${fmt(total)}${month >= thisMonth && left && left !== total ? ` · ${fmt(left)} still to come` : ''}` : 'No charges expected'}</div></div>
        <div class="stepper">
          <button class="icon-btn" data-step="-1" aria-label="Previous month" ${month <= addMonthStr(thisMonth, -6) ? 'disabled' : ''}>${icon('left')}</button>
          <button class="icon-btn" data-step="1" aria-label="Next month" ${month >= addMonthStr(thisMonth, 12) ? 'disabled' : ''}>${icon('right')}</button>
        </div>
      </div>
      <div class="cal-grid" role="group" aria-label="${esc(monthName(month))} calendar">
        ${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w) => `<span class="cal-wd" aria-hidden="true">${w}</span>`).join('')}
        ${cells}
      </div>
      <div class="cal-day">
        <div class="cal-day-head">${esc(new Date(`${selected}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))}${selected === today ? ' · today' : ''}</div>
        ${sel.length ? `<div class="rows">${sel.map((c) => `
          <a href="/activity?merchant=${encodeURIComponent(c.r.merchant)}">${tile(c.r)}
            <span class="grow ellipsis"><span class="title">${esc(nice(c.r.merchant))}</span>
              <span class="tx-meta"><span class="ellipsis">${esc(c.r.cadence)}${c.r.variable ? ', amount varies' : ''}</span>${acctChip(c.r)}</span></span>
            ${statusTag(c.status)}<span class="amount">${fmt(c.r.amount)}</span></a>`).join('')}</div>`
          : '<div class="meta cal-none">Nothing due this day</div>'}
      </div>`;

    el.querySelectorAll('[data-date]').forEach((b) => (b.onclick = () => { selected = b.dataset.date; draw(); el.querySelector(`[data-date="${selected}"]`)?.focus(); }));
    el.querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => {
      month = addMonthStr(month, Number(b.dataset.step)); state.recMonth = month; selected = null; draw();
    }));
    // arrow keys move between days
    el.querySelector('.cal-grid').onkeydown = (e) => {
      const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
      if (!(e.key in moves)) return;
      e.preventDefault();
      const d = new Date(`${selected}T12:00:00`); d.setDate(d.getDate() + moves[e.key]);
      const next = isoDay(d);
      if (next.slice(0, 7) !== month) return;
      selected = next; draw(); el.querySelector(`[data-date="${selected}"]`)?.focus();
    };
  };
  draw();
}

// small logo for a calendar day: the merchant's logo or image, else a dot in its category color
function calMark(r) {
  const src = r.icon || (r.logo ? logoSrc(r.logo) : null);
  if (src) return `<img src="${esc(src)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'dotm',style:'background:${catColor(r.category)}'}))">`;
  if (r.tile_color) return `<i class="dotm" style="background:${r.tile_color}"></i>`;
  return `<i class="dotm" style="background:${catColor(r.category)}"></i>`;
}
const fmtShort = (n) => (n < 0 ? `−${fmtShort(-n)}` : n >= 1000 ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `$${Math.round(n)}`);
const addMonthStr = (month, n) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };

// ================= activity =================
// ---- Activity filters: date range and sort order ----
const isoDay = (d) => d.toLocaleDateString('en-CA');
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return isoDay(d); };
const shortDay = (s, withYear = notThisYear(s)) => new Date(`${s}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: withYear ? 'numeric' : undefined });

const DATE_PRESETS = [
  { key: 'all', label: 'All time', range: () => ({}) },
  { key: '7d', label: 'Last 7 days', range: () => ({ from: daysAgo(6) }) },
  { key: '30d', label: 'Last 30 days', range: () => ({ from: daysAgo(29) }) },
  { key: '90d', label: 'Last 90 days', range: () => ({ from: daysAgo(89) }) },
  { key: 'this-month', label: 'This month', range: () => ({ from: `${todayStr().slice(0, 7)}-01` }) },
  { key: 'last-month', label: 'Last month', range: () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); const m = isoDay(d).slice(0, 7); return { from: `${m}-01`, to: `${m}-31` }; } },
  { key: 'this-year', label: 'This year', range: () => ({ from: `${todayStr().slice(0, 4)}-01-01` }) },
];
const SORTS = [
  { key: 'recent', label: 'Most recent' },
  { key: 'oldest', label: 'Oldest first' },
  { key: 'high', label: 'Highest amount' },
  { key: 'low', label: 'Lowest amount' },
];
const ALL_TIME = { key: 'all', label: 'All time' };
state.range = ALL_TIME;
state.sort = 'recent';

// The URL is the Activity view: every filter lives in the URL, so each change is its own page
// in history (Back and Forward step through them) and any view can be bookmarked.
//   cat=Dining | bucket:Living | group:Food   month=2026-08 | dates=30d | from=…&to=…
//   sort=high   q=uber   merchant=Staples   label=3 (a trip or event label's id)
const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
function rangeFromParams(p) {
  const month = p.get('month');
  if (/^\d{4}-\d{2}$/.test(month || '')) return { key: 'month', from: `${month}-01`, to: `${month}-31`, label: monthName(month) };
  const from = p.get('from');
  const to = isDay(p.get('to')) ? p.get('to') : from;
  if (isDay(from)) return { key: 'custom', from, to, label: from === to ? shortDay(from) : `${shortDay(from)} – ${shortDay(to)}` };
  const preset = DATE_PRESETS.find((d) => d.key === (p.get('dates') || defaultDates(p.get('merchant'), p.get('label'), p.get('q'))));
  return preset ? { key: preset.key, label: preset.label } : ALL_TIME;
}
// Plain Activity opens on this month; a merchant's page, a label or a search looks at all time
const defaultDates = (merchant, label, q) => (merchant || label || q ? 'all' : 'this-month');
function activityUrl({ merchant, cat, range, sort, q, label }) {
  const p = new URLSearchParams();
  if (merchant) p.set('merchant', merchant);
  if (cat) p.set('cat', cat);
  if (label && !merchant) p.set('label', label);
  const m = range.from?.slice(0, 7);
  // a range covering one whole calendar month is written as that month
  if (range.key === 'month' || (range.key === 'custom' && range.from === `${m}-01` && (range.to === monthEnd(m) || range.to === `${m}-31`))) p.set('month', m);
  else if (range.key === 'custom') { p.set('from', range.from); if (range.to !== range.from) p.set('to', range.to); }
  else if (range.key !== defaultDates(merchant, !merchant && label, !merchant && q)) p.set('dates', range.key);
  if (sort && sort !== 'recent') p.set('sort', sort);
  if (q && !merchant) p.set('q', q);
  const s = p.toString();
  return `/activity${s ? `?${s}` : ''}`;
}

function rangeQuery() {
  const r = state.range;
  if (r.key === 'custom' || r.key === 'month') return { from: r.from, to: r.to };
  return (DATE_PRESETS.find((p) => p.key === r.key) || DATE_PRESETS[0]).range();
}

async function renderActivity(params) {
  // Everything comes from the URL; anything it leaves out is the default
  state.cat = params.get('cat') || '';
  state.range = rangeFromParams(params);
  state.sort = SORTS.some((s) => s.key === params.get('sort')) ? params.get('sort') : 'recent';
  state.q = params.get('q') || '';
  const merchant = params.get('merchant');
  renderNav('activity');
  const [{ categories, buckets, groups }, labels] = await Promise.all([api('/api/budgets'), api('/api/labels')]);
  // a trip or event label (a deleted one's id in an old link is ignored)
  const lab = merchant ? null : labels.find((l) => String(l.id) === params.get('label')) || null;
  state.label = lab ? String(lab.id) : '';
  const all = txCats(categories);
  const sortLabel = SORTS.find((s) => s.key === state.sort)?.label || 'Most recent';
  const dateSet = state.range.key !== 'all';
  const activeCount = (state.cat ? 1 : 0) + (dateSet ? 1 : 0) + (state.sort !== 'recent' ? 1 : 0) + (lab ? 1 : 0);
  const labelText = lab ? lab.name : 'All labels';
  // The category filter can be one category, a whole budget ("bucket:Living") or a group ("group:Food")
  const [kind, name] = state.cat.includes(':') ? state.cat.split(':') : ['cat', state.cat];
  const set = kind === 'bucket' ? buckets.find((b) => b.key === name) : kind === 'group' ? groups.find((g) => g.key === name) : null;
  const catLabel = !state.cat ? 'All categories' : kind === 'bucket' ? `${name} budget` : name;
  const catLead = !state.cat ? icon('filter', 'lead') : set ? `<span class="dot" style="background:${set.color}"></span>` : dot(state.cat);

  $app.innerHTML = `
    ${(() => { const right = '<button type="button" class="btn quiet" id="selbtn">Select</button>';
      return merchant ? pageHead(nice(merchant), { back: ['Activity', '/activity'], right }) : pageHead('Activity', { right }); })()}
    <div class="filters ${merchant ? '' : 'compact'}">
      ${merchant ? '' : `<label class="search">${icon('search')}<input id="q" type="search" placeholder="Search" value="${esc(state.q)}" aria-label="Search merchants"></label>
      <button type="button" class="filters-toggle ${activeCount ? 'is-set' : ''}" id="filtersbtn" aria-haspopup="dialog" aria-label="Filters${activeCount ? `, ${activeCount} on` : ''}">${icon('filter')}${activeCount ? `<span class="badge">${activeCount}</span>` : ''}</button>`}
      ${merchant || !activeCount ? '' : `<div class="active-chips">
        ${state.cat ? `<span class="achip"><button type="button" data-open="catbtn">${catLead}${esc(catLabel)}</button><button type="button" class="x" data-clear="cat" aria-label="Clear ${esc(catLabel)}">×</button></span>` : ''}
        ${dateSet ? `<span class="achip"><button type="button" data-open="datebtn">${icon('calendar')}${esc(state.range.label)}</button><button type="button" class="x" data-clear="date" aria-label="Clear dates">×</button></span>` : ''}
        ${lab ? `<span class="achip"><button type="button" data-open="labelbtn">${icon('tag')}${esc(lab.name)}</button><button type="button" class="x" data-clear="label" aria-label="Clear ${esc(lab.name)}">×</button></span>` : ''}
        ${state.sort !== 'recent' ? `<span class="achip"><button type="button" data-open="sortbtn">${icon('sort')}${esc(sortLabel)}</button><button type="button" class="x" data-clear="sort" aria-label="Back to most recent">×</button></span>` : ''}
      </div>`}
      <div class="filter-row">
        ${merchant ? '' : `<button type="button" class="filter-btn ${state.cat ? 'is-set' : ''}" id="catbtn" aria-haspopup="listbox" aria-expanded="false" aria-label="Category: ${esc(catLabel)}">
          ${catLead}<span class="ellipsis">${esc(catLabel)}</span>${icon('chevron', 'chev')}</button>`}
        <button type="button" class="filter-btn ${dateSet ? 'is-set' : ''}" id="datebtn" aria-haspopup="listbox" aria-expanded="false" aria-label="Dates: ${esc(state.range.label)}">
          ${icon('calendar', 'lead')}<span class="ellipsis">${esc(state.range.label)}</span>${icon('chevron', 'chev')}</button>
        ${merchant ? '' : `<button type="button" class="filter-btn ${lab ? 'is-set' : ''}" id="labelbtn" aria-haspopup="listbox" aria-expanded="false" aria-label="Label: ${esc(labelText)}">
          ${icon('tag', 'lead')}<span class="ellipsis">${esc(labelText)}</span>${icon('chevron', 'chev')}</button>`}
        <button type="button" class="filter-btn ${state.sort !== 'recent' ? 'is-set' : ''}" id="sortbtn" aria-haspopup="listbox" aria-expanded="false" aria-label="Sort: ${esc(sortLabel)}">
          ${icon('sort', 'lead')}<span class="ellipsis">${esc(sortLabel)}</span>${icon('chevron', 'chev')}</button>
      </div>
    </div>
    ${lab ? '<section class="card card-pad label-sum fade-in" id="labelsum" aria-live="polite"></section>' : ''}
    ${householdInfo?.household ? '<p class="meta">Activity shows your bank transactions and their full amounts. Your budget includes your household shares; see Household for shared purchases.</p>' : ''}
    <section class="card act-sum tint-accent fade-in" id="summary" aria-live="polite"></section>
    <div id="list" class="fade-in"></div><div id="more" style="margin-top:16px"></div>
    <div class="sticky-save bulk-bar" id="bulkbar" hidden>
      <div class="bulk-top"><span class="small" id="bulkcount" aria-live="polite">Tap transactions to pick them</span>
        <button type="button" class="btn quiet" id="bulkall">All shown</button><button type="button" class="btn quiet" id="bulkdone">Done</button></div>
      <div class="bulk-acts"><button type="button" class="btn secondary" id="bulkcat" disabled>${icon('filter')}Category</button>
        <button type="button" class="btn secondary" id="bulklabel" disabled>${icon('tag')}Label</button>
        <button type="button" class="btn secondary" id="bulksplit" disabled>Split…</button></div></div>`;

  // Summary card: totals, a bar chart over the range, and the split by category.
  // Clicking a bar narrows the dates to that day, week or month; clicking a category narrows the filter.
  let summarySeq = 0;
  let multiYear = false; // transactions in view span more than one year: every date shows its year
  const loadSummary = async () => {
    const seq = ++summarySeq;
    const el = document.getElementById('summary');
    const sum = await api(`/api/transactions/summary?${filterQuery()}`);
    if (seq !== summarySeq || !el.isConnected) return;
    if (lab) labelSummary(document.getElementById('labelsum'), lab, sum, (r) => { if (r === 'deleted') state.label = ''; rerender(); });
    multiYear = Boolean(sum.first && sum.last && sum.first.slice(0, 4) !== sum.last.slice(0, 4));
    const draw = () => activitySummary(el, sum, {
      showCats: !merchant && (!state.cat || set) && sum.categories.length > 1,
      onRange: (from, to, label) => { state.range = { key: 'custom', from, to, label }; rerender(); },
      onCat: (c) => { state.cat = c; rerender(); },
    });
    draw();
    // drawn at the card's real width: redraw whenever that width changes (window resize, or the
    // scrollbar appearing once the list loads)
    redrawOnResize(el, draw);
  };

  const byDate = state.sort === 'recent' || state.sort === 'oldest';
  let offset = 0;
  let rowsById = {};
  let lastDate = '';
  let loadSeq = 0;
  // The same filters drive the list and the summary above it
  const filterQuery = () => {
    const qs = new URLSearchParams();
    const { from, to } = rangeQuery();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    if (merchant) qs.set('merchant', merchant);
    else {
      if (set) qs.set('cats', set.cats.join(','));
      else if (state.cat) qs.set('category', state.cat);
      if (state.q) qs.set('q', state.q);
      if (lab) qs.set('label', lab.id);
    }
    return qs;
  };
  const load = async (reset) => {
    const list = document.getElementById('list');
    const seq = ++loadSeq;
    if (reset) { offset = 0; rowsById = {}; lastDate = ''; list.innerHTML = ''; picked.clear(); paintPicked(); }
    const qs = filterQuery();
    qs.set('limit', 60); qs.set('offset', offset); qs.set('sort', state.sort);
    // the summary says which years are in view, so the list waits for it (both load at once)
    const summary = reset ? loadSummary().catch(() => {}) : null;
    const { rows, hasMore } = await api(`/api/transactions?${qs}`);
    await summary;
    // a newer search or filter started meanwhile: its rows replace these, not join them
    if (seq !== loadSeq) return;
    offset += rows.length;
    if (!rows.length && reset) list.innerHTML = '<section class="card empty">No transactions</section>';
    let html = '';
    let group = [];
    const flush = () => { if (group.length) html += `<section class="card"><div class="rows">${group.join('')}</div></section>`; group = []; };
    for (const t of rows) {
      rowsById[t.id] = t;
      // Sorted by date: rows grouped under day labels. Sorted by amount: one list, date shown on each row
      if (byDate && t.date !== lastDate) { flush(); html += `<div class="date-label">${esc(dayLabel(t.date, multiYear || notThisYear(t.date)))}</div>`; lastDate = t.date; }
      group.push(txRow(t, { showDate: !byDate, withYear: multiYear || notThisYear(t.date) }));
    }
    flush();
    if (!byDate && html && !reset) html = html.replace('<section class="card">', '<section class="card" style="margin-top:12px">');
    list.insertAdjacentHTML('beforeend', html);
    if (selecting) list.querySelectorAll('[data-id]').forEach((b) => b.setAttribute('aria-pressed', String(picked.has(b.dataset.id))));
    document.getElementById('more').innerHTML = hasMore ? '<button class="btn secondary full" id="loadmore">Load more</button>' : '';
    if (hasMore) document.getElementById('loadmore').onclick = () => load(false);
  };

  // A filter change is a new page in history
  const currentUrl = () => activityUrl({ merchant, cat: state.cat, range: state.range, sort: state.sort, q: state.q, label: state.label });
  const rerender = () => {
    const next = currentUrl();
    if (next !== location.pathname + location.search) history.pushState(null, '', next);
    route();
  };
  // Select: pick several transactions (or all shown) and change their category, label or split at once.
  // Each one goes through its own route, so the rules for split pieces, linked Zelles and labels still apply.
  let selecting = false;
  const picked = new Set();
  const paintPicked = () => {
    const n = picked.size;
    const count = document.getElementById('bulkcount');
    if (!count) return;
    count.textContent = n ? `${n} selected` : 'Tap transactions to pick them';
    ['bulkcat', 'bulklabel', 'bulksplit'].forEach((id) => (document.getElementById(id).disabled = !n));
  };
  const setSelecting = (on) => {
    selecting = on; picked.clear();
    const list = document.getElementById('list');
    list.classList.toggle('selecting', on);
    list.querySelectorAll('[data-id]').forEach((b) => (on ? b.setAttribute('aria-pressed', 'false') : b.removeAttribute('aria-pressed')));
    document.getElementById('bulkbar').hidden = !on;
    document.getElementById('selbtn').style.display = on ? 'none' : ''; // .btn's display beats [hidden]
    paintPicked();
  };
  document.getElementById('selbtn').onclick = () => setSelecting(true);
  document.getElementById('bulkdone').onclick = () => setSelecting(false);
  document.getElementById('bulkall').onclick = () => {
    document.querySelectorAll('#list [data-id]').forEach((b) => { picked.add(b.dataset.id); b.setAttribute('aria-pressed', 'true'); });
    paintPicked();
  };
  // one request per transaction, in order; what can't change is skipped and named in the toast
  const runBulk = async (verb, call) => {
    const ids = [...picked];
    let done = 0;
    const skipped = [];
    toast(`${verb} ${ids.length}…`);
    for (const id of ids) {
      try { await call(id); done++; } catch (e) { skipped.push(`${nice(rowsById[id]?.merchant || rowsById[id]?.name || 'One')}: ${e.message}`); }
    }
    toast(skipped.length ? `${done} changed, ${skipped.length} skipped. ${skipped[0]}` : `${done} changed`);
    setSelecting(false);
    load(true);
  };
  const enc = encodeURIComponent;
  document.getElementById('bulkcat').onclick = (e) => openMenu(e.currentTarget, {
    title: `Category for ${picked.size}`, selected: '',
    options: all.map((c) => ({ value: c, label: c, lead: dot(c) })),
    onPick: (c) => runBulk('Changing', (id) => api(`/api/transactions/${enc(id)}`, { method: 'PATCH', body: { category: c } })),
  });
  document.getElementById('bulklabel').onclick = (e) => openMenu(e.currentTarget, {
    title: `Label for ${picked.size}`, selected: '',
    options: [...labels.map((l) => ({ value: String(l.id), label: l.name, sub: `· ${labelRange(l)}`, lead: icon('tag', 'lead') })),
      ...(labels.length ? ['sep'] : []), { value: 'none', label: 'Remove label', lead: icon('x', 'lead') }],
    onPick: (v) => runBulk(v === 'none' ? 'Removing from' : 'Labeling', (id) => (v === 'none'
      ? api(`/api/transactions/${enc(id)}/label`, { method: 'DELETE' })
      : api(`/api/transactions/${enc(id)}/label`, { method: 'PUT', body: { label_id: Number(v) } }))),
  });
  document.getElementById('bulksplit').onclick = () => bulkSplit(picked.size, all, (pieces) =>
    runBulk('Splitting', (id) => api(`/api/transactions/${enc(id)}/split`, { method: 'PUT', body: { pieces } })));
  document.getElementById('list').onclick = (e) => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    if (!selecting) return editTx(rowsById[b.dataset.id], all, () => load(true));
    const on = !picked.has(b.dataset.id);
    if (on) picked.add(b.dataset.id); else picked.delete(b.dataset.id);
    b.setAttribute('aria-pressed', String(on));
    paintPicked();
  };
  if (!merchant) {
    document.getElementById('catbtn').onclick = (e) => openMenu(e.currentTarget, {
      title: 'Filter by category', selected: state.cat,
      options: [{ value: '', label: 'All categories', lead: icon('filter', 'lead') }, 'sep',
        ...buckets.map((b) => ({ value: `bucket:${b.key}`, label: `${b.key} budget`, lead: `<span class="dot" style="background:${b.color}"></span>` })), 'sep',
        ...categories.map((c) => ({ value: c, label: c, lead: dot(c) })), 'sep',
        { value: 'Income', label: 'Income', lead: dot('Income') }, { value: 'Transfer', label: 'Transfer', lead: dot('Transfer') },
        ...(partner ? [{ value: SHARED, label: SHARED, lead: dot(SHARED) }] : [])],
      onPick: (v) => { state.cat = v; rerender(); },
    });
    // Labels: pick one to see its transactions and total; make, change or delete them from here too
    document.getElementById('labelbtn').onclick = (e) => openMenu(e.currentTarget, {
      title: 'Filter by label', selected: state.label,
      options: [{ value: '', label: 'All labels', lead: icon('tag', 'lead') },
        ...(labels.length ? ['sep', ...labels.map((l) => ({ value: String(l.id), label: l.name, sub: `· ${labelRange(l)}` }))] : []), 'sep',
        { value: 'new', label: 'New label…', lead: icon('plus', 'lead') },
        ...(labels.length ? [{ value: 'manage', label: 'Manage labels…', lead: icon('settings', 'lead') }] : [])],
      onPick: (v) => {
        if (v === 'new') return editLabel(null, (r) => { if (r?.id) state.label = String(r.id); rerender(); });
        if (v === 'manage') return openLabels(labels, () => route());
        state.label = v; rerender();
      },
    });
    let timer;
    document.getElementById('q').oninput = (e) => { clearTimeout(timer); timer = setTimeout(() => {
      state.q = e.target.value.trim();
      // typing updates the URL in place instead of adding a page per keystroke
      history.replaceState(history.state, '', currentUrl());
      load(true);
    }, 250); };
  }
  document.getElementById('datebtn').onclick = (e) => openMenu(e.currentTarget, {
    title: 'Dates', selected: state.range.key,
    options: [...DATE_PRESETS.map((p) => ({ value: p.key, label: p.label })), 'sep',
      ...(state.range.key === 'month' ? [{ value: 'month', label: state.range.label }] : []),
      { value: 'custom', label: state.range.key === 'custom' ? state.range.label : 'Custom range…' }],
    onPick: (v) => {
      if (v === 'month') return;
      if (v === 'custom') return pickRange((r) => { state.range = r; rerender(); });
      state.range = { key: v, label: DATE_PRESETS.find((p) => p.key === v).label };
      rerender();
    },
  });
  document.getElementById('sortbtn').onclick = (e) => openMenu(e.currentTarget, {
    title: 'Sort', selected: state.sort,
    options: SORTS.map((s) => ({ value: s.key, label: s.label })),
    onPick: (v) => { state.sort = v; rerender(); },
  });

  // iPhone: one Filters button opens a sheet listing the three filters; active ones show as chips
  const open = (id) => document.getElementById(id)?.click();
  document.getElementById('filtersbtn')?.addEventListener('click', () => {
    const row = (id, ic, label, value, on) => `<button type="button" class="frow" data-go="${id}">
      <span class="more-ic">${ic}</span><span class="grow">${label}<span class="meta" style="display:block">${esc(value)}</span></span>
      ${on ? '<span class="dot-on" aria-hidden="true"></span>' : ''}${icon('right', 'chev')}</button>`;
    const s = openSheet(`
      <div class="sheet-head"><div class="grow"><div class="title">Filters</div></div>
        ${activeCount ? '<button type="button" class="btn quiet" id="clearall">Clear all</button>' : ''}</div>
      <div class="more-list">
        ${row('catbtn', icon('filter'), 'Category', catLabel, Boolean(state.cat))}
        ${row('datebtn', icon('calendar'), 'Dates', state.range.label, dateSet)}
        ${row('labelbtn', icon('tag'), 'Label', labelText, Boolean(lab))}
        ${row('sortbtn', icon('sort'), 'Sort', sortLabel, state.sort !== 'recent')}
      </div>`);
    s.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => { closeSheet(true); open(b.dataset.go); }));
    s.querySelector('#clearall')?.addEventListener('click', () => {
      closeSheet(true); state.cat = ''; state.label = ''; state.range = { key: 'all', label: 'All time' }; state.sort = 'recent'; rerender();
    });
  });
  $app.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => open(b.dataset.open)));
  $app.querySelectorAll('[data-clear]').forEach((b) => (b.onclick = () => {
    if (b.dataset.clear === 'cat') state.cat = '';
    if (b.dataset.clear === 'date') state.range = { key: 'all', label: 'All time' };
    if (b.dataset.clear === 'sort') state.sort = 'recent';
    if (b.dataset.clear === 'label') state.label = '';
    rerender();
  }));
  await load(true);
}

/**
 * Activity summary: money out (and in), count and daily average, then bars over the range.
 * Up to ~2 months the bars are days, up to ~1 year weeks, beyond that months.
 */
function activitySummary(el, sum, { showCats, onRange, onCat }) {
  if (!sum.count || !sum.from) { el.hidden = true; return; }
  el.hidden = false;
  const DAY = 864e5;
  const from = new Date(`${sum.from}T12:00:00`);
  const to = new Date(`${(sum.to < sum.from ? sum.from : sum.to)}T12:00:00`);
  const spanDays = Math.round((to - from) / DAY) + 1;
  const unit = spanDays <= 62 ? 'day' : spanDays <= 370 ? 'week' : 'month';
  // money in matters only when nothing goes out (e.g. filtered to Income)
  const useIn = sum.out === 0 && sum.in > 0;
  const val = (d) => (useIn ? d.in : d.out);

  // buckets covering the whole range, so quiet days show as gaps
  const keyOf = (iso) => {
    if (unit === 'day') return iso;
    if (unit === 'month') return iso.slice(0, 7);
    const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoDay(d); // Monday
  };
  const bins = [];
  const seen = new Map();
  for (let d = new Date(from); d <= to; d.setDate(d.getDate() + 1)) {
    const k = keyOf(isoDay(d));
    if (!seen.has(k)) { const b = { key: k, start: isoDay(d), end: isoDay(d), v: 0, n: 0 }; seen.set(k, b); bins.push(b); }
    seen.get(k).end = isoDay(d);
  }
  for (const d of sum.days) { const b = seen.get(keyOf(d.date)); if (b) { b.v += val(d); b.n += d.n; } }

  const total = useIn ? sum.in : sum.out;
  const avg = total / spanDays;
  const peak = bins.reduce((m, b) => (b.v > m.v ? b : m), bins[0]);
  const binLabel = (b) => (unit === 'day' ? shortDay(b.start) : unit === 'week' ? `Week of ${shortDay(b.start)}` : monthName(b.key));
  const max = Math.max(...bins.map((b) => b.v), 1);

  // chart geometry, in real pixels of the card's width so text and bars keep their shape at any size
  const cs = getComputedStyle(el);
  const W = Math.max(240, el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
  // with few bars each one gets its amount on top, so leave room above the tallest
  const showValues = bins.length <= 14 && W / bins.length >= 40;
  const H = W < 480 ? 120 : 160; const padB = 20; const padT = showValues ? 22 : 6; const ih = H - padB - padT;
  const bw = W / bins.length;
  const gap = Math.min(6, bw * 0.25);
  const barW = Math.max(1, Math.min(bw - gap, 48)); // a handful of bars stays slim instead of becoming blocks
  const avgPer = unit === 'day' ? avg : total / bins.length;
  const bars = bins.map((b, i) => {
    const h = b.v > 0 ? Math.max(2, (b.v / max) * ih) : 0;
    return `<g class="sbar ${b === peak && b.v > 0 ? 'peak' : ''}" data-i="${i}">
      <rect class="hit" x="${(i * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H - padB}" fill="transparent"/>
      ${h ? `<rect x="${(i * bw + (bw - barW) / 2).toFixed(1)}" y="${(padT + ih - h).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(4, barW / 2).toFixed(1)}"/>` : ''}
    </g>`;
  }).join('');
  const avgY = padT + ih - (avgPer / max) * ih;
  // a short range labels every bar (with the weekday) and shows each amount; longer ones label the ends and middle
  const few = bins.length <= 14;
  const ticks = few ? bins.map((_, i) => i) : [0, Math.floor((bins.length - 1) / 2), bins.length - 1].filter((v, i, a) => a.indexOf(v) === i);
  const tickLabel = (b) => (unit === 'month' ? monthName(b.key, { month: 'short', year: '2-digit' })
    : few && unit === 'day' && bw >= 44 ? `${new Date(`${b.start}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' })} ${Number(b.start.slice(8))}`
      : few && bw < 44 ? String(Number(b.start.slice(8))) : shortDay(b.start));
  const values = showValues ? bins.map((b, i) => (b.v > 0 ? `<text class="v" x="${(i * bw + bw / 2).toFixed(1)}" y="${(padT + ih - Math.max(2, (b.v / max) * ih) - 7).toFixed(1)}" text-anchor="middle">${esc(fmtShort(b.v))}</text>` : '')).join('') : '';
  // each date sits centered under its bar, nudged inward only if it would run past the edge
  const labels = ticks.map((i) => {
    const text = tickLabel(bins[i]);
    const half = (text.length * 6.6) / 2; // 11px mono is about 6.6px a character
    const x = Math.min(W - half, Math.max(half, i * bw + bw / 2));
    return `<text x="${x.toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(text)}</text>`;
  }).join('');

  const cats = showCats ? sum.categories.filter((c) => c.spent > 0) : [];
  const catTotal = cats.reduce((s, c) => s + c.spent, 0);
  let left = 0;
  el.innerHTML = `
    <div class="as-figs">
      <div><div class="small sec">${useIn ? 'Money in' : 'Spent'}</div><div class="as-fig num ${useIn ? 'pos' : ''}">${fmt(total)}</div></div>
      <div><div class="small sec">${unit === 'day' ? 'Per day' : `Per ${unit}`}</div><div class="as-fig2 num">${fmt(avgPer)}</div></div>
      <div><div class="small sec">Transactions</div><div class="as-fig2 num">${sum.count}</div></div>
      ${!useIn && sum.in > 0 ? `<div><div class="small sec">Money in</div><div class="as-fig2 num pos">${fmt(sum.in)}</div></div>` : ''}
    </div>
    <div class="as-chart" style="height:${H}px">
      <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${useIn ? 'Money in' : 'Spending'} by ${unit}, highest ${fmt(peak.v)} on ${binLabel(peak)}`)}">
        <line x1="0" x2="${W}" y1="${padT + ih}" y2="${padT + ih}" stroke="var(--line)"/>
        ${avgPer > 0 ? `<line class="avg" x1="0" x2="${W}" y1="${avgY.toFixed(1)}" y2="${avgY.toFixed(1)}"/>` : ''}
        ${bars}
        <g class="as-labels" aria-hidden="true">${labels}${values}</g>
      </svg>
      <div class="chart-tip" hidden></div>
    </div>
    <div class="as-legend small muted"><span><i class="avg-key"></i>Average per ${unit}</span>${peak.v > 0 ? `<span>Highest: ${esc(binLabel(peak))} · ${fmt(peak.v)}</span>` : ''}</div>
    ${cats.length ? `<div class="as-cats">
      <div class="split thick"><span class="segs">${cats.map((c, i) => { const w = (c.spent / catTotal) * 100; const s = `<span class="seg${i === cats.length - 1 ? ' end' : ''}" style="left:${left}%;width:${w}%;background:${catColor(c.category)}"></span>`; left += w; return s; }).join('')}</span></div>
      <div class="as-catlist">${cats.slice(0, 6).map((c) => `<button type="button" data-cat="${esc(c.category)}">${dot(c.category)}<span>${esc(c.category)}</span><b class="num">${fmt(c.spent)}</b><span class="muted">${Math.round((c.spent / catTotal) * 100)}%</span></button>`).join('')}</div>
    </div>` : ''}`;

  // hover / tap a bar for its amount; click to zoom the list into that day, week or month
  const svg = el.querySelector('.as-chart svg');
  const tip = el.querySelector('.chart-tip');
  const show = (g) => {
    const b = bins[Number(g.dataset.i)];
    el.querySelectorAll('.sbar.on').forEach((x) => x.classList.remove('on'));
    g.classList.add('on');
    tip.innerHTML = `<div class="tip-date">${esc(binLabel(b))}</div><div class="tip-row"><span>${b.n} transaction${b.n === 1 ? '' : 's'}</span><b>${fmt(b.v)}</b></div>`;
    tip.hidden = false;
    const r = svg.getBoundingClientRect();
    const cx = ((Number(g.dataset.i) + 0.5) / bins.length) * r.width;
    tip.style.left = `${Math.max(0, Math.min(r.width - tip.offsetWidth, cx - tip.offsetWidth / 2))}px`;
  };
  el.querySelectorAll('.sbar').forEach((g) => {
    g.addEventListener('pointerenter', () => show(g));
    g.addEventListener('click', () => {
      const b = bins[Number(g.dataset.i)];
      if (!b.n) return;
      onRange(b.start, b.end, unit === 'day' ? shortDay(b.start) : unit === 'week' ? `${shortDay(b.start)} – ${shortDay(b.end)}` : monthName(b.key));
    });
  });
  svg.addEventListener('pointerleave', () => { tip.hidden = true; el.querySelectorAll('.sbar.on').forEach((x) => x.classList.remove('on')); });
  el.querySelectorAll('[data-cat]').forEach((b) => (b.onclick = () => onCat(b.dataset.cat)));
}

// ---- Trip and event labels ----
// A label ("Denver trip", Mar 3 – 9) tags the spending in its dates on its own (not transfers, income or
// regular bills); you take it off what doesn't belong, or add it to anything, from a transaction's sheet.
const labelRange = (l) => (!l.end_date ? `Since ${shortDay(l.start_date)}`
  : l.end_date === l.start_date ? shortDay(l.start_date) : `${shortDay(l.start_date)} – ${shortDay(l.end_date)}`);

/** Activity filtered to a label: its name and dates, and the net total of what's in view (refunds netted). */
function labelSummary(el, lab, sum, onChange) {
  if (!el) return;
  el.innerHTML = `
    <div class="ls-head"><div class="grow"><div class="small sec">${icon('tag')} Label</div>
      <div class="ls-name ellipsis">${esc(lab.name)}</div>
      <div class="meta">${esc(labelRange(lab))}${lab.exclude ? ' · Kept out of budgets' : ''}</div></div>
      <button type="button" class="btn quiet" id="editlabel">Edit</button></div>
    <div class="as-figs" style="margin-top:12px">
      <div><div class="small sec">Total</div><div class="as-fig num ${sum.net < 0 ? 'pos' : ''}">${fmt(sum.net)}</div></div>
      <div><div class="small sec">Transactions</div><div class="as-fig2 num">${sum.count}</div></div>
    </div>
    <div class="meta" style="margin-top:8px">${sum.count ? 'Something here that isn’t part of it? Open it and take the label off.' : 'Nothing tagged yet. Spending in these dates joins on its own.'}</div>`;
  el.querySelector('#editlabel').onclick = () => editLabel(lab, onChange);
}

/** Every label, to open one and change it, or make a new one */
function openLabels(labels, onChange) {
  const s = openSheet(`
    <div class="sheet-head"><div class="grow"><div class="title">Labels</div>
      <div class="meta">Trips and events: spending in their dates is tagged on its own</div></div>
      <button type="button" class="btn quiet" id="newlabel">${icon('plus')}New</button></div>
    ${labels.length ? `<div class="label-list">${labels.map(labelRow).join('')}</div>` : '<div class="meta" style="margin:16px 0">No labels yet</div>'}`);
  s.querySelector('#newlabel').onclick = () => editLabel(null, onChange);
  s.querySelectorAll('[data-label]').forEach((b) => (b.onclick = () => editLabel(labels.find((l) => String(l.id) === b.dataset.label), onChange)));
}
const labelRow = (l) => `<button type="button" class="row" data-label="${l.id}">${icon('tag', 'lead')}
  <span class="grow"><span class="ellipsis" style="display:block">${esc(l.name)}</span>
    <span class="meta ellipsis" style="display:block">${esc(labelRange(l))} · ${l.n} transaction${l.n === 1 ? '' : 's'}${l.exclude ? ' · kept out of budgets' : ''}</span></span>
  <span class="num">${fmt(l.total)}</span>${icon('right', 'chev')}</button>`;

/** Make a label (l null) or change or delete one. onChange gets the saved label, or 'deleted'. */
function editLabel(l, onChange) {
  const s = openSheet(`
    <div class="sheet-head"><div class="grow"><div class="title">${l ? 'Edit label' : 'New label'}</div>
      <div class="meta">Spending in these dates is tagged on its own, except transfers and regular bills</div></div></div>
    <div class="sheet-label">Name</div>
    <input id="lname" maxlength="40" placeholder="Denver trip" value="${esc(l?.name || '')}" autocomplete="off">
    <div class="label-dates">
      <label><span class="sheet-label">Starts</span><input type="date" id="lstart" value="${esc(l?.start_date || todayStr())}"></label>
      <label><span class="sheet-label">Ends</span><input type="date" id="lend" value="${esc(l ? l.end_date || '' : '')}"></label>
    </div>
    <div class="meta" style="margin-top:8px">Leave the end empty while it's still going</div>
    <label class="check-row"><span class="grow">Keep out of budgets<span class="meta" style="display:block">Its spending leaves budgets, the Overview and averages, but stays in Activity</span></span>
      <span class="switch"><input type="checkbox" id="lexclude" ${l?.exclude ? 'checked' : ''}><span></span></span></label>
    <div style="display:flex;gap:8px">${l ? '<button class="btn danger" id="ldelete">Delete</button>' : ''}
      <button class="btn secondary" id="lcancel" style="flex:1">Cancel</button><button class="btn" id="lsave" style="flex:2">Save</button></div>`);
  s.querySelector('#lname').focus({ preventScroll: true });
  s.querySelector('#lcancel').onclick = closeSheet;
  s.querySelector('#lsave').onclick = async () => {
    const body = {
      name: s.querySelector('#lname').value, start_date: s.querySelector('#lstart').value,
      end_date: s.querySelector('#lend').value || null, exclude: s.querySelector('#lexclude').checked,
    };
    try {
      const r = await api(l ? `/api/labels/${l.id}` : '/api/labels', { method: l ? 'PATCH' : 'POST', body });
      closeSheet(); toast(`Saved · ${r.n} transaction${r.n === 1 ? '' : 's'}`); onChange(r);
    } catch (e) { toast(e.message); }
  };
  s.querySelector('#ldelete')?.addEventListener('click', async () => {
    if (!confirm(`Delete ${l.name}? Its ${l.n} transaction${l.n === 1 ? '' : 's'} lose the label.`)) return;
    try { await api(`/api/labels/${l.id}`, { method: 'DELETE' }); closeSheet(); toast('Label deleted'); onChange('deleted'); } catch (e) { toast(e.message); }
  });
}

/**
 * Custom date range: a calendar where you tap the first day, then the last.
 * The From / To boxes show the picks and choose which end the next tap sets.
 */
function pickRange(onApply) {
  const today = todayStr();
  const cur = state.range.key === 'custom' ? state.range : { from: daysAgo(29), to: today };
  let from = cur.from;
  let to = cur.to || today;
  let editing = 'from'; // which end the next tap sets
  let view = to.slice(0, 7); // month on screen
  let hover = null;
  const longDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  const s = openSheet(`
    <div class="sheet-head"><div class="grow"><div class="title">Custom range</div></div></div>
    <div class="rp-ends" role="group" aria-label="Range ends">
      <button type="button" class="rp-end" data-end="from"><span class="sheet-label">From</span><b></b></button>
      <span class="rp-arrow" aria-hidden="true">${icon('right')}</span>
      <button type="button" class="rp-end" data-end="to"><span class="sheet-label">To</span><b></b></button>
    </div>
    <div class="rp-cal"></div>
    <div class="rp-days small sec"></div>
    <div style="display:flex;gap:8px;margin-top:16px"><button class="btn secondary" id="cancel" style="flex:1">Cancel</button><button class="btn" id="apply" style="flex:2"></button></div>`);
  const cal = s.querySelector('.rp-cal');

  // The month grid is built once per month; picking and hovering only change classes on it,
  // so the band and circles ease instead of the whole calendar redrawing.
  const buildMonth = () => {
    const [y, m] = view.split('-').map(Number);
    const lead = new Date(y, m - 1, 1).getDay();
    const dim = new Date(y, m, 0).getDate();
    let cells = '';
    for (let i = 0; i < lead; i++) cells += '<span aria-hidden="true"></span>';
    for (let d = 1; d <= dim; d++) {
      const iso = `${view}-${String(d).padStart(2, '0')}`;
      cells += `<button type="button" data-day="${iso}" class="${iso === today ? 'today' : ''}" ${iso > today ? 'disabled' : ''} aria-label="${esc(longDay(iso))}"><span>${d}</span></button>`;
    }
    cal.innerHTML = `
      <div class="rp-head">
        <button type="button" class="icon-btn" data-step="-1" aria-label="Previous month">${icon('left')}</button>
        <b>${esc(monthName(view))}</b>
        <button type="button" class="icon-btn" data-step="1" aria-label="Next month" ${view >= today.slice(0, 7) ? 'disabled' : ''}>${icon('right')}</button>
      </div>
      <div class="rp-grid">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w) => `<span class="rp-wd" aria-hidden="true">${w}</span>`).join('')}${cells}</div>`;
    cal.querySelectorAll('[data-step]').forEach((btn) => (btn.onclick = () => { view = addMonthStr(view, Number(btn.dataset.step)); buildMonth(); }));
    cal.querySelectorAll('[data-day]').forEach((btn) => {
      btn.onclick = () => {
        const d = btn.dataset.day;
        if (editing === 'from') { from = d; to = null; editing = 'to'; } // a new start clears the end
        else { if (d < from) { to = from; from = d; } else to = d; editing = 'from'; }
        hover = null; mark();
      };
      btn.onpointerenter = () => { if (editing === 'to' && from && hover !== btn.dataset.day) { hover = btn.dataset.day; mark(); } };
    });
    mark();
  };

  // Classes only: the range band, its two ends, and the preview while choosing the last day
  const mark = () => {
    const previewing = editing === 'to' && from && !to && hover;
    let a = from; let b = to || (previewing ? hover : null);
    if (a && b && a > b) [a, b] = [b, a];
    cal.querySelectorAll('[data-day]').forEach((btn) => {
      const d = btn.dataset.day;
      btn.classList.toggle('in', Boolean(a && b && d >= a && d <= b && a !== b));
      btn.classList.toggle('start', d === a && Boolean(b) && a !== b);
      btn.classList.toggle('end', d === b && Boolean(a) && a !== b);
      btn.classList.toggle('picked', d === from || d === to);
      btn.classList.toggle('preview', Boolean(previewing) && d === hover);
      btn.setAttribute('aria-pressed', String(d === from || d === to));
    });
    s.querySelectorAll('.rp-end').forEach((e) => {
      const which = e.dataset.end;
      const val = which === 'from' ? from : to;
      e.classList.toggle('on', which === editing);
      e.querySelector('b').textContent = val ? longDay(val) : which === 'to' && previewing ? longDay(hover) : 'Pick a day';
      e.querySelector('b').classList.toggle('muted', !val);
    });
    const days = a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1 : 0;
    s.querySelector('.rp-days').textContent = days && to ? `${days} day${days > 1 ? 's' : ''}` : days ? `${days} day${days > 1 ? 's' : ''} · tap to choose the last day` : editing === 'to' ? 'Now pick the last day' : 'Pick the first day';
    const apply = s.querySelector('#apply');
    apply.disabled = !(from && to);
    let x = from; let z = to;
    if (x && z && x > z) [x, z] = [z, x];
    apply.textContent = from && to ? `Show ${x === z ? shortDay(x) : `${shortDay(x)} – ${shortDay(z)}`}` : 'Show';
  };

  s.querySelectorAll('.rp-end').forEach((e) => (e.onclick = () => {
    editing = e.dataset.end;
    const d = editing === 'from' ? from : to;
    if (d && d.slice(0, 7) !== view) { view = d.slice(0, 7); buildMonth(); } else mark();
  }));
  cal.onpointerleave = () => { if (hover) { hover = null; mark(); } };
  buildMonth();
  s.querySelector('#cancel').onclick = () => closeSheet();
  s.querySelector('#apply').onclick = () => {
    if (!from || !to) return;
    let a = from; let b = to;
    if (a > b) [a, b] = [b, a];
    closeSheet();
    onApply({ key: 'custom', from: a, to: b, label: a === b ? shortDay(a) : `${shortDay(a)} – ${shortDay(b)}` });
  };
}

/** A pick-one menu: a popover under the button on desktop, a bottom sheet on iPhone. */
function openMenu(btn, { title, options, selected, onPick }) {
  const option = (o) => (o === 'sep' ? '<div class="menu-sep" role="separator"></div>'
    : `<button type="button" role="option" data-v="${esc(o.value)}" aria-selected="${selected === o.value}">
      ${o.lead || ''}${o.sub ? `<span class="grow menu-two"><span class="ellipsis">${esc(o.label)}</span><span class="menu-sub">${esc(o.sub)}</span></span>`
        : `<span class="grow ellipsis">${esc(o.label)}</span>`}${selected === o.value ? icon('check', 'tick') : ''}</button>`);
  const list = `<div class="menu-list" role="listbox" aria-label="${esc(title)}">${options.map(option).join('')}</div>`;

  const wire = (root, close) => {
    const opts = [...root.querySelectorAll('[role="option"]')];
    opts.forEach((o) => (o.onclick = () => { close(); onPick(o.dataset.v); }));
    root.addEventListener('keydown', (e) => {
      const i = opts.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); opts[Math.min(i + 1, opts.length - 1)].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); opts[Math.max(i - 1, 0)].focus(); }
      if (e.key === 'Home') { e.preventDefault(); opts[0].focus(); }
      if (e.key === 'End') { e.preventDefault(); opts[opts.length - 1].focus(); }
    });
    (opts.find((o) => o.getAttribute('aria-selected') === 'true') || opts[0]).focus({ preventScroll: true });
  };

  // iPhone and narrow screens: bottom sheet with large rows
  if (window.matchMedia('(max-width: 899px)').matches) {
    const s = openSheet(`<div class="sheet-head"><div class="grow"><div class="title">${esc(title)}</div></div></div>${list}`);
    s.querySelector('.menu-list').classList.add('touch');
    wire(s, () => closeSheet(true));
    return;
  }

  // Desktop: popover under the button that opened it
  const existing = document.querySelector('.menu');
  if (existing) {
    const same = existing.dataset.for === btn.id;
    existing.close?.();
    if (same) return;
  }
  const host = btn.closest('.filters');
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.dataset.for = btn.id;
  menu.innerHTML = list;
  host.append(menu);
  // Line the menu up with the button's right edge
  const hb = host.getBoundingClientRect();
  const bb = btn.getBoundingClientRect();
  menu.style.right = `${Math.max(0, hb.right - bb.right)}px`;
  btn.setAttribute('aria-expanded', 'true');
  const close = () => {
    menu.remove(); btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', onEsc);
  };
  const outside = (e) => { if (!menu.contains(e.target) && !btn.contains(e.target)) close(); };
  const onEsc = (e) => { if (e.key === 'Escape') { close(); btn.focus(); } };
  menu.close = close;
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', onEsc);
  wire(menu, close);
}

function bindTxRows(container, rows, done) {
  if (!container) return;
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  container.onclick = async (e) => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    const { categories } = await api('/api/budgets');
    editTx(byId[b.dataset.id], txCats(categories), done);
  };
}

function editTx(t, cats, done) {
  // a piece of a split charge opens the whole split
  if (t.split_of) return editSplit(t.split_of, cats, done, t.id);
  // what you owe your partner for something she paid is changed through the entry
  if (t.shared_entry && t.category === SHARED) return openEntry(entryOfRow(t), done);
  // a Zelle with your partner that settles up (the rule moved it to Shared, or you did)
  const settle = t.category === SHARED && !t.shared_entry;
  // any Zelle can settle up with her by your pick, even when its name doesn't match hers
  const zelle = !t.shared_entry && (settle || t.category === 'Zelle & Venmo' || Boolean(p2pOf(t)) || P2P_RE.test(`${t.merchant || ''} ${t.name || ''}`));
  const canSettle = Boolean(partner) && zelle && !settle && !t.payback_of;
  // your share of what she paid stays spending; plain Shared is a settle-up, so only Zelles offer it
  const gridCats = t.shared_entry ? cats.filter((c) => !['Income', 'Transfer', SHARED].includes(c))
    : zelle ? cats : cats.filter((c) => c !== SHARED || c === t.category);
  let chosen = t.category;
  const name = nice(t.merchant || t.name);
  // Zelle and Venmo are many people, so one payment's category shouldn't become all of theirs
  const p2p = /^(zelle|venmo|cash app|paypal|apple cash)$/i.test(t.merchant || '');
  // a bill that comes monthly but too irregularly (or too recently) to be found can be marked recurring by hand
  const canPin = Boolean(t.merchant) && !p2p && !zelle && t.amount > 0 && !t.shared_entry && !['Income', 'Transfer', SHARED].includes(t.category);
  const ownMonth = t.date.slice(0, 7);
  const startCountIn = (t.budget_date || t.date).slice(0, 7);
  let countIn = startCountIn;
  const countMonths = [shiftMonth(ownMonth, -1), ownMonth, shiftMonth(ownMonth, 1)];
  if (!countMonths.includes(countIn)) countMonths.push(countIn);
  const s = openSheet(`
    <div class="sheet-head">${tile(t)}<div class="grow"><div class="title ellipsis">${esc(name)}</div>
      <div class="meta">${esc(dayLabel(t.date, true))} · ${esc(acctLabel(t.account, t.mask))}${t.pending ? ' · pending' : ''}${t.paid_now ? ' · paid from your bank right away' : ''}${t.refunded_on ? ` · refunded ${esc(dayLabel(t.refunded_on, true))}` : ''}</div></div>
      <div class="amount ${t.amount < 0 ? 'in' : ''}" style="font-size:17px">${txAmt(t.amount)}</div></div>
    ${t.name && t.name !== t.merchant ? `<div class="meta" style="margin-top:8px">${esc(t.name)}</div>` : ''}
    <div id="tx-rewards"></div>
    ${t.shared_entry ? `<div class="sheet-label">${esc(t.account || 'Paid by your partner')}</div>
      <div class="payback-row"><span class="grow">${esc(fmt(t.shared_paid))} in all · your share ${esc(fmt(t.amount))}</span>
        <button type="button" class="btn secondary" id="entry-edit">Edit</button></div>` : ''}
    ${settle ? `<div class="sheet-label">Settles up</div>
      <div class="payback-row"><span class="grow small sec">Counts toward what you and ${esc(partner ? partner.name : 'your partner')} owe each other, not spending</span>
        <button type="button" class="btn secondary" id="not-settle">Not a settle-up</button></div>` : ''}
    ${canSettle ? `<button type="button" class="btn secondary full" id="settle-btn" style="margin-top:12px">Settle up with ${esc(partner.name)}</button>` : ''}
    ${isZelleIn(t) && !settle ? `<div class="sheet-label">Pays back</div>${t.payback_of
    ? `<div class="payback-row"><span class="grow ellipsis">${esc(nice(t.payback_merchant || 'A charge'))}</span>
        <button type="button" class="btn secondary" id="pb-pick">Change</button><button type="button" class="btn danger" id="pb-unlink">Unlink</button></div>`
    : `<button type="button" class="btn secondary full" id="pb-pick">Pays back…</button>
        ${t.payback_hint ? `<div class="meta" style="margin-top:8px">Last time this person's Zelle paid back ${esc(nice(t.payback_hint))}</div>` : ''}`}` : ''}
    ${t.paid_back > 0 ? `<div class="sheet-label">Paid back ${esc(fmt(t.paid_back))} of ${esc(fmt(t.amount))}</div><div class="rows sheet-rows" id="paybacks"><div class="meta">Loading…</div></div>` : ''}
    ${t.payback_of ? `<div class="meta" style="margin:8px 0 16px">Its category and the month it counts in follow the charge, so the charge counts net of it. Unlink it to change them.</div>` : `
    <div class="sheet-label">Category</div>
    <div class="cat-grid">${gridCats.map((c) => `<button type="button" data-c="${esc(c)}" class="${c === t.category ? 'on' : ''}">${dot(c)}<span class="ellipsis">${esc(c)}</span></button>`).join('')}</div>
    ${t.shared_entry ? '' : `<label class="check-row"><span class="grow">Use for every ${p2p ? 'payment through' : 'purchase from'} ${esc(name)}</span>
      <span class="switch"><input type="checkbox" id="always" ${t.merchant && !p2p ? 'checked' : ''}><span></span></span></label>`}
    <div class="sheet-label">Counts in</div>
    <div class="seg-mini count-in" role="group" aria-label="Month it counts in">${countMonths.map((m) => `<button type="button" data-m="${m}" aria-pressed="${m === countIn}">${esc(monthName(m, { month: 'short' }))}</button>`).join('')}</div>
    <div class="meta" style="margin:8px 0 16px">For a payment that belongs to another month, like a roommate's share of next month's rent</div>
    ${canSplit(t) ? `<div style="display:flex;gap:8px;margin-bottom:20px">${partner ? `<button type="button" class="btn secondary" id="share-btn" style="flex:1">Shared with ${esc(partner.name)}</button>` : ''}
      <button type="button" class="btn secondary" id="split-btn" style="flex:1">Split…</button></div>` : ''}`}
    ${householdInfo?.members?.length === 2 && t.amount > 0 && !t.pending && !t.shared_entry && !t.payback_of && !t.refunded_on && !['Income', 'Transfer', SHARED].includes(t.category) ? `<button type="button" class="btn secondary full" id="household-share" style="margin-bottom:20px">${householdInfo.expenses.some((e) => e.sourceTransactionId === t.id) ? 'View household expense' : 'Share with household'}</button>` : ''}
    ${'label_id' in t && !t.payback_of ? '<div id="tx-labels"></div>' : ''}
    ${canPin ? `<button type="button" class="btn secondary full" id="pin-rec" style="margin-bottom:20px">Show ${esc(name)} on Recurring</button>` : ''}
    ${t.merchant ? `<div class="sheet-label" style="margin-top:0">Icon for ${esc(name)}</div>
      <div class="swatches" role="group" aria-label="Icon">
        ${t.has_logo ? `<button type="button" class="swatch auto" data-icon="logo">Logo</button>` : ''}
        <button type="button" class="swatch auto" data-icon="auto">Default</button>
        ${TILE_COLORS.map(([hex, label]) => `<button type="button" class="swatch" data-icon="${hex}" style="background:${hex}" aria-label="${label}">${t.category && CAT_ICONS[t.category] ? `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" style="width:16px;height:16px">${CAT_ICONS[t.category]}</svg>` : ''}</button>`).join('')}
        <button type="button" class="swatch auto" data-icon="image">Image</button>
      </div>
      <input type="url" id="icon-url" class="icon-url" placeholder="Image link, https://…" value="${esc(t.icon || '')}" ${t.icon ? '' : 'hidden'} autocomplete="off" spellcheck="false">
      <div style="height:20px"></div>` : ''}
    ${noteField(t.note)}
    <div style="display:flex;gap:8px"><button class="btn secondary" id="cancel" style="flex:1">Cancel</button><button class="btn" id="save" style="flex:2">Save</button></div>`);
  // Card rewards on a charge: what the card you paid with earned, and what your best card would have (loads after the sheet)
  if (t.amount > 0 && !t.shared_entry && !t.payback_of) {
    api(`/api/transactions/${encodeURIComponent(t.id)}/rewards`).then(({ rewards: r }) => {
      const box = s.querySelector('#tx-rewards');
      if (r && box) box.innerHTML = rewardsLine(r);
    }).catch(() => {});
  }
  s.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => {
    chosen = b.dataset.c; s.querySelectorAll('[data-c]').forEach((x) => x.classList.toggle('on', x === b));
  }));
  s.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => {
    countIn = b.dataset.m; s.querySelectorAll('[data-m]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  // Icon choice: 'logo' (Plaid's logo), 'auto' (category icon), a tile color, or 'image' (your own image link)
  const startIcon = t.icon ? 'image' : t.tile_color || (t.logo_hidden || !t.has_logo ? 'auto' : 'logo');
  let iconChoice = startIcon;
  const urlInput = s.querySelector('#icon-url');
  const imageUrl = () => (urlInput?.value || '').trim();
  const preview = () => {
    const base = { ...t, icon: null };
    const look = iconChoice === 'logo' ? { ...base, tile_color: null }
      : iconChoice === 'auto' ? { ...base, logo: null, tile_color: null }
        : iconChoice === 'image' ? { ...base, icon: /^https:\/\//.test(imageUrl()) ? imageUrl() : null, logo: null, tile_color: null }
          : { ...base, logo: null, tile_color: iconChoice };
    s.querySelector('.sheet-head .tile').outerHTML = tile({ ...look, category: chosen });
    s.querySelectorAll('[data-icon]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.icon === iconChoice)));
    if (urlInput) urlInput.hidden = iconChoice !== 'image';
  };
  s.querySelectorAll('[data-icon]').forEach((b) => (b.onclick = () => {
    iconChoice = b.dataset.icon; preview();
    if (iconChoice === 'image') urlInput.focus();
  }));
  if (urlInput) urlInput.oninput = preview;
  if (t.merchant) preview();
  // Label: one at most
  const startLabel = t.label_id ?? null;
  let labelChoice = startLabel;
  if ('label_id' in t) labelPicks(s.querySelector('#tx-labels'), t.date, startLabel, (l) => (labelChoice = l));
  let alwaysTouched = false;
  s.querySelector('#always')?.addEventListener('change', () => (alwaysTouched = true));
  s.querySelector('#cancel').onclick = closeSheet;
  s.querySelector('#split-btn')?.addEventListener('click', () => splitEditor(t, [], cats, done));
  s.querySelector('#household-share')?.addEventListener('click', () => {
    if (householdInfo.expenses.some((e) => e.sourceTransactionId === t.id)) { closeSheet(); history.pushState(null, '', '/household'); route(); }
    else openHouseholdShare(t, done);
  });
  // Shared with your partner: half of it becomes her piece (Shared) right away; the split sheet then lets you change it
  s.querySelector('#share-btn')?.addEventListener('click', async () => {
    try {
      await api(`/api/transactions/${encodeURIComponent(t.id)}/split`, { method: 'PUT', body: { pieces: [{ category: SHARED, pct: 50 }] } });
      toast(`Shared 50/50 with ${partner.name}`); done(); editSplit(t.id, cats, done);
    } catch (e) { toast(e.message); }
  });
  s.querySelector('#pin-rec')?.addEventListener('click', async () => {
    try {
      await api('/api/recurring/pinned', { method: 'PUT', body: { merchant: t.merchant } });
      toast(`${name} shows on Recurring as a monthly bill`);
    } catch (e) { toast(e.message); }
  });
  s.querySelector('#entry-edit')?.addEventListener('click', () => openEntry(entryOfRow(t), done));
  // Not a settle-up: back to Zelle & Venmo, picked by you, so the settle-up rule leaves it alone from now on
  s.querySelector('#not-settle')?.addEventListener('click', async () => {
    try {
      await api(`/api/transactions/${encodeURIComponent(t.id)}`, { method: 'PATCH', body: { category: 'Zelle & Venmo' } });
      closeSheet(); toast('Back in Zelle & Venmo'); done();
    } catch (e) { toast(e.message); }
  });
  // Settle up: this Zelle counts toward what you owe each other, picked by you, so it stays that way
  s.querySelector('#settle-btn')?.addEventListener('click', async () => {
    try {
      await api(`/api/transactions/${encodeURIComponent(t.id)}`, { method: 'PATCH', body: { category: SHARED } });
      closeSheet(); toast(`Settles up with ${partner.name}`); done();
    } catch (e) { toast(e.message); }
  });
  // Paid back: a Zelle picks the charge it pays back; a charge lists the Zelles paying it back
  const unlink = async (id) => {
    try { await api(`/api/transactions/${encodeURIComponent(id)}/payback`, { method: 'DELETE' }); closeSheet(); toast('Unlinked'); done(); }
    catch (e) { toast(e.message); }
  };
  s.querySelector('#pb-pick')?.addEventListener('click', () => pickPayback(t, done));
  s.querySelector('#pb-unlink')?.addEventListener('click', () => unlink(t.id));
  const pbList = s.querySelector('#paybacks');
  if (pbList) {
    api(`/api/transactions/${encodeURIComponent(t.id)}/paybacks`).then((zs) => {
      pbList.innerHTML = zs.map((z) => `<div><span class="grow ellipsis">${esc(p2pOf(z) ? nice(p2pOf(z).who) : nice(z.merchant || z.name))}
          <span class="meta" style="display:block">${esc(shortDay(z.date))} · ${esc(acctLabel(z.account, z.mask))}</span></span>
          <span class="amount in">${txAmt(z.amount)}</span><button type="button" class="btn danger" data-unlink="${esc(z.id)}">Unlink</button></div>`).join('')
        || '<div class="meta">None</div>';
      pbList.querySelectorAll('[data-unlink]').forEach((b) => (b.onclick = () => unlink(b.dataset.unlink)));
    }).catch((e) => { pbList.innerHTML = `<div class="meta">${esc(e.message)}</div>`; });
  }
  s.querySelector('#save').onclick = async () => {
    try {
      if (iconChoice === 'image' && !/^https:\/\//.test(imageUrl())) throw new Error('Paste an image link that starts with https://');
      if (t.merchant && (iconChoice !== startIcon || (iconChoice === 'image' && imageUrl() !== t.icon))) {
        await api('/api/merchant-logo', { method: 'PUT', body: {
          merchant: t.merchant, hide: iconChoice !== 'logo',
          color: iconChoice.startsWith('#') ? iconChoice : null,
          image: iconChoice === 'image' ? imageUrl() : null,
        } });
      }
      const always = Boolean(s.querySelector('#always')?.checked);
      const body = {};
      // only what changed: re-saving the same category would mark it as picked by you
      // a merchant rule only when you change the category or turn the switch on yourself (not when you only add a note)
      if (chosen !== t.category || (always && alwaysTouched)) Object.assign(body, { category: chosen, applyToMerchant: always });
      if (countIn !== startCountIn) body.countIn = countIn;
      const note = s.querySelector('#tx-note').value.trim();
      if (note !== (t.note || '')) body.note = note;
      // taking a label off means that label never tags this one on its own again
      if (labelChoice !== startLabel) {
        await api(`/api/transactions/${encodeURIComponent(t.id)}/label`, labelChoice == null ? { method: 'DELETE' } : { method: 'PUT', body: { label_id: labelChoice } });
      }
      const r = Object.keys(body).length ? await api(`/api/transactions/${encodeURIComponent(t.id)}`, { method: 'PATCH', body }) : { updated: 1 };
      closeSheet(); toast(r.updated > 1 ? `Updated ${r.updated} transactions` : 'Saved'); done();
    } catch (e) { toast(e.message); }
  };
}

/**
 * "Pays back…": pick the charge a Zelle someone sent you pays back. Suggestions are charges from the month
 * before it that match its amount (or ½, ⅓, ¼ of it); the merchant this person paid back last time comes
 * first. The search finds any charge by merchant or description. Linking makes the charge count net of it.
 */
function pickPayback(t, done) {
  const who = p2pOf(t)?.who;
  const s = openSheet(`
    <div class="sheet-head"><div class="grow"><div class="title">Pays back…</div>
      <div class="meta">${esc(who ? `Zelle from ${nice(who)}` : nice(t.merchant || t.name))} · ${esc(shortDay(t.date))}</div></div>
      <div class="amount in" style="font-size:17px">${txAmt(t.amount)}</div></div>
    <label class="search" style="display:block;margin-top:16px">${icon('search')}<input id="pb-q" type="search" placeholder="Search charges" aria-label="Search charges" autocomplete="off"></label>
    <div class="sheet-label" id="pb-label">Likely charges</div>
    <div class="rows sheet-rows" id="pb-list"><div class="meta">Loading…</div></div>
    <div style="display:flex;gap:8px;margin-top:16px"><button class="btn secondary" id="pb-cancel" style="flex:1">Cancel</button></div>`);
  const list = s.querySelector('#pb-list');
  // already paid back in full: still listed by a search, greyed out
  const full = (c) => c.paid_back > 0 && c.paid_back >= c.amount - 0.01;
  const row = (c) => `<button type="button" class="row" data-pick="${esc(c.id)}"${full(c) ? ' style="opacity:.5"' : ''}>${tile(c)}
    <span class="grow"><span class="title ellipsis" style="display:block">${esc(nice(c.merchant || c.name))}${c.split_of ? ` · ${esc(c.category)}` : ''}${c.like_last_time ? '<span class="tag">Like last time</span>' : ''}${c.pending ? '<span class="tag">pending</span>' : ''}</span>
      <span class="tx-meta"><span class="tx-date">${esc(shortDay(c.date))}</span><span class="chip-cat" style="--c:${catColor(c.category)}">${esc(c.category)}</span>${c.share && c.share !== 'all' ? `<span class="tx-date">${esc(c.share)} of it</span>` : ''}${c.paid_back > 0 ? `<span class="tx-date">${esc(fmt(c.paid_back))} of ${esc(fmt(c.amount))} paid back</span>` : ''}${acctChip(c)}</span></span>
    <span class="amount">${txAmt(c.amount)}</span></button>`;
  let seq = 0;
  const load = async (q) => {
    const mine = ++seq;
    try {
      const r = await api(`/api/transactions/${encodeURIComponent(t.id)}/payback-candidates${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      if (mine !== seq) return;
      s.querySelector('#pb-label').textContent = q ? 'Charges found' : 'Likely charges';
      list.innerHTML = r.candidates.map(row).join('') || `<div class="meta">${q ? 'No charges match' : 'No charges in the month before it. Search for one.'}</div>`;
    } catch (e) { if (mine === seq) list.innerHTML = `<div class="meta">${esc(e.message)}</div>`; }
  };
  list.onclick = async (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    try {
      const r = await api(`/api/transactions/${encodeURIComponent(t.id)}/payback`, { method: 'PUT', body: { charge: b.dataset.pick } });
      closeSheet(); toast(`Pays back ${nice(r.merchant || 'the charge')}`); done();
    } catch (err) { toast(err.message); }
  };
  let timer;
  s.querySelector('#pb-q').oninput = (e) => { clearTimeout(timer); timer = setTimeout(() => load(e.target.value.trim()), 300); };
  s.querySelector('#pb-cancel').onclick = closeSheet;
  load('');
}

/** The label buttons in a transaction's sheet (one label at most); labels whose dates include `date` come first */
function labelPicks(box, date, startLabel, onPick) {
  api('/api/labels').then((labels) => {
    if (!box?.isConnected || (!labels.length && startLabel == null)) return;
    const inRange = (l) => l.start_date <= date && (!l.end_date || date <= l.end_date);
    const sorted = [...labels].sort((a, b) => inRange(b) - inRange(a));
    box.innerHTML = `<div class="sheet-label" style="margin-top:0">Label</div>
      <div class="label-picks" role="group" aria-label="Label">
        <button type="button" data-l="" aria-pressed="${startLabel == null}">None</button>
        ${sorted.map((l) => `<button type="button" data-l="${l.id}" aria-pressed="${l.id === startLabel}">${icon('tag')}${esc(l.name)}</button>`).join('')}</div>
      <div style="height:16px"></div>`;
    box.querySelectorAll('[data-l]').forEach((b) => (b.onclick = () => {
      onPick(b.dataset.l ? Number(b.dataset.l) : null);
      box.querySelectorAll('[data-l]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }));
  }).catch(() => {});
}

/**
 * Split several charges the same way, by percent: each piece takes its share of every charge,
 * and what's left stays in each charge's own category.
 */
function bulkSplit(n, cats, onSplit) {
  const pick = cats.filter((c) => !['Income', 'Transfer', SHARED].includes(c));
  const pieces = partner ? [{ category: SHARED, pct: 50 }] : [{ category: pick[0], pct: 50 }];
  const choices = [...(partner ? [SHARED] : []), ...pick];
  let editing = null;
  const s = openSheet(`<div class="sheet-head"><div class="grow"><div class="title">Split ${n} by percent</div>
      <div class="meta">Each charge is split the same way; the rest stays in its own category</div></div></div>
    <div class="rows sheet-rows" id="bpieces"></div>
    <button type="button" class="btn quiet" id="baddp" style="margin:8px 0 16px">${icon('plus')}Add a piece</button>
    <div class="meta neg" id="berr" style="margin-bottom:12px" hidden></div>
    <div style="display:flex;gap:8px"><button class="btn secondary" id="bcancel" style="flex:1">Cancel</button><button class="btn" id="bsplit" style="flex:2">Split ${n}</button></div>`);
  const box = s.querySelector('#bpieces');
  const err = s.querySelector('#berr');
  const draw = () => {
    box.innerHTML = pieces.map((p, i) => `<div><button type="button" class="filter-btn grow" data-pc="${i}" aria-haspopup="listbox">${dot(p.category)}<span class="ellipsis">${esc(p.category)}</span>${icon('chevron', 'chev')}</button>
      <span class="money-wrap pct-wrap"><input data-pp="${i}" inputmode="decimal" value="${p.pct}" aria-label="Percent to ${esc(p.category)}"><span aria-hidden="true">%</span></span>
      ${pieces.length > 1 ? `<button type="button" class="icon-btn" data-px="${i}" aria-label="Remove this piece">${icon('x')}</button>` : ''}</div>
      ${editing === i ? `<div class="bulk-cats"><div class="cat-grid">${choices.map((c) => `<button type="button" data-c="${esc(c)}" class="${c === p.category ? 'on' : ''}">${dot(c)}<span class="ellipsis">${esc(c === SHARED ? `Shared with ${partner.name}` : c)}</span></button>`).join('')}</div></div>` : ''}`).join('');
    // a menu would replace this sheet on a phone, so the categories open right under the piece
    box.querySelectorAll('[data-pc]').forEach((b) => (b.onclick = () => { editing = editing === Number(b.dataset.pc) ? null : Number(b.dataset.pc); draw(); }));
    box.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { pieces[editing].category = b.dataset.c; editing = null; draw(); }));
    box.querySelectorAll('[data-pp]').forEach((i) => (i.oninput = () => (pieces[i.dataset.pp].pct = i.value.trim())));
    box.querySelectorAll('[data-px]').forEach((b) => (b.onclick = () => { pieces.splice(Number(b.dataset.px), 1); editing = null; draw(); }));
  };
  draw();
  s.querySelector('#baddp').onclick = () => { pieces.push({ category: pick[0], pct: 10 }); draw(); };
  s.querySelector('#bcancel').onclick = closeSheet;
  s.querySelector('#bsplit').onclick = () => {
    const bad = pieces.find((p) => !/^\d+(\.\d+)?$/.test(String(p.pct)) || !(Number(p.pct) > 0));
    const total = pieces.reduce((t, p) => t + Number(p.pct || 0), 0);
    const msg = bad ? 'Each piece needs a percent above 0' : total >= 100 ? 'The pieces must add up to less than 100%, so some stays in each charge\'s own category' : '';
    err.hidden = !msg; err.textContent = msg;
    if (msg) return;
    closeSheet();
    onSplit(pieces.map((p) => ({ category: p.category, pct: Number(p.pct) })));
  };
}

// ================= split: one charge across categories =================
// Spending can be split; income, transfers, a Zelle that pays back a charge and a refunded charge can't (src/split.js)
const canSplit = (t) => Boolean(t.amount) && !t.payback_of && !t.refunded_on && !t.shared_entry && !isZelleIn(t)
  && !['Income', 'Transfer', SHARED].includes(t.category);

/**
 * The sheet of a split charge (opened from any of its pieces, focusId): the pieces with their categories and
 * amounts, Edit split… and Unsplit, and the month it counts in and its label, which are the whole charge's.
 */
async function editSplit(id, cats, done, focusId) {
  let v;
  try { v = await api(`/api/transactions/${encodeURIComponent(id)}/split`); } catch (e) { toast(e.message); return; }
  const { parent: p, pieces } = v;
  if (!pieces.length) { closeSheet(); done(); return; } // unsplit in the meantime
  const name = nice(p.merchant || p.name);
  const ownMonth = p.date.slice(0, 7);
  const startCountIn = (p.budget_date || p.date).slice(0, 7);
  let countIn = startCountIn;
  const countMonths = [shiftMonth(ownMonth, -1), ownMonth, shiftMonth(ownMonth, 1)];
  if (!countMonths.includes(countIn)) countMonths.push(countIn);
  // her share, when it's shared with your partner (one Shared piece)
  const shared = pieces.find((x) => x.category === SHARED && !x.rest);
  const pieceRow = (x) => `<button type="button" class="row${x.id === focusId ? ' on' : ''}" data-piece="${esc(x.id)}">${dot(x.category)}
    <span class="grow"><span class="title ellipsis" style="display:block">${esc(catName(x.category))}${x.rest ? '<span class="tag">rest</span>' : ''}</span>
      <span class="tx-meta">${x.pct != null ? `<span class="tx-date">${esc(String(x.pct))}% of it</span>` : ''}${x.paid_back > 0 ? `<span class="tx-date">${esc(fmt(x.paid_back))} paid back</span>` : ''}</span></span>
    <span class="amount ${x.amount < 0 ? 'in' : ''}">${txAmt(x.amount)}</span></button>`;
  const s = openSheet(`
    <div class="sheet-head">${tile(p)}<div class="grow"><div class="title ellipsis">${esc(name)}</div>
      <div class="meta">${esc(dayLabel(p.date, true))} · ${esc(p.account)} ····${esc(p.mask)}${p.pending ? ' · pending' : ''}${p.refunded_on ? ` · refunded ${esc(dayLabel(p.refunded_on, true))}` : ''}</div></div>
      <div class="amount ${p.amount < 0 ? 'in' : ''}" style="font-size:17px">${txAmt(p.amount)}</div></div>
    ${p.name && p.name !== p.merchant ? `<div class="meta" style="margin-top:8px">${esc(p.name)}</div>` : ''}
    <div class="sheet-label">Split into ${pieces.length} pieces</div>
    <div class="rows sheet-rows split-pieces">${pieces.map(pieceRow).join('')}</div>
    <div class="meta" style="margin-top:4px">Tap a piece to change its category</div>
    <div style="display:flex;gap:8px;margin-top:12px"><button type="button" class="btn secondary" id="split-edit" style="flex:1">Edit split…</button><button type="button" class="btn danger" id="unsplit">Unsplit</button></div>
    ${shared ? `<button type="button" class="btn secondary full" id="unshare" style="margin-top:8px">Not shared with ${esc(partner ? partner.name : 'your partner')}</button>`
      : partner && !p.refunded_on ? `<button type="button" class="btn secondary full" id="share" style="margin-top:8px">Shared with ${esc(partner.name)}</button>` : ''}
    <div class="sheet-label">Counts in</div>
    <div class="seg-mini count-in" role="group" aria-label="Month it counts in">${countMonths.map((m) => `<button type="button" data-m="${m}" aria-pressed="${m === countIn}">${esc(monthName(m, { month: 'short' }))}</button>`).join('')}</div>
    <div class="meta" style="margin:8px 0 16px">Every piece counts in the same month</div>
    <div id="tx-labels"></div>
    ${noteField(p.note)}
    <div style="display:flex;gap:8px"><button class="btn secondary" id="cancel" style="flex:1">Cancel</button><button class="btn" id="save" style="flex:2">Save</button></div>`);
  s.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => {
    countIn = b.dataset.m; s.querySelectorAll('[data-m]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  const startLabel = p.label_id ?? null;
  let labelChoice = startLabel;
  labelPicks(s.querySelector('#tx-labels'), p.date, startLabel, (l) => (labelChoice = l));
  s.querySelectorAll('[data-piece]').forEach((b) => (b.onclick = () => {
    pieceCategory(pieces.find((x) => x.id === b.dataset.piece), p, cats, () => editSplit(id, cats, done, b.dataset.piece));
  }));
  s.querySelector('#split-edit').onclick = () => splitEditor(p, pieces, cats, done);
  s.querySelector('#share')?.addEventListener('click', () => splitEditor(p, pieces, cats, done, { addShared: true }));
  // Not shared: her piece goes (the rest piece takes it back), or the split goes if hers was the only piece you made
  s.querySelector('#unshare')?.addEventListener('click', async () => {
    const others = pieces.filter((x) => !x.rest && x !== shared);
    try {
      if (!others.length) await api(`/api/transactions/${encodeURIComponent(p.id)}/split`, { method: 'DELETE' });
      else {
        await api(`/api/transactions/${encodeURIComponent(p.id)}/split`, { method: 'PUT', body: {
          pieces: others.map((x) => (x.pct != null ? { category: x.category, pct: x.pct } : { category: x.category, amount: Math.abs(x.amount) })) } });
      }
      toast('Not shared'); done();
      if (others.length) editSplit(p.id, cats, done); else closeSheet();
    } catch (e) { toast(e.message); }
  });
  s.querySelector('#unsplit').onclick = async () => {
    try { await api(`/api/transactions/${encodeURIComponent(p.id)}/split`, { method: 'DELETE' }); closeSheet(); toast(`Back to one ${p.category} transaction`); done(); }
    catch (e) { toast(e.message); }
  };
  s.querySelector('#cancel').onclick = closeSheet;
  s.querySelector('#save').onclick = async () => {
    try {
      // the label and month are the whole charge's: set on it, its pieces follow
      if (labelChoice !== startLabel) {
        await api(`/api/transactions/${encodeURIComponent(p.id)}/label`, labelChoice == null ? { method: 'DELETE' } : { method: 'PUT', body: { label_id: labelChoice } });
      }
      const note = s.querySelector('#tx-note').value.trim();
      const body = {};
      if (countIn !== startCountIn) body.countIn = countIn;
      if (note !== (p.note || '')) body.note = note;
      if (Object.keys(body).length) await api(`/api/transactions/${encodeURIComponent(p.id)}`, { method: 'PATCH', body });
      closeSheet(); toast('Saved'); done();
    } catch (e) { toast(e.message); }
  };
}

// One piece's category (only that piece changes; no rule for the merchant)
function pieceCategory(piece, p, cats, back) {
  let chosen = piece.category;
  const s = openSheet(`
    <div class="sheet-head"><div class="grow"><div class="title ellipsis">${esc(nice(p.merchant || p.name))} · ${esc(fmt(Math.abs(piece.amount)))}</div>
      <div class="meta">A piece of ${esc(txAmt(p.amount))}${piece.rest ? ': what the other pieces leave' : ''}</div></div></div>
    <div class="sheet-label">Category</div>
    <div class="cat-grid">${cats.map((c) => `<button type="button" data-c="${esc(c)}" class="${c === chosen ? 'on' : ''}">${dot(c)}<span class="ellipsis">${esc(catName(c))}</span></button>`).join('')}</div>
    <div style="display:flex;gap:8px;margin-top:20px"><button class="btn secondary" id="back" style="flex:1">Back</button><button class="btn" id="save" style="flex:2">Save</button></div>`);
  s.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => {
    chosen = b.dataset.c; s.querySelectorAll('[data-c]').forEach((x) => x.classList.toggle('on', x === b));
  }));
  s.querySelector('#back').onclick = back;
  s.querySelector('#save').onclick = async () => {
    try {
      if (chosen !== piece.category) await api(`/api/transactions/${encodeURIComponent(piece.id)}`, { method: 'PATCH', body: { category: chosen } });
      back();
    } catch (e) { toast(e.message); }
  };
}

/**
 * "Split…": pieces of a charge, each a category and a dollar amount or a percent of the total. What they leave
 * stays in the charge's own category as the last piece, so the pieces always add up to the total.
 * existing: the pieces it has now (from /split), empty for a new split.
 */
function splitEditor(p, existing, cats, done, { addShared = false } = {}) {
  const total = Math.round(Math.abs(p.amount) * 100);
  const restCat = p.category;
  const name = nice(p.merchant || p.name);
  // exact: { value, n } when the value shown is rounded and stands for n (a percent from $100.00 is 16.2167…%)
  const pctText = (n) => String(Math.round(n * 100) / 100);
  let rows = existing.filter((x) => !x.rest).map((x) => (x.pct != null
    ? { category: x.category, mode: '%', value: pctText(x.pct), exact: { value: pctText(x.pct), n: x.pct } }
    : { category: x.category, mode: '$', value: Math.abs(x.amount).toFixed(2) }));
  const fresh = () => ({ category: cats.find((c) => c !== restCat && !['Income', 'Transfer', SHARED].includes(c) && !rows.some((r) => r.category === c)) || restCat, mode: '$', value: '' });
  // "Shared with Jane" on a split charge: her piece is half, or what the other pieces leave when that's less
  if (addShared) {
    const left = total - existing.filter((x) => !x.rest).reduce((t, x) => t + Math.round(Math.abs(x.amount) * 100), 0);
    rows.push(left >= total / 2 ? { category: SHARED, mode: '%', value: '50' } : { category: SHARED, mode: '$', value: left > 0 ? (left / 100).toFixed(2) : '' });
  }
  if (!rows.length) rows = [fresh()];
  let open = -1; // the piece whose category grid is showing
  const s = openSheet(`
    <div class="sheet-head"><div class="grow"><div class="title ellipsis">Split ${esc(name)}</div>
      <div class="meta">${esc(dayLabel(p.date, true))} · ${esc(txAmt(p.amount))} in all</div></div></div>
    <div class="sheet-label">Pieces</div>
    <div id="sp-list"></div>
    <button type="button" class="btn quiet" id="sp-add" style="margin-top:8px">${icon('plus')}Add piece</button>
    <div class="split-rest" id="sp-rest"></div>
    <div class="meta split-why" id="sp-why" role="status"></div>
    <div style="display:flex;gap:8px;margin-top:16px"><button class="btn secondary" id="sp-cancel" style="flex:1">Cancel</button><button class="btn" id="sp-save" style="flex:2">Save</button></div>`);
  const list = s.querySelector('#sp-list');
  const save = s.querySelector('#sp-save');
  // a plain number: an optional leading $, thousands commas only where they belong, an optional trailing %
  const parse = (v) => {
    const m = /^\$?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)%?$/.exec(v.trim());
    return m ? Number(m[1].replace(/,/g, '')) : NaN;
  };
  const num = (r) => (r.exact && r.exact.value === r.value ? r.exact.n : parse(r.value));
  const centsOf = (r) => (r.mode === '%' ? Math.round(total * num(r) / 100) : Math.round(num(r) * 100));
  // each piece's cents as planSplit (src/split.js) works them out: up to a cent per percent piece over or under
  // the total is rounding (50% + 50% of $58.57), and the last percent piece takes it
  const plan = () => {
    const cents = rows.map(centsOf);
    let rest = total - cents.reduce((t, c) => t + c, 0);
    const pcts = rows.map((r, i) => (r.mode === '%' ? i : -1)).filter((i) => i >= 0);
    const last = pcts[pcts.length - 1];
    if (rest && Math.abs(rest) <= pcts.length && cents[last] + rest > 0 && (rest < 0 || rows.length > 1)) { cents[last] += rest; rest = 0; }
    return { cents, rest };
  };
  // what's left for the charge's own category, and why Save is off (null when it's on)
  const check = () => {
    if (!rows.length) return { rest: total, why: 'Add a piece' };
    if (rows.some((r) => r.value.trim() === '')) return { rest: null, why: 'Enter an amount for each piece' };
    if (rows.some((r) => !Number.isFinite(num(r)))) return { rest: null, why: 'Enter a plain amount, like 25.50 or 25%' };
    if (rows.some((r) => r.mode === '%' && num(r) >= 100)) return { rest: null, why: 'A piece must be less than 100%' };
    if (rows.some((r) => !(centsOf(r) > 0))) return { rest: null, why: 'Each piece must be more than $0' };
    const { rest } = plan();
    if (rest < 0) return { rest, why: `The pieces add up to ${fmt(-rest / 100)} more than the total` };
    if (rows.length + (rest > 0 ? 1 : 0) < 2) return { rest, why: 'Split it into at least 2 pieces' };
    return { rest, why: null };
  };
  const paintRest = () => {
    const { rest, why } = check();
    s.querySelector('#sp-rest').innerHTML = rest > 0 || rest == null
      ? `${dot(restCat)}<span class="grow ellipsis">${esc(restCat)} (rest)</span><span class="amount">${rest == null ? '…' : esc(fmt(rest / 100))}</span>`
      : `<span class="grow meta">${rest === 0 ? 'Nothing left over' : 'Over the total'}</span>`;
    s.querySelector('#sp-why').textContent = why || '';
    save.disabled = Boolean(why);
    const { cents } = plan();
    rows.forEach((r, i) => {
      const hint = list.querySelector(`[data-hint="${i}"]`);
      if (hint) hint.textContent = r.mode === '%' && Number.isFinite(num(r)) && cents[i] > 0 ? `= ${fmt(cents[i] / 100)}` : '';
      list.querySelector(`[data-val="${i}"]`)?.setAttribute('aria-invalid', String(r.value.trim() !== '' && !Number.isFinite(num(r))));
    });
  };
  const paint = () => {
    list.innerHTML = rows.map((r, i) => `<div class="split-piece">
      <div class="split-line">
        <button type="button" class="split-cat" data-cat="${i}" aria-expanded="${open === i}">${dot(r.category)}<span class="ellipsis">${esc(catName(r.category))}</span>${icon('chevron')}</button>
        <input type="text" inputmode="decimal" autocomplete="off" data-val="${i}" value="${esc(r.value)}" placeholder="${r.mode === '%' ? '0' : '0.00'}" aria-label="${r.mode === '%' ? 'Percent of the total' : 'Amount'}">
        <div class="seg-mini" role="group" aria-label="Dollars or percent"><button type="button" data-mode="${i}" data-to="$" aria-pressed="${r.mode === '$'}">$</button><button type="button" data-mode="${i}" data-to="%" aria-pressed="${r.mode === '%'}">%</button></div>
        <button type="button" class="icon-btn" data-del="${i}" aria-label="Remove piece">${icon('x')}</button>
      </div>
      <div class="meta split-hint" data-hint="${i}"></div>
      ${open === i ? `<div class="cat-grid split-grid">${cats.map((c) => `<button type="button" data-pick="${i}" data-c="${esc(c)}" class="${c === r.category ? 'on' : ''}">${dot(c)}<span class="ellipsis">${esc(catName(c))}</span></button>`).join('')}</div>` : ''}
    </div>`).join('');
    paintRest();
  };
  list.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.cat != null) { const i = Number(b.dataset.cat); open = open === i ? -1 : i; paint(); }
    else if (b.dataset.pick != null) { rows[Number(b.dataset.pick)].category = b.dataset.c; open = -1; paint(); }
    else if (b.dataset.del != null) { rows.splice(Number(b.dataset.del), 1); open = -1; paint(); }
    else if (b.dataset.mode != null) {
      const r = rows[Number(b.dataset.mode)];
      if (r.mode === b.dataset.to) return;
      // keep the same money: $25 of $100 becomes 25%, and back. The value shown is rounded, the exact one is kept
      // until it's edited, so $100.00 -> 16.22% -> $100.00
      const n = num(r);
      r.mode = b.dataset.to;
      if (Number.isFinite(n) && n > 0) {
        const to = r.mode === '%' ? n * 10000 / total : total * n / 10000;
        r.value = r.mode === '%' ? pctText(to) : to.toFixed(2);
        r.exact = { value: r.value, n: to };
      }
      paint();
    }
  };
  list.oninput = (e) => {
    const i = e.target.dataset.val;
    if (i == null) return;
    rows[Number(i)].value = e.target.value;
    paintRest();
  };
  s.querySelector('#sp-add').onclick = () => {
    rows.push(fresh()); open = -1; paint();
    list.querySelector(`[data-val="${rows.length - 1}"]`)?.focus();
  };
  s.querySelector('#sp-cancel').onclick = () => (existing.length ? editSplit(p.id, cats, done) : closeSheet());
  save.onclick = async () => {
    if (check().why) return;
    try {
      const pieces = rows.map((r) => (r.mode === '%' ? { category: r.category, pct: num(r) } : { category: r.category, amount: num(r) }));
      const r = await api(`/api/transactions/${encodeURIComponent(p.id)}/split`, { method: 'PUT', body: { pieces } });
      closeSheet(); toast(`Split into ${r.pieces.length} pieces`); done();
    } catch (e) { toast(e.message); }
  };
  paint();
  if (!existing.length) list.querySelector('[data-val="0"]')?.focus();
}

// ================= shared expenses with your partner =================
// A "she paid" entry as the form edits it, from its row in Activity (your share) or on the Shared page (hers)
const entryOfRow = (t) => (t.kind === 'paid'
  ? { id: t.shared_entry, amount: t.paid, pct: t.my_pct, note: t.merchant || t.name, category: t.my_category, date: t.date }
  : { id: t.shared_entry, amount: t.shared_paid, pct: t.split_pct, note: t.merchant || t.name, category: t.category, date: t.date });

/**
 * "Jane paid…": something your partner paid (entry null for a new one). Your share counts as your spending in
 * its category, and the balance moves toward you owing her that much. Edit or delete an existing one.
 */
async function openEntry(entry, done) {
  if (!partner) await loadPartner().catch(() => {});
  const { categories } = await api('/api/budgets');
  const name = partner ? partner.name : 'Your partner';
  let chosen = entry?.category || 'Dining';
  const s = openSheet(`
    <div class="sheet-head"><div class="grow"><div class="title">${esc(name)} paid…</div>
      <div class="meta">Your share counts as your spending; the rest is hers</div></div></div>
    <div class="label-dates">
      <label><span class="sheet-label">She paid</span><input id="e-amount" inputmode="decimal" placeholder="0.00" autocomplete="off" value="${entry ? esc(Number(entry.amount).toFixed(2)) : ''}"></label>
      <label><span class="sheet-label">Your share, %</span><input id="e-pct" inputmode="decimal" autocomplete="off" value="${esc(String(entry?.pct ?? 50))}"></label>
    </div>
    <div class="meta" id="e-mine" style="margin-top:8px"></div>
    <div class="sheet-label">What it was for</div>
    <input id="e-note" maxlength="80" placeholder="Dinner at Nopa" autocomplete="off" value="${esc(entry?.note || '')}">
    <div class="sheet-label">Date</div>
    <input type="date" id="e-date" value="${esc(entry?.date || todayStr())}">
    <div class="sheet-label">Category of your share</div>
    <div class="cat-grid">${categories.map((c) => `<button type="button" data-c="${esc(c)}" class="${c === chosen ? 'on' : ''}">${dot(c)}<span class="ellipsis">${esc(c)}</span></button>`).join('')}</div>
    <div style="display:flex;gap:8px;margin-top:20px">${entry ? '<button class="btn danger" id="e-delete">Delete</button>' : ''}
      <button class="btn secondary" id="e-cancel" style="flex:1">Cancel</button><button class="btn" id="e-save" style="flex:2">Save</button></div>`);
  const num = (id) => Number(s.querySelector(id).value.replace(/[$,%\s]/g, ''));
  const paintMine = () => {
    const paid = num('#e-amount');
    const pct = num('#e-pct');
    s.querySelector('#e-mine').textContent = paid > 0 && pct > 0 && pct <= 100
      ? `Your share ${fmt(Math.round(paid * pct) / 100)} · you'll owe ${name} that much` : 'Your share must be more than 0% and at most 100%';
  };
  s.querySelector('#e-amount').oninput = paintMine;
  s.querySelector('#e-pct').oninput = paintMine;
  paintMine();
  s.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => {
    chosen = b.dataset.c; s.querySelectorAll('[data-c]').forEach((x) => x.classList.toggle('on', x === b));
  }));
  if (!entry) s.querySelector('#e-amount').focus({ preventScroll: true });
  s.querySelector('#e-cancel').onclick = closeSheet;
  s.querySelector('#e-save').onclick = async () => {
    const body = { amount: num('#e-amount'), pct: num('#e-pct'), note: s.querySelector('#e-note').value, date: s.querySelector('#e-date').value, category: chosen };
    try {
      await api(entry ? `/api/shared/entries/${encodeURIComponent(entry.id)}` : '/api/shared/entries', { method: entry ? 'PATCH' : 'POST', body });
      closeSheet(); toast('Saved'); done();
    } catch (e) { toast(e.message); }
  };
  s.querySelector('#e-delete')?.addEventListener('click', async () => {
    if (!confirm(`Delete what ${name} paid for ${entry.note}?`)) return;
    try { await api(`/api/shared/entries/${encodeURIComponent(entry.id)}`, { method: 'DELETE' }); closeSheet(); toast('Deleted'); done(); }
    catch (e) { toast(e.message); }
  });
}

// How each kind of Shared row reads on the Shared page
const SHARED_KINDS = { charge: (n) => `${n}'s share`, paid: (n) => `${n} paid`, settle: () => 'Settle-up' };

/** Shared with your partner: who owes whom, "Jane paid…", and what moved the balance (latest 100) */
async function renderShared() {
  renderNav('shared');
  const [sh, { categories }] = await Promise.all([api('/api/shared'), api('/api/budgets')]);
  if (!sh.name) {
    $app.innerHTML = `${pageHead('Shared expenses', { back: ['Overview', '/'] })}
      <section class="card card-pad fade-in"><p class="small sec" style="margin:0 0 16px">Track who owes whom with your partner: mark charges as shared,
        add what she paid, and her Zelles settle up on their own.</p><a class="btn" href="/settings">Set up in Settings</a></section>`;
    return;
  }
  const cls = sh.balance > 0.005 ? 'pos' : sh.balance < -0.005 ? 'neg' : '';
  const byId = Object.fromEntries(sh.items.map((r) => [r.id, r]));
  $app.innerHTML = `${pageHead(`Shared with ${sh.name}`, { back: ['Overview', '/'] })}
    <section class="card card-pad shared-hero tint-violet fade-in">
      <div class="small sec">Since ${esc(shortDay(sh.since))}</div>
      <div class="shared-big ${cls}">${esc(owesLine(sh.name, sh.balance))}</div>
      <div class="meta">Charges you share, what ${esc(sh.name)} pays and Zelles between you add up here. None of it counts as spending except your share.</div>
      <button class="btn" id="she-paid" style="margin-top:16px">${icon('plus')}${esc(sh.name)} paid…</button>
    </section>
    <div class="section-title">History</div>
    ${sh.items.length ? `<section class="card fade-in"><div class="rows" id="shared-list">${sh.items.map((r) => `
      <button class="row" data-id="${esc(r.id)}">${tile({ ...r, category: r.kind === 'paid' ? r.my_category || SHARED : r.category, logo: r.kind === 'paid' ? null : r.logo })}
        <span class="grow"><span class="title ellipsis" style="display:block">${esc(r.kind === 'settle' && p2pOf(r) ? `Zelle ${p2pOf(r).dir} ${nice(p2pOf(r).who)}` : nice(r.description))}${r.pending ? '<span class="tag">pending</span>' : ''}</span>
          <span class="tx-meta"><span class="tx-date">${esc(shortDay(r.date))}</span><span class="tx-date">${esc(SHARED_KINDS[r.kind](sh.name))}${r.kind === 'paid' ? ` ${esc(fmt(r.paid))}` : r.kind === 'charge' && r.charge_amount ? ` of ${esc(fmt(r.charge_amount))}` : ''}</span></span></span>
        <span class="amount ${r.amount > 0 ? 'pos' : ''}" title="${r.amount > 0 ? `${esc(sh.name)} owes you more` : `You owe ${esc(sh.name)} more`}">${signed(r.amount)}</span></button>`).join('')}</div></section>
      <p class="meta" style="margin-top:8px">+ means ${esc(sh.name)} owes you more, − means you owe her more${sh.items.length >= 100 ? '. Showing the latest 100.' : ''}</p>`
      : '<section class="card empty">Nothing shared yet. Open a charge and tap “Shared with ' + esc(sh.name) + '”, or add what she paid.</section>'}`;
  const reload = () => renderShared();
  document.getElementById('she-paid').onclick = () => openEntry(null, reload);
  document.getElementById('shared-list')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    const r = b && byId[b.dataset.id];
    if (!r) return;
    if (r.kind === 'paid') openEntry(entryOfRow(r), reload);
    else editTx(r, txCats(categories), reload);
  });
}

// Settings → Shared with partner: her name, the name(s) her Zelles carry, and the day to count from
function sharedSettings(settings) {
  const on = Boolean(settings.partnerName);
  const firstOfMonth = `${todayStr().slice(0, 7)}-01`;
  return `<div class="section-title" id="shared">Shared with partner</div>
    <section class="card card-pad shared-settings">
      <p class="small sec" style="margin:0 0 12px">${on ? `<a href="/shared">${esc(settings.partnerName)}: see the balance and history</a>`
        : 'Track who owes whom with one person: shared charges count only your share, and her Zelles settle up on their own.'}</p>
      <label><span class="sheet-label" style="margin-top:0">Her name</span><input id="p-name" maxlength="40" placeholder="Jane" autocomplete="off" value="${esc(settings.partnerName || '')}"></label>
      <label><span class="sheet-label">Name on her Zelles</span><input id="p-zelle" maxlength="200" placeholder="JANE DOE" autocomplete="off" value="${esc(settings.partnerZelleNames || '')}"></label>
      <div class="meta" style="margin-top:4px">As it appears in the bank's description, in any word order; separate several with commas</div>
      <label><span class="sheet-label">Count from</span><input type="date" id="p-since" value="${esc(settings.partnerSince || firstOfMonth)}"></label>
      <div style="display:flex;gap:8px;margin-top:16px">${on ? '<button class="btn danger" id="p-stop">Stop tracking</button>' : ''}
        <button class="btn" id="p-save" style="flex:1">${on ? 'Save' : 'Start tracking'}</button></div>
    </section>`;
}
function bindSharedSettings() {
  const save = async (body, msg) => {
    try {
      const r = await api('/api/settings', { method: 'PUT', body });
      await loadPartner();
      toast(`${msg}${r.moved ? ` · ${r.moved} Zelle${r.moved === 1 ? '' : 's'} updated` : ''}`); renderSettings();
    } catch (e) { toast(e.message); }
  };
  document.getElementById('p-save').onclick = () => save({
    partnerName: document.getElementById('p-name').value, partnerZelleNames: document.getElementById('p-zelle').value,
    partnerSince: document.getElementById('p-since').value,
  }, 'Saved');
  document.getElementById('p-stop')?.addEventListener('click', () => {
    if (!confirm('Stop tracking? Her Zelles go back to Zelle & Venmo. Shared charges and what she paid stay until you remove them.')) return;
    save({ partnerName: '' }, 'Stopped tracking');
  });
}

// ================= budgets =================
async function renderBudgets() {
  renderNav('budgets');
  const ov = await api(`/api/overview${state.month ? `?month=${state.month}` : ''}`);
  state.lastSync = ov.lastSync;
  renderNav('budgets');
  const COVERS = { Bills: 'Rent, utilities, subscriptions, loans', Living: 'Food, shopping, getting around, fun and the rest' };
  const monthShort = monthName(ov.month, { month: 'long' });
  // where this month's amount comes from: set for this month, carried over from an earlier one, or the starting budget
  const sinceNote = (key) => {
    const s = ov.budgetSince?.[key];
    if (s === ov.month) return `Set for ${esc(monthShort)}, and used for later months too`;
    if (s) return `Carried over from ${esc(monthName(s))}. Saving sets it from ${esc(monthShort)} on`;
    return `Your starting budget. Saving sets it from ${esc(monthShort)} on`;
  };
  // the same for expected income, which isn't a budget
  const incomeNote = () => {
    const s = ov.budgetSince?.income;
    if (s === ov.month) return `Set for ${esc(monthShort)}, and used for later months too`;
    if (s) return `Carried over from ${esc(monthName(s))}`;
    return ov.plannedIncome ? 'Your starting amount' : 'Not set: using your usual income';
  };

  const statusOf = (s, lim) => (!lim ? 'none' : s >= lim ? 'over' : 'ok');
  const words = (s, lim) => {
    const st = statusOf(s, lim);
    if (st === 'over') return `<span class="status over">${fmt(s - lim)} over</span>`;
    if (st === 'ok') return `<span class="status ok">${fmt(lim - s)} left</span>`;
    return '<span class="status sec">No budget set</span>';
  };
  // With a budget set, each category's limit is a box: empty shows its automatic share (the placeholder),
  // a number is its own limit, and the other categories in that budget share what's left
  const catRow = (c) => {
    const pct = c.limit ? c.spent / c.limit : 0;
    const st = statusOf(c.spent, c.limit);
    const own = c.own ? String(c.limit) : '';
    return `<li class="${c.spent || c.limit ? '' : 'zero'}">
      <div class="cat-line"><span class="dot" style="background:${catColor(c.category)}"></span><span class="grow ellipsis">${esc(c.category)}</span>
        <span class="num">${fmt(c.spent)}</span>${c.limit != null ? `<span class="num of">/</span>
        <span class="money-wrap cat-limit"><span aria-hidden="true">$</span><input data-b="cat:${esc(c.category)}" data-init="${own}" inputmode="decimal" placeholder="${Math.round(c.limit)}" value="${own}" aria-label="${esc(c.category)} limit for ${esc(monthName(ov.month))} in dollars, empty for automatic"></span>` : ''}</div>
      ${c.limit ? `<div class="mini-bar ${st}"><span style="width:${Math.max(0, Math.min(pct, 1)) * 100}%"></span></div>` : ''}</li>`;
  };

  const ownSum = (key) => ov.groups.filter((g) => g.bucket === key).flatMap((g) => g.cats).filter((c) => c.own).reduce((s, c) => s + c.limit, 0);
  const bucketCard = (b) => {
    const gs = ov.groups.filter((g) => g.bucket === b.key);
    // Bills ring shows categories; Living ring shows groups
    const segments = b.key === 'Bills'
      ? gs.flatMap((g) => g.cats).filter((c) => c.spent > 0).map((c) => ({ value: c.spent, color: catColor(c.category) }))
      : gs.filter((g) => g.overview !== false && g.spent > 0).map((g) => ({ value: g.spent, color: g.color }));
    const st = statusOf(b.spent, b.limit);
    const left = (b.limit || 0) - b.spent;
    return `<section class="card bucket" style="--tint:${b.color}">
      <div class="hero-ring small-ring">
        ${ring({ size: 168, stroke: 14, limit: b.limit || b.spent || 1, segments,
          track: st === 'over' ? 'color-mix(in srgb, var(--neg) 30%, var(--raised))' : 'var(--raised)' })}
        <div class="ring-center">
          ${b.limit ? `<div class="small sec">${left >= 0 ? 'Left' : 'Over'}</div>
            <div class="ring-fig num ${left < 0 ? 'neg' : ''}" data-count="${Math.abs(left)}">${fmt(Math.abs(left))}</div>
            <div class="meta">of ${fmt(b.limit)}</div>`
          : `<div class="small sec">Spent</div><div class="ring-fig num" data-count="${b.spent}">${fmt(b.spent)}</div>`}
        </div>
      </div>
      <div class="bucket-side">
        <div class="bname"><span class="dot" style="background:${b.color}"></span>${esc(b.key)} budget</div>
        <div class="meta" style="margin:2px 0 8px">${COVERS[b.key]}</div>
        <div class="gcard-fig"><b class="num">${fmt(b.spent)}</b> <span class="sec">spent${b.limit ? ` of ${fmt(b.limit)}` : ' this month'}</span></div>
        ${words(b.spent, b.limit)}
        ${b.limit && ownSum(b.key) > b.limit ? `<div class="meta neg" style="margin-top:6px">Categories you set add up to ${fmt(ownSum(b.key))}, more than this budget</div>` : ''}
        <label class="limit-field" style="margin-top:16px"><span class="limit-label">Budget for ${esc(monthShort)}</span>
          <span class="money-wrap"><span aria-hidden="true">$</span><input data-b="bucket:${esc(b.key)}" inputmode="decimal" placeholder="${Math.round(b.average) || 0}" value="${b.limit || ''}" aria-label="${esc(b.key)} budget for ${esc(monthName(ov.month))} in dollars"></span></label>
        <div class="meta since">${sinceNote(`bucket:${b.key}`)}</div>
        <div class="meta" style="margin-top:4px">${b.average ? `Usually ${fmt(b.average)} a month · <button type="button" class="link-btn" data-use-avg="${esc(b.key)}" data-avg="${Math.ceil(b.average / 10) * 10}">use this</button>` : 'No spending in the 3 months before'}</div>
      </div>
    </section>`;
  };

  const groupCard = (g) => {
    const st = statusOf(g.spent, g.limit);
    const pct = g.limit ? Math.max(0, Math.round((g.spent / g.limit) * 100)) : null; // refunds can make spending negative
    return `<section class="card gcard" style="--tint:${g.color}">
      <div class="gcard-top">
        <div class="gring">${ring({ size: 64, stroke: 7, limit: g.limit || g.spent || 1, segments: [{ value: g.spent, color: st === 'over' ? 'var(--neg)' : g.color }] })}
          <span class="gring-label num">${pct != null ? `${pct}%` : '—'}</span></div>
        <div class="grow">
          <div class="bname">${esc(g.key)}</div>
          <div class="gcard-fig"><b class="num">${fmt(g.spent)}</b>${g.limit ? ` <span class="sec">of ${fmt(g.limit)}</span>` : ' <span class="sec">spent</span>'}</div>
          ${words(g.spent, g.limit)}
        </div>
      </div>
      ${splitBar(g, true)}
      <ul class="cat-list">${g.cats.map((c) => catRow(c)).join('')}</ul>
    </section>`;
  };

  const anyLimit = ov.buckets.some((b) => b.limit);
  const bills = ov.groups.filter((g) => g.bucket === 'Bills');
  const living = ov.groups.filter((g) => g.bucket === 'Living' && g.overview !== false);

  $app.innerHTML = `${monthBar(ov, 'Budgets')}
    <div class="buckets">${ov.buckets.map(bucketCard).join('')}</div>
    ${budgetIncomeCard(ov, incomeNote())}
    <p class="auto-note">${icon('budgets')}<span>${anyLimit
      ? 'Each category gets a share of its budget in proportion to what you usually spend there (the gray amounts). Type a limit to set one yourself; the rest share what\'s left. Clear it to go back to automatic.'
      : 'Set your Living and Bills budgets above. Every category below then gets its own limit automatically, based on what you usually spend.'}</span></p>

    <h2 class="section-title">Living</h2>
    <div class="gcards">${living.map((g) => groupCard(g)).join('')}</div>
    <h2 class="section-title">Bills</h2>
    <div class="gcards">${bills.map((g) => groupCard(g)).join('')}</div>

    <div class="sticky-save" id="savebar" hidden><span class="small sec">Unsaved changes</span>
      <button class="btn secondary" id="discard">Discard</button><button class="btn" id="save">Save</button></div>`;

  const bar = document.getElementById('savebar');
  const markDirty = () => { if (bar.hidden) { bar.hidden = false; bar.classList.add('fade-in'); } };
  $app.querySelectorAll('input[data-b]').forEach((i) => (i.oninput = markDirty));
  $app.querySelectorAll('[data-use-avg]').forEach((b) => (b.onclick = () => {
    $app.querySelector(`input[data-b="bucket:${CSS.escape(b.dataset.useAvg)}"]`).value = b.dataset.avg; markDirty();
  }));
  $app.querySelector('[data-use-income]')?.addEventListener('click', (e) => {
    $app.querySelector('input[data-b="income"]').value = e.currentTarget.dataset.useIncome; markDirty();
  });
  document.getElementById('discard').onclick = () => route();
  document.getElementById('save').onclick = async () => {
    // saved for this month; later months follow unless they have their own
    const body = { month: ov.month };
    // category boxes only when changed, so saving a budget doesn't pin every category's limit
    $app.querySelectorAll('input[data-b]').forEach((i) => {
      if ('init' in i.dataset && i.value.trim() === i.dataset.init) return;
      body[i.dataset.b] = i.value ? Number(i.value) : 0;
    });
    try { await api('/api/budgets', { method: 'PUT', body }); toast(`Saved for ${monthName(ov.month)} on`); route(); } catch (e) { toast(e.message); }
  };
  // month control, same as the Overview
  const goMonth = (m) => { state.month = m; renderBudgets(); };
  $app.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => goMonth(shiftMonth(ov.month, Number(b.dataset.m)))));
  document.getElementById('this-month')?.addEventListener('click', () => goMonth(null));
  document.getElementById('month-pick').onclick = (e) => openMonthPicker(e.currentTarget, ov.month, goMonth);
}

/** Budgets page: what came in this month against what's budgeted, and what's left unplanned. */
function budgetIncomeCard(ov, note = '') {
  const living = ov.buckets.find((b) => b.key === 'Living')?.limit || 0;
  const bills = ov.buckets.find((b) => b.key === 'Bills')?.limit || 0;
  const budgeted = living + bills;
  // planned against your expected income when it's set; otherwise what came in (or the usual)
  const earned = ov.income;
  const basis = ov.plannedIncome || Math.max(earned, ov.isCurrent ? ov.avgIncome : 0);
  const scale = Math.max(basis, budgeted, 1);
  const free = basis - budgeted;
  const seg = (v, color, label) => (v > 0 ? `<span style="width:${(v / scale) * 100}%;background:${color}" title="${esc(label)} ${fmt(v)}"></span>` : '');
  return `<section class="card bud-income tint-pos">
    <div class="bi-figs">
      <div><div class="small sec">Earned in ${esc(monthName(ov.month, { month: 'long' }))}</div><div class="bi-fig num pos">${fmt(earned)}</div>
        ${ov.isCurrent && ov.avgIncome ? `<div class="meta">Usually ${fmt(ov.avgIncome)} a month</div>` : ''}</div>
      <div><div class="small sec">Budgeted</div><div class="bi-fig num">${fmt(budgeted)}</div>
        <div class="meta">Living ${fmt(living)} · Bills ${fmt(bills)}</div></div>
      <div><div class="small sec">${free >= 0 ? 'Left to save' : 'Budgets exceed income by'}</div><div class="bi-fig num ${free >= 0 ? '' : 'neg'}">${fmt(Math.abs(free))}</div>
        <div class="meta">${basis ? `${Math.round((budgeted / basis) * 100)}% of ${ov.plannedIncome ? 'expected income' : earned >= basis ? 'income' : 'usual income'} is budgeted` : 'No income recorded'}</div></div>
    </div>
    <div class="bi-expect">
      <label class="limit-field"><span class="limit-label">Expected income for ${esc(monthName(ov.month, { month: 'long' }))}</span>
        <span class="money-wrap"><span aria-hidden="true">$</span><input data-b="income" inputmode="decimal" placeholder="${Math.round(ov.avgIncome) || 0}" value="${ov.plannedIncome || ''}" aria-label="Expected income for ${esc(monthName(ov.month))} in dollars"></span></label>
      <div class="meta">${note}${ov.avgIncome ? ` · usually ${fmt(ov.avgIncome)} · <button type="button" class="link-btn" data-use-income="${Math.round(ov.avgIncome * 100) / 100}">use this</button>` : ''}</div>
    </div>
    <div class="bi-bar" role="img" aria-label="Living ${fmt(living)} and Bills ${fmt(bills)} out of ${fmt(basis)} income">
      ${seg(living, '#7c9cff', 'Living')}${seg(bills, '#c9a24a', 'Bills')}${seg(free, 'color-mix(in srgb, var(--pos) 55%, transparent)', 'Left to save')}
    </div>
    <div class="bi-key small sec"><span><i style="background:#7c9cff"></i>Living</span><span><i style="background:#c9a24a"></i>Bills</span>${free > 0 ? '<span><i style="background:color-mix(in srgb, var(--pos) 55%, transparent)"></i>Left to save</span>' : ''}</div>
  </section>`;
}

// ================= accounts =================
let plaidLoaded;
function loadPlaid() {
  return (plaidLoaded ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
    s.onload = res; s.onerror = () => rej(new Error('Could not load Plaid'));
    document.head.appendChild(s);
  }));
}

async function openLink({ kind, item_id, select = false }) {
  try {
    await loadPlaid();
    const { link_token } = await api('/api/link-token', { method: 'POST', body: { kind, item_id, select } });
    window.Plaid.create({
      token: link_token,
      onSuccess: async (public_token, meta) => {
        // then pull whatever the bank has now (and any card you just added)
        if (item_id) { await api(`/api/items/${item_id}/fixed`, { method: 'POST' }); toast('Connection updated'); await importHistory(item_id); }
        else {
          const r = await api('/api/exchange', { method: 'POST', body: { public_token, institution: meta.institution?.name || 'Bank', kind } });
          await importHistory(r.item_id);
        }
        route();
      },
      onExit: (err) => err && toast(err.display_message || err.error_message || 'Plaid closed'),
    }).open();
  } catch (e) { toast(e.message); }
}

async function importHistory(itemId) {
  for (let i = 0; i < 40; i++) {
    const r = await api(`/api/items/${itemId}/sync`, { method: 'POST' });
    toast(`Importing history · ${r.total} transactions`);
    if (r.error) { toast(r.error); return; }
    if (!r.hasMore) break;
  }
  toast('Import finished');
}

// Each card in the color of the real thing: Amex Gold is gold metal, both Bank of America
// cards are red (debit brighter, Customized Cash deeper), Fidelity has no card so it gets Fidelity green
function cardStyle(a, inst) {
  if (a.color) return isLight(a.color) ? 'custom light' : 'custom';
  const i = `${inst || ''} ${a.name || ''}`.toLowerCase();
  if (i.includes('american express') || i.includes('amex')) return 'gold';
  if (i.includes('fidelity')) return 'fidelity';
  if (i.includes('bank of america') || i.includes('safebalance') || i.includes('customized cash')) {
    return a.type === 'credit' ? 'bofa-credit' : 'bofa-debit';
  }
  if (a.type === 'credit') return 'red';
  if (a.type === 'depository') return 'navy';
  return 'graphite';
}

// The color you picked for a card, for the .custom look
const cardColor = (hex) => (hex ? ` style="--cc:${esc(hex)}"` : '');

// "Due Dec 15 · min $35", "Paid · next due Jan 15" or "Overdue" for a card with Plaid Liabilities data
function dueLine(a) {
  if (!a.due_date) return '';
  if (a.is_overdue) return `Overdue · was due ${shortDate(a.due_date)}`;
  const paid = a.last_payment_date && a.statement_date && a.last_payment_date >= a.statement_date;
  if (paid || !(a.statement_balance > 0)) return `Paid · next due ${shortDate(a.due_date)}`;
  return `Due ${shortDate(a.due_date)}${a.minimum_payment ? ` · min ${fmt(a.minimum_payment)}` : ''}`;
}
// needs_consent ('investments,liabilities') in words
const consentWhat = (s) => s.split(',').map((p) => ({ investments: 'your investments', liabilities: 'card due dates and minimum payments' }[p] || p)).join(' and ');

function paymentCard(a, inst) {
  const owed = a.type === 'credit' || a.type === 'loan';
  const bal = a.current || 0;
  const util = owed && a.credit_limit ? Math.min(Math.max(bal, 0) / a.credit_limit, 1) : null;
  return `<div class="pcard ${cardStyle(a, inst)}"${cardColor(a.color)}>
    <div class="top"><div><div class="inst">${esc(inst)}</div><div class="acct ellipsis">${esc(a.name)}</div></div>${a.type === 'credit' || a.type === 'depository' ? '<span class="chip"></span>' : ''}</div>
    <div><div class="small" style="opacity:.8">${owed ? 'Balance' : a.type === 'investment' ? 'Value' : 'Available'}</div>
      <div class="bal">${fmt(owed || a.type === 'investment' ? bal : (a.available ?? bal))}</div>
      ${dueLine(a) ? `<div class="small due">${esc(dueLine(a))}</div>` : ''}
      ${util != null ? `<div class="util"><span style="width:${util * 100}%"></span></div>` : ''}</div>
    <div class="bottom"><span class="mask">···· ${esc(a.mask)}</span><span>${util != null ? `${fmt(a.credit_limit)} limit` : esc(a.subtype || a.type)}</span></div>
  </div>`;
}

// ================= Which card? =================
// Type a store or a category and every card shows its rate at once: worked out on the server from each card's
// saved perks and your past charges there (no AI). A store you've never paid at can still be asked about (OpenAI).
async function renderCards() {
  renderNav('cards');
  const { cards, catalog, categories = [], extras = [], merchants = [] } = await api('/api/cards');
  const unitMark = (c) => (/cash/i.test(c.unit || '') ? '%' : 'x');
  const perkLine = (c, e) => `${e.rate}${unitMark(c)} · ${esc(e.note)}`;
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  const cardName = (c) => `<span class="acct-name"><span class="ellipsis title">${esc(c.name)}</span><span class="muted mono">····${esc(c.mask)}</span></span>`;
  const pctText = (p) => (p == null ? '—' : `${+p.toFixed(2)}%`);

  // Your cards, one line each (fee and top rate); open one for its full perks and where they came from
  const cardRows = (list) => list.map((a) => {
    const c = a.card;
    const from = a.perks_from === 'web' ? `Looked up ${esc(shortDate(a.checked_at.slice(0, 10)))}`
      : a.perks_from === 'saved' ? 'Saved by hand, not looked up yet' : '';
    const top = c ? Math.max(c.base ?? 1, ...c.earn.map((e) => e.rate)) : null;
    const line = c ? `${c.annualFee ? `${fmt(c.annualFee)} a year` : 'No annual fee'} · up to ${top}${unitMark(c)}`
      : a.type === 'credit' ? 'No perks yet' : 'Debit card · no rewards';
    return `<details class="card-perks">
      <summary><span class="grow" style="min-width:0">${cardName(a)}<span class="meta" style="display:block">${esc(line)}</span></span>${icon('chevron', 'chev')}</summary>
      <div class="perks-body">
        ${c ? `<span class="meta" style="display:block">${esc(c.issuer)}${c.foreignFee ? ' · foreign fees' : ''} · ${c.base ?? 1}${unitMark(c)} on everything else</span>
          <ul class="perks small">${c.earn.map((e) => `<li>${perkLine(c, e)}</li>`).join('')}${c.perks.map((p) => `<li class="sec">${esc(p)}</li>`).join('')}</ul>
          <span class="meta" style="display:block;margin-top:6px">${from}${c.sources?.length ? ` · ${c.sources.map((u) => `<a class="src" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(host(u))}</a>`).join(', ')}` : ''}</span>`
        : `<span class="meta" style="display:block">${a.type === 'credit' ? 'Tap Look up perks to find this card’s rewards' : 'Debit cards earn nothing, so any credit card beats it'}</span>`}
        ${a.lookup_error ? `<span class="meta neg" style="display:block">Last lookup failed: ${esc(a.lookup_error)}</span>` : ''}
        ${a.type === 'credit' ? `<button class="btn quiet" id="m-${esc(a.account_id)}" data-match="${esc(a.account_id)}" style="margin-top:8px">${c ? 'Wrong card? Change' : 'Pick card'}</button>` : ''}
      </div>
    </details>`;
  }).join('');

  // Every card for one purchase, best first
  const rankList = (ranking) => `<ol class="rows ranked">${ranking.map((c, i) => `<li class="${i === 0 && c.pct > 0 ? 'best' : ''}">
      <span class="rank mono">${i + 1}</span>
      <span class="grow" style="min-width:0">${cardName(c)}<span class="meta" style="display:block">${esc(c.why)}</span></span>
      <span class="value"><b>${esc(pctText(c.pct))}</b>${c.pct != null && !/%/.test(c.text.split(' ')[0]) ? `<span class="meta">${esc(c.text.replace(/\s*\(~[\d.]+%\)/, ''))}</span>` : ''}</span>
    </li>`).join('')}</ol>`;

  // The cheat sheet: the best card for each category you spend in (most spent first); open one for every card
  const cheat = categories.map((x) => {
    const [best, next] = x.ranking;
    return `<details class="cheat">
      <summary>${x.category === 'Everything else' ? '<span class="dot" style="background:var(--ink-3)"></span>' : dot(x.category)}
        <span class="grow" style="min-width:0"><span class="title ellipsis" style="display:block">${esc(x.category)}</span>
          <span class="meta ellipsis" style="display:block">${esc(best?.name || '')} ····${esc(best?.mask || '')}${next && next.pct != null ? ` · then ${esc(next.name)} ${esc(pctText(next.pct))}` : ''}</span></span>
        <b class="mono">${esc(pctText(best?.pct))}</b></summary>
      ${rankList(x.ranking)}
    </details>`;
  }).join('');
  const extraRows = extras.map((e) => `<div><span class="grow" style="min-width:0"><span class="title ellipsis" style="display:block">${esc(e.merchants.join(', '))}</span><span class="meta ellipsis" style="display:block">${esc(e.name)} ····${esc(e.mask)}</span></span><b class="mono">${esc(pctText(e.pct))}</b></div>`).join('');

  $app.innerHTML = `${pageHead('Which card?', { sub: 'Type a store or a category to see what each card earns there' })}
    <form id="ask" class="ask fade-in">
      <label class="search">${icon('search')}<input id="purchase" type="search" maxlength="300" placeholder="Walmart, groceries, gas…" aria-label="Store or category" autocomplete="off" enterkeyhint="search"></label>
    </form>
    <div id="answer"></div>
    <div id="cheat-wrap">
      ${categories.length ? `<div class="section-title">Best card for…</div><section class="card cheat-list">${cheat}</section>` : ''}
      ${extras.length ? `<div class="section-title">Only at certain places</div><section class="card"><div class="rows">${extraRows}</div></section>` : ''}
    </div>

    <div class="section-title row-title"><span>Your cards</span><button class="btn quiet" id="lookup" type="button">${icon('sync')}Look up perks</button></div>
    <section class="card"><div class="rows" id="card-rows">${cardRows(cards)}</div></section>
    <p class="small muted">Rates come from each card’s public pages, looked up on the web every 30 days or when you tap Look up perks, and from how your past charges at a store were coded. Card-linked offers (Amex Offers and the like) aren’t included.</p>`;

  // Look every card up on the web again (about half a minute), then redraw with the new rates
  document.getElementById('lookup').onclick = async (e) => {
    const b = e.currentTarget;
    b.disabled = true; b.lastChild.textContent = 'Looking up…';
    try {
      const r = await api('/api/cards/refresh', { method: 'POST', body: {} });
      const failed = r.report.filter((x) => !x.ok).length;
      toast(failed ? `${failed} card${failed > 1 ? 's' : ''} couldn’t be looked up` : 'Card perks updated');
      route();
    } catch (err) { if (err.message !== 'Wrong password') toast(err.message); b.disabled = false; b.lastChild.textContent = 'Look up perks'; }
  };

  // Words that name a category without saying it ("gas" is Car)
  const SYNONYMS = { gas: 'Car', fuel: 'Car', parking: 'Car', food: 'Dining', restaurant: 'Dining', restaurants: 'Dining', takeout: 'Dining',
    coffee: 'Dining', grocery: 'Groceries', supermarket: 'Groceries', flight: 'Travel', flights: 'Travel', hotel: 'Travel', hotels: 'Travel',
    airline: 'Travel', uber: 'Transport', lyft: 'Transport', movies: 'Entertainment', concert: 'Entertainment', tickets: 'Entertainment',
    streaming: 'Subscriptions', rent: 'Housing', amazon: 'Shopping', online: 'Shopping' };
  const input = document.getElementById('purchase');
  const out = document.getElementById('answer');
  const wrap = document.getElementById('cheat-wrap');
  let picked = null; // a merchant chip you tapped among several matches
  const askBtn = (q, main) => `<button type="button" class="btn ${main ? '' : 'quiet'} full" id="ask-ai" style="margin-top:${main ? 4 : 0}px">${icon('search')}Ask AI about “${esc(q)}”</button>`;

  // Matches as you type: your stores (most-used first, names starting with what you typed before the rest),
  // categories by name or a common word for them, and merchant-only bonuses
  const show = () => {
    const raw = input.value.trim();
    const q = raw.toLowerCase();
    wrap.hidden = Boolean(q);
    if (!q) { out.innerHTML = ''; return; }
    const ms = merchants.filter((m) => m.merchant.toLowerCase().includes(q))
      .sort((a, b) => (b.merchant.toLowerCase().startsWith(q) - a.merchant.toLowerCase().startsWith(q)) || b.n - a.n);
    const syn = SYNONYMS[q] || Object.entries(SYNONYMS).find(([w]) => q.length >= 3 && w.startsWith(q))?.[1];
    let cs = categories.filter((c) => c.category !== 'Everything else' && (c.category.toLowerCase().startsWith(q) || c.category === syn));
    // a category no card has a bonus on ("gas" when none pays extra for it): every card's everyday rate
    const plain = !cs.length && (syn || Object.keys(CAT_COLORS).find((c) => q.length >= 3 && c.toLowerCase().startsWith(q)));
    if (plain && !['Income', 'Transfer', SHARED].includes(plain)) cs = [{ ...categories[categories.length - 1], category: plain, none: true }];
    const xs = extras.filter((e) => e.merchants.some((m) => m.toLowerCase().includes(q)));
    const m = ms.find((x) => x.merchant === picked) || ms[0];
    let html = '';
    if (m) {
      html += `<div class="section-title">${esc(nice(m.merchant))} <span class="muted">· ${esc(m.category)}, ${m.n} charge${m.n > 1 ? 's' : ''}</span></div>
        <section class="card">${rankList(m.ranking)}</section>`;
      if (ms.length > 1) html += `<div class="chips-row">${ms.slice(0, 8).map((x) => `<button type="button" class="chip ${x === m ? 'on' : ''}" data-merchant="${esc(x.merchant)}">${esc(nice(x.merchant))}</button>`).join('')}</div>`;
    }
    for (const c of cs.slice(0, m ? 1 : 2)) {
      html += `<div class="section-title">${dot(c.category)} ${esc(c.category)}${c.none ? ' <span class="muted">· no card pays extra here</span>' : ''}</div><section class="card">${rankList(c.ranking)}</section>`;
    }
    if (xs.length) html += `<section class="card"><div class="rows">${xs.map((e) => `<div><span class="grow" style="min-width:0"><span class="title ellipsis" style="display:block">${esc(e.merchants.join(', '))}</span><span class="meta ellipsis" style="display:block">${esc(e.name)} ····${esc(e.mask)} · ${esc(e.text)}</span></span><b class="mono">${esc(pctText(e.pct))}</b></div>`).join('')}</div></section>`;
    if (!html) html = `<p class="small muted" style="margin:4px 2px 10px">You haven’t paid at “${esc(raw)}” in the last year.</p>`;
    const about = m ? nice(m.merchant) : raw;
    out.innerHTML = `${html}<div id="ai-answer"></div>${askBtn(about, !m && !cs.length)}`;
    out.querySelectorAll('[data-merchant]').forEach((b) => (b.onclick = () => { picked = b.dataset.merchant; show(); }));
    document.getElementById('ask-ai').onclick = () => askAI(about);
  };
  let timer;
  input.oninput = () => { picked = null; clearTimeout(timer); timer = setTimeout(show, 80); };

  // The AI ranking (OpenAI), for a store you've never paid at or anything the instant answer gets wrong
  const askAI = async (purchase) => {
    const box = document.getElementById('ai-answer');
    const btn = document.getElementById('ask-ai');
    if (!box || !purchase) return;
    btn.disabled = true;
    box.innerHTML = `<section class="card"><div class="rows">${cards.map(() => '<div><span class="skel grow"></span></div>').join('')}</div></section>`;
    try {
      const r = await api('/api/cards/rank', { method: 'POST', body: { purchase } });
      box.innerHTML = `<div class="section-title">AI: ${esc(r.category || purchase)}</div>
        <section class="card"><ol class="rows ranked">
          ${r.ranking.map((c, i) => `<li class="${i === 0 ? 'best' : ''}">
            <span class="rank mono">${i + 1}</span>
            <span class="grow" style="min-width:0">${cardName(c)}
              <span class="small" style="display:block">${esc(c.reason)}</span>
              ${c.caveats ? `<span class="meta" style="display:block">${esc(c.caveats)}</span>` : ''}
            </span>
            <span class="value"><b>${esc(c.value_text)}</b>${c.value_pct ? `<span class="meta">~${esc(String(+c.value_pct.toFixed(2)))}% back</span>` : ''}</span>
          </li>`).join('')}
        </ol></section>`;
      btn.remove();
    } catch (err) {
      box.innerHTML = '';
      btn.disabled = false;
      if (err.message !== 'Wrong password') toast(err.message);
    }
  };
  // Enter: the instant answer is already showing; with nothing found, ask the AI
  document.getElementById('ask').onsubmit = (e) => {
    e.preventDefault();
    clearTimeout(timer); show();
    const raw = input.value.trim();
    if (raw && !out.querySelector('.ranked')) askAI(raw);
    input.blur();
  };

  // Pick which card product an account is (when its name didn't match, or the lookup found the wrong one);
  // a new pick drops the old perks and looks the card up again as that product
  $app.querySelectorAll('[data-match]').forEach((b) => (b.onclick = () => {
    const a = cards.find((x) => x.account_id === b.dataset.match);
    openMenu(b, {
      title: `Which card is ${a.name}?`,
      options: [{ value: '', label: 'Match by name' }, 'sep', ...catalog.map((c) => ({ value: c.id, label: c.name }))],
      selected: a.card_product || '',
      onPick: async (v) => {
        if ((v || null) === (a.card_product || null)) return;
        try { await api(`/api/accounts/${encodeURIComponent(a.account_id)}`, { method: 'PATCH', body: { card_product: v || null } }); } catch (e) { toast(e.message); return; }
        b.disabled = true; b.textContent = 'Looking up…';
        try {
          const r = await api('/api/cards/refresh', { method: 'POST', body: { account_id: a.account_id } });
          if (r.report.some((x) => !x.ok)) toast('This card couldn’t be looked up');
        } catch (e) { if (e.message === 'Wrong password') return; toast(e.message); }
        route();
      },
    });
  }));
}

async function renderAccounts() {
  renderNav('settings'); // Accounts lives inside Settings
  const { items, accounts, holdings, netWorth } = await api('/api/accounts');
  const instOf = Object.fromEntries(items.map((i) => [i.item_id, i.institution]));
  // Banks in a fixed order (Amex, then Bank of America, then the rest, investments last);
  // inside a bank, checking and savings first, then credit cards
  const BANK_ORDER = ['american express', 'bank of america'];
  const bankRank = (it) => {
    const i = BANK_ORDER.indexOf((it.institution || '').toLowerCase());
    return i >= 0 ? i : it.kind === 'investments' ? 9 : 5;
  };
  items.sort((a, b) => bankRank(a) - bankRank(b));
  const itemPos = Object.fromEntries(items.map((it, n) => [it.item_id, n]));
  const order = { depository: 0, credit: 1, investment: 2, loan: 3 };
  accounts.sort((a, b) => (itemPos[a.item_id] ?? 99) - (itemPos[b.item_id] ?? 99) || (order[a.type] ?? 9) - (order[b.type] ?? 9));
  const visible = accounts.filter((a) => !a.hidden);

  $app.innerHTML = `${pageHead('Accounts', { back: ['Settings', '/settings'] })}
    <div class="stats fade-in">
      <div class="card stat tint-teal"><div class="small sec">Net worth</div><div class="figure" data-count="${netWorth.total}">${fmt(netWorth.total)}</div></div>
      <div class="card stat tint-pos"><div class="small sec">Assets</div><div class="figure" data-count="${netWorth.assets}">${fmt(netWorth.assets)}</div></div>
      <div class="card stat" style="--tint:var(--neg)"><div class="small sec">Owed</div><div class="figure" data-count="${netWorth.liabilities}">${fmt(netWorth.liabilities)}</div></div>
    </div>
    <div class="cards">${visible.map((a) => paymentCard(a, instOf[a.item_id])).join('')}</div>

    ${items.map((it) => `
      <div class="section-title acct-head"><span class="ellipsis">${esc(it.institution)} · synced ${esc(ago(it.last_sync))}</span>
        <button type="button" class="link-btn" data-relink="${esc(it.item_id)}" aria-label="Reconnect ${esc(it.institution)}">Reconnect</button></div>
      ${it.status !== 'ok' ? `<div class="notice">${icon('alert')}<div class="grow">Needs to reconnect<div class="meta">${esc(it.last_error || it.status)}</div></div><button class="btn" data-fix="${esc(it.item_id)}">Reconnect</button></div>`
        : it.needs_consent ? `<div class="notice">${icon('plus')}<div class="grow">More from ${esc(it.institution)}<div class="meta">Allow ${esc(consentWhat(it.needs_consent))}. It's a quick bank login and uses no new connection.</div></div><button class="btn" data-fix="${esc(it.item_id)}">Allow</button></div>` : ''}
      <section class="card"><div class="rows">
        ${accounts.filter((a) => a.item_id === it.item_id).map((a) => {
          const bal = (a.type === 'credit' || a.type === 'loan') ? -(a.current || 0) : (a.current || 0);
          const hs = holdings.filter((h) => h.account_id === a.account_id);
          return `<div style="${a.hidden ? 'opacity:.5' : ''}"><span class="grow" style="min-width:0"><span class="acct-name"><span class="ellipsis">${esc(a.name)}</span><span class="muted mono">····${esc(a.mask)}</span></span>
              <span class="meta" style="display:block">${esc(a.subtype || a.type)}${dueLine(a) ? ` · ${esc(dueLine(a))}` : ''}${a.hidden ? ' · hidden from totals' : ''}</span></span>
              <span class="amount">${fmt(bal)}</span>
              <button class="acct-color mini-card ${cardStyle(a, it.institution)}"${cardColor(a.color)} data-color="${esc(a.account_id)}" aria-label="Card color for ${esc(a.name)}" title="Card color"></button>
              <button class="btn quiet" data-hide="${esc(a.account_id)}" data-hidden="${a.hidden}">${a.hidden ? 'Show' : 'Hide'}</button></div>
            ${hs.slice(0, 8).map((h) => `<div class="holding"><span class="grow ellipsis sec">${esc(h.symbol || h.name)}</span><span class="amount small">${fmt(h.value)}</span></div>`).join('')}`;
        }).join('')}
      </div></section>`).join('')}

    <div class="section-title">Add an account</div>
    <section class="card card-pad">
      <p class="small sec" style="margin:0 0 16px">Do this from a computer: big banks open a login popup that the home-screen app can't show. Each new connection uses one of your 10 free Plaid connections, and removing one doesn't give it back.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn secondary" data-link="banking">${icon('plus')}Card or bank</button><button class="btn secondary" data-link="investments">${icon('plus')}Investments</button></div>
    </section>`;

  $app.querySelectorAll('[data-fix]').forEach((b) => (b.onclick = () => openLink({ item_id: b.dataset.fix })));
  // any connection, even a healthy one: sign in to the bank again and pick which accounts to share (no new connection used)
  $app.querySelectorAll('[data-relink]').forEach((b) => (b.onclick = () => openLink({ item_id: b.dataset.relink, select: true })));
  $app.querySelectorAll('[data-link]').forEach((b) => (b.onclick = () => openLink({ kind: b.dataset.link })));
  $app.querySelectorAll('[data-color]').forEach((b) => (b.onclick = () => {
    const a = accounts.find((x) => x.account_id === b.dataset.color);
    const inst = instOf[a.item_id];
    openColorSheet({
      title: a.name, sub: `${inst} ····${a.mask}`, current: a.color || null,
      preview: (color) => `<span class="mini-card big ${cardStyle({ ...a, color }, inst)}"${cardColor(color)}></span>`,
      onSave: async (color) => { await api(`/api/accounts/${encodeURIComponent(a.account_id)}`, { method: 'PATCH', body: { color } }); renderAccounts(); },
    });
  }));
  $app.querySelectorAll('[data-hide]').forEach((b) => (b.onclick = async () => {
    await api(`/api/accounts/${b.dataset.hide}`, { method: 'PATCH', body: { hidden: b.dataset.hidden !== '1' } }); renderAccounts();
  }));
}

// ================= settings =================
// ================= investments =================
const POS_COLORS = ['#3a9c9c', '#7c9cff', '#c9a24a', '#c0628f', '#8c74c9', '#d38a3a'];
const pct1 = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`;
const signed = (v) => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v))}`;

async function renderInvestments() {
  renderNav('investments');
  const inv = await api('/api/investments');
  if (!inv.accounts.length) {
    $app.innerHTML = `${pageHead('Investments')}<section class="card card-pad empty">No investment account linked yet.
      Add one from Accounts with <b style="font-weight:500">Investments</b>.</section>`;
    return;
  }
  const inst = [...new Set(inv.accounts.filter((a) => !a.hidden).map((a) => a.institution))].join(', ');
  const gainPct = inv.contributed ? inv.gain / inv.contributed : 0;
  const total = inv.positions.reduce((s, p) => s + p.value, 0) || 1;
  const colorOf = (i, p) => (p.cash ? 'var(--ink-3)' : POS_COLORS[i % POS_COLORS.length]);
  const tickerTile = (p, i) => `<span class="tick-tile" style="--c:${colorOf(i, p)}">${esc((p.ticker || p.name || '?').slice(0, 4))}</span>`;

  $app.innerHTML = `${pageHead('Investments', { sub: `${esc(inst)}${inv.since ? ` · since ${esc(shortDay(inv.since))}` : ''}` })}
    <div class="grid two fade-in">
      <div class="stack">
        <section class="card tint-teal inv-hero">
          <div class="label sec">Worth now</div>
          <div class="figure num" data-count="${inv.value}">${fmt(inv.value)}</div>
          <div class="inv-facts">
            <div><div class="small sec">You put in</div><b class="num">${inv.contributed > 0 ? fmt(inv.contributed) : '—'}</b></div>
            <div><div class="small sec">Gain</div>${inv.contributed > 0 ? `<b class="num ${inv.gain >= 0 ? 'pos' : 'neg'}">${signed(inv.gain)}</b><span class="small ${inv.gain >= 0 ? 'pos' : 'neg'}"> ${pct1(gainPct)}</span>` : '<b class="num">—</b>'}</div>
            <div><div class="small sec">Dividends</div><b class="num pos">${fmt(inv.dividends)}</b></div>
          </div>
          ${inv.typicalDeposit ? `<div class="small sec inv-habit">${icon('recurring')}You add about ${fmt(inv.typicalDeposit)} a month</div>` : ''}
          <div class="alloc" role="img" aria-label="${esc(inv.positions.map((p) => `${p.ticker || p.name} ${Math.round((p.value / total) * 100)}%`).join(', '))}">
            ${inv.positions.map((p, i) => `<span style="width:${(p.value / total) * 100}%;background:${colorOf(i, p)}"></span>`).join('')}
          </div>
          <div class="alloc-key small sec">${inv.positions.map((p, i) => `<span><i style="background:${colorOf(i, p)}"></i>${esc(p.ticker || p.name)} ${Math.round((p.value / total) * 100)}%</span>`).join('')}</div>
        </section>

        <section class="card tint-teal">
          <div class="card-head"><h2>Value over time</h2>
            <div class="seg-mini" role="group" aria-label="Period">${[['1m', '1M'], ['3m', '3M'], ['all', 'All']].map(([k, l]) => `<button type="button" data-range="${k}" aria-pressed="${k === (state.invRange || 'all')}">${l}</button>`).join('')}</div></div>
          <div class="inv-chart inv-value" id="inv-value"><div class="card-foot small muted">Loading…</div></div>
          <div class="vchange small" id="inv-change"></div>
          <div class="as-legend small muted" style="padding:0 20px 16px"><span><i class="key-sq" style="background:#3a9c9c"></i>Worth</span><span><i class="avg-key"></i>Money put in</span></div>
        </section>

        <section class="card tint-accent">
          <div class="card-head"><h2>Money added each month</h2><span class="small muted">${fmt(inv.contributed)} in total</span></div>
          <div class="inv-chart" id="inv-chart"></div>
          <div class="as-legend small muted" style="padding:0 20px 16px"><span><i class="key-sq" style="background:var(--accent)"></i>Deposits</span><span><i class="key-sq" style="background:var(--pos)"></i>Dividends</span></div>
        </section>
      </div>

      <div class="stack">
        <section class="card tint-violet">
          <div class="card-head"><h2>Holdings</h2><span class="small muted">${inv.positions.length} position${inv.positions.length === 1 ? '' : 's'}</span></div>
          <div class="rows">${inv.positions.map((p, i) => `
            <div>${tickerTile(p, i)}
              <span class="grow ellipsis"><span class="title" style="display:block">${esc(p.cash ? 'Cash' : p.ticker || p.name)}</span>
                <span class="meta ellipsis" style="display:block">${p.cash ? esc(`${p.ticker ? `${p.ticker} · ` : ''}money market`) : `${p.quantity} shares · ${fmt(p.price)}${p.accounts > 1 ? ` · in ${p.accounts} accounts` : ''}`}</span></span>
              <span class="inv-val"><span class="amount">${fmt(p.value)}</span>
                ${p.gain != null ? `<span class="small ${p.gain >= 0 ? 'pos' : 'neg'}">${signed(p.gain)} · ${pct1(p.cost ? p.gain / p.cost : 0)}</span>` : `<span class="small muted">${Math.round((p.value / total) * 100)}%</span>`}</span>
            </div>`).join('')}</div>
          ${inv.positions.find((p) => p.priceAsOf) ? `<div class="card-foot small muted">Prices as of ${esc(shortDay(inv.positions.find((p) => p.priceAsOf).priceAsOf))}</div>` : ''}
        </section>

        <section class="card tint-gold">
          <div class="card-head"><h2>Activity</h2></div>
          <div class="rows">${inv.activity.slice(0, 15).map((t) => invRow(t)).join('')}</div>
        </section>
      </div>
    </div>`;

  const chartEl = document.getElementById('inv-chart');
  const draw = () => drawInvChart(chartEl, inv.months);
  draw();
  redrawOnResize(chartEl, draw);

  // value over time loads after the page (it may fetch prices the first time each day)
  const valueEl = document.getElementById('inv-value');
  api('/api/investments/history').then(({ points }) => {
    if (!valueEl.isConnected) return;
    const drawValue = (animate = false) => {
      const range = state.invRange || 'all';
      drawValueChart(valueEl, points, range, { animate });
      // how the value moved over the period: what you added vs what the market did
      const keep = range === '1m' ? 31 : range === '3m' ? 92 : points.length;
      const span = points.slice(-keep);
      const a = span[0]; const b = span[span.length - 1];
      if (!a || !b) return;
      const moved = b.value - a.value; const added = b.invested - a.invested; const market = moved - added;
      const label = range === '1m' ? 'Over the last month' : range === '3m' ? 'Over the last 3 months' : `Since ${shortDay(a.date)}`;
      document.getElementById('inv-change').innerHTML = `${esc(label)}: worth <b class="${moved >= 0 ? 'pos' : 'neg'}">${signed(moved)}</b>
        · you added <b>${fmt(added)}</b> · market <b class="${market >= 0 ? 'pos' : 'neg'}">${signed(market)}</b>`;
    };
    drawValue();
    redrawOnResize(valueEl, () => drawValue());
    document.querySelectorAll('[data-range]').forEach((btn) => (btn.onclick = () => {
      state.invRange = btn.dataset.range;
      document.querySelectorAll('[data-range]').forEach((x) => x.setAttribute('aria-pressed', String(x === btn)));
      drawValue(true);
    }));
  }).catch(() => { valueEl.innerHTML = '<div class="card-foot small muted">Couldn\'t load the history</div>'; });
}

/** Keeps a chart drawn at its container's real width: redraws whenever that width changes. */
function redrawOnResize(el, draw) {
  let lastW = el.clientWidth;
  let frame = 0;
  const ro = new ResizeObserver(() => {
    if (!el.isConnected) { ro.disconnect(); return; }
    if (el.clientWidth === lastW || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; lastW = el.clientWidth; draw(); });
  });
  ro.observe(el);
}

/** The part of the history a period shows, and the y scale for it (round-number gridlines). */
function valueView(points, range) {
  const n = points.length;
  const keep = range === '1m' ? 31 : range === '3m' ? 92 : n;
  const i0 = Math.max(0, n - keep);
  const vals = points.slice(i0).flatMap((p) => [p.value, p.invested]);
  if (range === 'all') {
    const max = niceMax(Math.max(...vals, 1) * 1.04);
    return { i0, lo: 0, max, grid: max / 4 };
  }
  // zoomed to the stretch so its movement shows
  const mn = Math.min(...vals); const mx = Math.max(...vals);
  const span = Math.max(mx - mn, mx * 0.02, 50);
  const raw = span / 4; const p10 = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(mx >= 1000 ? 100 : 1, [1, 2, 2.5, 5, 10].map((m) => m * p10).find((s) => s >= raw));
  const lo = Math.max(0, Math.floor((mn - span * 0.1) / step) * step);
  const max = Math.ceil((mx + span * 0.1) / step) * step;
  return { i0, lo, max, grid: step * Math.ceil((max - lo) / step / 5) };
}

/**
 * Investments: what it was worth each day (line and area) against what had been put in (dashed).
 * Switching the period animates the view: it slides and rescales to the new stretch.
 */
function drawValueChart(el, points, range = 'all', { animate = false } = {}) {
  if (points.length < 2) { el.innerHTML = '<div class="card-foot small muted">Not enough history yet</div>'; return; }
  const target = valueView(points, range);
  const from = animate && el.__view ? el.__view : target;
  cancelAnimationFrame(el.__anim || 0);
  if (from === target || reduceMotion()) { paintValueChart(el, points, target); return; }
  const t0 = performance.now(); const dur = 520;
  const lerp = (a, b, k) => a + (b - a) * k;
  const step = (now) => {
    const p = Math.min(1, Math.max(0, (now - t0) / dur)); // the first frame can be stamped just before the click
    const k = 1 - Math.pow(1 - p, 3); // ease out
    paintValueChart(el, points, {
      i0: lerp(from.i0, target.i0, k), lo: lerp(from.lo, target.lo, k), max: lerp(from.max, target.max, k), grid: target.grid,
    }, p < 1);
    if (p < 1) el.__anim = requestAnimationFrame(step);
    else paintValueChart(el, points, target);
  };
  el.__anim = requestAnimationFrame(step);
}

function paintValueChart(el, points, view, moving = false) {
  el.__view = view;
  const n = points.length;
  const W = Math.max(240, el.clientWidth - 40); const H = W < 480 ? 170 : 220;
  const pad = { t: 10, b: 24, r: 52 };
  const iw = W - pad.r; const ih = H - pad.t - pad.b;
  const { i0, lo, max } = view;
  const x = (i) => ((i - i0) / Math.max(1e-6, n - 1 - i0)) * iw;
  const y = (v) => pad.t + (1 - (v - lo) / (max - lo)) * ih;
  // only the points in view (plus one either side) are drawn; the rest is clipped
  const first = Math.max(0, Math.floor(i0) - 1);
  const shown = points.map((p, i) => [p, i]).slice(first);
  const path = (key) => shown.map(([p, i], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p[key]).toFixed(1)}`).join(' ');
  const stairs = shown.map(([p, i], k) => (k ? `H${x(i).toFixed(1)} V${y(p.invested).toFixed(1)}` : `M${x(i).toFixed(1)} ${y(p.invested).toFixed(1)}`)).join(' ');

  let g = '';
  const start = Math.ceil(lo / view.grid - 1e-6) * view.grid;
  for (let v = start; v <= max + 0.01; v += view.grid) {
    g += `<line x1="0" x2="${iw}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line)"/><text x="${W}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${shortMoney(v)}</text>`;
  }
  const label = (p) => new Date(`${p.date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const a = Math.round(i0);
  const ticks = [a, Math.round((a + n - 1) / 2), n - 1];
  g += ticks.map((i) => { const t = label(points[i]); const half = t.length * 3.3; return `<text x="${Math.min(iw - half, Math.max(half, x(i))).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(t)}</text>`; }).join('');
  const id = el.id || 'vc';
  g += `<clipPath id="${id}-clip"><rect x="0" y="0" width="${iw}" height="${H - pad.b}"/></clipPath><g clip-path="url(#${id}-clip)">`;
  g += `<path d="${path('value')} L${iw} ${y(lo)} L${x(shown[0][1])} ${y(lo)} Z" fill="#3a9c9c" fill-opacity="0.10"/>`;
  g += `<path d="${stairs}" fill="none" stroke="var(--ink-3)" stroke-width="1.5" stroke-dasharray="4 4"/>`;
  g += `<path d="${path('value')}" fill="none" stroke="#3a9c9c" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/></g>`;
  const lastP = points[n - 1];
  g += `<circle cx="${iw}" cy="${y(lastP.value).toFixed(1)}" r="4" fill="var(--card)" stroke="#3a9c9c" stroke-width="2.25"/>`;
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Value over time compared with money put in">${g}
      <g class="hover" opacity="0"><line class="guide" y1="${pad.t}" y2="${y(lo)}" stroke="var(--ink)" stroke-opacity="0.35"/><circle class="dv" r="4.5" fill="#3a9c9c" stroke="var(--card)" stroke-width="2"/></g></svg>
    <div class="chart-tip" hidden></div>`;
  if (moving) return; // no hover while the view is sliding

  const svg = el.querySelector('svg'); const hov = svg.querySelector('.hover'); const tip = el.querySelector('.chart-tip');
  const show = (clientX) => {
    const r = svg.getBoundingClientRect();
    const fx = ((clientX - r.left) / r.width) * W / iw;
    const i = Math.max(a, Math.min(n - 1, Math.round(i0 + fx * (n - 1 - i0))));
    const p = points[i]; const hx = x(i);
    hov.setAttribute('opacity', 1);
    hov.querySelector('.guide').setAttribute('x1', hx); hov.querySelector('.guide').setAttribute('x2', hx);
    hov.querySelector('.dv').setAttribute('cx', hx); hov.querySelector('.dv').setAttribute('cy', y(p.value));
    const gain = p.value - p.invested;
    tip.innerHTML = `<div class="tip-date">${esc(new Date(`${p.date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }))}</div>
      <div class="tip-row"><i style="background:#3a9c9c"></i><span>Worth</span><b>${fmt(p.value)}</b></div>
      <div class="tip-row"><i class="dash"></i><span>Put in</span><b>${fmt(p.invested)}</b></div>
      <div class="tip-row"><span>Gain</span><b class="${gain >= 0 ? 'pos' : 'neg'}">${signed(gain)}</b></div>`;
    tip.hidden = false;
    const left = (hx / W) * r.width;
    tip.style.left = `${Math.max(0, Math.min(r.width - tip.offsetWidth, left - tip.offsetWidth / 2))}px`;
  };
  svg.addEventListener('pointermove', (e) => show(e.clientX));
  svg.addEventListener('pointerdown', (e) => show(e.clientX));
  svg.addEventListener('pointerleave', () => { hov.setAttribute('opacity', 0); tip.hidden = true; });
  svg.style.touchAction = 'pan-y';
}

// One line of investment activity in plain words
function invRow(t) {
  const kinds = {
    deposit: ['Deposit', 'pos', `+${fmt(-t.amount)}`],
    withdrawal: ['Withdrawal', 'neg', `−${fmt(t.amount)}`],
    dividend: ['Dividend', 'pos', `+${fmt(-t.amount)}`],
    interest: ['Interest', 'pos', `+${fmt(-t.amount)}`],
    buy: ['Bought', '', fmt(t.amount)],
    sell: ['Sold', '', fmt(-t.amount)],
  };
  const [label, tone, amt] = kinds[t.subtype] || kinds[t.type] || [t.subtype || t.type, '', fmt(Math.abs(t.amount))];
  const what = t.type === 'buy' || t.type === 'sell'
    ? `${Math.abs(t.quantity)} ${t.ticker || 'shares'}${t.price ? ` at ${fmt(t.price)}` : ''}`
    : t.subtype === 'dividend' || t.subtype === 'interest' ? (t.ticker ? `from ${t.ticker}` : '')
      : t.amount > 0 ? 'out of your account' : 'into your account'; // Plaid: money into the account is negative
  return `<div><span class="inv-kind ${tone}">${esc(label)}</span>
    <span class="grow ellipsis">${esc(what)}<span class="meta" style="display:block">${esc(shortDay(t.date))}</span></span>
    <span class="amount ${tone === 'pos' ? 'in' : ''}">${amt}</span></div>`;
}

// Monthly deposits (and dividends on top), drawn at the card's real width
function drawInvChart(el, months) {
  if (!months.length) { el.innerHTML = '<div class="card-foot small muted">No deposits yet</div>'; return; }
  const W = Math.max(240, el.clientWidth - 40); const H = 164; const padB = 22; const padT = 22; const ih = H - padB - padT; // room above the tallest bar for its amount
  const max = Math.max(...months.map((m) => m.deposits + m.dividends), 1);
  const bw = W / months.length; const barW = Math.min(bw - Math.min(8, bw * 0.3), 44);
  let g = `<line x1="0" x2="${W}" y1="${padT + ih}" y2="${padT + ih}" stroke="var(--line)"/>`;
  months.forEach((m, i) => {
    const x = i * bw + (bw - barW) / 2;
    const hd = (m.deposits / max) * ih; const hv = Math.max(m.dividends > 0 ? 2 : 0, (m.dividends / max) * ih);
    if (hd) g += `<rect x="${x.toFixed(1)}" y="${(padT + ih - hd).toFixed(1)}" width="${barW.toFixed(1)}" height="${hd.toFixed(1)}" rx="3" fill="var(--accent)"><title>${esc(monthName(m.month))}: ${fmt(m.deposits)} deposited</title></rect>`;
    if (hv) g += `<rect x="${x.toFixed(1)}" y="${(padT + ih - hd - hv - 1).toFixed(1)}" width="${barW.toFixed(1)}" height="${hv.toFixed(1)}" rx="1.5" fill="var(--pos)"><title>${esc(monthName(m.month))}: ${fmt(m.dividends)} in dividends</title></rect>`;
    if (m.deposits) g += `<text class="v" x="${(x + barW / 2).toFixed(1)}" y="${(padT + ih - hd - hv - 6).toFixed(1)}" text-anchor="middle">${esc(fmtShort(m.deposits))}</text>`;
    g += `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(monthName(m.month, { month: 'short' }))}</text>`;
    // the whole column is the tap target, so a short bar is still easy to hit
    if (m.items?.length) g += `<rect class="bar-hit" data-i="${i}" x="${(i * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H}" fill="transparent"><title>${esc(monthName(m.month))}</title></rect>`;
  });
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Money added each month">${g}</svg>`;
  el.onclick = (e) => { const hit = e.target.closest('.bar-hit'); if (hit) openInvMonth(months[Number(hit.dataset.i)]); };
}

// Tap a month's bar: the deposits, withdrawals and dividends that make it up
function openInvMonth(m) {
  const kinds = { deposit: ['Deposit', 'pos'], withdrawal: ['Withdrawal', 'neg'], dividend: ['Dividend', 'pos'] };
  const items = [...m.items].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const sums = [m.deposits && `${fmt(m.deposits)} deposited`, m.withdrawals && `${fmt(m.withdrawals)} taken out`, m.dividends && `${fmt(m.dividends)} in dividends`].filter(Boolean).join(' · ');
  openSheet(`<div class="sheet-head"><div class="grow"><div class="title">${esc(monthName(m.month))}</div><div class="meta">${esc(sums)}</div></div></div>
    <div class="rows sheet-rows">${items.map((t) => {
      const [label, tone] = kinds[t.kind];
      return `<div><span class="inv-kind ${tone}">${label}</span>
        <span class="grow ellipsis">${esc(nice(t.name))}<span class="meta" style="display:block">${esc(shortDay(t.date))}${t.account ? ` · ${esc(t.account)}` : ''}</span></span>
        <span class="amount ${tone === 'pos' ? 'in' : ''}">${t.amount < 0 ? '−' : '+'}${fmt(Math.abs(t.amount))}</span></div>`;
    }).join('')}</div>`);
}

const hourLabel = (h) => { const n = Number(h ?? 22); return `${n % 12 || 12} ${n < 12 ? 'AM' : 'PM'}`; };

/**
 * Phone notifications on this device: turn on (asks permission, subscribes with the app's key and saves it),
 * test, turn off. iPhone only offers them to the app opened from the Home Screen (iOS 16.4+), not a Safari tab.
 */
async function pushSettings(box) {
  const b64ToBytes = (s) => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0)); };
  const show = (html) => { if (box.isConnected) box.innerHTML = html; };
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    const iphone = /iPhone|iPad/.test(navigator.userAgent);
    return show(`<span class="grow small sec">${iphone
      ? 'On iPhone, notifications work in the app on your Home Screen: in Safari tap Share, then Add to Home Screen, and open Budget from there.'
      : 'This browser can\'t show notifications from the app.'}</span>`);
  }
  const reg = await navigator.serviceWorker.ready;
  const draw = async () => {
    const sub = await reg.pushManager.getSubscription();
    if (Notification.permission === 'denied') {
      return show('<span class="grow small sec">Notifications are blocked for Budget. Turn them on in Settings → Notifications → Budget, then come back.</span>');
    }
    if (!sub) {
      show(`<span class="grow small">This device<span class="meta" style="display:block">Notifications are off here</span></span><button class="btn" id="push-on">Turn on</button>`);
      box.querySelector('#push-on').onclick = async () => {
        try {
          if ((await Notification.requestPermission()) !== 'granted') { toast('Notifications were not allowed'); return draw(); }
          const { publicKey } = await api('/api/push');
          const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
          await api('/api/push/devices', { method: 'POST', body: s.toJSON() });
          toast('Notifications are on'); draw();
        } catch (e) { toast(e.message); }
      };
      return;
    }
    // re-save it each visit: the browser can renew a subscription on its own
    api('/api/push/devices', { method: 'POST', body: sub.toJSON() }).catch(() => {});
    show(`<span class="grow small">This device<span class="meta" style="display:block">Notifications are on</span></span>
      <button class="btn quiet" id="push-test">Send test</button><button class="btn quiet" id="push-off">Turn off</button>`);
    box.querySelector('#push-test').onclick = async () => {
      try { await api('/api/push/test', { method: 'POST', body: { endpoint: sub.endpoint } }); toast('Sent. It should show up in a few seconds'); } catch (e) { toast(e.message); }
    };
    box.querySelector('#push-off').onclick = async () => {
      try {
        await api('/api/push/devices', { method: 'DELETE', body: { endpoint: sub.endpoint } });
        await sub.unsubscribe(); toast('Notifications are off on this device'); draw();
      } catch (e) { toast(e.message); }
    };
  };
  draw().catch((e) => show(`<span class="grow small neg">${esc(e.message)}</span>`));
}

async function renderSettings() {
  renderNav('settings');
  const [{ settings, email, plaidEnv }, rules, labels] = await Promise.all([api('/api/settings'), api('/api/rules'), api('/api/labels')]);
  const toggle = (key, label, sub) => `<label><span class="grow">${label}<span class="meta" style="display:block">${sub}</span></span>
    <span class="switch"><input type="checkbox" data-set="${key}" ${settings[key] === '1' ? 'checked' : ''}><span></span></span></label>`;

  $app.innerHTML = `${pageHead('Settings')}
    <section class="card"><div class="rows">
      <a class="row" href="/accounts">${icon('accounts', 'lead')}<span class="grow">Accounts<span class="meta" style="display:block">Cards, balances and bank connections</span></span>${icon('right')}</a>
      <a class="row" href="/household">${icon('overview', 'lead')}<span class="grow">Household<span class="meta" style="display:block">Connect separate personal accounts</span></span>${icon('right')}</a>
    </div></section>
    <div class="section-title">Phone notifications</div>
    <section class="card"><div class="rows">
      <div id="push-state"><span class="grow small sec">Checking this device…</span></div>
      ${toggle('pushNightly', 'Nightly check-in', `At ${esc(hourLabel(settings.nightlyHour))}: how many charges came in today and their total`)}
      ${toggle('pushLarge', 'Large charges', 'When one purchase is over the large charge amount below')}
      ${toggle('pushBudget', 'Budget alerts', 'At 80% of Living or Bills and when you go over')}
    </div></section>
    <div class="section-title">Email alerts</div>
    <section class="card"><div class="rows">
      ${toggle('budgetAlerts', 'Budget alerts', 'At 80% of a budget and when you go over')}
      ${toggle('largeTxAlerts', 'Large charges', 'When one purchase is over the amount below')}
      <div><span class="grow">Large charge amount</span><input class="money-input" id="threshold" inputmode="decimal" value="${esc(settings.largeTxThreshold)}" aria-label="Large charge amount"></div>
      ${toggle('weeklySummary', 'Weekly summary', 'Monday morning: last week, budgets, what\'s coming up')}
      ${toggle('dueAlerts', 'Card due dates', '3 days before a card payment is due, unless it\'s paid')}
      ${toggle('dailyDigest', 'Daily digest', 'Every morning: yesterday\'s spending')}
      <div><span class="grow small"><span style="display:block">Sends to <b style="font-weight:500">${esc(email.to || 'no address set')}</b></span>
        <span class="${email.configured ? 'sec' : 'neg'}">${email.configured ? 'Email is set up' : email.to ? 'Not sending yet: add the RESEND_API_KEY secret' : 'Not sending yet: add RESEND_API_KEY and ALERT_EMAIL'}</span></span>
        <button class="btn quiet" id="test-email">Send test</button></div>
    </div></section>
    <div style="margin-top:12px"><button class="btn secondary" id="weekly-now">Send this week's summary now</button></div>

    <div class="section-title">Trip and event labels</div>
    <section class="card"><div class="rows">${labels.map(labelRow).join('')}
      <button class="row" id="newlabel">${icon('plus', 'lead')}<span class="grow">New label</span><span class="meta">Tags spending in its dates</span></button>
    </div></section>

    ${sharedSettings(settings)}

    <div class="section-title">Category rules</div>
    <section class="card">${rules.length ? `<div class="rows">${rules.map((r) => `
      <div><span class="grow ellipsis">${esc(nice(r.pattern))}<span class="meta" style="display:block">${dot(r.category)} ${esc(r.category)}</span></span><button class="btn danger" data-rule="${r.id}">Remove</button></div>`).join('')}</div>`
      : '<div class="card-foot small muted" style="padding-top:16px">Rules appear here when you recategorize a purchase for a whole merchant</div>'}</section>

    <div class="section-title">Category colors</div>
    <section class="card"><div class="rows">${Object.keys(CAT_COLORS).map((c) => `
      <button class="row" data-cat-color="${esc(c)}">${dot(c)}<span class="grow">${esc(c)}</span><span class="meta">${customCatColors?.[c] ? 'Custom' : ''}</span>${icon('right')}</button>`).join('')}
    </div></section>

    <div class="section-title">This device</div>
    <section class="card"><div class="rows">
      <button class="row" id="sync">${icon('sync')}<span class="grow">Sync now</span><span class="meta">${esc(ago(state.lastSync))}</span></button>
      <button class="row neg" id="logout"><span class="grow">Sign out</span></button>
    </div></section>
    <p class="meta" style="text-align:center;margin-top:24px">Plaid ${esc(plaidEnv)}</p>`;

  $app.querySelectorAll('[data-set]').forEach((i) => (i.onchange = async () => {
    await api('/api/settings', { method: 'PUT', body: { [i.dataset.set]: i.checked ? '1' : '0' } }); toast('Saved');
  }));
  pushSettings(document.getElementById('push-state'));
  document.getElementById('newlabel').onclick = () => editLabel(null, () => renderSettings());
  bindSharedSettings();
  $app.querySelectorAll('[data-label]').forEach((b) => (b.onclick = () => editLabel(labels.find((l) => String(l.id) === b.dataset.label), () => renderSettings())));
  $app.querySelectorAll('[data-rule]').forEach((b) => (b.onclick = async () => { await api(`/api/rules/${b.dataset.rule}`, { method: 'DELETE' }); renderSettings(); }));
  $app.querySelectorAll('[data-cat-color]').forEach((b) => (b.onclick = () => {
    const c = b.dataset.catColor;
    openColorSheet({
      title: c, sub: 'Dots, chips and bars for this category', current: customCatColors?.[c] || null,
      preview: (color) => `<div class="tile cat" style="--c:${color || CAT_COLORS[c]}"><svg class="i" viewBox="0 0 24 24" aria-hidden="true">${CAT_ICONS[c] || CAT_ICONS.Other}</svg></div>`,
      onSave: async (color) => { await api('/api/category-colors', { method: 'PUT', body: { category: c, color } }); await loadCatColors(); renderSettings(); },
    });
  }));
  document.getElementById('threshold').onchange = async (e) => { await api('/api/settings', { method: 'PUT', body: { largeTxThreshold: e.target.value } }); toast('Saved'); };
  document.getElementById('test-email').onclick = async () => { try { await api('/api/test-email', { method: 'POST' }); toast('Test email sent'); } catch (e) { toast(e.message); } };
  document.getElementById('weekly-now').onclick = async () => { try { await api('/api/send-summary', { method: 'POST', body: { kind: 'weekly' } }); toast('Summary sent'); } catch (e) { toast(e.message); } };
  document.getElementById('sync').onclick = () => syncNow();
  document.getElementById('logout').onclick = async () => {
    await fetch('/auth/logout', { method: 'POST' }).catch(() => {}); // ends a Pocket ID session; a no-op otherwise
    try { sessionStorage.setItem('signed-out', '1'); } catch { /* no storage */ }
    partner = null; householdInfo = null; customCatColors = null;
    store.set('pw', null); route();
  };
}

function openHouseholdShare(t, done) {
  const info = householdInfo;
  const other = info.members.find((m) => m.email !== info.me)?.email;
  if (!other) return toast('Invite a household member first');
  const total = Math.round(t.amount * 100);
  const s = openSheet(`<div class="sheet-head"><div class="grow"><div class="title">Share with household</div><div class="meta">${esc(nice(t.merchant || t.name))} · ${esc(fmt(t.amount))}</div></div></div>
    <label><span class="sheet-label">Shared description</span><input id="household-description" maxlength="100" value="${esc(nice(t.merchant || t.name))}"></label>
    <label><span class="sheet-label">Your share, %</span><input id="household-pct" type="number" min="0" max="100" step="0.01" value="50"></label>
    <p class="meta">The description, date, category, total, and split will be visible to your household.</p>
    <div style="display:flex;gap:8px"><button class="btn secondary" id="household-cancel" style="flex:1">Cancel</button><button class="btn" id="household-save" style="flex:2">Share</button></div>`);
  s.querySelector('#household-cancel').onclick = closeSheet;
  s.querySelector('#household-save').onclick = async () => {
    const pct = Number(s.querySelector('#household-pct').value);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return toast('Enter a share between 0 and 100%');
    const mine = Math.round(total * pct / 100);
    try {
      await api('/api/household/expenses', { method: 'POST', body: { sourceTransactionId: t.id, description: s.querySelector('#household-description').value,
        shares: [{ email: info.me, amountCents: mine }, { email: other, amountCents: total - mine }] } });
      await loadHousehold(); closeSheet(); toast('Shared with household'); done();
    } catch (e) { toast(e.message); }
  };
}

// A household joins two separately authenticated personal budgets.
async function renderHousehold() {
  renderNav('settings');
  const data = await api('/api/household');
  householdInfo = data;
  const household = data.household;
  $app.innerHTML = `${pageHead('Household', { back: ['Settings', '/settings'] })}
    <section class="card card-pad">
      <p class="small sec">Each person signs in separately and connects their own banks. Personal transactions stay private.</p>
      ${household ? `<div class="title">${esc(household.name)}</div>
        <p class="small sec">${data.members.map((m) => esc(m.email)).join('<br>')}</p>
        ${data.pendingInvitations.map((i) => `<p class="meta">Invitation pending for ${esc(i.email)}</p>`).join('')}
        ${data.members.length < 2 ? `<label><span class="sheet-label">Invite by email</span><input id="household-email" type="email" autocomplete="email" placeholder="partner@example.com"></label><div class="meta" style="margin-top:4px">They can accept here after signing in. No email is sent.</div><button class="btn" id="household-invite" style="margin-top:12px">Invite</button>` : ''}`
        : `${data.invitations.map((i) => `<div class="payback-row"><span class="grow">${esc(i.invitedBy)} invited you to ${esc(i.householdName)}</span><button class="btn" data-accept="${esc(i.id)}">Join</button></div>`).join('')}
        <label><span class="sheet-label">Household name</span><input id="household-name" maxlength="80" placeholder="Our household"></label><button class="btn" id="household-create" style="margin-top:12px">Create household</button>`}
    </section>
    ${household && data.members.length === 2 ? `<section class="card card-pad" style="margin-top:16px"><div class="title">${esc(owesLine(data.members.find((m) => m.email !== data.me).email, data.balanceCents / 100))}</div>
      <p class="meta">Share a posted purchase from Activity. Record payments made outside the app here.</p>
      <button class="btn secondary" id="household-settle">Record a payment</button></section>
      <div class="section-title">Shared expenses</div><section class="card"><div class="rows">${data.expenses.length ? data.expenses.map((e) => `<div><span class="grow"><span class="title">${esc(e.description)}</span><span class="meta" style="display:block">${esc(shortDay(e.date))} · ${esc(e.payer)} paid ${esc(fmt(e.amountCents / 100))} · your share ${esc(fmt((e.shares.find((share) => share.email === data.me)?.amountCents || 0) / 100))}${e.active ? '' : ' · transaction changed or unavailable'}</span></span>${e.payer === data.me ? `<button class="btn danger" data-remove-expense="${esc(e.id)}">Remove</button>` : ''}</div>`).join('') : '<div class="card-foot">No shared expenses yet.</div>'}</div></section>
      <div class="section-title">Payments</div><section class="card"><div class="rows">${data.settlements.length ? data.settlements.map((e) => `<div><span class="grow">${esc(e.payer)} paid ${esc(e.recipient)} ${esc(fmt(e.amountCents / 100))}<span class="meta" style="display:block">${esc(shortDay(e.date))}</span></span>${e.payer === data.me ? `<button class="btn danger" data-remove-settlement="${esc(e.id)}">Remove</button>` : ''}</div>`).join('') : '<div class="card-foot">No payments recorded.</div>'}</div></section>` : ''}`;
  document.getElementById('household-create')?.addEventListener('click', async () => {
    try { await api('/api/household', { method: 'POST', body: { name: document.getElementById('household-name').value } }); toast('Household created'); await renderHousehold(); }
    catch (e) { toast(e.message); }
  });
  document.getElementById('household-invite')?.addEventListener('click', async () => {
    try { await api('/api/household/invitations', { method: 'POST', body: { email: document.getElementById('household-email').value } }); toast('Invitation created'); await renderHousehold(); }
    catch (e) { toast(e.message); }
  });
  $app.querySelectorAll('[data-accept]').forEach((button) => button.addEventListener('click', async () => {
    try { await api(`/api/household/invitations/${encodeURIComponent(button.dataset.accept)}/accept`, { method: 'POST' }); toast('Joined household'); await renderHousehold(); }
    catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('[data-remove-expense], [data-remove-settlement]').forEach((button) => button.addEventListener('click', async () => {
    if (!confirm('Remove this household record?')) return;
    const expense = button.dataset.removeExpense;
    try { await api(`/api/household/${expense ? 'expenses' : 'settlements'}/${encodeURIComponent(expense || button.dataset.removeSettlement)}`, { method: 'DELETE' }); toast('Removed'); await renderHousehold(); }
    catch (e) { toast(e.message); }
  }));
  document.getElementById('household-settle')?.addEventListener('click', () => {
    const other = data.members.find((m) => m.email !== data.me).email;
    const s = openSheet(`<div class="sheet-head"><div class="title">Record a payment to ${esc(other)}</div></div><p class="meta">Record a payment you already made outside the app.</p><label><span class="sheet-label">Amount</span><input id="settle-amount" inputmode="decimal" placeholder="0.00"></label><label><span class="sheet-label">Date</span><input id="settle-date" type="date" value="${todayStr()}"></label><button class="btn full" id="settle-save" style="margin-top:16px">Record payment</button>`);
    s.querySelector('#settle-save').onclick = async () => {
      const amountCents = Math.round(Number(s.querySelector('#settle-amount').value) * 100);
      try { await api('/api/household/settlements', { method: 'POST', body: { recipient: other, amountCents, date: s.querySelector('#settle-date').value } }); closeSheet(); toast('Payment recorded'); await renderHousehold(); }
      catch (e) { toast(e.message); }
    };
  });
}

// ================= router =================
async function route() {
  if (!store.get('pw')) {
    // Signed in through Pocket ID or Cloudflare Access? Then the server already knows it's you: no password
    let mode;
    try {
      const r = await fetch('/api/status', { headers: { Authorization: 'Bearer ' } });
      if (r.ok) store.set('pw', 'signed-in');
      else mode = (await r.json().catch(() => ({}))).login;
    } catch { /* not reachable: fall through to the password screen */ }
    if (!store.get('pw')) return renderLogin(mode);
  }
  closeSheet(true);
  closeHub();
  window.onresize = null;
  const path = location.pathname;
  const params = new URLSearchParams(location.search);
  try {
    if (!customCatColors) await loadCatColors().catch(() => { customCatColors = {}; });
    if (partner === null) await loadPartner().catch(() => { partner = false; });
    if (householdInfo === null) await loadHousehold();
    if (path === '/activity') await renderActivity(params);
    else if (path === '/budgets') await renderBudgets();
    else if (path === '/recurring') await renderRecurring();
    else if (path === '/accounts') await renderAccounts();
    else if (path === '/cards') await renderCards();
    else if (path === '/investments') await renderInvestments();
    else if (path === '/settings') await renderSettings();
    else if (path === '/household') await renderHousehold();
    else if (path === '/shared') await renderShared();
    else await renderOverview();
    window.scrollTo(0, 0);
    // page enter: restart the staggered fade and rise, then count figures up
    $app.classList.remove('enter');
    void $app.offsetWidth;
    $app.classList.add('enter');
    countUp();
  } catch (e) {
    if (e.message !== 'Wrong password') $app.innerHTML = `<section class="card card-pad neg">${esc(e.message)}</section>`;
  }
}

// Pages are plain paths (/accounts, /activity?cat=Dining). In-app links change the URL without
// reloading; Back and Forward re-render. Old #/ links (bookmarks, home-screen icons) are rewritten.
if (location.hash.startsWith('#/')) history.replaceState(null, '', location.hash.slice(1));
document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest?.('a[href]');
  if (!a || a.target || a.hasAttribute('download')) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || /^\/(api|auth)\//.test(url.pathname) || url.hash) return;
  e.preventDefault();
  if (url.pathname + url.search !== location.pathname + location.search) history.pushState(null, '', url.pathname + url.search);
  route();
});
window.addEventListener('popstate', route);
route().then(autoSync);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
