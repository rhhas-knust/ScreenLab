// Developer tool: list every English text marked for translation, i.e. the
// string literals inside t(…), tn(…) and tx(…) calls, plus the label lists
// in src/lib/i18n/dynamic.ts. Used by the dictionary completeness test.
//   node scripts/i18n-keys.mjs            → JSON array of keys
//   node scripts/i18n-keys.mjs --missing  → keys missing from each dictionary
import fs from 'node:fs';
import path from 'node:path';

const LABEL_SOURCES = [
  ['lib/research/studio.ts', 'label'],
  ['lib/api/research.ts', 'label'],
  ['lib/api/methods.ts', 'label'],
  ['research/StatusBadge.tsx', 'label'],
  ['methods/PrismaTab.tsx', 'label|hint'],
  ['methods/ProsperoTab.tsx', 'text'],
  ['screening/FacetsPanel.tsx', 'label'],
  ['components/TeamSection.tsx', 'owner|reviewer|viewer'],
  ['components/BackupsSection.tsx', 'auto|manual|before_restore'],
];

export function collectKeys(root = 'src') {
  const keys = new Set();
  const walk = (d) => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) { if (!/i18n$/.test(p)) walk(p); continue; }
      if (!/\.(tsx?|mjs)$/.test(f)) continue;
      const s = fs.readFileSync(p, 'utf8');
      if (!/from ['"][./]*(lib\/)?i18n['"]/.test(s)) continue;
      for (const m of s.matchAll(/(?<![\w.])t[nx]?\(/g)) {
        // the call's argument text, up to its closing parenthesis
        let depth = 0, i = m.index + m[0].length - 1, quote = null;
        for (; i < s.length; i++) {
          const c = s[i];
          if (quote) { if (c === '\\') { i++; continue; } if (c === quote) quote = null; continue; }
          if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
          if (c === '(') depth++;
          else if (c === ')') { depth--; if (!depth) break; }
        }
        const args = s.slice(m.index + m[0].length, i);
        // the key arguments only: the text of t()/tx(), the two texts of tn(); not the {values}
        const parts = [];
        let d = 0, q2 = null, start = 0;
        for (let j = 0; j < args.length; j++) {
          const c = args[j];
          if (q2) { if (c === '\\') { j++; continue; } if (c === q2) q2 = null; continue; }
          if (c === "'" || c === '"' || c === '`') { q2 = c; continue; }
          if ('([{'.includes(c)) d++;
          else if (')]}'.includes(c)) d--;
          else if (c === ',' && d === 0) { parts.push(args.slice(start, j)); start = j + 1; }
        }
        parts.push(args.slice(start));
        const keyArgs = m[0].startsWith('tn') ? parts.slice(1, 3) : parts.slice(0, 1);
        // literals of this call only (nested t() calls are found on their own)
        const flat = keyArgs.join(',').replace(/(?<![\w.])t[nx]?\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, '');
        for (const lit of flat.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) {
          const k = lit[1].replace(/\\(.)/g, '$1');
          // skip code values such as 'full_text' or 'title_abstract'
          if (/[A-Za-z]{2,}/.test(k) && !/^[a-z]+(_[a-z]+)+$/.test(k)) keys.add(k);
        }
      }
    }
  };
  walk(root);
  // Label lists translated where they are shown, with t(x.label).
  for (const [file, prop] of LABEL_SOURCES) {
    const s = fs.readFileSync(path.join(root, file), 'utf8');
    for (const m of s.matchAll(new RegExp(`\\b(?:${prop}): '((?:[^'\\\\\\n]|\\\\.)*)'`, 'g'))) keys.add(m[1].replace(/\\(.)/g, '$1'));
  }
  const dyn = fs.readFileSync(path.join(root, 'lib/i18n/dynamic.ts'), 'utf8');
  for (const lit of dyn.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) keys.add(lit[1].replace(/\\(.)/g, '$1'));
  return [...keys].sort();
}

if (process.argv[1] && process.argv[1].endsWith('i18n-keys.mjs')) {
  const keys = collectKeys();
  if (process.argv.includes('--missing')) {
    for (const l of ['fr', 'es', 'pt', 'ar']) {
      const d = fs.readFileSync(`src/lib/i18n/${l}.ts`, 'utf8');
      const have = new Set([...d.matchAll(/^\s*'((?:[^'\\]|\\.)*)':/gm)].map((m) => m[1].replace(/\\(.)/g, '$1')));
      const miss = keys.filter((k) => !have.has(k));
      console.log(`${l}: ${keys.length - miss.length}/${keys.length}${miss.length ? `, missing ${miss.length}` : ''}`);
    }
  } else console.log(JSON.stringify(keys, null, 1));
}
