// Static DOM consistency check — every element id the JS references must exist
// in index.html. The second UI-death bug class (after imports.test.mjs): one
// $('#removed-element') in wireEvents aborts the whole wiring chain.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const uiDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const html = readFileSync(join(uiDir, 'index.html'), 'utf8');

const htmlIds = new Set([...html.matchAll(/id="([\w-]+)"/g)].map((m) => m[1]));

const referenced = new Set();
for (const f of ['app.js', 'apps.js']) {
  const src = readFileSync(join(uiDir, f), 'utf8');
  for (const m of src.matchAll(/\$\('#([\w-]+)'\)/g)) referenced.add(m[1]);
  for (const m of src.matchAll(/getElementById\('([\w-]+)'\)/g)) referenced.add(m[1]);
}

// ids created at runtime via innerHTML (modal inputs), not present in index.html
const runtimeCreated = new Set(['pm-input', 'na-text']);

const missing = [...referenced].filter((id) => !htmlIds.has(id) && !runtimeCreated.has(id));
assert.equal(missing.length, 0, `ids referenced in JS but missing from index.html:\n${missing.join('\n')}`);

console.log(`dom.test.mjs: ${referenced.size} referenced ids all exist in index.html`);
