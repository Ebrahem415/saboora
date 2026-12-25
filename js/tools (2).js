/* tools.js — pointer interaction: drawing, erasing, selecting, transforming, instruments */
import { S, page, pushUndo, addObject, save, fire, byId, select, toggleSel, clearSel, obbox, groupBBox, translateObj } from './model.js';
import { cv, cam, w2s, s2w, VW, VH, draw, hitTest, hitObj, hitRect, handlesFor, P } from './render.js';
import { uid, hyp, clamp, rotPt, CM, withAlpha, distToSeg, DEG, RAD } from './core.js';

let MODE = null;
const pointers = new Map();
let spaceDown = false;
let lastPt = null;

export function setSpace(v) { spaceDown = v; }
export function mode() { return MODE; }

/* ---------- helpers ---------- */
function evPt(e) {
  const r = cv.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}
function world(e) { const [x, y] = evPt(e); return s2w(x, y); }

function snapshotSel() {
  return S.sel.map(id => {
    const o = byId(id);
    return o ? { id, data: JSON.parse(JSON.stringify(o)) } : null;
  }).filter(Boolean);
}

/** generic point transform for any object type */
export function xformObj(o, fn, opts = {}) {
  const { scaleText = true } = opts;
  if (o.pts) o.pts = o.pts.map(p => fn(p[0], p[1]));
  if (o.x1 != null) { const a = fn(o.x1, o.y1), b = fn(o.x2, o.y2); o.x1 = a[0]; o.y1 = a[1]; o.x2 = b[0]; o.y2 = b[1]; }
  if (o.v) { const v = fn(o.v[0], o.v[1]), a = fn(o.a[0], o.a[1]), b = fn(o.b[0], o.b[1]); o.v = v; o.a = a; o.b = b; }
  if (o.x != null && o.y != null) { const p = fn(o.x, o.y); o.x = p[0]; o.y = p[1]; }
}

/* ---------- smart guides ---------- */
function snapMove(bbox, dx, dy) {
  if (!S.snap) return { dx, dy, guides: [], dists: [] };
  const tol = 7 / cam().z;
  const others = page().objects.filter(o => !S.sel.includes(o.id) && !o.hidden).map(obbox).filter(Boolean);
  const targetsX = [0], targetsY = [0];
  others.forEach(b => { targetsX.push(b.x1, (b.x1 + b.x2) / 2, b.x2); targetsY.push(b.y1, (b.y1 + b.y2) / 2, b.y2); });
  const mineX = [bbox.x1 + dx, (bbox.x1 + bbox.x2) / 2 + dx, bbox.x2 + dx];
  const mineY = [bbox.y1 + dy, (bbox.y1 + bbox.y2) / 2 + dy, bbox.y2 + dy];
  let bestX = null, bestY = null;
  for (const m of mineX) for (const t of targetsX) {
    const d = Math.abs(m - t);
    if (d < tol && (!bestX || d < bestX.d)) bestX = { d, delta: t - m, at: t };
  }
  for (const m of mineY) for (const t of targetsY) {
    const d = Math.abs(m - t);
    if (d < tol && (!bestY || d < bestY.d)) bestY = { d, delta: t - m, at: t };
  }
  if (bestX) dx += bestX.delta;
  if (bestY) dy += bestY.delta;
  const guides = [];
  if (bestX) guides.push({ x1: bestX.at, y1: bbox.y1 + dy - 60, x2: bestX.at, y2: bbox.y2 + dy + 60 });
  if (bestY) guides.push({ x1: bbox.x1 + dx - 60, y1: bestY.at, x2: bbox.x2 + dx + 60, y2: bestY.at });
  // distance readouts to the closest neighbour edges
  const dists = [];
  let nearestL = null, nearestR = null, nearestT = null, nearestB = null;
  others.forEach(b => {
    const dl = bbox.x1 + dx - b.x2, dr = b.x1 - (bbox.x2 + dx);
    const dt = bbox.y1 + dy - b.y2, db = b.y1 - (bbox.y2 + dy);
    if (dl >= 0 && (!nearestL || dl < nearestL.d)) nearestL = { d: dl, b };
    if (dr >= 0 && (!nearestR || dr < nearestR.d)) nearestR = { d: dr, b };
    if (dt >= 0 && (!nearestT || dt < nearestT.d)) nearestT = { d: dt, b };
    if (db >= 0 && (!nearestB || db < nearestB.d)) nearestB = { d: db, b };
  });
  const cy = (bbox.y1 + bbox.y2) / 2 + dy;
  const cx = (bbox.x1 + bbox.x2) / 2 + dx;
  if (nearestR && nearestR.d < 400) dists.push({ x: bbox.x2 + dx + nearestR.d / 2, y: cy, text: `${(nearestR.d / CM).toFixed(1)} سم` });
  if (nearestL && nearestL.d < 400) dists.push({ x: bbox.x1 + dx - nearestL.d / 2, y: cy, text: `${(nearestL.d / CM).toFixed(1)} سم` });
  if (nearestT && nearestT.d < 400) dists.push({ x: cx, y: bbox.y1 + dy - nearestT.d / 2, text: `${(nearestT.d / CM).toFixed(1)} سم` });
  if (nearestB && nearestB.d < 400) dists.push({ x: cx, y: bbox.y2 + dy + nearestB.d / 2, text: `${(nearestB.d / CM).toFixed(1)} سم` });
  return { dx, dy, guides, dists };
}

/* ---------- erasing ---------- */
function pixelErase(wx, wy, r) {
  const objs = page().objects;
  const out = [];
  let changed = false;
  for (const o of objs) {
    if (o.t !== 'stroke' || o.hidden || o.locked) { out.push(o); continue; }
    const segs = []; let cur = [];
    for (const p of o.pts) {
      if (hyp(p[0] - wx, p[1] - wy) <= r) { if (cur.length > 1) segs.push(cur); cur = []; changed = true; }
      else cur.push(p);
    }
    if (cur.length) segs.push(cur);
    if (!changed) { out.push(o); continue; }
    if (segs.length === 1 && segs[0].length === o.pts.length) { out.push(o); continue; }
    segs.forEach(s => { if (s.length > 1) out.push({ ...o, id: uid(), pts: s }); });
  }
  if (changed) { page().objects = out; S.sel = S.sel.filter(id => page().objects.some(o => o.id === id)); }
  return changed;
}

/* ---------- instrument creation ---------- */
function makeInstr(kind, wx, wy) {
  const base = { t: 'instr', kind, id: uid(), x: wx, y: wy, angle: 0, color: '#1d4ed8' };
  if (kind === 'prot') base.r = Math.min(400, Math.max(180, VH / cam().z * 0.34));
  else if (kind === 'compass') base.r = 140;
  else base.len = Math.min(720, Math.max(320, VW / cam().z * 0.42));
  return base;
}

/* ---------- main pointer handlers ---------- */
export function bind() {
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp);
  cv.addEventListener('pointercancel', onUp);
  cv.addEventListener('dblclick', onDblClick);
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', onWheel, { passive: false });
}

function onWheel(e) {
  e.preventDefault();
  const [sx, sy] = evPt(e);
  const before = s2w(sx, sy);
  const c = cam();
  const factor = Math.exp(-e.deltaY * 0.0016);
  c.z = clamp(c.z * factor, 0.25, 4);
  const after = s2w(sx, sy);
  c.x += before[0] - after[0];
  c.y += before[1] - after[1];
  fire('zoom');
  draw();
}

function onDown(e) {
  if (e.button === 1 || spaceDown || (e.button === 0 && S.tool === 'pan')) {
    cv.setPointerCapture(e.pointerId);
    MODE = { kind: 'pan', sx: e.clientX, sy: e.clientY, cx: cam().x, cy: cam().y };
    document.getElementById('stage').classList.add('panning');
    return;
  }
  if (e.button !== 0) return;
  cv.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, evPt(e));
  if (pointers.size === 2) { startPinch(); return; }

  const [wx, wy] = world(e);
  lastPt = [wx, wy];
  const tool = S.tool;

  // long-press (touch) opens the context menu for the object under the finger
  const [lsx, lsy] = evPt(e);
  clearTimeout(onDown._lp);
  onDown._lp = setTimeout(() => {
    if (!MODE || (MODE.kind === 'draw' && P.stroke && P.stroke.pts.length < 3)) {
      if (MODE && MODE.kind === 'draw') { P.stroke = null; MODE = null; draw(); }
      const o = hitTest(wx, wy, 14);
      if (o) select([o.id]);
      fire('longpress', { x: lsx, y: lsy });
    }
  }, 560);

  /* ---- instruments (their own tool) ---- */
  if (['ruler', 'prot', 'compass', 'setsquare'].includes(tool)) {
    const existing = [...page().objects].reverse().find(o => o.t === 'instr' && o.kind === tool && hitInstr(o, wx, wy));
    if (existing) {
      select([existing.id]);
      const hit = instrHandle(existing, wx, wy);
      pushUndo();
      MODE = { kind: 'instr', sub: hit || 'move', obj: existing, start: [wx, wy], orig: JSON.parse(JSON.stringify(existing)) };
      return;
    }
    pushUndo();
    const o = addObject(makeInstr(tool, wx, wy));
    select([o.id]);
    MODE = { kind: 'instr', sub: 'move', obj: o, start: [wx, wy], orig: JSON.parse(JSON.stringify(o)) };
    save(); draw();
    return;
  }

  /* ---- eraser ---- */
  if (tool === 'eraser') {
    if (S.eraserMode === 'object') {
      const o = hitTest(wx, wy, S.eraserSize / 2);
      if (o) { pushUndo(); page().objects = page().objects.filter(x => x.id !== o.id); save(); draw(); }
      MODE = { kind: 'eraseObj' };
      return;
    }
    pushUndo();
    pixelErase(wx, wy, S.eraserSize / 2);
    MODE = { kind: 'erase', r: S.eraserSize / 2 };
    save(); draw();
    return;
  }

  /* ---- pen family ---- */
  if (tool === 'pen' || tool === 'pencil' || tool === 'highlighter') {
    P.stroke = {
      t: 'stroke', id: uid(), mode: tool === 'highlighter' ? 'hl' : tool === 'pencil' ? 'pencil' : 'pen',
      color: S.style.color, w: S.style.width, opacity: S.style.opacity, pts: [[wx, wy]],
    };
    MODE = { kind: 'draw' };
    draw();
    return;
  }

  /* ---- shapes ---- */
  if (tool === 'shape') {
    P.shape = {
      t: 'shape', id: uid(), kind: S.shapeKind, x1: wx, y1: wy, x2: wx, y2: wy,
      color: S.style.color, w: S.style.width, fill: S.fill, dash: S.dash,
    };
    MODE = { kind: 'shape' };
    draw();
    return;
  }

  /* ---- text ---- */
  if (tool === 'text') {
    pushUndo();
    const o = addObject({
      t: 'text', id: uid(), x: wx, y: wy, text: '', size: S.fontSize, color: S.style.color, _w: 0,
    });
    select([o.id]);
    fire('editText', o.id);
    MODE = null;
    return;
  }

  /* ---- select ---- */
  const sel = S.sel.map(byId).filter(o => o && !o.hidden);
  if (sel.length) {
    const b = groupBBox(sel);
    if (b) {
      const h = handlesFor(b);
      const [sx, sy] = evPt(e);
      const near = (p) => hyp(p[0] - sx, p[1] - sy) < 12;
      if (near(h.rot)) {
        document.getElementById('stage').classList.add('dragging');
        MODE = { kind: 'rotate', pendingUndo: true, center: [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2], start: Math.atan2(wy - (b.y1 + b.y2) / 2, wx - (b.x1 + b.x2) / 2), orig: snapshotSel() };
        return;
      }
      for (const k of ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se']) {
        if (near(h[k])) {
          document.getElementById('stage').classList.add('dragging');
          MODE = { kind: 'scale', pendingUndo: true, handle: k, bbox: b, orig: snapshotSel() };
          return;
        }
      }
    }
  }
  const hit = hitTest(wx, wy, 8);
  if (hit) {
    if (e.shiftKey) toggleSel(hit.id);
    else if (!S.sel.includes(hit.id)) select([hit.id]);
    if (S.sel.length) {
      const b = groupBBox(S.sel.map(byId).filter(Boolean));
      MODE = { kind: 'move', start: [wx, wy], orig: snapshotSel(), bbox: b, pendingUndo: true };
      document.getElementById('stage').classList.add('dragging');
      draw();
    }
    return;
  }
  // empty space → marquee
  if (!e.shiftKey) clearSel();
  MODE = { kind: 'marquee', start: [wx, wy] };
  P.marquee = { x1: wx, y1: wy, x2: wx, y2: wy };
  draw();
}

function onMove(e) {
  const [sx, sy] = evPt(e);
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [sx, sy]);
  if (MODE && MODE.kind === 'pinch' && pointers.size >= 2) { doPinch(); return; }
  const [wx, wy] = s2w(sx, sy);
  if (S.tool === 'eraser') { P.cursor = [wx, wy]; if (!MODE) draw(); }
  if (!MODE) { lastPt = [wx, wy]; return; }
  if (MODE.pendingUndo) { pushUndo(); MODE.pendingUndo = false; }

  switch (MODE.kind) {
    case 'pan': {
      const c = cam();
      c.x = MODE.cx - (e.clientX - MODE.sx) / c.z;
      c.y = MODE.cy - (e.clientY - MODE.sy) / c.z;
      draw();
      return;
    }
    case 'draw': {
      if (!P.stroke) return;
      const last = P.stroke.pts[P.stroke.pts.length - 1];
      if (hyp(wx - last[0], wy - last[1]) * cam().z < 1.2) return;
      P.stroke.pts.push([wx, wy]);
      draw();
      return;
    }
    case 'shape': {
      if (!P.shape) return;
      P.shape.x2 = wx; P.shape.y2 = wy;
      if (e.shiftKey && P.shape.kind !== 'tri') {
        // square / circle
        const d = Math.max(Math.abs(wx - P.shape.x1), Math.abs(wy - P.shape.y1));
        P.shape.x2 = P.shape.x1 + Math.sign(wx - P.shape.x1 || 1) * d;
        P.shape.y2 = P.shape.y1 + Math.sign(wy - P.shape.y1 || 1) * d;
      }
      draw();
      return;
    }
    case 'erase': {
      if (pixelErase(wx, wy, MODE.r)) { save(); draw(); }
      return;
    }
    case 'eraseObj': {
      const o = hitTest(wx, wy, S.eraserSize / 2);
      if (o) { page().objects = page().objects.filter(x => x.id !== o.id); save(); draw(); }
      return;
    }
    case 'marquee': {
      P.marquee = { x1: Math.min(MODE.start[0], wx), y1: Math.min(MODE.start[1], wy), x2: Math.max(MODE.start[0], wx), y2: Math.max(MODE.start[1], wy) };
      draw();
      return;
    }
    case 'move': {
      let dx = wx - MODE.start[0], dy = wy - MODE.start[1];
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const bb = MODE.bbox;
      const snap = e.altKey ? { dx, dy, guides: [], dists: [] } : snapMove(bb, dx, dy);
      dx = snap.dx; dy = snap.dy;
      P.guides = snap.guides; P.dists = snap.dists;
      // apply from original snapshot
      MODE.orig.forEach(({ id, data }) => {
        const o = byId(id); if (!o) return;
        const copy = JSON.parse(JSON.stringify(data));
        translateObj(copy, dx, dy);
        Object.assign(o, copy);
      });
      draw();
      return;
    }
    case 'scale': {
      const b = MODE.bbox;
      const h = MODE.handle;
      const w0 = b.x2 - b.x1, h0 = b.y2 - b.y1;
      let sx = 1, sy = 1, ax = b.x1, ay = b.y1;
      if (h.includes('e')) { sx = (wx - b.x1) / (w0 || 1); ax = b.x1; }
      if (h.includes('w')) { sx = (b.x2 - wx) / (w0 || 1); ax = b.x2; }
      if (h.includes('s')) { sy = (wy - b.y1) / (h0 || 1); ay = b.y1; }
      if (h.includes('n')) { sy = (b.y2 - wy) / (h0 || 1); ay = b.y2; }
      if (e.shiftKey) { const m = Math.max(Math.abs(sx), Math.abs(sy)); sx = Math.sign(sx || 1) * m; sy = Math.sign(sy || 1) * m; }
      sx = clamp(sx, 0.05, 20); sy = clamp(sy, 0.05, 20);
      MODE.orig.forEach(({ id, data }) => {
        const o = byId(id); if (!o) return;
        const copy = JSON.parse(JSON.stringify(data));
        xformObj(copy, (x, y) => [ax + (x - ax) * sx, ay + (y - ay) * sy]);
        if (copy.size) copy.size = Math.max(6, (data.size || 26) * Math.max(0.3, (Math.abs(sx) + Math.abs(sy)) / 2));
        if (copy.t === 'instr' && data.r) copy.r = Math.max(40, data.r * Math.abs((sx + sy) / 2));
        if (copy.t === 'instr' && data.len) copy.len = Math.max(120, data.len * Math.abs(sx));
        Object.assign(o, copy);
      });
      draw();
      return;
    }
    case 'rotate': {
      const a = Math.atan2(wy - MODE.center[1], wx - MODE.center[0]) - MODE.start;
      MODE.orig.forEach(({ id, data }) => {
        const o = byId(id); if (!o) return;
        const copy = JSON.parse(JSON.stringify(data));
        xformObj(copy, (x, y) => rotPt(x, y, MODE.center[0], MODE.center[1], a));
        copy.rot = (data.rot || 0) + a;
        Object.assign(o, copy);
      });
      draw();
      return;
    }
    case 'instr': {
      const o = MODE.obj;
      if (!o) return;
      if (MODE.sub === 'move') {
        const dx = wx - MODE.start[0], dy = wy - MODE.start[1];
        o.x = MODE.orig.x + dx; o.y = MODE.orig.y + dy;
        MODE.start = [wx, wy]; MODE.orig.x = o.x; MODE.orig.y = o.y;
      } else if (MODE.sub === 'rotate') {
        o.angle = Math.atan2(wy - o.y, wx - o.x) + (o.kind === 'prot' ? Math.PI : 0);
      } else if (MODE.sub === 'leg') {
        o.r = Math.max(40, hyp(wx - o.x, wy - o.y));
      }
      save(); draw();
      return;
    }
  }
}

function onUp(e) {
  clearTimeout(onDown._lp);
  if (pointers.has(e.pointerId)) pointers.delete(e.pointerId);
  document.getElementById('stage').classList.remove('panning');
  document.getElementById('stage').classList.remove('dragging');
  if (!MODE) return;
  const kind = MODE.kind;
  if (kind === 'draw' && P.stroke) {
    if (P.stroke.pts.length > 0) {
      pushUndo();
      addObject(P.stroke);
      save();
    }
    P.stroke = null;
  } else if (kind === 'shape' && P.shape) {
    const w = Math.abs(P.shape.x2 - P.shape.x1), h = Math.abs(P.shape.y2 - P.shape.y1);
    if (w > 3 || h > 3) { pushUndo(); addObject(P.shape); select([P.shape.id]); }
    P.shape = null;
  } else if (kind === 'marquee' && P.marquee) {
    const r = P.marquee;
    P.marquee = null;
    if (Math.abs(r.x2 - r.x1) > 3 && Math.abs(r.y2 - r.y1) > 3) {
      const found = hitRect(r).map(o => o.id);
      S.sel = e.shiftKey ? [...new Set([...S.sel, ...found])] : found;
      fire('sel');
    }
  }
  MODE = null;
  P.guides = []; P.dists = [];
  draw();
  fire('mode');
}

function onDblClick(e) {
  const [wx, wy] = world(e);
  const o = hitTest(wx, wy, 8);
  if (!o) return;
  if (o.t === 'text') fire('editText', o.id);
  else if (o.t === 'latex') fire('editLatex', o.id);
}

/* ---------- pinch ---------- */
function startPinch() {
  const pts = [...pointers.values()];
  const d = hyp(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
  const mid = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
  MODE = { kind: 'pinch', d0: d, z0: cam().z, world0: s2w(mid[0], mid[1]), mid0: mid };
}
function doPinch() {
  const pts = [...pointers.values()];
  const d = hyp(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
  const mid = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
  const c = cam();
  c.z = clamp(MODE.z0 * (d / (MODE.d0 || 1)), 0.25, 4);
  const after = s2w(mid[0], mid[1]);
  c.x += MODE.world0[0] - after[0];
  c.y += MODE.world0[1] - after[1];
  fire('zoom');
  draw();
}

/* ---------- instrument hit helpers ---------- */
export function instrHandle(o, wx, wy) {
  const tol = 18 / cam().z;
  if (o.kind === 'prot') {
    const knob = rotPt(o.x - o.r - 22, o.y, o.x, o.y, o.angle || 0);
    if (hyp(knob[0] - wx, knob[1] - wy) < tol) return 'rotate';
    return 'move';
  }
  if (o.kind === 'compass') {
    const pencil = rotPt(o.x + o.r, o.y, o.x, o.y, o.angle || 0);
    if (hyp(pencil[0] - wx, pencil[1] - wy) < tol * 1.3) return 'leg';
    return 'move';
  }
  const end = rotPt(o.x + (o.len || 500), o.y, o.x, o.y, o.angle || 0);
  if (hyp(end[0] - wx, end[1] - wy) < tol) return 'rotate';
  return 'move';
}
export function hitInstr(o, wx, wy) {
  if (o.kind === 'prot') {
    const d = hyp(wx - o.x, wy - o.y);
    return d < o.r + 20 && wy < o.y + o.r * 0.3;
  }
  if (o.kind === 'compass') {
    const d = hyp(wx - o.x, wy - o.y);
    return d < o.r + 40;
  }
  const [lx, ly] = rotPt(wx, wy, o.x, o.y, -(o.angle || 0));
  return lx > o.x - 10 && lx < o.x + (o.len || 500) + 10 && Math.abs(ly - o.y) < 45;
}
