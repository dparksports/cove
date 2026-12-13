import assert from 'node:assert/strict';
import {
  splitName, uniqueName, compareEntries, parentRel, baseName, joinRel, formatBytes, esc,
  previewKind, mimeFor,
} from '../ui/core.mjs';

assert.equal(previewKind('notes.md'), 'text');
assert.equal(previewKind('shot.PNG'), 'image');
assert.equal(previewKind('app.exe'), null);
assert.equal(mimeFor('photo.jpg'), 'image/jpeg');
assert.equal(mimeFor('unknown.bin'), 'application/octet-stream');

assert.deepEqual(splitName('.profile'), { base: '.profile', ext: '' });
assert.deepEqual(splitName('a.tar.gz'), { base: 'a.tar', ext: 'gz' });

assert.equal(uniqueName(['a.txt'], 'a.txt'), 'a (2).txt');
assert.equal(uniqueName(['a.txt', 'a (2).txt'], 'a.txt'), 'a (3).txt');
assert.equal(uniqueName([], 'folder'), 'folder');
assert.equal(uniqueName(['folder'], 'folder'), 'folder (2)');

const d = { kind: 'dir', name: 'z' };
const f = { kind: 'file', name: 'a' };
assert.equal(compareEntries(d, f), -1, 'dirs sort first');
assert.equal(compareEntries(f, d), 1);
assert.equal(compareEntries({ kind: 'file', name: 'B' }, { kind: 'file', name: 'a' }), 1);

assert.equal(parentRel('Documents/a/b.txt'), 'Documents/a');
assert.equal(parentRel('top.txt'), '');
assert.equal(baseName('Documents/a/b.txt'), 'b.txt');
assert.equal(joinRel('Documents', 'x.txt'), 'Documents/x.txt');
assert.equal(joinRel('', 'x.txt'), 'x.txt');

assert.equal(formatBytes(0), '0 B');
assert.equal(formatBytes(999), '999 B');
assert.equal(formatBytes(1024), '1.0 KB');
assert.equal(formatBytes(1536), '1.5 KB');
assert.equal(formatBytes(10 * 1024 * 1024), '10 MB');

assert.equal(esc('a<b>&"c"'), 'a&lt;b&gt;&amp;&quot;c&quot;');

console.log('core.mjs: all tests passed');
