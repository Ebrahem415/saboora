/* ui.js — toolbars, panels, menus, pages, a11y, shortcuts */
import { S, page, on, fire, save, pushUndo, select, clearSel, selected, byId, deleteSelected, duplicateSelected, reorder, toggleLock, toggleHidden, moveTo, addPage, duplicatePage, deletePage, goPage, selectAll, obbox, groupBBox, translateObj, canUndo, canRedo } from './model.js';
import { cv, cam, w2s, s2w, VW, VH, draw, handlesFor } from './render.js';
import { addObject } from './model.js';
import { rotPt } from './core.js';
import { t } from './i18n/ar.js';
import { $, $$, clamp, hyp, uid, CM } from './core.js';
import { buildLatexPanel, toggleCalc } from './math.js';
import { exportPNG, exportPDF, exportJSON, importJSON } from './export.js';
import { setSpace } from './tools.js';

/* ---------------- i18n ---------------- */
export function applyI18n(root = document) {
  $$('[data-i18n]', root).forEach(el => { el.textContent = t(el.dataset.i18n); });
  $$('[data-i18n-title]', root).forEach(el => { el.title = t(el.dataset.i18nTitle); el.setAttribute('aria-label', t(el.dataset.i18nTitle)); });
}

/* ---------------- toast ---------------- */
export function toast(msg, ms = 1800) {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; setTimeout(() => el.remove(), 260); }, ms);
}

/* ---------------- a11y announce ---------------- */
export function announce(msg) {
  const live = $('#live');
  live.textContent = '';
  setTimeout(() => { live.textContent = msg; }, 40);
}

/* ---------------- tools ---------------- */
const TOOLS = [
  { k: 'select', icon: 'i-cursor', key: 'v', label: 'tool.select' },
  { k: 'pen', icon: 'i-pen', key: 'p', panel: 'pen', label: 'tool.pen' },
  { k: 'eraser', icon: 'i-eraser', key: 'e', panel: 'eraser', label: 'tool.eraser' },
  { k: 'text', icon: 'i-text', key: 't', label: 'tool.text' },
  { k: 'shape', icon: 'i-shapes', key: 's', panel: 'shape', label: 'tool.shape' },
  { k: 'latex', icon: 'i-sigma', key: 'l', panel: 'latex', label: 'tool.latex' },
  { k: 'instruments', icon: 'i-ruler', key: 'i', flyout: 'instr', label: 'tool.instruments' },
  { k: 'axes', icon: 'i-axes', action: 'axes', label: 'tool.axes' },
  { k: 'pan', icon: 'i-hand', key: 'h', label: 'tool.pan' },
];
const SUB = {
  pen: [
    { k: 'pen', icon: 'i-pen', label: 'tool.pen' },
    { k: 'pencil', icon: 'i-pencil', label: 'tool.pencil' },
    { k: 'highlighter', icon: 'i-hl', label: 'tool.highlighter' },
  ],
  instr: [
    { k: 'ruler', icon: 'i-ruler', label: 'tool.ruler' },
    { k: 'prot', icon: 'i-prot', label: 'tool.protractor' },
    { k: 'compass', icon: 'i-compass', label: 'tool.compass' },
    { k: 'setsquare', icon: 'i-square', label: 'tool.setsquare' },
  ],
};
let currentSub = { pen: 'pen' };

export function buildToolbar() {
  const bar = $('#toolbar');
  bar.innerHTML = '';
  TOOLS.forEach((tool, i) => {
    const b = document.createElement('button');
    b.className = 'toolbtn';
    b.dataset.tool = tool.k;
    b.title = t('tool.' + tool.k);
    b.setAttribute('aria-label', t('tool.' + tool.k));
    b.innerHTML = `<svg class="ic"><use href="#${tool.icon}"/></svg>` +
      (tool.label ? `<span class="tlbl">${t(tool.label)}</span>` : '') +
      (tool.flyout ? `<span class="caret"></span>` : '') +
      (tool.k === 'pen' ? `<span class="dot" id="penDot"></span>` : '');
    b.onclick = () => activateTool(tool, b);
    bar.appendChild(b);
    if (tool.k === 'shape') {
      const sep = document.createElement('div');
      sep.className = 'rail-sep';
      bar.appendChild(sep);
    }
  });
  // dock control (SMART-style floating toolbar that can sit on any edge)
  const foot = document.createElement('div');
  foot.className = 'rail-foot';
  foot.innerHTML = `<span class="grip" title="${t('dock.move')}"><svg class="ic"><use href="#i-move"/></svg></span>` +
    DOCKS.map(d => `<button class="dockbtn" data-dock="${d}" title="${t('dock.' + d)}"><svg class="ic"><use href="#i-dock-${d}"/></svg></button>`).join('');
  bar.appendChild(foot);
  foot.querySelectorAll('.dockbtn').forEach(b => { b.onclick = (e) => { e.stopPropagation(); applyDock(b.dataset.dock); }; });
  updateRail();
}

function activateTool(tool, btnEl) {
  if (tool.action === 'axes') {
    pushUndo();
    page().bg = page().bg === 'axes' ? 'grid' : 'axes';
    save(); draw(); fire('pages');
    toast(page().bg === 'axes' ? 'محاور إحداثيات اتفعّلت' : 'محاور إحداثيات اتشالت');
    updateRail();
    return;
  }
  if (tool.flyout) { openFlyout(tool.flyout, btnEl); return; }
  if (tool.panel === 'pen') {
    S.tool = currentSub.pen || 'pen';
  } else {
    S.tool = tool.k;
  }
  if (tool.panel) openPanel(tool.panel);
  else closePanel();
  updateRail();
  draw();
  hint();
}

export function setTool(k) {
  S.tool = k;
  updateRail();
  draw();
  hint();
}

export function updateRail() {
  const active = S.tool === 'pen' || S.tool === 'pencil' || S.tool === 'highlighter' ? 'pen'
    : ['ruler', 'prot', 'compass', 'setsquare'].includes(S.tool) ? 'instruments' : S.tool;
  $$('#toolbar .toolbtn').forEach(b => {
    const on = b.dataset.tool === active || (b.dataset.tool === 'axes' && page().bg === 'axes');
    b.classList.toggle('on', on);
  });
  const dot = $('#penDot');
  if (dot) dot.style.background = S.style.color;
  document.getElementById('stage').dataset.tool = S.tool;
}

/* ---------------- flyout ---------------- */
let flyoutEl = null;
function openFlyout(kind, btnEl) {
  closeFlyout();
  const list = SUB[kind];
  const btn = btnEl || $('#toolbar .toolbtn.on') || $('#toolbar');
  const r = btn.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'flyout';
  el.style.top = clamp(r.top, 8, window.innerHeight - 220) + 'px';
  el.style.right = (window.innerWidth - r.left + 8) + 'px';
  el.innerHTML = `<div class="row">` + list.map(s =>
    `<button class="flybtn" data-k="${s.k}"><svg class="ic" style="width:18px;height:18px"><use href="#${s.icon}"/></svg>${t(s.label)}</button>`
  ).join('') + `</div>`;
  el.querySelectorAll('.flybtn').forEach(b => {
    b.onclick = () => {
      const k = b.dataset.k;
      if (kind === 'pen') { currentSub.pen = k; S.tool = k; openPanel('pen'); }
      else { S.tool = k; openPanel('instruments'); }
      closeFlyout(); updateRail(); draw(); hint();
    };
  });
  document.getElementById('stage').appendChild(el);
  flyoutEl = el;
  setTimeout(() => document.addEventListener('pointerdown', closeFlyoutOnOutside, true), 0);
}
function closeFlyoutOnOutside(e) {
  if (flyoutEl && !flyoutEl.contains(e.target) && !e.target.closest('#toolbar')) closeFlyout();
}
function closeFlyout() {
  if (flyoutEl) { flyoutEl.remove(); flyoutEl = null; }
  document.removeEventListener('pointerdown', closeFlyoutOnOutside, true);
}

/* ---------------- side panel ---------------- */
const PANEL_TITLE = {
  pen: 'panel.pen', eraser: 'panel.eraser', shape: 'panel.shape', latex: 'panel.latex',
  instruments: 'panel.instruments', pages: 'panel.pages', bg: 'panel.bg',
};
export function openPanel(key, arg) {
  const panel = $('#panel');
  S.panel = key;
  panel.hidden = false;
  panel.innerHTML = `<div class="panel-head"><span>${t(PANEL_TITLE[key] || 'app.name')}</span>
    <button class="ibtn" id="panelClose" aria-label="${t('act.close')}"><svg class="ic"><use href="#i-close"/></svg></button></div>
    <div class="panel-body" id="panelBody"></div>`;
  $('#panelClose').onclick = () => closePanel();
  const body = $('#panelBody');
  if (key === 'pen') buildPenPanel(body);
  else if (key === 'eraser') buildEraserPanel(body);
  else if (key === 'shape') buildShapePanel(body);
  else if (key === 'latex') buildLatexPanel(body, arg);
  else if (key === 'instruments') buildInstrumentsPanel(body);
  else if (key === 'pages') buildPagesPanel(body);
  else if (key === 'bg') buildBgPanel(body);
  return panel;
}
export function closePanel() {
  const panel = $('#panel');
  panel.hidden = true;
  panel.innerHTML = '';
  S.panel = null;
}

const COLORS = ['#1f2937', '#dc2626', '#2563eb', '#16a34a', '#f59e0b', '#7c3aed', '#0891b2', '#db2777', '#ffffff'];

function buildPenPanel(body) {
  const widths = [[2, 'pen.thin'], [5, 'pen.mid'], [10, 'pen.thick'], [18, 'pen.xthick']];
  body.innerHTML = `
    <div class="fld">
      <span class="lbl">${t('panel.pen')}</span>
      <div class="penmodes" id="penTypes">
        ${SUB.pen.map(s => `<button class="penmode ${S.tool === s.k ? 'on' : ''}" data-k="${s.k}">
          <svg class="ic"><use href="#${s.icon}"/></svg><span>${t(s.label)}</span></button>`).join('')}
      </div>
    </div>
    <div class="fld">
      <span class="lbl">${t('panel.color')}</span>
      <div class="swatches big" id="penColors">
        ${COLORS.map(c => `<button class="sw ${S.style.color === c ? 'on' : ''}" data-c="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}
        <label class="sw-add" title="${t('panel.color')}">+<input type="color" id="penCustom" value="${S.style.color}" style="opacity:0;width:0;height:0"></label>
      </div>
    </div>
    <div class="fld">
      <span class="lbl">${t('panel.width')}</span>
      <div class="widths" id="penWidths">
        ${widths.map(([w, k]) => `<button class="wbtn ${S.style.width === w ? 'on' : ''}" data-w="${w}" title="${t(k)}">
          <span class="wdot" style="width:${Math.min(20, w + 2)}px;height:${Math.min(20, w + 2)}px"></span></button>`).join('')}
      </div>
      <input type="range" id="penW" min="1" max="30" step="1" value="${S.style.width}">
    </div>
    <div class="fld">
      <label>${t('panel.opacity')} — <span class="badge" id="oVal">${Math.round(S.style.opacity * 100)}%</span></label>
      <input type="range" id="penO" min="10" max="100" step="5" value="${Math.round(S.style.opacity * 100)}">
    </div>
  `;
  $$('#penTypes .penmode', body).forEach(b => b.onclick = () => {
    currentSub.pen = b.dataset.k; S.tool = b.dataset.k;
    $$('#penTypes .penmode', body).forEach(x => x.classList.toggle('on', x === b));
    updateRail(); draw(); hint();
  });
  const setW = w => {
    S.style.width = w;
    const sl = $('#penW', body); if (sl) sl.value = w;
    $$('#penWidths .wbtn', body).forEach(x => x.classList.toggle('on', +x.dataset.w === w));
  };
  $$('#penWidths .wbtn', body).forEach(b => b.onclick = () => setW(+b.dataset.w));
  $$('#penColors .sw', body).forEach(b => b.onclick = () => {
    S.style.color = b.dataset.c;
    $$('#penColors .sw', body).forEach(x => x.classList.toggle('on', x === b));
    updateRail();
  });
  $('#penCustom', body).oninput = e => { S.style.color = e.target.value; updateRail(); };
  $('#penW', body).oninput = e => setW(+e.target.value);
  $('#penO', body).oninput = e => { S.style.opacity = +e.target.value / 100; $('#oVal', body).textContent = e.target.value + '%'; };
}

function buildEraserPanel(body) {
  body.innerHTML = `
    <div class="fld">
      <div class="chips" id="erModes">
        <button class="chip ${S.eraserMode === 'pixel' ? 'on' : ''}" data-m="pixel">${t('panel.eraserPixel')}</button>
        <button class="chip ${S.eraserMode === 'object' ? 'on' : ''}" data-m="object">${t('panel.eraserObject')}</button>
      </div>
    </div>
    <div class="fld">
      <label>${t('panel.eraserSize')} — <span class="badge" id="erVal">${S.eraserSize}</span></label>
      <input type="range" id="erSize" min="8" max="90" step="2" value="${S.eraserSize}">
    </div>
  `;
  $$('#erModes .chip', body).forEach(b => b.onclick = () => {
    S.eraserMode = b.dataset.m;
    $$('#erModes .chip', body).forEach(x => x.classList.toggle('on', x === b));
  });
  $('#erSize', body).oninput = e => { S.eraserSize = +e.target.value; $('#erVal', body).textContent = e.target.value; };
}

function buildShapePanel(body) {
  const kinds = [['line', 'panel.shapeLine'], ['arrow', 'panel.shapeArrow'], ['rect', 'panel.shapeRect'], ['ellipse', 'panel.shapeEllipse'], ['tri', 'panel.shapeTri']];
  body.innerHTML = `
    <div class="fld">
      <span class="lbl">${t('panel.shape')}</span>
      <div class="chips" id="shapeKinds">
        ${kinds.map(([k, l]) => `<button class="chip ${S.shapeKind === k ? 'on' : ''}" data-k="${k}">${t(l)}</button>`).join('')}
      </div>
    </div>
    <div class="fld">
      <span class="lbl">${t('panel.color')}</span>
      <div class="swatches" id="shapeColors">
        ${COLORS.map(c => `<button class="sw ${S.style.color === c ? 'on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}
      </div>
    </div>
    <div class="fld">
      <label>${t('panel.width')} — <span class="badge" id="swVal">${S.style.width}</span></label>
      <input type="range" id="shapeW" min="1" max="20" step="1" value="${S.style.width}">
    </div>
    <div class="fld">
      <div class="chips" id="shapeToggles">
        <button class="chip ${S.fill ? 'on' : ''}" data-k="fill">${t('panel.fill')}</button>
        <button class="chip ${S.dash ? 'on' : ''}" data-k="dash">${t('panel.dash')}</button>
      </div>
    </div>
  `;
  $$('#shapeKinds .chip', body).forEach(b => b.onclick = () => {
    S.shapeKind = b.dataset.k;
    $$('#shapeKinds .chip', body).forEach(x => x.classList.toggle('on', x === b));
  });
  $$('#shapeColors .sw', body).forEach(b => b.onclick = () => {
    S.style.color = b.dataset.c;
    $$('#shapeColors .sw', body).forEach(x => x.classList.toggle('on', x === b));
    updateRail();
  });
  $('#shapeW', body).oninput = e => { S.style.width = +e.target.value; $('#swVal', body).textContent = e.target.value; };
  $$('#shapeToggles .chip', body).forEach(b => b.onclick = () => {
    if (b.dataset.k === 'fill') S.fill = !S.fill; else S.dash = !S.dash;
    b.classList.toggle('on');
  });
}

function buildInstrumentsPanel(body) {
  body.innerHTML = `
    <div class="hintline">${t('panel.instrHint')}</div>
    <div class="chips" id="instrList">
      ${SUB.instr.map(s => `<button class="chip ${S.tool === s.k ? 'on' : ''}" data-k="${s.k}">
        <svg class="ic" style="width:16px;height:16px;vertical-align:-3px"><use href="#${s.icon}"/></svg> ${t(s.label)}</button>`).join('')}
    </div>
  `;
  $$('#instrList .chip', body).forEach(b => b.onclick = () => {
    S.tool = b.dataset.k;
    $$('#instrList .chip', body).forEach(x => x.classList.toggle('on', x === b));
    updateRail(); draw(); hint();
  });
}

function buildPagesPanel(body) {
  body.innerHTML = `<div class="layers-list" id="pgList"></div>
    <button class="btn primary block" id="pgAdd">${t('act.addPage')}</button>`;
  renderPagesList($('#pgList', body));
  $('#pgAdd', body).onclick = () => { pushUndo(); addPage(); renderPagesList($('#pgList', body)); renderPagesBar(); draw(); };
}

function renderPagesList(box) {
  if (!box) return;
  box.innerHTML = '';
  S.pages.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'layer-row' + (i === S.cur ? ' on' : '');
    row.innerHTML = `<span class="nm">${i + 1}. ${p.name || t('pages.page')}</span>
      <button class="ibtn" data-a="rename" title="${t('act.rename')}">✎</button>
      <button class="ibtn" data-a="dup" title="${t('act.dupPage')}"><svg class="ic" style="width:15px;height:15px"><use href="#i-copy"/></svg></button>
      <button class="ibtn" data-a="del" title="${t('act.delPage')}"><svg class="ic" style="width:15px;height:15px"><use href="#i-trash"/></svg></button>`;
    row.onclick = e => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'rename') {
        const nm = prompt(t('modal.pageName'), p.name || '');
        if (nm != null) { p.name = nm; save(); renderPagesList(box); renderPagesBar(); }
        return;
      }
      if (a === 'dup') { pushUndo(); goPage(i); duplicatePage(); renderPagesList(box); renderPagesBar(); draw(); return; }
      if (a === 'del') {
        if (S.pages.length === 1) { toast(t('modal.delPageConfirm')); return; }
        pushUndo(); goPage(i); deletePage(); renderPagesList(box); renderPagesBar(); draw(); return;
      }
      goPage(i); renderPagesList(box); renderPagesBar(); draw();
    };
    box.appendChild(row);
  });
}

function buildBgPanel(body) {
  const opts = [['grid', 'bg.grid'], ['lined', 'bg.lined'], ['dotted', 'bg.dotted'], ['blank', 'bg.blank'], ['chalk', 'bg.chalk'], ['axes', 'bg.axes']];
  body.innerHTML = `<div class="chips" id="bgList">
    ${opts.map(([k, l]) => `<button class="chip ${page().bg === k ? 'on' : ''}" data-k="${k}">${t(l)}</button>`).join('')}
  </div>`;
  $$('#bgList .chip', body).forEach(b => b.onclick = () => {
    pushUndo();
    page().bg = b.dataset.k;
    $$('#bgList .chip', body).forEach(x => x.classList.toggle('on', x === b));
    save(); draw(); updateRail();
  });
}

/* ---------------- selection bar ---------------- */
let selBar = null;
export function ensureSelBar() {
  if (selBar) return selBar;
  selBar = document.createElement('div');
  selBar.className = 'selbar';
  selBar.hidden = true;
  selBar.innerHTML = `
    <span class="count" id="selCount"></span>
    <button class="ibtn" data-a="dup" title="${t('act.duplicate')}"><svg class="ic" style="width:17px;height:17px"><use href="#i-copy"/></svg></button>
    <button class="ibtn" data-a="del" title="${t('act.delete')}"><svg class="ic" style="width:17px;height:17px"><use href="#i-trash"/></svg></button>
    <button class="ibtn" data-a="front" title="${t('act.front')}"><svg class="ic" style="width:17px;height:17px"><use href="#i-layers"/></svg></button>
    <button class="ibtn" data-a="lock" title="${t('act.lock')}"><svg class="ic" style="width:17px;height:17px"><use href="#i-lock"/></svg></button>
    <button class="ibtn" data-a="hide" title="${t('act.hide')}"><svg class="ic" style="width:17px;height:17px"><use href="#i-eyeoff"/></svg></button>
    <button class="ibtn" data-a="move" title="${t('act.moveTo')}"><svg class="ic" style="width:17px;height:17px"><use href="#i-move"/></svg></button>
    <button class="ibtn" data-a="more" title="المزيد"><svg class="ic" style="width:17px;height:17px"><use href="#i-more"/></svg></button>
  `;
  selBar.addEventListener('click', e => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    if (a === 'dup') { duplicateSelected(); toast(t('toast.copied')); }
    else if (a === 'del') { if (deleteSelected()) { toast(t('toast.deleted')); draw(); } }
    else if (a === 'front') { reorder('front'); draw(); }
    else if (a === 'lock') { const l = toggleLock(); toast(l ? t('toast.locked') : t('toast.unlocked')); draw(); }
    else if (a === 'hide') { toggleHidden(); draw(); }
    else if (a === 'move') { openMoveTo(); }
    else if (a === 'more') { const b = selBar.getBoundingClientRect(); openCtx(b.left, b.bottom + 6); }
    updateSelBar();
  });
  document.getElementById('stage').appendChild(selBar);
  return selBar;
}

export function updateSelBar() {
  const bar = ensureSelBar();
  const sel = selected();
  if (!sel.length) { bar.hidden = true; return; }
  bar.hidden = false;
  $('#selCount').textContent = sel.length === 1 ? t('sel.one') : t('sel.many', { n: sel.length });
  const b = groupBBox(sel);
  if (!b) { bar.hidden = true; return; }
  const [x, y] = w2s(b.x1, b.y1);
  const stageR = document.getElementById('stage').getBoundingClientRect();
  bar.style.left = clamp(x, 6, VW - bar.offsetWidth - 6) + 'px';
  bar.style.top = clamp(y - bar.offsetHeight - 34, 6, VH - 60) + 'px';
  bar.style.right = 'auto';
}

/* ---------------- instrument action bar ---------------- */
export function updateInstrBar() {
  const bar = $('#instrBar');
  const sel = selected();
  if (sel.length !== 1 || sel[0].t !== 'instr') { bar.hidden = true; return; }
  const o = sel[0];
  const acts = [];
  if (o.kind === 'compass') {
    acts.push(['circle', t('instr.circle')], ['arc', t('instr.arc')]);
  } else if (o.kind === 'ruler') {
    acts.push(['edge', t('instr.line')]);
  } else if (o.kind === 'setsquare') {
    acts.push(['hyp', t('instr.hyp')]);
  }
  if (!acts.length) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.innerHTML = acts.map(([a, label]) => `<button class="btn" data-a="${a}">${label}</button>`).join('');
  const b = groupBBox([o]);
  const [x, y] = w2s(b.x1, b.y2);
  bar.style.left = clamp(x, 6, VW - 260) + 'px';
  bar.style.top = clamp(y + 10, 6, VH - 54) + 'px';
  bar.style.right = 'auto';
  bar.onclick = ev => {
    const a = ev.target.closest('button')?.dataset.a;
    if (!a) return;
    pushUndo();
    if (a === 'circle') {
      addObject({
        t: 'shape', id: uid(), kind: 'ellipse',
        x1: o.x - o.r, y1: o.y - o.r, x2: o.x + o.r, y2: o.y + o.r,
        color: S.style.color, w: Math.max(2, S.style.width * 0.7), fill: false, dash: false,
      });
      toast('اترسّمت الدايرة');
    } else if (a === 'arc') {
      const pts = [];
      for (let a2 = Math.PI * 0.05; a2 <= Math.PI * 0.95; a2 += 0.05) {
        pts.push([o.x + Math.cos(a2) * o.r, o.y - Math.sin(a2) * o.r]);
      }
      addObject({ t: 'stroke', id: uid(), mode: 'pen', color: S.style.color, w: Math.max(2, S.style.width * 0.7), pts });
      toast('اترسّم القوس');
    } else if (a === 'edge') {
      const H = 56;
      const a1 = rotPt(o.x, o.y - H / 2, o.x, o.y, o.angle || 0);
      const a2 = rotPt(o.x + (o.len || 500), o.y - H / 2, o.x, o.y, o.angle || 0);
      addObject({ t: 'shape', id: uid(), kind: 'line', x1: a1[0], y1: a1[1], x2: a2[0], y2: a2[1], color: S.style.color, w: Math.max(2, S.style.width * 0.7) });
      toast('اترسّم الخط');
    } else if (a === 'hyp') {
      const L = o.len || 500, H = L * 0.55;
      const p1 = rotPt(o.x + L, o.y, o.x, o.y, o.angle || 0);
      const p2 = rotPt(o.x, o.y - H, o.x, o.y, o.angle || 0);
      addObject({ t: 'shape', id: uid(), kind: 'line', x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], color: S.style.color, w: Math.max(2, S.style.width * 0.7) });
      toast('اترسّم الوتر');
    }
    save(); draw(); updateInstrBar();
  };
}

/* ---------------- context menu ---------------- */
let ctxEl = null;
export function openCtx(px, py) {
  closeCtx();
  const el = $('#ctxMenu');
  const hasSel = S.sel.length > 0;
  el.innerHTML = `
    <div class="cap">${hasSel ? (S.sel.length === 1 ? t('sel.one') : t('sel.many', { n: S.sel.length })) : t('sel.none')}</div>
    ${hasSel ? `
      <button data-a="edit">${t('ctx.edit')}</button>
      <button data-a="dup">${t('ctx.duplicate')}</button>
      <button data-a="move">${t('ctx.moveTo')}</button>
      <div class="sep"></div>
      <button data-a="front">${t('ctx.front')}</button>
      <button data-a="forward">${t('ctx.forward')}</button>
      <button data-a="backward">${t('ctx.backward')}</button>
      <button data-a="back">${t('ctx.back')}</button>
      <div class="sep"></div>
      <button data-a="lock">${t('ctx.lock')}</button>
      <button data-a="hide">${t('ctx.hide')}</button>
      <div class="sep"></div>
      <button data-a="del" class="danger">${t('ctx.delete')}</button>
    ` : `<button data-a="paste" disabled style="opacity:.5">${t('ctx.duplicate')}</button>`}
  `;
  el.hidden = false;
  el.style.left = clamp(px, 6, VW - 210) + 'px';
  el.style.top = clamp(py, 6, VH - el.offsetHeight - 10) + 'px';
  el.style.right = 'auto';
  el.onclick = e => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    if (a === 'edit') editSelected();
    else if (a === 'dup') { duplicateSelected(); toast(t('toast.copied')); }
    else if (a === 'move') openMoveTo();
    else if (a === 'front' || a === 'back' || a === 'forward' || a === 'backward') reorder(a);
    else if (a === 'lock') toggleLock();
    else if (a === 'hide') toggleHidden();
    else if (a === 'del') { deleteSelected(); toast(t('toast.deleted')); }
    closeCtx(); draw(); updateSelBar();
  };
  ctxEl = el;
  setTimeout(() => document.addEventListener('pointerdown', ctxOutside, true), 0);
}
function ctxOutside(e) {
  const el = $('#ctxMenu');
  if (el && !el.contains(e.target)) closeCtx();
}
function closeCtx() {
  $('#ctxMenu').hidden = true;
  document.removeEventListener('pointerdown', ctxOutside, true);
  ctxEl = null;
}

/* ---------------- modal ---------------- */
export function modal(html, opts = {}) {
  const m = $('#modal');
  m.hidden = false;
  m.innerHTML = `<div class="card">${html}</div>`;
  m.onclick = e => { if (e.target === m) closeModal(); };
  return m.querySelector('.card');
}
export function closeModal() { const m = $('#modal'); m.hidden = true; m.innerHTML = ''; }

export function openMoveTo() {
  const sel = selected();
  if (!sel.length) { toast(t('toast.selectFirst')); return; }
  const b = groupBBox(sel);
  const card = modal(`
    <h3>${t('modal.moveTo')}</h3>
    <p class="hintline">${t('modal.moveHint')}</p>
    <div class="grid2" style="margin-top:10px">
      <label class="fld"><span class="lbl">${t('modal.moveX')}</span><input type="number" id="mvX" class="ltr" value="${Math.round(b.x1)}"></label>
      <label class="fld"><span class="lbl">${t('modal.moveY')}</span><input type="number" id="mvY" class="ltr" value="${Math.round(b.y1)}"></label>
    </div>
    <div class="row">
      <button class="btn primary" id="mvOk">${t('act.apply')}</button>
      <button class="btn ghost" id="mvCancel">${t('act.cancel')}</button>
    </div>
  `);
  $('#mvOk', card).onclick = () => {
    moveTo(+$('#mvX', card).value, +$('#mvY', card).value);
    closeModal(); draw(); toast(t('toast.movedTo'));
  };
  $('#mvCancel', card).onclick = closeModal;
  setTimeout(() => $('#mvX', card).focus(), 50);
}

export function openHelp() {
  const card = modal(`<h3>${t('modal.helpTitle')}</h3>
    <div class="helpbody">${t('modal.helpBody')}</div>
    <div class="row"><button class="btn primary" id="hpOk">${t('act.ok')}</button></div>`);
  $('#hpOk', card).onclick = closeModal;
}

/* ---------------- export menu ---------------- */
export function openExportMenu(px, py) {
  const el = $('#exportMenu');
  el.innerHTML = `
    <button data-a="png">${t('act.exportPng')}</button>
    <button data-a="pdf">${t('act.exportPdf')}</button>
    <button data-a="json">${t('act.exportJson')}</button>
    <div class="sep"></div>
    <button data-a="import">${t('act.importJson')}</button>
  `;
  el.hidden = false;
  el.style.left = clamp(px, 6, VW - 210) + 'px';
  el.style.top = clamp(py, 6, VH - 190) + 'px';
  el.style.right = 'auto';
  el.onclick = e => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    el.hidden = true;
    if (a === 'png') exportPNG();
    else if (a === 'pdf') exportPDF();
    else if (a === 'json') exportJSON();
    else if (a === 'import') pickImport();
  };
  setTimeout(() => document.addEventListener('pointerdown', function off(ev) {
    if (!el.contains(ev.target)) { el.hidden = true; document.removeEventListener('pointerdown', off, true); }
  }, true), 0);
}

function pickImport() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,application/json';
  inp.onchange = () => { if (inp.files[0]) importJSON(inp.files[0]); };
  inp.click();
}

/* ---------------- pages bar ---------------- */
export function renderPagesBar() {
  const bar = $('#pagesBar');
  bar.hidden = false;
  bar.innerHTML = '';
  const prev = document.createElement('button');
  prev.className = 'pagechip nav';
  prev.innerHTML = '<svg class="ic" style="width:16px;height:16px"><use href="#i-prev"/></svg>';
  prev.title = t('act.prevPage');
  prev.disabled = S.cur === 0;
  prev.onclick = () => { if (S.cur > 0) { goPage(S.cur - 1); renderPagesBar(); draw(); } };
  bar.appendChild(prev);
  const count = document.createElement('span');
  count.className = 'pagecount';
  count.textContent = `${S.cur + 1} ${t('pages.of')} ${S.pages.length}`;
  bar.appendChild(count);
  const next = document.createElement('button');
  next.className = 'pagechip nav';
  next.innerHTML = '<svg class="ic" style="width:16px;height:16px"><use href="#i-next"/></svg>';
  next.title = t('act.nextPage');
  next.disabled = S.cur >= S.pages.length - 1;
  next.onclick = () => { if (S.cur < S.pages.length - 1) { goPage(S.cur + 1); renderPagesBar(); draw(); } };
  bar.appendChild(next);
  const sep = document.createElement('span');
  sep.className = 'pbar-sep';
  bar.appendChild(sep);
  S.pages.forEach((p, i) => {
    const b = document.createElement('button');
    b.className = 'pagechip' + (i === S.cur ? ' on' : '');
    b.textContent = String(i + 1);
    b.title = p.name || `${t('pages.page')} ${i + 1}`;
    b.onclick = () => { goPage(i); renderPagesBar(); draw(); };
    bar.appendChild(b);
  });
  const add = document.createElement('button');
  add.className = 'pagechip add';
  add.textContent = '+';
  add.title = t('act.addPage');
  add.onclick = () => { pushUndo(); addPage(); renderPagesBar(); draw(); };
  bar.appendChild(add);
  const menu = document.createElement('button');
  menu.className = 'pagechip';
  menu.innerHTML = '<svg class="ic" style="width:16px;height:16px"><use href="#i-more"/></svg>';
  menu.title = t('panel.pages');
  menu.onclick = () => openPanel('pages');
  bar.appendChild(menu);
}

/* ---------------- text editing ---------------- */
let textEditor = null;
export function startTextEdit(id) {
  const o = byId(id);
  if (!o) return;
  endTextEdit();
  const [x, y] = w2s(o.x, o.y);
  const ta = document.createElement('textarea');
  ta.value = o.text || '';
  ta.style.cssText = `position:absolute;left:${x}px;top:${y}px;min-width:180px;min-height:44px;
    font-size:${(o.size || 26) * cam().z}px;line-height:1.35;padding:4px 6px;border:1.5px solid #5b57e0;
    border-radius:6px;background:#fff;color:${o.color};outline:none;resize:both;z-index:50;
    font-family:Cairo,system-ui,sans-serif;direction:${/[\u0600-\u06FF]/.test(ta.value) ? 'rtl' : 'ltr'}`;
  document.getElementById('stage').appendChild(ta);
  S.editing = id;
  ta.focus();
  ta.select();
  const commit = () => {
    const v = ta.value;
    const oo = byId(id);
    if (oo) {
      const wasEmpty = !oo.text;
      if (!v.trim()) { page().objects = page().objects.filter(z => z.id !== id); S.sel = []; }
      else { if (!wasEmpty) pushUndo(); oo.text = v; oo._w = 0; }
      save();
    }
    endTextEdit();
    draw();
    announce(t('toast.saved'));
  };
  const born = Date.now();
  ta.onblur = () => { if (Date.now() - born < 250) { ta.focus(); return; } commit(); };
  ta.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); ta.onblur = null; ta.remove(); S.editing = null; draw(); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(); }
    e.stopPropagation();
  };
  textEditor = ta;
}
export function endTextEdit() {
  if (textEditor) { textEditor.onblur = null; textEditor.remove(); textEditor = null; }
  S.editing = null;
}

export function editSelected() {
  const o = selected()[0];
  if (!o) return;
  if (o.t === 'text') startTextEdit(o.id);
  else if (o.t === 'latex') openPanel('latex', o.id);
  else toast(t('hint.select'));
}

/* ---------------- hint pill ---------------- */
export function hint() {
  const el = $('#hint');
  const map = {
    select: 'hint.select', pen: 'hint.pen', pencil: 'hint.pen', highlighter: 'hint.pen',
    eraser: 'hint.eraser', shape: 'hint.shape', text: 'hint.text', latex: 'hint.latex',
    pan: 'hint.pan',
  };
  const k = map[S.tool] || (['ruler', 'prot', 'compass', 'setsquare'].includes(S.tool) ? 'hint.instr' : 'hint.generic');
  el.textContent = t(k);
  el.classList.remove('gone');
  clearTimeout(hint._t);
  hint._t = setTimeout(() => el.classList.add('gone'), 4200);
}

/* ---------------- zoom helpers ---------------- */
export function zoomBy(f, center) {
  const c = cam();
  const [sx, sy] = center || [VW / 2, VH / 2];
  const before = s2w(sx, sy);
  c.z = clamp(c.z * f, 0.25, 4);
  const after = s2w(sx, sy);
  c.x += before[0] - after[0];
  c.y += before[1] - after[1];
  draw(); fire('zoom');
}
export function zoomFit() {
  const objs = page().objects.filter(o => !o.hidden);
  if (!objs.length) { page().cam = { x: -VW / 2, y: -VH / 2, z: 1 }; draw(); fire('zoom'); return; }
  const b = groupBBox(objs);
  const pad = 80;
  const z = clamp(Math.min(VW / (b.x2 - b.x1 + pad * 2), VH / (b.y2 - b.y1 + pad * 2)), 0.25, 4);
  page().cam = {
    x: b.x1 - pad - (VW / z - (b.x2 - b.x1 + pad * 2)) / 2,
    y: b.y1 - pad - (VH / z - (b.y2 - b.y1 + pad * 2)) / 2,
    z,
  };
  draw(); fire('zoom');
}
export function setZoom(z) {
  const c = cam();
  const before = s2w(VW / 2, VH / 2);
  c.z = clamp(z, 0.25, 4);
  const after = s2w(VW / 2, VH / 2);
  c.x += before[0] - after[0]; c.y += before[1] - after[1];
  draw(); fire('zoom');
}

/* ---------------- keyboard ---------------- */
let tabIdx = -1;
export function bindKeys() {
  window.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    const inField = tag === 'input' || tag === 'textarea' || e.target.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); fire('undoKey', e.shiftKey ? 'redo' : 'undo'); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); fire('undoKey', 'redo'); return; }
    if (mod && e.key.toLowerCase() === 'a' && !inField) { e.preventDefault(); selectAll(); updateSelBar(); announce(t('sel.many', { n: S.sel.length })); return; }
    if (mod && e.key.toLowerCase() === 'd' && !inField) { e.preventDefault(); duplicateSelected(); draw(); updateSelBar(); return; }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save(); toast(t('toast.saved')); return; }

    if (inField) return;

    if (e.key === 'Escape') {
      if (!$('#modal').hidden) { closeModal(); return; }
      if (flyoutEl) { closeFlyout(); return; }
      if (S.panel) { closePanel(); return; }
      if (!$('#ctxMenu').hidden) { closeCtx(); return; }
      if (S.sel.length) { clearSel(); updateSelBar(); draw(); return; }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const objs = page().objects.filter(o => !o.hidden && !o.locked);
      if (!objs.length) return;
      tabIdx = (tabIdx + (e.shiftKey ? -1 : 1) + objs.length) % objs.length;
      const o = objs[tabIdx];
      select([o.id]);
      updateSelBar();
      announce(`${t('sel.one')} ${labelOf(o)}`);
      return;
    }
    if (e.key === 'Enter') {
      if (S.sel.length) { editSelected(); }
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (S.sel.length) { e.preventDefault(); deleteSelected(); draw(); updateSelBar(); announce(t('toast.deleted')); }
      return;
    }
    if (e.key.startsWith('Arrow') && S.sel.length) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      pushUndo();
      selected().forEach(o => translateObj(o, dx, dy));
      save(); draw(); updateSelBar();
      return;
    }
    if (e.key === '+' || e.key === '=') { zoomBy(1.2); return; }
    if (e.key === '-') { zoomBy(1 / 1.2); return; }
    if (e.key === '0') { zoomFit(); return; }

    const map = { v: 'select', p: 'pen', e: 'eraser', t: 'text', s: 'shape', l: 'latex', h: 'pan', i: 'instruments' };
    const k = e.key.toLowerCase();
    if (map[k]) {
      e.preventDefault();
      const tool = TOOLS.find(x => x.k === map[k]);
      if (tool) activateTool(tool);
    }
  });
  window.addEventListener('keyup', e => {
    if (e.key === ' ') setSpace(false);
  });
  window.addEventListener('keydown', e => {
    if (e.key === ' ' && !e.repeat) { setSpace(true); }
  });
}

function labelOf(o) {
  const names = { stroke: 'خط', shape: 'شكل', text: 'نص', latex: 'معادلة', instr: 'أداة' };
  return names[o.t] || 'عنصر';
}

/* ---------------- theme ---------------- */
export const THEMES = ['calm', 'chalk', 'paper'];
export const DOCKS = ['top', 'bottom', 'left', 'right'];
export function applyDock(where) {
  const d = DOCKS.includes(where) ? where : 'top';
  S.dock = d;
  document.getElementById('stage').dataset.dock = d;
  const bar = $('#toolbar');
  if (bar) bar.dataset.dock = d;
  try { localStorage.setItem('mbp.dock', d); } catch (e) { }
  $$('#toolbar .dockbtn').forEach(b => b.classList.toggle('on', b.dataset.dock === d));
  draw();
}
function initDock() {
  let saved = 'top';
  try { saved = localStorage.getItem('mbp.dock') || 'top'; } catch (e) { }
  applyDock(saved);
}

export function applyTheme(name) {
  const th = THEMES.includes(name) ? name : 'calm';
  const prev = document.documentElement.getAttribute('data-theme');
  document.documentElement.setAttribute('data-theme', th);
  S.theme = th;
  // a dark chrome needs a dark board, and back again
  try {
    const pg = page();
    if (th === 'chalk' && pg.bg !== 'chalk') {
      S._lightBg = pg.bg || 'grid';
      pg.bg = 'chalk';
    } else if (th !== 'chalk' && pg.bg === 'chalk' && prev === 'chalk') {
      pg.bg = S._lightBg || 'grid';
    }
  } catch (e) { }
  try { localStorage.setItem('mbp.theme', th); } catch (e) { }
  $$('#themeSeg .segbtn').forEach(b => b.classList.toggle('on', b.dataset.theme === th));
  draw();
}
function initTheme() {
  let saved = 'calm';
  try { saved = localStorage.getItem('mbp.theme') || 'calm'; } catch (e) { }
  applyTheme(saved);
  $$('#themeSeg .segbtn').forEach(b => { b.onclick = () => applyTheme(b.dataset.theme); });
}

function rotateSelection() {
  const objs = selected();
  if (!objs.length) { hint(); announce(t('pen.rotateNone')); return; }
  pushUndo();
  objs.forEach(o => { o.rot = ((o.rot || 0) + Math.PI / 2) % (Math.PI * 2); });
  draw(); updateSelBar(); announce(t('pen.rotated'));
}

/* ---------------- wiring ---------------- */
export function wireTopbar() {
  initDock();
  $('#btnUndo').onclick = () => fire('undoKey', 'undo');
  $('#btnRedo').onclick = () => fire('undoKey', 'redo');
  $('#btnZoomIn').onclick = () => zoomBy(1.2);
  $('#btnZoomOut').onclick = () => zoomBy(1 / 1.2);
  $('#btnFit').onclick = () => zoomFit();
  $('#zoomVal').onclick = () => setZoom(1);
  $('#btnRotate').onclick = () => rotateSelection();
  $('#btnPages').onclick = () => openPanel('pages');
  $('#btnBg').onclick = () => openPanel('bg');
  $('#btnCalc').onclick = () => toggleCalc();
  $('#btnHelp').onclick = () => openHelp();
  $('#btnFull').onclick = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => { });
    else document.exitFullscreen?.();
  };
  $('#btnExport').onclick = e => {
    const r = e.currentTarget.getBoundingClientRect();
    const stage = document.getElementById('stage').getBoundingClientRect();
    openExportMenu(r.left - stage.left - 160, r.bottom - stage.top + 6);
  };
  $('#btnImport').onclick = () => pickImport();
  $('#btnRedo').setAttribute('aria-label', t('act.redo'));
}

export function refreshUndoButtons() {
  const u = $('#btnUndo'), r = $('#btnRedo');
  if (u) u.disabled = !canUndo();
  if (r) r.disabled = !canRedo();
}
