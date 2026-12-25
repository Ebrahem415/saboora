/* render.js — camera, canvas drawing, hit testing */
import { S, page, obbox, groupBBox } from './model.js';
import { clamp, hyp, DEG, CM, withAlpha, segPoint, distToSeg, TAU, fmt } from './core.js';

export const cv = document.getElementById('cv');
export let ctx = cv.getContext('2d');
export function setCtx(c){ const old = ctx; ctx = c; return () => { ctx = old; }; }
export let VW = 0, VH = 0, DPR = 1;

export function cam() { return page().cam; }
export function w2s(x, y) { const c = cam(); return [(x - c.x) * c.z, (y - c.y) * c.z]; }
export function s2w(sx, sy) { const c = cam(); return [sx / c.z + c.x, sy / c.z + c.y]; }
export function viewRect() {
  const c = cam();
  return { x1: c.x, y1: c.y, x2: c.x + VW / c.z, y2: c.y + VH / c.z };
}

export function resize() {
  const r = cv.getBoundingClientRect();
  DPR = Math.min(2.5, window.devicePixelRatio || 1);
  VW = Math.max(1, Math.round(r.width));
  VH = Math.max(1, Math.round(r.height));
  cv.width = Math.round(VW * DPR);
  cv.height = Math.round(VH * DPR);
  draw();
}

/* ---------- preview state (live stroke / shape / marquee) ---------- */
export const P = { stroke: null, shape: null, marquee: null, guides: [], dists: [], ghost: null };

/* ---------- latex raster cache ---------- */
const LATEX = new Map();
let KATEX_CSS = '';
export async function loadKatexCss() {
  if (KATEX_CSS) return KATEX_CSS;
  const inline = document.getElementById('katexCss');
  if (inline && inline.textContent) { KATEX_CSS = inline.textContent; return KATEX_CSS; }
  try { KATEX_CSS = await (await fetch('vendor/katex.css')).text(); } catch (e) { KATEX_CSS = ''; }
  return KATEX_CSS;
}
export function latexKey(tex, size, color) { return `${tex}|${size}|${color}`; }
export function latexImg(tex, size, color) { return LATEX.get(latexKey(tex, size, color)); }

export async function rasterizeLatex(tex, size = 26, color = '#141922') {
  const key = latexKey(tex, size, color);
  if (LATEX.has(key)) return LATEX.get(key);
  if (typeof katex === 'undefined') return null;
  let html;
  try {
    html = katex.renderToString(tex, { displayMode: false, throwOnError: false, errorColor: '#dc4038' });
  } catch (e) { return null; }
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-99999px;top:0;font-size:${size}px;color:${color};`;
  host.innerHTML = html;
  document.body.appendChild(host);
  const el = host.querySelector('.katex') || host;
  const r = el.getBoundingClientRect();
  host.remove();
  const w = Math.max(8, Math.ceil(r.width) + 6);
  const h = Math.max(8, Math.ceil(r.height) + 6);
  const scale = 2; // raster at 2x for crisp zoom
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}">` +
    `<foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" ` +
    `style="font-size:${size * scale}px;color:${color};transform:scale(1)">` +
    `<style>${KATEX_CSS || ''}</style>${html}</div></foreignObject></svg>`;
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; }).catch(() => null);
  if (!img.width) return null;
  const rec = { img, w, h };
  LATEX.set(key, rec);
  return rec;
}
/** ensure every latex object on the page has a raster; draws when ready */
export function ensureLatex() {
  let pending = false;
  page().objects.forEach(o => {
    if (o.t !== 'latex') return;
    const ink = latexInk(o, page().bg === 'chalk');
    const rec = latexImg(o.tex, o.size || 26, ink);
    if (rec) { o._w = rec.w; o._h = rec.h; }
    else {
      pending = true;
      rasterizeLatex(o.tex, o.size || 26, ink).then(rec2 => {
        if (rec2) { o._w = rec2.w; o._h = rec2.h; draw(); }
      });
    }
  });
  return pending;
}

/* ---------- main draw ---------- */
let raf = 0;
export function draw() {
  if (raf) return;
  raf = requestAnimationFrame(() => { raf = 0; paint(); });
}
export function paint() {
  const c = cam();
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, VW, VH);
  const dark = page().bg === 'chalk';
  ctx.fillStyle = dark ? '#0f1a16' : '#ffffff';
  ctx.fillRect(0, 0, VW, VH);
  drawBackground(dark);
  ensureLatex();

  ctx.save();
  ctx.translate(-c.x * c.z, -c.y * c.z);
  ctx.scale(c.z, c.z);
  const vr = viewRect();
  const many = page().objects.length > 500;
  for (const o of page().objects) {
    if (o.hidden) continue;
    if (many) {
      const b = obbox(o);
      if (b && (b.x2 < vr.x1 || b.x1 > vr.x2 || b.y2 < vr.y1 || b.y1 > vr.y2)) continue;
    }
    drawObj(o, dark);
  }
  if (P.stroke) drawStroke(P.stroke, dark);
  if (P.shape) drawShape(P.shape, dark);
  if (P.ghost) drawObj(P.ghost, dark, true);
  ctx.restore();

  drawOverlay(dark);
  document.dispatchEvent(new Event('mb:paint'));
}

/* ---------- background ---------- */
export function drawBackground(dark) {
  const bg = page().bg;
  const c = cam();
  const line = dark ? 'rgba(255,255,255,.10)' : 'rgba(30,40,60,.10)';
  const line2 = dark ? 'rgba(255,255,255,.18)' : 'rgba(30,40,60,.18)';
  const txt = dark ? 'rgba(200,230,215,.55)' : 'rgba(40,50,70,.45)';
  if (bg === 'blank' || bg === 'chalk') return;

  // adaptive spacing: base 40 world px, scaled so lines stay ~24-80 screen px
  let step = 40;
  while (step * c.z < 22) step *= 2;
  while (step * c.z > 110) step /= 2;

  const x0 = Math.floor(c.x / step) * step;
  const y0 = Math.floor(c.y / step) * step;
  const x1 = c.x + VW / c.z, y1 = c.y + VH / c.z;

  ctx.save();
  ctx.lineWidth = 1;
  if (bg === 'dotted') {
    ctx.fillStyle = line2;
    const s = Math.max(10, step / 2);
    for (let x = Math.floor(c.x / s) * s; x < x1; x += s) {
      for (let y = Math.floor(c.y / s) * s; y < y1; y += s) {
        const [sx, sy] = w2s(x, y);
        ctx.fillRect(sx, sy, 1.6, 1.6);
      }
    }
    ctx.restore(); return;
  }
  if (bg === 'lined') {
    ctx.strokeStyle = line;
    for (let y = y0; y < y1; y += step) {
      const [, sy] = w2s(0, y);
      ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(VW, sy); ctx.stroke();
    }
    ctx.restore(); return;
  }
  // grid (also used under axes)
  ctx.strokeStyle = line;
  for (let x = x0; x < x1; x += step) {
    const [sx] = w2s(x, 0);
    ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, VH); ctx.stroke();
  }
  for (let y = y0; y < y1; y += step) {
    const [, sy] = w2s(0, y);
    ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(VW, sy); ctx.stroke();
  }
  if (bg === 'axes') {
    // emphasised axes through world origin with labels
    const [ox, oy] = w2s(0, 0);
    ctx.strokeStyle = dark ? 'rgba(180,230,210,.7)' : 'rgba(40,50,70,.55)';
    ctx.lineWidth = 1.6;
    if (oy >= 0 && oy <= VH) { ctx.beginPath(); ctx.moveTo(0, oy); ctx.lineTo(VW, oy); ctx.stroke(); }
    if (ox >= 0 && ox <= VW) { ctx.beginPath(); ctx.moveTo(ox, 0); ctx.lineTo(ox, VH); ctx.stroke(); }
    ctx.fillStyle = txt;
    ctx.font = '600 11px Cairo, sans-serif';
    ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const labStep = step * (step * c.z < 70 ? 2 : 1);
    const unit = step || 1; // one grid square = 1 unit
    for (let x = Math.ceil(c.x / labStep) * labStep; x < x1; x += labStep) {
      if (Math.abs(x) < 1e-6) continue;
      const [sx] = w2s(x, 0);
      ctx.fillText(String(Math.round(x / unit)), sx, clamp(oy + 4, 2, VH - 16));
    }
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let y = Math.ceil(c.y / labStep) * labStep; y < y1; y += labStep) {
      if (Math.abs(y) < 1e-6) continue;
      const [, sy] = w2s(0, y);
      ctx.fillText(String(Math.round(-y / unit)), clamp(ox - 6, 24, VW - 2), sy);
    }
  }
  ctx.restore();
}

/* ---------- objects ---------- */
export function drawObj(o, dark, ghost) {
  ctx.save();
  if (ghost) ctx.globalAlpha = 0.55;
  if (o.rot) {
    const b = obbox(o);
    if (b) {
      const cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2;
      ctx.translate(cx, cy); ctx.rotate(o.rot); ctx.translate(-cx, -cy);
    }
  }
  const ink = o.color || '#1f2937';
  switch (o.t) {
    case 'stroke': drawStroke(o, dark); break;
    case 'shape': drawShape(o, dark); break;
    case 'text': drawText(o, dark); break;
    case 'latex': drawLatexObj(o, dark); break;
    case 'graph': drawGraph(o, dark); break;
    case 'instr': drawInstr(o, dark); break;
  }
  ctx.restore();
  if (o.locked) {
    const b = obbox(o);
    if (b) {
      const [x, y] = w2s(b.x2, b.y1);
      ctx.save();
      ctx.fillStyle = 'rgba(91,87,224,.85)';
      ctx.beginPath(); ctx.arc(x - 8, y + 8, 6, 0, 7); ctx.fill();
      ctx.restore();
    }
  }
}

function strokePath(pts) {
  ctx.beginPath();
  if (pts.length < 2) {
    if (pts.length === 1) { ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[0][0] + 0.1, pts[0][1]); }
    return;
  }
  ctx.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 2) { ctx.lineTo(pts[1][0], pts[1][1]); return; }
  // quadratic Bézier through midpoints (smooth handwriting)
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
}

function drawStroke(o, dark) {
  const ink = o.mode === 'hl' ? withAlpha(o.color, 0.32) : (dark && o.color === '#1f2937' ? '#e8eef6' : o.color);
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = ink;
  ctx.lineWidth = o.w || 3;
  if (o.mode === 'pencil') { ctx.globalAlpha = 0.82; ctx.lineWidth = Math.max(1, (o.w || 3) * 0.75); }
  if (o.mode === 'hl') { ctx.globalCompositeOperation = 'multiply'; }
  if (o.opacity != null && o.opacity < 1) ctx.globalAlpha = o.opacity;
  strokePath(o.pts);
  ctx.stroke();
  ctx.restore();
}

function drawShape(o, dark) {
  const ink = dark && o.color === '#1f2937' ? '#e8eef6' : o.color;
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = o.w || 3;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  if (o.dash) ctx.setLineDash([10, 8]);
  if (o.fill) { ctx.fillStyle = withAlpha(o.color, 0.14); }
  const { x1, y1, x2, y2 } = o;
  ctx.beginPath();
  if (o.kind === 'rect') {
    ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  } else if (o.kind === 'ellipse') {
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
    ctx.ellipse(cx, cy, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, 7);
  } else if (o.kind === 'tri') {
    const cx = (x1 + x2) / 2;
    ctx.moveTo(cx, y1); ctx.lineTo(x2, y2); ctx.lineTo(x1, y2); ctx.closePath();
  } else if (o.kind === 'arrow') {
    const a = Math.atan2(y2 - y1, x2 - x1);
    const L = hyp(x2 - x1, y2 - y1);
    const head = Math.min(22, Math.max(10, L * 0.22));
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.moveTo(x2 - head * Math.cos(a - 0.42), y2 - head * Math.sin(a - 0.42));
    ctx.lineTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(a + 0.42), y2 - head * Math.sin(a + 0.42));
  } else {
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  }
  if (o.fill && (o.kind === 'rect' || o.kind === 'ellipse' || o.kind === 'tri')) ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawText(o, dark) {
  const ink = dark && o.color === '#1f2937' ? '#e8eef6' : o.color;
  ctx.save();
  ctx.fillStyle = ink;
  ctx.font = `600 ${o.size || 26}px Cairo, system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  const isAr = /[\u0600-\u06FF]/.test(o.text || '');
  ctx.direction = isAr ? 'rtl' : 'ltr';
  ctx.textAlign = isAr ? 'right' : 'left';
  const lines = String(o.text || '').split('\n');
  const lh = (o.size || 26) * 1.35;
  let maxW = 0;
  lines.forEach((ln, i) => {
    const x = isAr ? o.x + (o._w || 0) : o.x;
    ctx.fillText(ln, x, o.y + i * lh);
    maxW = Math.max(maxW, ctx.measureText(ln).width);
  });
  o._w = Math.max(o._w || 0, maxW);
  o._h = lh * lines.length;
  if (S.editing === o.id) {
    ctx.strokeStyle = '#5b57e0'; ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(o.x - 4, o.y - 4, o._w + 8, o._h + 8);
  }
  ctx.restore();
}

const DARK_INK = ['#141922', '#1f2937', '#000000', '#111827'];
export function latexInk(o, dark) {
  const ink = o.color || '#141922';
  return (dark && DARK_INK.includes(String(ink).toLowerCase())) ? '#eef6f2' : ink;
}

function drawLatexObj(o, dark) {
  const ink = latexInk(o, dark);
  const rec = latexImg(o.tex, o.size || 26, ink);
  if (!rec) {
    const [x, y] = w2s(o.x, o.y);
    ctx.save();
    ctx.fillStyle = 'rgba(91,87,224,.6)';
    ctx.font = '13px Cairo, sans-serif'; ctx.direction = 'rtl'; ctx.textAlign = 'right';
    ctx.fillText('…', x, y);
    ctx.restore();
    return;
  }
  o._w = rec.w; o._h = rec.h;
  ctx.drawImage(rec.img, o.x, o.y, rec.w, rec.h);
  if (S.editing === o.id) {
    ctx.save();
    ctx.strokeStyle = '#5b57e0'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
    ctx.strokeRect(o.x - 4, o.y - 4, rec.w + 8, rec.h + 8);
    ctx.restore();
  }
}

function drawGraph(o, dark) {
  const ink = dark && o.color === '#1f2937' ? '#93e8c4' : (o.color || '#1f2937');
  ctx.save();
  ctx.beginPath(); ctx.rect(o.x, o.y, o.w, o.h); ctx.clip();
  ctx.fillStyle = dark ? 'rgba(255,255,255,.05)' : 'rgba(91,87,224,.035)';
  ctx.fillRect(o.x, o.y, o.w, o.h);
  // axes
  const X = v => o.x + (v - o.xmin) / (o.xmax - o.xmin) * o.w;
  const Y = v => o.y + o.h - (v - o.ymin) / (o.ymax - o.ymin) * o.h;
  ctx.strokeStyle = dark ? 'rgba(255,255,255,.22)' : 'rgba(30,40,60,.18)';
  ctx.lineWidth = 1;
  const stepX = niceStep((o.xmax - o.xmin) / 8), stepY = niceStep((o.ymax - o.ymin) / 6);
  for (let x = Math.ceil(o.xmin / stepX) * stepX; x <= o.xmax; x += stepX) {
    ctx.beginPath(); ctx.moveTo(X(x), o.y); ctx.lineTo(X(x), o.y + o.h); ctx.stroke();
  }
  for (let y = Math.ceil(o.ymin / stepY) * stepY; y <= o.ymax; y += stepY) {
    ctx.beginPath(); ctx.moveTo(o.x, Y(y)); ctx.lineTo(o.x + o.w, Y(y)); ctx.stroke();
  }
  ctx.strokeStyle = dark ? 'rgba(255,255,255,.5)' : 'rgba(30,40,60,.5)';
  ctx.lineWidth = 1.4;
  if (o.ymin <= 0 && o.ymax >= 0) { ctx.beginPath(); ctx.moveTo(o.x, Y(0)); ctx.lineTo(o.x + o.w, Y(0)); ctx.stroke(); }
  if (o.xmin <= 0 && o.xmax >= 0) { ctx.beginPath(); ctx.moveTo(X(0), o.y); ctx.lineTo(X(0), o.y + o.h); ctx.stroke(); }
  // labels
  ctx.fillStyle = dark ? 'rgba(200,230,215,.6)' : 'rgba(40,50,70,.55)';
  ctx.font = '600 10px Cairo, sans-serif'; ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let x = Math.ceil(o.xmin / stepX) * stepX; x <= o.xmax; x += stepX) {
    if (Math.abs(x) < 1e-9) continue;
    ctx.fillText(String(+x.toFixed(2)), X(x), clamp(Y(0) + 2, o.y + 1, o.y + o.h - 12));
  }
  // curve
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.4; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  let fn;
  try { fn = compileCached(o); } catch (e) { fn = null; }
  if (fn) {
    if (o.implicit) drawImplicit(o, fn, X, Y);
    else {
      ctx.beginPath();
      let started = false;
      const N = Math.min(900, Math.round(o.w));
      for (let i = 0; i <= N; i++) {
        const wx = o.xmin + (o.xmax - o.xmin) * i / N;
        const vars = { x: wx, ...(o.params || {}) };
        const wy = fn(vars);
        if (!isFinite(wy)) { started = false; continue; }
        const px = X(wx), py = Y(wy);
        if (py < o.y - 4000 || py > o.y + o.h + 4000) { started = false; continue; }
        if (!started) { ctx.moveTo(px, clamp(py, o.y - 3000, o.y + o.h + 3000)); started = true; }
        else ctx.lineTo(px, clamp(py, o.y - 3000, o.y + o.h + 3000));
      }
      ctx.stroke();
    }
  }
  // frame
  ctx.strokeStyle = dark ? 'rgba(255,255,255,.25)' : 'rgba(30,40,60,.22)';
  ctx.lineWidth = 1; ctx.setLineDash([]);
  ctx.strokeRect(o.x, o.y, o.w, o.h);
  // expression label
  ctx.fillStyle = dark ? 'rgba(220,240,230,.9)' : 'rgba(30,40,60,.75)';
  ctx.font = '600 12px ui-monospace, monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText(o.expr.slice(0, 46), o.x + 6, o.y + 4);
  ctx.restore();
}

function compileCached(o) {
  if (o._fn && o._src === o.expr + JSON.stringify(o.params)) return o._fn;
  const src = o.implicit ? o.expr : o.expr;
  const f = o.implicit ? compileEq(src) : compileExpr(src);
  o._fn = f; o._src = o.expr + JSON.stringify(o.params);
  return f;
}
import { compile as compileExpr, compileEquation as compileEq } from './core.js';

function drawImplicit(o, fn, X, Y) {
  const N = 90, M = 90;
  const vals = [];
  for (let j = 0; j <= M; j++) {
    const wy = o.ymax - (o.ymax - o.ymin) * j / M;
    const row = [];
    for (let i = 0; i <= N; i++) {
      const wx = o.xmin + (o.xmax - o.xmin) * i / N;
      let v = fn({ x: wx, y: wy, ...(o.params || {}) });
      if (!isFinite(v)) v = NaN;
      row.push(v);
    }
    vals.push(row);
  }
  // marching squares on the zero contour
  ctx.beginPath();
  for (let j = 0; j < M; j++) {
    for (let i = 0; i < N; i++) {
      const v00 = vals[j][i], v10 = vals[j][i + 1], v01 = vals[j + 1][i], v11 = vals[j + 1][i + 1];
      if ([v00, v10, v01, v11].some(v => !isFinite(v))) continue;
      const pts = [];
      const ip = (a, b, va, vb) => a + (0 - va) / (vb - va) * (b - a);
      const x0 = o.xmin + (o.xmax - o.xmin) * i / N, x1 = o.xmin + (o.xmax - o.xmin) * (i + 1) / N;
      const y0 = o.ymax - (o.ymax - o.ymin) * j / M, y1 = o.ymax - (o.ymax - o.ymin) * (j + 1) / M;
      if ((v00 < 0) !== (v10 < 0)) pts.push([ip(x0, x1, v00, v10), y0]);
      if ((v10 < 0) !== (v11 < 0)) pts.push([x1, ip(y0, y1, v10, v11)]);
      if ((v11 < 0) !== (v01 < 0)) pts.push([ip(x1, x0, v11, v01), y1]);
      if ((v01 < 0) !== (v00 < 0)) pts.push([x0, ip(y1, y0, v01, v00)]);
      if (pts.length >= 2) {
        ctx.moveTo(X(pts[0][0]), Y(pts[0][1]));
        ctx.lineTo(X(pts[1][0]), Y(pts[1][1]));
        if (pts.length === 4) { ctx.moveTo(X(pts[2][0]), Y(pts[2][1])); ctx.lineTo(X(pts[3][0]), Y(pts[3][1])); }
      }
    }
  }
  ctx.stroke();
}
function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.abs(raw) || 1)));
  const n = raw / p;
  const m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return m * p;
}

/* ---------- instruments ---------- */
function drawInstr(o, dark) {
  const ink = dark ? '#bfe9d6' : '#1d4ed8';
  const fill = dark ? 'rgba(120,220,180,.10)' : 'rgba(59,130,246,.07)';
  ctx.save();
  if (o.kind === 'prot' || o.kind === 'compass') ctx.translate(o.x, o.y);
  if (o.kind === 'prot') {
    ctx.rotate(o.angle || 0);
    const R = o.r;
    ctx.beginPath(); ctx.arc(0, 0, R, Math.PI, TAU); ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    ctx.strokeStyle = ink; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, R * 0.62, Math.PI, TAU); ctx.strokeStyle = withAlpha('#3b82f6', .35); ctx.stroke();
    // ticks
    for (let d = 0; d <= 180; d += 1) {
      const a = Math.PI + d * Math.PI / 180;
      const len = d % 10 === 0 ? 14 : d % 5 === 0 ? 9 : 5;
      const r0 = R, r1 = R - len;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.strokeStyle = withAlpha('#3b82f6', d % 10 === 0 ? .8 : .45);
      ctx.lineWidth = d % 10 === 0 ? 1.4 : 0.9;
      ctx.stroke();
    }
    // labels
    ctx.fillStyle = withAlpha('#1d4ed8', .85);
    ctx.font = `600 ${Math.max(10, R * 0.045)}px Cairo, sans-serif`;
    ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let d = 0; d <= 180; d += 10) {
      const a = Math.PI + d * Math.PI / 180;
      ctx.fillText(String(d), Math.cos(a) * (R - 26), Math.sin(a) * (R - 26));
    }
    // centre + rotate knob
    ctx.beginPath(); ctx.arc(0, 0, 5, 0, 7); ctx.fillStyle = ink; ctx.fill();
    ctx.beginPath(); ctx.arc(-R - 22, 0, 12, 0, 7); ctx.fillStyle = withAlpha('#5b57e0', .9); ctx.fill();
    ctx.restore();
    // live readout (screen space, upright)
    const read = nearestAngle(o);
    const txt = read == null ? '—' : fmtDeg(read);
    const [sx, sy] = w2s(o.x, o.y);
    ctx.save();
    ctx.font = '700 14px Cairo, sans-serif';
    ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(txt).width + 22;
    roundRect(sx - tw / 2, sy + 16, tw, 26, 8);
    ctx.fillStyle = dark ? '#0b1220' : '#fff'; ctx.fill();
    ctx.strokeStyle = withAlpha('#5b57e0', .8); ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = dark ? '#bae6fd' : '#3f3ad6';
    ctx.fillText(txt, sx, sy + 29);
    ctx.restore();
    return;
  }
  if (o.kind === 'compass') {
    const R = o.r || 140;
    const apexY = -Math.max(60, R * 0.55);
    ctx.strokeStyle = ink; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, apexY); ctx.lineTo(-R, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, apexY); ctx.lineTo(R, 0); ctx.stroke();
    // needle leg tip + pencil leg
    ctx.beginPath(); ctx.moveTo(-R, 0); ctx.lineTo(-R - 6, 10); ctx.moveTo(-R, 0); ctx.lineTo(-R + 6, 10);
    ctx.lineWidth = 1.6; ctx.stroke();
    ctx.beginPath(); ctx.arc(R, 0, 7, 0, 7); ctx.fillStyle = withAlpha('#5b57e0', .9); ctx.fill();
    ctx.beginPath(); ctx.arc(0, apexY, 7, 0, 7); ctx.fillStyle = withAlpha('#5b57e0', .9); ctx.fill();
    // radius label
    ctx.save();
    ctx.font = '700 13px Cairo, sans-serif'; ctx.fillStyle = ink;
    ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`${fmt(R / CM, 1)} cm`, 0, apexY * 0.42);
    ctx.restore();
    return;
  }
  // ruler / set square (drawn along +x from o.x,o.y, rotated)
  ctx.translate(o.x, o.y); ctx.rotate(o.angle || 0);
  const L = o.len || 520, H = o.kind === 'setsquare' ? L * 0.55 : 56;
  ctx.beginPath();
  if (o.kind === 'setsquare') { ctx.moveTo(0, 0); ctx.lineTo(L, 0); ctx.lineTo(0, -H); ctx.closePath(); }
  else ctx.rect(0, -H / 2, L, H);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = ink; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = withAlpha('#1d4ed8', .85);
  ctx.font = '600 11px Cairo, sans-serif';
  ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const cm = L / CM;
  for (let i = 0; i <= Math.floor(cm); i++) {
    const x = i * CM;
    const big = i % 5 === 0;
    ctx.beginPath();
    ctx.moveTo(x, o.kind === 'setsquare' ? 0 : -H / 2);
    ctx.lineTo(x, (o.kind === 'setsquare' ? 0 : -H / 2) + (big ? 14 : 8));
    ctx.strokeStyle = withAlpha('#1d4ed8', big ? .8 : .45);
    ctx.lineWidth = big ? 1.3 : 0.9; ctx.stroke();
    if (big && i) ctx.fillText(String(i), x, o.kind === 'setsquare' ? 16 : -H / 2 + 24);
  }
  // rotate handle
  ctx.beginPath(); ctx.arc(L, o.kind === 'setsquare' ? 0 : 0, 11, 0, 7);
  ctx.fillStyle = withAlpha('#5b57e0', .9); ctx.fill();
  ctx.restore();
}

function fmtDeg(v) { return `${v.toFixed(v < 10 ? 1 : 0)}°`; }
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/** angle of the nearest drawn line/angle object around a protractor */
export function nearestAngle(ins) {
  const objs = page().objects.filter(o => o.t === 'shape' && (o.kind === 'line' || o.kind === 'arrow'));
  let best = null, bd = 1e9;
  for (const o of objs) {
    const d = Math.min(hyp(o.x1 - ins.x, o.y1 - ins.y), hyp(o.x2 - ins.x, o.y2 - ins.y));
    if (d < bd) { bd = d; best = o; }
  }
  if (!best || bd > (ins.r || 400) * 0.9) return null;
  const a = Math.atan2(best.y2 - best.y1, best.x2 - best.x1);
  let deg = Math.abs(a * DEG) % 180;
  if (deg > 90) deg = 180 - deg;
  return deg;
}

/* ---------- overlay: selection, guides, handles ---------- */
export function handlesFor(b) {
  const [x1, y1] = w2s(b.x1, b.y1), [x2, y2] = w2s(b.x2, b.y2);
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  return {
    nw: [x1, y1], n: [mx, y1], ne: [x2, y1],
    w: [x1, my], e: [x2, my],
    sw: [x1, y2], s: [mx, y2], se: [x2, y2],
    rot: [mx, y1 - 34],
  };
}

function drawOverlay(dark) {
  const sel = S.sel.map(id => page().objects.find(o => o.id === id)).filter(o => o && !o.hidden);
  if (sel.length) {
    const b = groupBBox(sel);
    if (b) {
      const h = handlesFor(b);
      ctx.save();
      ctx.strokeStyle = '#5b57e0'; ctx.lineWidth = 1.4; ctx.setLineDash([5, 4]);
      ctx.strokeRect(h.nw[0], h.nw[1], h.ne[0] - h.nw[0], h.sw[1] - h.nw[1]);
      ctx.setLineDash([]);
      // rotate handle stem
      ctx.beginPath(); ctx.moveTo(h.n[0], h.n[1]); ctx.lineTo(h.rot[0], h.rot[1]); ctx.stroke();
      ctx.beginPath(); ctx.arc(h.rot[0], h.rot[1], 6, 0, 7); ctx.fillStyle = '#5b57e0'; ctx.fill();
      // corner + edge handles
      ctx.fillStyle = '#fff';
      for (const k of ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se']) {
        const [x, y] = h[k];
        ctx.beginPath(); ctx.rect(x - 4.5, y - 4.5, 9, 9);
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
  }
  // smart guides
  if (P.guides.length) {
    ctx.save();
    ctx.strokeStyle = '#ff3d8b'; ctx.lineWidth = 1;
    ctx.setLineDash([6, 5]);
    P.guides.forEach(g => {
      const [x1, y1] = w2s(g.x1, g.y1), [x2, y2] = w2s(g.x2, g.y2);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    });
    ctx.restore();
  }
  if (P.dists.length) {
    ctx.save();
    ctx.font = '700 12px Cairo, sans-serif';
    ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    P.dists.forEach(d => {
      const [x, y] = w2s(d.x, d.y);
      const label = d.text;
      const w = ctx.measureText(label).width + 14;
      roundRect(x - w / 2, y - 11, w, 22, 7);
      ctx.fillStyle = '#ff3d8b'; ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(label, x, y + 1);
    });
    ctx.restore();
  }
  if (P.marquee) {
    const m = P.marquee;
    const [x1, y1] = w2s(m.x1, m.y1), [x2, y2] = w2s(m.x2, m.y2);
    ctx.save();
    ctx.fillStyle = 'rgba(91,87,224,.10)';
    ctx.strokeStyle = '#5b57e0'; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
    ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    ctx.restore();
  }
  if (S.tool === 'eraser' && P.cursor) {
    const [x, y] = w2s(P.cursor[0], P.cursor[1]);
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, S.eraserSize / 2, 0, 7);
    ctx.strokeStyle = 'rgba(220,64,56,.8)'; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.restore();
  }
}

/* ---------- hit testing ---------- */
export function hitTest(wx, wy, tol = 8) {
  const objs = page().objects;
  // pass 1: precise hits (strokes, borders, text) so a big shape never swallows clicks
  for (let i = objs.length - 1; i >= 0; i--) {
    const o = objs[i];
    if (o.hidden || o.locked) continue;
    if (hitObj(o, wx, wy, tol, false)) return o;
  }
  // pass 2: hollow shape interiors
  for (let i = objs.length - 1; i >= 0; i--) {
    const o = objs[i];
    if (o.hidden || o.locked) continue;
    if (hitObj(o, wx, wy, tol, true)) return o;
  }
  return null;
}
export function hitObj(o, wx, wy, tol = 8, interior = true) {
  const t = tol / cam().z;
  if (o.t === 'stroke') {
    const w = (o.w || 3) / 2 + t;
    for (let i = 0; i < o.pts.length - 1; i++) {
      if (distToSeg(wx, wy, o.pts[i][0], o.pts[i][1], o.pts[i + 1][0], o.pts[i + 1][1]) <= w) return true;
    }
    if (o.pts.length === 1) return hyp(wx - o.pts[0][0], wy - o.pts[0][1]) <= w + 2;
    return false;
  }
  if (o.t === 'shape') {
    if (o.kind === 'rect' || o.kind === 'ellipse') {
      const b = obbox(o);
      const inside = wx >= b.x1 - t && wx <= b.x2 + t && wy >= b.y1 - t && wy <= b.y2 + t;
      if (!inside) return false;
      // hollow shapes: hit near border only
      const nearX = Math.abs(wx - b.x1) < t + 4 || Math.abs(wx - b.x2) < t + 4;
      const nearY = Math.abs(wy - b.y1) < t + 4 || Math.abs(wy - b.y2) < t + 4;
      if (o.kind === 'ellipse' && !o.fill) {
        // ring test for ellipses
        const cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2;
        const rx = Math.max(1, (b.x2 - b.x1) / 2), ry = Math.max(1, (b.y2 - b.y1) / 2);
        const v = Math.pow((wx - cx) / rx, 2) + Math.pow((wy - cy) / ry, 2);
        return v <= 1;
      }
      return (nearX || nearY) || (interior && wx > b.x1 && wx < b.x2 && wy > b.y1 && wy < b.y2);
    }
    if (o.kind === 'tri') {
      const cx = (o.x1 + o.x2) / 2;
      const d1 = distToSeg(wx, wy, cx, o.y1, o.x2, o.y2);
      const d2 = distToSeg(wx, wy, o.x2, o.y2, o.x1, o.y2);
      const d3 = distToSeg(wx, wy, o.x1, o.y2, cx, o.y1);
      return Math.min(d1, d2, d3) < t + 4;
    }
    return distToSeg(wx, wy, o.x1, o.y1, o.x2, o.y2) < t + (o.w || 3) / 2;
  }
  const b = obbox(o);
  if (!b) return false;
  return wx >= b.x1 - t && wx <= b.x2 + t && wy >= b.y1 - t && wy <= b.y2 + t;
}
export function hitRect(r) {
  const out = [];
  for (const o of page().objects) {
    if (o.hidden || o.locked) continue;
    const b = obbox(o);
    if (!b) continue;
    if (!(b.x2 < r.x1 || b.x1 > r.x2 || b.y2 < r.y1 || b.y1 > r.y2)) out.push(o);
  }
  return out;
}
