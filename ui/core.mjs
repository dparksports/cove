// Cove — pure UI logic. No DOM, no Tauri: importable from Node for CI tests.

export function splitName(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? { base: name.slice(0, i), ext: name.slice(i + 1) } : { base: name, ext: '' };
}

// next free "name (2)", "name (3)" … given existing names
export function uniqueName(existing, name) {
  const set = existing instanceof Set ? existing : new Set(existing);
  if (!set.has(name)) return name;
  const { base, ext } = splitName(name);
  for (let n = 2; ; n++) {
    const c = ext ? `${base} (${n}).${ext}` : `${base} (${n})`;
    if (!set.has(c)) return c;
  }
}

// dirs first, then case-insensitive name
export function compareEntries(a, b) {
  if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
  const an = a.name.toLowerCase();
  const bn = b.name.toLowerCase();
  return an < bn ? -1 : an > bn ? 1 : 0;
}

export function parentRel(rel) {
  const i = rel.lastIndexOf('/');
  return i <= 0 ? '' : rel.slice(0, i);
}

export function baseName(rel) {
  const i = rel.lastIndexOf('/');
  return i === -1 ? rel : rel.slice(i + 1);
}

export function joinRel(dir, name) {
  return dir ? `${dir}/${name}` : name;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

export function formatDate(secs) {
  if (!secs) return '';
  const d = new Date(secs * 1000);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function esc(s) {
  return s.replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

const TEXT_EXTS = new Set([
  'txt', 'md', 'json', 'js', 'mjs', 'csv', 'html', 'css', 'log', 'yml', 'yaml', 'toml', 'xml',
]);
const IMAGE_MIMES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
};

// 'text' | 'image' | 'pdf' | null
export function previewKind(name) {
  const { ext } = splitName(name.toLowerCase());
  if (TEXT_EXTS.has(ext)) return 'text';
  if (ext in IMAGE_MIMES) return 'image';
  if (ext === 'pdf') return 'pdf';
  return null;
}

export function mimeFor(name) {
  const { ext } = splitName(name.toLowerCase());
  return IMAGE_MIMES[ext] ?? 'application/octet-stream';
}
