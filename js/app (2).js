/* app.js — bootstrap and cross-module wiring */
import { S, page, on, fire, load, initDoc, save, undo, redo, canUndo, canRedo, byId, select } from './model.js';
import { cv, draw, resize, loadKatexCss, cam, w2s, s2w, hitTest, VW, VH, P } from './render.js';
import { t } from './i18n/ar.js';
import { $ } from './core.js';
import {
  applyI18n, buildToolbar, wireTopbar, bindKeys, ensureSelBar, updateSelBar,
  renderPagesBar, openPanel, closePanel, toast, announce, startTextEdit, openCtx,
  zoomFit, hint, refreshUndoButtons, updateInstrBar,
} from './ui.js';
import { bind } from './tools.js';
import { toggleCalc } from './math.js';

function setZoomLabel() {
  const el = $('#zoomVal');
  if (el) el.textContent = Math.round(cam().z * 100) + '%';
}

async function boot() {
  // document first: the UI reads page() while building
  const restored = await load();
  if (!restored || !S.pages.length) initDoc();

  applyI18n();
  buildToolbar();
  wireTopbar();
  ensureSelBar();
  bind();
  bindKeys();
  loadKatexCss();

  resize();
  renderPagesBar();
  updateSelBar();
  setZoomLabel();
  hint();
  draw();

  /* ---- cross-module events ---- */
  on('sel', () => { updateSelBar(); updateInstrBar(); });
  on('pages', () => { renderPagesBar(); setZoomLabel(); });
  on('zoom', setZoomLabel);
  on('toast', msg => toast(msg));
  on('undo', () => refreshUndoButtons());
  on('saved', () => { /* silent autosave */ });
  on('undoKey', which => {
    const ok = which === 'redo' ? redo() : undo();
    if (!ok) toast(t(which === 'redo' ? 'toast.redoEmpty' : 'toast.undoEmpty'));
    else { draw(); renderPagesBar(); updateSelBar(); refreshUndoButtons(); announce(t(which === 'redo' ? 'toast.redone' : 'toast.undone')); }
  });
  on('editText', id => startTextEdit(id));
  on('editLatex', id => openPanel('latex', id));
  on('editGraph', id => openPanel('graph', id));
  on('closePanel', () => { closePanel(); draw(); });
  on('mode', () => { updateSelBar(); refreshUndoButtons(); });
  on('longpress', p => { openCtx(p.x, p.y); });

  /* ---- selection bar follows the canvas ---- */
  document.addEventListener('mb:paint', () => { updateSelBar(); updateInstrBar(); });

  /* ---- right click context menu ---- */
  cv.addEventListener('contextmenu', e => {
    e.preventDefault();
    const r = cv.getBoundingClientRect();
    const w = s2w(e.clientX - r.left, e.clientY - r.top);
    const o = hitTest(w[0], w[1], 8);
    if (o && !S.sel.includes(o.id)) select([o.id]);
    openCtx(e.clientX - r.left, e.clientY - r.top);
  });

  /* ---- buttons that depend on history ---- */
  refreshUndoButtons();

  /* ---- keyboard nav hint for screen readers ---- */
  document.getElementById('stage').setAttribute('aria-describedby', 'live');

  /* ---- service worker (offline) ---- */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
}

window.addEventListener('resize', () => { resize(); setZoomLabel(); });
window.addEventListener('beforeunload', () => { save(); });

window.MB = { S, page, draw, cam, P };

boot().catch(err => {
  console.error(err);
  const box = document.getElementById('toasts');
  if (box) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = 'حصل خطأ في التحميل: ' + err.message;
    box.appendChild(el);
  }
});
