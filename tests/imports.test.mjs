// Static cross-module import validation — catches dead UIs like the v0.6
// 'slugify' import bug that node --check cannot see (import errors are
// load-time failures that kill the whole module graph in the webview).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const uiDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui');

// collect exports per module
const exportsByFile = new Map();
for (const f of readdirSync(uiDir)) {
  if (!/\.(mjs|js)$/.test(f)) continue;
  const src = readFileSync(join(uiDir, f), 'utf8');
  const names = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (name) names.add(name);
    }
  }
  exportsByFile.set(f, names);
}

// validate every named import in ui/*.js resolves against its target module
let checked = 0;
const problems = [];
for (const f of readdirSync(uiDir)) {
  if (!/\.js$/.test(f)) continue;
  const src = readFileSync(join(uiDir, f), 'utf8');
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"](\.\/[^'"]+)['"]/g)) {
    const target = m[2].replace('./', '');
    const available = exportsByFile.get(target);
    if (!available) {
      problems.push(`${f}: imports from unknown module "${target}"`);
      continue;
    }
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (!name) continue;
      checked++;
      if (!available.has(name)) {
        problems.push(`${f}: imports "${name}" from "${target}" — NOT EXPORTED (kills the whole UI)`);
      }
    }
  }
}

assert.equal(problems.length, 0, '\n' + problems.join('\n'));
console.log(`imports.test.mjs: ${checked} named imports across ui/ all resolve`);
