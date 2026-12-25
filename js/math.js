/* math.js — LaTeX panel, function plotter, scientific calculator */
import { S, page, pushUndo, save, fire, byId, select } from './model.js';
import { t } from './i18n/ar.js';
import { $, clamp, compile, compileEquation, paramNames, fmt, DEG, RAD, FUNCS } from './core.js';
import { rasterizeLatex, draw, cam, VW, VH, s2w } from './render.js';
import { uid } from './core.js';

/* =============== LaTeX panel =============== */
const QUICK = [
  { label: 'a/b', tex: '\\frac{a}{b}' },
  { label: '√', tex: '\\sqrt{x}' },
  { label: 'xⁿ', tex: 'x^{n}' },
  { label: '∫', tex: '\\int_{a}^{b} f(x)\\,dx' },
  { label: 'Σ', tex: '\\sum_{i=1}^{n} a_i' },
  { label: 'lim', tex: '\\lim_{x \\to 0} f(x)' },
  { label: '≤', tex: '\\le' },
  { label: '≥', tex: '\\ge' },
  { label: '≠', tex: '\\ne' },
  { label: 'π', tex: '\\pi' },
  { label: 'θ', tex: '\\theta' },
  { label: 'α', tex: '\\alpha' },
  { label: 'β', tex: '\\beta' },
  { label: 'Δ', tex: '\\Delta' },
  { label: 'λ', tex: '\\lambda' },
  { label: 'مصفوفة', tex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}' },
  { label: 'نظام', tex: '\\begin{cases} x+y=1 \\\\ x-y=3 \\end{cases}' },
  { label: 'log', tex: '\\log_{a} x' },
  { label: 'sin', tex: '\\sin x' },
  { label: 'cos', tex: '\\cos x' },
];

export function buildLatexPanel(body, editId) {
  const editing = editId ? byId(editId) : null;
  body.innerHTML = `
    <div class="fld">
      <label>${t('panel.latexPh')}</label>
      <textarea id="texIn" class="ltr" spellcheck="false" rows="3">${editing ? escapeHtml(editing.tex) : ''}</textarea>
    </div>
    <div class="fld">
      <span class="lbl">${t('panel.quick')}</span>
      <div class="chips" id="quickChips"></div>
    </div>
    <div class="fld">
      <span class="lbl">${t('panel.preview')}</span>
      <div class="preview" id="texPrev"><span class="hintline">اكتب الصيغة تشوف المعاينة هنا</span></div>
    </div>
    <button class="btn primary block" id="texInsert">${editing ? t('act.apply') : t('act.insert')}</button>
    ${editing ? `<button class="btn ghost block" id="texDelete">${t('act.delete')}</button>` : ''}
  `;
  const input = $('#texIn', body);
  const prev = $('#texPrev', body);
  const chips = $('#quickChips', body);
  QUICK.forEach(q => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = q.label;
    b.onclick = () => {
      const start = input.selectionStart, end = input.selectionEnd;
      input.value = input.value.slice(0, start) + q.tex + input.value.slice(end);
      input.focus();
      input.selectionStart = input.selectionEnd = start + q.tex.length;
      update();
    };
    chips.appendChild(b);
  });

  let timer = 0;
  function update() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const tex = input.value.trim();
      if (!tex) { prev.innerHTML = `<span class="hintline">اكتب الصيغة تشوف المعاينة هنا</span>`; return; }
      try {
        prev.innerHTML = katex.renderToString(tex, { displayMode: true, throwOnError: true });
      } catch (e) {
        prev.innerHTML = `<span class="hintline" style="color:#dc4038">${t('panel.latexErr')}</span>`;
      }
    }, 90);
  }
  input.addEventListener('input', update);
  update();

  $('#texInsert', body).onclick = async () => {
    const tex = input.value.trim();
    if (!tex) return;
    if (editing) {
      pushUndo();
      editing.tex = tex;
      editing._w = 0;
      await rasterizeLatex(tex, editing.size || 26, editing.color || '#141922');
      save(); draw();
      fire('closePanel');
    } else {
      // place at viewport centre
      const w = s2w(VW / 2, VH / 2);
      pushUndo();
      const o = { t: 'latex', id: uid(), x: w[0] - 40, y: w[1] - 20, tex, size: 26, color: S.style.color === '#1f2937' ? '#141922' : S.style.color };
      page().objects.push(o);
      const rec = await rasterizeLatex(tex, o.size, o.color);
      if (rec) { o._w = rec.w; o._h = rec.h; }
      select([o.id]);
      save(); draw();
      fire('closePanel');
    }
  };
  if (editing) {
    $('#texDelete', body).onclick = () => {
      pushUndo();
      page().objects = page().objects.filter(o => o.id !== editing.id);
      S.sel = [];
      save(); draw(); fire('closePanel');
    };
  }
  setTimeout(() => input.focus(), 60);
}

function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

/* =============== function plotter panel =============== */
/* =============== scientific calculator =============== */
const KEYS = [
  ['sin', 'fn'], ['cos', 'fn'], ['tan', 'fn'], ['DEL', 'del'], ['AC', 'del'],
  ['x²', 'fn'], ['x^y', 'op'], ['√', 'fn'], ['(', 'op'], [')', 'op'],
  ['log', 'fn'], ['ln', 'fn'], ['π', 'fn'], ['e', 'fn'], ['Ans', 'fn'],
  ['7', ''], ['8', ''], ['9', ''], ['÷', 'op'], ['×', 'op'],
  ['4', ''], ['5', ''], ['6', ''], ['−', 'op'], ['+', 'op'],
  ['1', ''], ['2', ''], ['3', ''], ['%', 'op'], ['=', 'eq'],
  ['0', ''], ['.', ''], ['×10^x', 'op'],
];

let calcState = { expr: '', ans: 0, open: false, drag: null };

export function buildCalc(win) {
  win.innerHTML = `
    <div class="ch" id="calcHead">
      <svg class="ic" style="width:16px;height:16px"><use href="#i-calc"/></svg>
      <span>${t('panel.calc')}</span>
      <button class="ibtn" id="calcClose" style="margin-inline-start:auto"><svg class="ic" style="width:16px;height:16px"><use href="#i-close"/></svg></button>
    </div>
    <div class="calcdisp">
      <div class="expr" id="cExpr"></div>
      <div class="out" id="cOut">0</div>
    </div>
    <div class="calckeys" id="cKeys"></div>
    <div class="foot">
      <button id="cDeg" class="on">DEG</button>
      <button id="cRad">RAD</button>
    </div>
  `;
  const keys = $('#cKeys', win);
  KEYS.forEach(([k, cls]) => {
    const b = document.createElement('button');
    b.textContent = k;
    b.className = cls;
    b.dataset.k = k;
    b.onclick = () => press(k);
    keys.appendChild(b);
  });
  $('#calcClose', win).onclick = () => { win.hidden = true; S.calcOpen = false; };
  $('#cDeg', win).onclick = () => { S.angleMode = 'deg'; $('#cDeg', win).classList.add('on'); $('#cRad', win).classList.remove('on'); render(); };
  $('#cRad', win).onclick = () => { S.angleMode = 'rad'; $('#cRad', win).classList.add('on'); $('#cDeg', win).classList.remove('on'); render(); };
  // drag
  const head = $('#calcHead', win);
  head.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    calcState.drag = { x: e.clientX, y: e.clientY, l: win.offsetLeft, t: win.offsetTop };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener('pointermove', e => {
    if (!calcState.drag) return;
    win.style.left = clamp(calcState.drag.l + e.clientX - calcState.drag.x, 4, VW - win.offsetWidth - 4) + 'px';
    win.style.top = clamp(calcState.drag.t + e.clientY - calcState.drag.y, 4, VH - win.offsetHeight - 4) + 'px';
    win.style.right = 'auto';
  });
  head.addEventListener('pointerup', () => { calcState.drag = null; });
  render();
}

function press(k) {
  const win = $('#calcWin');
  const out = $('#cOut', win);
  const exprEl = $('#cExpr', win);
  if (k === 'AC') { calcState.expr = ''; out.textContent = '0'; exprEl.textContent = ''; return; }
  if (k === 'DEL') { calcState.expr = calcState.expr.slice(0, -1); render(); return; }
  if (k === '=') {
    const val = evaluate(calcState.expr);
    exprEl.textContent = calcState.expr;
    out.textContent = isFinite(val) ? fmt(val, 6) : 'خطأ';
    if (isFinite(val)) { calcState.ans = val; calcState.expr = String(+val.toFixed(8)); }
    return;
  }
  const map = { '×': '*', '÷': '/', '−': '-', 'x²': '^2', 'x^y': '^', '×10^x': '*10^', '√': 'sqrt(', 'π': 'pi', 'sin': 'sin(', 'cos': 'cos(', 'tan': 'tan(', 'log': 'log(', 'ln': 'ln(', 'Ans': 'Ans' };
  calcState.expr += map[k] != null ? map[k] : k;
  render();
}

function render() {
  const win = $('#calcWin');
  if (!win || win.hidden) return;
  const out = $('#cOut', win);
  const exprEl = $('#cExpr', win);
  if (exprEl) exprEl.textContent = calcState.expr;
  if (out) {
    const v = evaluate(calcState.expr.replace(/Ans/g, `(${calcState.ans})`), true);
    out.textContent = isFinite(v) ? fmt(v, 6) : (calcState.expr ? '…' : '0');
  }
}

// tolerate half-typed input: trailing operators and unclosed brackets
function balanceExpr(s) {
  let t = String(s || '').trim();
  if (!t) return t;
  t = t.replace(/[+\-*/^×÷−]+$/, '');
  let open = 0;
  for (const c of t) { if (c === '(') open++; else if (c === ')') open--; }
  while (open-- > 0) t += ')';
  return t;
}

export function evaluate(src, quiet) {
  try {
    src = balanceExpr(src);
    const scope = {};
    if (S.angleMode === 'deg') {
      // wrap trig functions for degree mode
      const deg = {
        sin: x => Math.sin(x * RAD), cos: x => Math.cos(x * RAD), tan: x => Math.tan(x * RAD),
        asin: x => Math.asin(x) * DEG, acos: x => Math.acos(x) * DEG, atan: x => Math.atan(x) * DEG,
      };
      const f = compile(src);
      const ast = f.ast;
      const ev = n => {
        switch (n.k) {
          case 'num': return n.v;
          case 'var': return n.name === 'pi' ? Math.PI : n.name === 'e' ? Math.E : NaN;
          case 'neg': return -ev(n.a);
          case 'bin': {
            const a = ev(n.a), b = ev(n.b);
            return n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : n.op === '/' ? a / b : n.op === '^' ? Math.pow(a, b) : a % b;
          }
          case 'call': {
            const args = n.args.map(ev);
            if (deg[n.name]) return deg[n.name](args[0]);
            const fn = FUNCS[n.name];
            return fn ? fn(...args) : NaN;
          }
        }
        return NaN;
      };
      return ev(ast);
    }
    return compile(src)(scope);
  } catch (e) {
    return quiet ? NaN : NaN;
  }
}

export function toggleCalc(force) {
  const win = $('#calcWin');
  const show = force != null ? force : win.hidden;
  win.hidden = !show;
  S.calcOpen = show;
  if (show) {
    if (!win.dataset.built) { buildCalc(win); win.dataset.built = '1'; }
    if (!win.style.left) { win.style.left = '16px'; win.style.top = '16px'; }
    render();
  }
  return show;
}
