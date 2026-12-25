/* model.js — document state, undo/redo, persistence */
import { uid } from './core.js';

export const S = {
  pages: [],
  cur: 0,
  tool: 'select',
  style: { color: '#1f2937', width: 4, opacity: 1 },
  eraserMode: 'pixel',
  eraserSize: 26,
  shapeKind: 'line',
  fill: false,
  dash: false,
  fontSize: 26,
  sel: [],              // selected object ids
  editing: null,        // id of object being edited
  snap: true,           // smart guides on
  angleMode: 'deg',
  calcOpen: false,
  panel: null,          // open side panel key
  toolFamily: null,     // open flyout key
  fontReady: false,
};

/* ---------- tiny event bus ---------- */
const subs = new Map();
export function on(evt, fn) {
  if (!subs.has(evt)) subs.set(evt, new Set());
  subs.get(evt).add(fn);
  return () => subs.get(evt).delete(fn);
}
export function fire(evt, data) {
  (subs.get(evt) || []).forEach(fn => { try { fn(data); } catch (e) { console.error(e); } });
}

/* ---------- pages ---------- */
export function page() { return S.pages[S.cur] || { objects: [], cam: { x: 0, y: 0, z: 1 }, bg: 'grid' }; }
export function objects() { return page().objects; }

export function newPage(name) {
  return {
    id: uid(),
    name: name || '',
    bg: 'grid',
    objects: [],
    cam: { x: -900, y: -600, z: 1 },
  };
}
export function initDoc() {
  S.pages = [newPage()];
  S.cur = 0;
  S.sel = [];
}

export function addPage(copyCurrent = false) {
  const p = copyCurrent ? deepCopyPage(page()) : newPage();
  p.id = uid();
  p.name = '';
  p.cam = { ...page().cam };
  S.pages.splice(S.cur + 1, 0, p);
  S.cur += 1;
  S.sel = [];
  save(); fire('pages');
  return p;
}
export function duplicatePage() {
  const p = deepCopyPage(page());
  p.id = uid();
  p.name = (p.name || '') + ' (نسخة)';
  S.pages.splice(S.cur + 1, 0, p);
  S.cur += 1;
  S.sel = [];
  save(); fire('pages');
}
export function deletePage() {
  if (S.pages.length === 1) { S.pages = [newPage()]; S.cur = 0; }
  else {
    S.pages.splice(S.cur, 1);
    S.cur = Math.min(S.cur, S.pages.length - 1);
  }
  S.sel = [];
  save(); fire('pages');
}
export function goPage(i) {
  if (i < 0 || i >= S.pages.length) return;
  S.cur = i; S.sel = [];
  save(); fire('pages');
}
function deepCopyPage(p) {
  const c = JSON.parse(JSON.stringify({ ...p, objects: p.objects }));
  return c;
}

/* ---------- objects ---------- */
export function addObject(o) {
  o.id = o.id || uid();
  page().objects.push(o);
  save();
  return o;
}
export function byId(id) { return page().objects.find(o => o.id === id); }
export function selected() { return S.sel.map(byId).filter(Boolean); }
export function select(ids) {
  S.sel = ids.filter(Boolean);
  fire('sel');
}
export function selectAll() {
  S.sel = page().objects.filter(o => !o.hidden && !o.locked).map(o => o.id);
  fire('sel');
}
export function clearSel() { S.sel = []; fire('sel'); }
export function toggleSel(id) {
  if (S.sel.includes(id)) S.sel = S.sel.filter(x => x !== id);
  else S.sel = [...S.sel, id];
  fire('sel');
}

export function deleteSelected() {
  if (!S.sel.length) return false;
  pushUndo();
  const ids = new Set(S.sel);
  page().objects = page().objects.filter(o => !ids.has(o.id));
  S.sel = [];
  save(); fire('sel');
  return true;
}
export function duplicateSelected() {
  const sel = selected();
  if (!sel.length) return false;
  pushUndo();
  const ids = [];
  sel.forEach(o => {
    const c = JSON.parse(JSON.stringify(o));
    c.id = uid();
    if (c.x != null) c.x += 24;
    if (c.y != null) c.y += 24;
    if (c.pts) c.pts = c.pts.map(([x, y]) => [x + 24, y + 24]);
    if (c.x1 != null) { c.x1 += 24; c.x2 += 24; c.y1 += 24; c.y2 += 24; }
    if (c.v) { c.v = [c.v[0] + 24, c.v[1] + 24]; c.a = [c.a[0] + 24, c.a[1] + 24]; c.b = [c.b[0] + 24, c.b[1] + 24]; }
    page().objects.push(c);
    ids.push(c.id);
  });
  S.sel = ids;
  save(); fire('sel');
  return true;
}

/* ---------- layer ops ---------- */
export function reorder(dir) {
  const objs = page().objects;
  if (!S.sel.length) return;
  pushUndo();
  const selSet = new Set(S.sel);
  const moving = objs.filter(o => selSet.has(o.id));
  const rest = objs.filter(o => !selSet.has(o.id));
  if (dir === 'front') page().objects = [...rest, ...moving];
  else if (dir === 'back') page().objects = [...moving, ...rest];
  else {
    // step by one
    const step = dir === 'forward' ? 1 : -1;
    const idx = objs.map((o, i) => selSet.has(o.id) ? i : -1).filter(i => i >= 0);
    const order = step > 0 ? idx.slice().reverse() : idx;
    order.forEach(i => {
      const j = i + step;
      if (j < 0 || j >= objs.length) return;
      if (selSet.has(objs[j].id)) return;
      [objs[i], objs[j]] = [objs[j], objs[i]];
    });
  }
  save(); fire('sel');
}
export function toggleLock() {
  const sel = selected(); if (!sel.length) return;
  pushUndo();
  const lock = !sel.every(o => o.locked);
  sel.forEach(o => { o.locked = lock; });
  save(); fire('sel');
  return lock;
}
export function toggleHidden() {
  const sel = selected(); if (!sel.length) return;
  pushUndo();
  const hide = !sel.every(o => o.hidden);
  sel.forEach(o => { o.hidden = hide; });
  if (hide) S.sel = [];
  save(); fire('sel');
  return hide;
}
export function moveTo(x, y) {
  const sel = selected(); if (!sel.length) return;
  pushUndo();
  // move group so its top-left lands on x,y
  const b = groupBBox(sel);
  if (!b) return;
  const dx = x - b.x1, dy = y - b.y1;
  sel.forEach(o => translateObj(o, dx, dy));
  save(); fire('sel');
}
export function translateObj(o, dx, dy) {
  if (o.pts) o.pts = o.pts.map(([x, y]) => [x + dx, y + dy]);
  if (o.x != null) o.x += dx;
  if (o.y != null) o.y += dy;
  if (o.x1 != null) { o.x1 += dx; o.x2 += dx; o.y1 += dy; o.y2 += dy; }
  if (o.v) { o.v = [o.v[0] + dx, o.v[1] + dy]; o.a = [o.a[0] + dx, o.a[1] + dy]; o.b = [o.b[0] + dx, o.b[1] + dy]; }
}
export function groupBBox(list) {
  let r = null;
  for (const o of list) {
    const b = obbox(o);
    if (!b) continue;
    r = r ? {
      x1: Math.min(r.x1, b.x1), y1: Math.min(r.y1, b.y1),
      x2: Math.max(r.x2, b.x2), y2: Math.max(r.y2, b.y2),
    } : { ...b };
  }
  return r;
}

/** bounding box of one object in world coords (approx for text/latex via cached metrics) */
export function obbox(o) {
  if (o.hidden) return null;
  switch (o.t) {
    case 'stroke': {
      let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
      for (const [x, y] of o.pts) { if (x < x1) x1 = x; if (y < y1) y1 = y; if (x > x2) x2 = x; if (y > y2) y2 = y; }
      const pad = (o.w || 2) / 2 + 1;
      return { x1: x1 - pad, y1: y1 - pad, x2: x2 + pad, y2: y2 + pad };
    }
    case 'shape': {
      const x1 = Math.min(o.x1, o.x2), x2 = Math.max(o.x1, o.x2);
      const y1 = Math.min(o.y1, o.y2), y2 = Math.max(o.y1, o.y2);
      if (o.kind === 'tri') return { x1: o.x1, y1: Math.min(o.y1, o.y2), x2: Math.max(o.x1, o.x2), y2: Math.max(o.y1, o.y2) };
      return { x1, y1, x2, y2 };
    }
    case 'text': {
      const w = o._w || (o.text.length * (o.size || 26) * 0.52) || 40;
      const lines = (o.text || '').split('\n').length;
      const h = (o.size || 26) * 1.35 * lines;
      return { x1: o.x, y1: o.y, x2: o.x + Math.max(w, 20), y2: o.y + h };
    }
    case 'latex': {
      const w = o._w || 60, h = o._h || 30;
      return { x1: o.x, y1: o.y, x2: o.x + w, y2: o.y + h };
    }
    case 'graph':
      return { x1: o.x, y1: o.y, x2: o.x + o.w, y2: o.y + o.h };
    case 'instr': {
      if (o.kind === 'prot') return { x1: o.x - o.r, y1: o.y - o.r, x2: o.x + o.r, y2: o.y + o.r * 0.35 };
      if (o.kind === 'compass') {
        const r = o.r || 120;
        return { x1: o.x - r, y1: o.y - r - 40, x2: o.x + r + 40, y2: o.y + r };
      }
      return { x1: o.x, y1: o.y - 40, x2: o.x + (o.len || 500), y2: o.y + 40 };
    }
  }
  return null;
}

/* ---------- undo / redo ---------- */
const LIMIT = 60;
let undoStack = [];
let redoStack = [];

function snap() {
  return JSON.stringify({ pages: S.pages, cur: S.cur });
}
export function pushUndo() {
  undoStack.push(snap());
  if (undoStack.length > LIMIT) undoStack.shift();
  redoStack.length = 0;
  fire('undo');
}
export function undo() {
  if (!undoStack.length) return false;
  redoStack.push(snap());
  const prev = JSON.parse(undoStack.pop());
  S.pages = prev.pages; S.cur = Math.min(prev.cur, S.pages.length - 1);
  S.sel = []; S.editing = null;
  save(); fire('undo'); fire('pages'); fire('sel');
  return true;
}
export function redo() {
  if (!redoStack.length) return false;
  undoStack.push(snap());
  const next = JSON.parse(redoStack.pop());
  S.pages = next.pages; S.cur = Math.min(next.cur, S.pages.length - 1);
  S.sel = []; S.editing = null;
  save(); fire('undo'); fire('pages'); fire('sel');
  return true;
}
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;

/* ---------- persistence (IndexedDB) ---------- */
const DB_NAME = 'mathboard-pro';
const STORE = 'doc';
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
let saveTimer = null;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const d = await db();
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(JSON.stringify({ v: 1, pages: S.pages, cur: S.cur }), 'main');
      fire('saved');
    } catch (e) { console.warn('save failed', e); }
  }, 350);
}
export async function load() {
  try {
    const d = await db();
    const val = await new Promise((res, rej) => {
      const tx = d.transaction(STORE, 'readonly');
      const rq = tx.objectStore(STORE).get('main');
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
    if (!val) return false;
    const data = JSON.parse(val);
    if (!data.pages || !data.pages.length) return false;
    S.pages = data.pages;
    S.cur = Math.min(data.cur || 0, S.pages.length - 1);
    return true;
  } catch (e) { console.warn('load failed', e); return false; }
}
export function replaceDoc(pages, cur = 0) {
  S.pages = pages; S.cur = Math.min(cur, pages.length - 1); S.sel = [];
  save(); fire('pages'); fire('sel');
}
