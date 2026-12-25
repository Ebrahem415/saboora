/* core.js — helpers + a small math expression engine (no dependencies) */

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const hyp = Math.hypot;
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const TAU = Math.PI * 2;
export const DEG = 180 / Math.PI;
export const RAD = Math.PI / 180;
/** 1 cm in CSS pixels at zoom 1 (96 dpi) */
export const CM = 37.795;

export function fmt(n, d = 2) {
  if (!isFinite(n)) return '—';
  const s = (+n).toFixed(d).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

/* ---------------- geometry ---------------- */
export function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const L = dx * dx + dy * dy;
  let t = L ? ((px - x1) * dx + (py - y1) * dy) / L : 0;
  t = clamp(t, 0, 1);
  return hyp(px - (x1 + dx * t), py - (y1 + dy * t));
}
export function segPoint(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const L = dx * dx + dy * dy;
  let t = L ? ((px - x1) * dx + (py - y1) * dy) / L : 0;
  t = clamp(t, 0, 1);
  return [x1 + dx * t, y1 + dy * t];
}
export function rotPt(x, y, cx, cy, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
}
export function rectsIntersect(a, b) {
  return !(a.x2 < b.x1 || b.x2 < a.x1 || a.y2 < b.y1 || b.y2 < a.y1);
}
export function unionRect(r, s) {
  if (!r) return { ...s };
  return {
    x1: Math.min(r.x1, s.x1), y1: Math.min(r.y1, s.y1),
    x2: Math.max(r.x2, s.x2), y2: Math.max(r.y2, s.y2),
  };
}

/* ---------------- colours ---------------- */
export function withAlpha(hex, a) {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const r = parseInt(n.slice(0, 2), 16), g = parseInt(n.slice(2, 4), 16), b = parseInt(n.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}
export function mix(hex, other, t) {
  const p = h => { const n = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(n.slice(i, i + 2), 16)); };
  const a = p(hex), b = p(other);
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

/* ---------------- expression engine ---------------- */
export const FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs,
  ln: Math.log, log: Math.log10, log2: Math.log2,
  exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round,
  sign: Math.sign, min: Math.min, max: Math.max, atan2: Math.atan2, pow: Math.pow,
};
const CONSTS = { pi: Math.PI, 'π': Math.PI, e: Math.E, tau: TAU };

function tokenize(src) {
  const s = String(src).replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/,/g, ',');
  const out = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++;
      out.push({ t: 'num', v: parseFloat(s.slice(i, j)) }); i = j; continue;
    }
    if (/[A-Za-z_πθαβγλμΔ]/.test(c)) {
      let j = i; while (j < s.length && /[A-Za-z0-9_πθαβγλμΔ]/.test(s[j])) j++;
      out.push({ t: 'id', v: s.slice(i, j) }); i = j; continue;
    }
    if ('+-*/^%(),'.includes(c)) { out.push({ t: c }); i++; continue; }
    throw new Error('bad char ' + c);
  }
  return out;
}

/* recursive-descent parser: expr := term (('+'|'-') term)* */
function parse(tokens) {
  let p = 0;
  const peek = () => tokens[p];
  const eat = t => { if (tokens[p] && tokens[p].t === t) { p++; return true; } return false; };

  function parseExpr() {
    let node = parseTerm();
    while (peek() && (peek().t === '+' || peek().t === '-')) {
      const op = tokens[p++].t;
      node = { k: 'bin', op, a: node, b: parseTerm() };
    }
    return node;
  }
  function startsPrimary(tok) {
    return tok && (tok.t === 'num' || tok.t === 'id' || tok.t === '(');
  }
  function parseTerm() {
    let node = parseUnary();
    for (;;) {
      const tok = peek();
      if (!tok) break;
      if (tok.t === '*' || tok.t === '/' || tok.t === '%') {
        const op = tokens[p++].t; node = { k: 'bin', op, a: node, b: parseUnary() }; continue;
      }
      // implicit multiplication: 2x, 3(x+1), x sin(x)
      if (startsPrimary(tok)) { node = { k: 'bin', op: '*', a: node, b: parseUnary() }; continue; }
      break;
    }
    return node;
  }
  function parseUnary() {
    if (eat('-')) return { k: 'neg', a: parseUnary() };
    if (eat('+')) return parseUnary();
    return parsePower();
  }
  function parsePower() {
    const base = parseAtom();
    if (peek() && peek().t === '^') { p++; return { k: 'bin', op: '^', a: base, b: parseUnary() }; }
    return base;
  }
  function parseAtom() {
    const tok = tokens[p];
    if (!tok) throw new Error('unexpected end');
    if (tok.t === 'num') { p++; return { k: 'num', v: tok.v }; }
    if (tok.t === '(') {
      p++; const e = parseExpr();
      if (!eat(')')) throw new Error('missing )');
      return e;
    }
    if (tok.t === 'id') {
      p++;
      const name = tok.v;
      if (peek() && peek().t === '(' && FUNCS[name]) {
        p++;
        const args = [];
        if (peek() && peek().t !== ')') {
          args.push(parseExpr());
          while (eat(',')) args.push(parseExpr());
        }
        if (!eat(')')) throw new Error('missing )');
        return { k: 'call', name, args };
      }
      return { k: 'var', name };
    }
    throw new Error('unexpected ' + tok.t);
  }
  const ast = parseExpr();
  if (p < tokens.length) throw new Error('trailing input');
  return ast;
}

export function compile(src) {
  const ast = parse(tokenize(src));
  const f = (vars = {}) => {
    const ev = n => {
      switch (n.k) {
        case 'num': return n.v;
        case 'var': {
          const nm = n.name;
          if (nm in vars) return vars[nm];
          if (nm.toLowerCase() in vars) return vars[nm.toLowerCase()];
          if (nm in CONSTS) return CONSTS[nm];
          if (nm.toLowerCase() in CONSTS) return CONSTS[nm.toLowerCase()];
          if (nm === 'X') return vars.x;
          return NaN;
        }
        case 'neg': return -ev(n.a);
        case 'bin': {
          const a = ev(n.a), b = ev(n.b);
          switch (n.op) {
            case '+': return a + b; case '-': return a - b;
            case '*': return a * b; case '/': return a / b;
            case '%': return a % b; case '^': return Math.pow(a, b);
          }
          return NaN;
        }
        case 'call': return FUNCS[n.name](...n.args.map(ev));
      }
      return NaN;
    };
    return ev(ast);
  };
  f.ast = ast;
  f.vars = collectVars(ast);
  return f;
}

function collectVars(node, out = new Set()) {
  if (!node) return out;
  if (node.k === 'var') {
    const n = node.name;
    if (!(n in CONSTS) && !(n.toLowerCase() in CONSTS)) out.add(n);
  } else if (node.k === 'bin') { collectVars(node.a, out); collectVars(node.b, out); }
  else if (node.k === 'neg') collectVars(node.a, out);
  else if (node.k === 'call') node.args.forEach(a => collectVars(a, out));
  return out;
}

/** parameters = variables other than the plot axes */
export function paramNames(compiled, axisVars = ['x', 'y']) {
  return [...(compiled.vars || [])].filter(v => !axisVars.includes(v.toLowerCase()));
}

/** split "lhs = rhs" into a difference function for implicit plotting */
export function compileEquation(src, axisVars = ['x', 'y']) {
  const parts = String(src).split('=');
  if (parts.length === 2) {
    const a = compile(parts[0]), b = compile(parts[1]);
    const f = vars => a(vars) - b(vars);
    f.vars = new Set([...(a.vars || []), ...(b.vars || [])]);
    f.implicit = true;
    return f;
  }
  const f = compile(src);
  f.implicit = false;
  return f;
}
