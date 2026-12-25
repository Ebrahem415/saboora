/* export.js — PNG / PDF / JSON export + JSON import */
import { S, page, replaceDoc, obbox, fire } from './model.js';
import { cam, VW, VH, setCtx, drawBackground, drawObj, ensureLatex, draw } from './render.js';
import { t } from './i18n/ar.js';

function contentBBox(p) {
  let r = null;
  for (const o of p.objects) {
    const b = obbox(o);
    if (!b) continue;
    r = r ? {
      x1: Math.min(r.x1, b.x1), y1: Math.min(r.y1, b.y1),
      x2: Math.max(r.x2, b.x2), y2: Math.max(r.y2, b.y2),
    } : { ...b };
  }
  return r;
}

/** render one page, fitted to the viewport aspect, into an offscreen canvas */
export function capturePage(index, scale = 2) {
  const prevCur = S.cur;
  S.cur = index;
  const p = page();
  const prevCam = { ...p.cam };
  ensureLatex();
  const b = contentBBox(p) || { x1: -500, y1: -350, x2: 500, y2: 350 };
  const padX = Math.max(50, (b.x2 - b.x1) * 0.05);
  const padY = Math.max(50, (b.y2 - b.y1) * 0.05);
  const w = (b.x2 - b.x1) + padX * 2, h = (b.y2 - b.y1) + padY * 2;
  const z = Math.min(VW / w, VH / h);
  p.cam = { x: b.x1 - padX - (VW / z - w) / 2, y: b.y1 - padY - (VH / z - h) / 2, z };

  const off = document.createElement('canvas');
  off.width = Math.round(VW * scale);
  off.height = Math.round(VH * scale);
  const octx = off.getContext('2d');
  octx.setTransform(scale, 0, 0, scale, 0, 0);
  const dark = p.bg === 'chalk';
  octx.fillStyle = dark ? '#0f1a16' : '#ffffff';
  octx.fillRect(0, 0, VW, VH);

  const restore = setCtx(octx);
  try {
    drawBackground(dark);
    octx.save();
    octx.translate(-p.cam.x * p.cam.z, -p.cam.y * p.cam.z);
    octx.scale(p.cam.z, p.cam.z);
    for (const o of p.objects) if (!o.hidden) drawObj(o, dark);
    octx.restore();
  } finally { restore(); }

  const url = off.toDataURL('image/jpeg', 0.94);
  p.cam = prevCam;
  S.cur = prevCur;
  return url;
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
function dataUrlToBytes(url) {
  const b64 = url.split(',')[1];
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function exportPNG() {
  const url = capturePage(S.cur, 2);
  download(new Blob([dataUrlToBytes(url)], { type: 'image/jpeg' }), `mathboard-page-${S.cur + 1}.jpg`);
  fire('toast', t('toast.exported'));
}

export function exportPDF() {
  const pages = S.pages.map((_, i) => capturePage(i, 2));
  const pdf = buildPDF(pages, VW, VH);
  download(new Blob([pdf], { type: 'application/pdf' }), 'mathboard.pdf');
  fire('toast', t('toast.exported'));
}

export function exportJSON() {
  const data = JSON.stringify({ app: 'MathBoard Pro', v: 1, pages: S.pages, cur: S.cur }, null, 1);
  download(new Blob([data], { type: 'application/json' }), 'mathboard.json');
  fire('toast', t('toast.exported'));
}

export function importJSON(file) {
  const fr = new FileReader();
  fr.onload = () => {
    try {
      const d = JSON.parse(fr.result);
      if (!d.pages || !d.pages.length) throw new Error('bad');
      replaceDoc(d.pages, d.cur || 0);
      fire('toast', t('toast.imported'));
    } catch (e) { fire('toast', t('toast.importFail')); }
  };
  fr.readAsText(file);
}

/* ---------- minimal multi-page PDF (JPEG pages) ---------- */
export function buildPDF(jpegUrls, w, h) {
  const pw = 842, ph = 595; // A4 landscape points
  const enc = new TextEncoder();
  const chunks = [];
  let offset = 0;
  const push = s => { const b = typeof s === 'string' ? enc.encode(s) : s; chunks.push(b); offset += b.length; };
  const objOffsets = [];
  const images = jpegUrls.map(u => dataUrlToBytes(u));

  push('%PDF-1.4\n');
  const addObj = (head, stream) => {
    objOffsets.push(offset);
    push(head);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };
  const n = images.length;
  const kids = [];
  for (let i = 0; i < n; i++) kids.push(`${3 + i * 2} 0 R`);
  addObj('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\n');
  addObj(`2 0 obj\n<< /Type /Pages /Count ${n} /Kids [${kids.join(' ')}] >>\n`);
  for (let i = 0; i < n; i++) {
    const imgObj = 4 + i * 2;
    addObj(`${3 + i * 2} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] ` +
      `/Resources << /XObject << /Im${i} ${imgObj} 0 R >> >> /Contents ${imgObj + 1} 0 R >>\n`);
    addObj(`${imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.round(w)} /Height ${Math.round(h)} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${images[i].length} >>\n`, images[i]);
    const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im${i} Do Q`;
    addObj(`${imgObj + 1} 0 obj\n<< /Length ${content.length} >>\n`, enc.encode(content));
  }
  const xrefAt = offset;
  let xref = `xref\n0 ${objOffsets.length + 1}\n0000000000 65535 f \n`;
  objOffsets.forEach(o => { xref += String(o).padStart(10, '0') + ' 00000 n \n'; });
  push(xref);
  push(`trailer\n<< /Size ${objOffsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const total = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  let p = 0;
  chunks.forEach(c => { out.set(c, p); p += c.length; });
  return out;
}
