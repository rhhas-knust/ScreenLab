// Developer tool: wrap user-facing English text in t() for translation.
//   node scripts/i18n-wrap.mjs src/pages/ProjectsPage.tsx [more files…]
// It handles:
//  - JSX text, including sentences mixed with {expressions} and inline
//    elements (<strong>, <Link>…), which become t('… {x} …', { x }) or
//    tx('… {link} …', { link: <Link…/> });
//  - text in ternaries, `??` fallbacks and template strings inside JSX, in the
//    label/title/placeholder/aria-label/hint/alt/description/empty attributes,
//    and in arguments of toast(), setError(), setMsg(), confirm()…;
//    `${n === 1 ? '' : 's'}` plurals become tn(n, one, many).
// Anything it cannot convert safely is listed for doing by hand.
// Adds `import { t, tn, tx } from '…/lib/i18n'` as needed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
// TypeScript 7 (the project's) has no JS API; use a classic TypeScript for parsing (TS_LIB to override).
const ts = createRequire(import.meta.url)(process.env.TS_LIB ?? '/opt/node-tools/node_modules/typescript');

const ATTRS = new Set(['label', 'title', 'placeholder', 'aria-label', 'hint', 'alt', 'description', 'empty', 'sub', 'note', 'heading', 'subtitle', 'caption', 'tooltip', 'confirmLabel', 'help', 'emptyText', 'message']);
const CALLS = /^(toast|setError|setErr|setMsg|setMessage|setNote|setInfo|setNotice|setWarning|confirm|alert|prompt)$/;
const INLINE = new Set(['strong', 'em', 'b', 'i', 'a', 'Link', 'span', 'br', 'u', 'mark', 'kbd', 'code', 'sup', 'sub', 'abbr']);
const SKIP_PARENTS = new Set(['pre', 'code', 'script', 'style', 'kbd', 'option']);
const wordy = (s) => /[A-Za-z]{2,}/.test(s) && !/\n/.test(s);
const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const isT = (e) => ts.isCallExpression(e) && ts.isIdentifier(e.expression) && /^t[nx]?$/.test(e.expression.text);

/** JSX's own whitespace rule: lines are trimmed where they meet a line break; blank lines vanish. */
function jsxClean(raw) {
  const lines = raw.split(/\r?\n/);
  if (lines.length === 1) return raw;
  return lines.map((l, i) => {
    let s = l;
    if (i > 0) s = s.replace(/^[ \t]+/, '');
    if (i < lines.length - 1) s = s.replace(/[ \t]+$/, '');
    return s;
  }).filter((s) => s.length).join(' ');
}

function hasJsx(n) {
  let found = false;
  const v = (x) => { if (found) return; if (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x) || ts.isJsxFragment(x) || ts.isArrowFunction(x) || ts.isFunctionExpression(x)) { found = true; return; } ts.forEachChild(x, v); };
  v(n);
  return found;
}

for (const file of process.argv.slice(2)) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const used = new Set();
  const manual = [];

  // Source text of a node with the edits found inside it applied.
  const rewrite = (node) => {
    const edits = [];
    ts.forEachChild(node, (c) => visit(c, edits));
    let out = src.slice(node.getStart(sf), node.getEnd());
    const base = node.getStart(sf);
    for (const [s, e, r] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, s - base) + r + out.slice(e - base);
    return out;
  };

  const nameFor = (e, taken) => {
    let n = 'v';
    let x = e;
    while (ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x)) x = x.expression;
    if (ts.isCallExpression(x) && x.arguments.length >= 1 && !isT(x)) x = x.arguments[0];
    if (ts.isPropertyAccessExpression(x) && x.name.text === 'length') n = 'n';
    else if (ts.isPropertyAccessExpression(x)) n = x.name.text;
    else if (ts.isIdentifier(x)) n = x.text;
    n = n.replace(/\W/g, '') || 'v';
    let k = n, i = 2;
    while (taken.has(k)) k = `${n}${i++}`;
    taken.add(k);
    return k;
  };

  /** A plural span: `x === 1 ? '' : 's'` (or the reverse). Returns [countExpr, oneSuffix, manySuffix]. */
  const pluralSpan = (e) => {
    if (!ts.isConditionalExpression(e)) return null;
    const a = e.whenTrue, b = e.whenFalse;
    if (!ts.isStringLiteral(a) || !ts.isStringLiteral(b) || a.text.length > 3 || b.text.length > 3 || wordy(a.text) && a.text.length > 2) return null;
    const c = e.condition;
    if (!ts.isBinaryExpression(c) || !ts.isNumericLiteral(c.right) || c.right.text !== '1') return null;
    const op = c.operatorToken.kind;
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) return [c.left, a.text, b.text];
    if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.GreaterThanToken) return [c.left, b.text, a.text];
    return null;
  };

  /** Translated source for a text-valued expression, or null when it holds no text to translate. */
  const gen = (e) => {
    if (ts.isParenthesizedExpression(e)) { const g = gen(e.expression); return g && `(${g})`; }
    if ((ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e))) {
      if (!wordy(e.text) || /[{}]/.test(e.text)) return null;
      const core = e.text.trim();
      if (core === e.text) return `t(${q(core)})`;
      // keep the spacing outside the translation: ' ' + t('…')
      const lead = e.text.match(/^\s*/)[0], trail = e.text.match(/\s*$/)[0];
      return [lead && q(lead), `t(${q(core)})`, trail && q(trail)].filter(Boolean).join(' + ');
    }
    if (ts.isConditionalExpression(e)) {
      const a = gen(e.whenTrue), b = gen(e.whenFalse);
      if (!a && !b) return null;
      return `${src.slice(e.condition.getStart(sf), e.condition.getEnd())} ? ${a ?? rewrite(e.whenTrue)} : ${b ?? rewrite(e.whenFalse)}`;
    }
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
      const b = gen(e.right);
      return b ? `${rewrite(e.left)} ${e.operatorToken.getText(sf)} ${b}` : null;
    }
    if (ts.isTemplateExpression(e)) {
      const statics = [e.head.text, ...e.templateSpans.map((s) => s.literal.text)];
      if (!wordy(statics.join(' ')) || statics.some((s) => /[{}]/.test(s))) return null;
      const taken = new Set();
      const plural = e.templateSpans.map((s) => pluralSpan(s.expression));
      if (plural.filter(Boolean).length > 1) { manual.push(e.getText(sf).slice(0, 60)); return null; }
      const pIdx = plural.findIndex(Boolean);
      let one = e.head.text, many = e.head.text;
      const vars = [];
      e.templateSpans.forEach((s, i) => {
        if (i === pIdx) { one += plural[i][1]; many += plural[i][2]; }
        else {
          const name = nameFor(s.expression, taken);
          const val = gen(s.expression) ?? rewrite(s.expression);
          vars.push(name === val ? name : `${name}: ${val}`);
          one += `{${name}}`; many += `{${name}}`;
        }
        one += s.literal.text; many += s.literal.text;
      });
      if (one.trim() !== one || many.trim() !== many) return null; // leading/trailing spaces are layout, not text
      const varSrc = vars.length ? `, { ${vars.join(', ')} }` : '';
      if (pIdx >= 0) {
        used.add('tn');
        const cnt = plural[pIdx][0];
        return `tn(${rewrite(cnt)}, ${q(one)}, ${q(many)}${varSrc})`;
      }
      return `t(${q(one)}${varSrc})`;
    }
    return null;
  };

  /** Convert a JSX element's children when they read as one sentence. Returns true when handled. */
  const sentence = (n, edits) => {
    const tag = ts.isJsxElement(n) ? n.openingElement.tagName.getText(sf) : '';
    if (SKIP_PARENTS.has(tag)) return true;
    const kids = n.children.filter((c) => !(ts.isJsxText(c) && !jsxClean(c.getFullText(sf)).trim() && c.getFullText(sf).includes('\n')));
    const texts = kids.filter((c) => ts.isJsxText(c));
    if (!texts.some((c) => wordy(c.getFullText(sf)))) return false;
    if (kids.length === 1) return false; // plain text: handled as JSX text
    for (const c of kids) {
      if (ts.isJsxText(c)) continue;
      if (ts.isJsxExpression(c)) {
        if (!c.expression) return false;
        if (isT(c.expression) || hasJsx(c.expression)) return false;
        continue;
      }
      if ((ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c))) {
        const name = (ts.isJsxElement(c) ? c.openingElement.tagName : c.tagName).getText(sf);
        if (!INLINE.has(name)) return false;
        continue;
      }
      return false;
    }
    let text = '';
    const vars = [];
    const nodes = [];
    const taken = new Set();
    for (const c of n.children) {
      if (ts.isJsxText(c)) { text += jsxClean(c.getFullText(sf)); continue; }
      if (ts.isJsxExpression(c)) {
        if (!c.expression) continue;
        if ((ts.isStringLiteral(c.expression) || ts.isNoSubstitutionTemplateLiteral(c.expression)) && !wordy(c.expression.text)) { text += c.expression.text; continue; }
        const name = nameFor(c.expression, taken);
        const val = gen(c.expression) ?? rewrite(c.expression);
        vars.push(name === val ? name : `${name}: ${val}`);
        text += `{${name}}`;
        continue;
      }
      let name = 'b', i = 2;
      while (taken.has(name)) name = `b${i++}`;
      taken.add(name);
      nodes.push(`${name}: ${rewrite(c)}`);
      text += `{${name}}`;
    }
    const lead = text.match(/^\s*/)[0] ? "{' '}" : '';
    const trail = text.match(/\s*$/)[0] ? "{' '}" : '';
    const key = text.replace(/\s+/g, ' ').trim();
    if (!wordy(key.replace(/\{\w+\}/g, ''))) return false;
    let call;
    if (nodes.length) { used.add('tx'); call = `tx(${q(key)}, { ${[...vars, ...nodes].join(', ')} })`; }
    else call = `t(${q(key)}${vars.length ? `, { ${vars.join(', ')} }` : ''})`;
    const first = n.children[0], last = n.children[n.children.length - 1];
    const leadNl = ts.isJsxText(first) && /^\s*\n/.test(first.getFullText(sf)) ? first.getFullText(sf).match(/^\s*/)[0] : '';
    const trailNl = ts.isJsxText(last) && /\n\s*$/.test(last.getFullText(sf)) ? last.getFullText(sf).match(/\s*$/)[0] : '';
    edits.push([first.getFullStart(), last.getEnd(), `${leadNl}${leadNl ? '' : lead}{${call}}${trailNl}${trailNl ? '' : trail}`]);
    used.add('t');
    return true;
  };

  function visit(n, edits) {
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      if (sentence(n, edits)) {
        // attributes of the opening tag still need a look
        if (ts.isJsxElement(n)) visit(n.openingElement, edits);
        return;
      }
    }
    if (ts.isJsxText(n)) {
      const raw = n.getFullText(sf);
      const text = jsxClean(raw).replace(/\s+/g, ' ').trim();
      if (text && wordy(text)) {
        const parentTag = ts.isJsxElement(n.parent) ? n.parent.openingElement.tagName.getText(sf) : '';
        if (SKIP_PARENTS.has(parentTag) && parentTag !== 'option') return;
        const lead = raw.match(/^\s*/)[0], trail = raw.match(/\s*$/)[0];
        const keepL = lead.includes('\n') ? lead : lead ? "{' '}" : '';
        const keepT = trail.includes('\n') ? trail : trail ? "{' '}" : '';
        edits.push([n.getFullStart(), n.getEnd(), `${keepL}{t(${q(text)})}${keepT}`]);
        used.add('t');
        if (/\{|\}/.test(text)) manual.push(text);
      }
      return;
    }
    if (ts.isJsxExpression(n) && n.expression && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) {
      const g = gen(n.expression);
      if (g) { edits.push([n.expression.getStart(sf), n.expression.getEnd(), g]); used.add('t'); return; }
    }
    if (ts.isJsxAttribute(n) && n.initializer && ATTRS.has(n.name.getText(sf))) {
      const init = n.initializer;
      if (ts.isStringLiteral(init)) {
        if (wordy(init.text)) { edits.push([init.getStart(sf), init.getEnd(), `{t(${q(init.text)})}`]); used.add('t'); }
        return;
      }
      if (ts.isJsxExpression(init) && init.expression) {
        const g = gen(init.expression);
        if (g) { edits.push([init.expression.getStart(sf), init.expression.getEnd(), g]); used.add('t'); return; }
      }
    }
    if (ts.isCallExpression(n) && isT(n)) {
      for (const a of n.arguments) {
        if (!ts.isObjectLiteralExpression(a)) continue;
        for (const p of a.properties) {
          if (!ts.isPropertyAssignment(p)) continue;
          const g = gen(p.initializer);
          if (g) { edits.push([p.initializer.getStart(sf), p.initializer.getEnd(), g]); used.add('t'); }
          else ts.forEachChild(p.initializer, (c) => visit(c, edits));
        }
      }
      return;
    }
    if (ts.isCallExpression(n) && !isT(n)) {
      const name = ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : '';
      if (CALLS.test(name)) {
        n.arguments.forEach((a, i) => {
          if (i === 0) {
            const g = gen(a);
            if (g) { edits.push([a.getStart(sf), a.getEnd(), g]); used.add('t'); return; }
          }
          if (ts.isObjectLiteralExpression(a)) {
            // toast(…, { action: { label: 'Undo' } })
            const walk = (o) => o.properties.forEach((p) => {
              if (!ts.isPropertyAssignment(p)) return;
              if (ts.isObjectLiteralExpression(p.initializer)) return walk(p.initializer);
              if (p.name.getText(sf) === 'label') { const g = gen(p.initializer); if (g) { edits.push([p.initializer.getStart(sf), p.initializer.getEnd(), g]); used.add('t'); } }
            });
            walk(a);
            return;
          }
          ts.forEachChild(a, (c) => visit(c, edits));
        });
        ts.forEachChild(n.expression, (c) => visit(c, edits));
        return;
      }
    }
    ts.forEachChild(n, (c) => visit(c, edits));
  }

  const edits = [];
  visit(sf, edits);
  if (!edits.length) { console.log(`${file}: nothing to wrap`); continue; }
  let out = src;
  for (const [s, e, r] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, s) + r + out.slice(e);
  const need = ['t', 'tn', 'tx'].filter((x) => used.has(x));
  const impRe = /import \{([^}]*)\} from (['"][./]*lib\/i18n['"]);?\n/;
  const m = out.match(impRe);
  if (m) {
    const have = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    const all = [...new Set([...have, ...need])].sort();
    out = out.replace(impRe, `import { ${all.join(', ')} } from ${m[2]};\n`);
  } else {
    const rel = path.relative(path.dirname(file), 'src/lib/i18n').replace(/\\/g, '/');
    const imp = `import { ${need.join(', ')} } from '${rel.startsWith('.') ? rel : `./${rel}`}';\n`;
    const lastImport = [...out.matchAll(/^import [\s\S]*?;\n/gm)].pop();
    out = lastImport ? out.slice(0, lastImport.index + lastImport[0].length) + imp + out.slice(lastImport.index + lastImport[0].length) : imp + out;
  }
  fs.writeFileSync(file, out);
  console.log(`${file}: ${edits.length} edits${manual.length ? `; by hand: ${manual.map((x) => JSON.stringify(x.slice(0, 50))).join(', ')}` : ''}`);
}
