// Cove Finder — v0.1 complete UI.
// Views: list (windowed), icons (chunk-paged), columns. Context menus,
// drag & drop (internal + external import), previews, Recents/Trash,
// search, settings (accent theme token).
import {
  joinRel, parentRel, baseName, compareEntries, formatBytes, formatDate,
  esc, previewKind, mimeFor, uniqueName,
} from './core.mjs';
import {
  openMyApps, launchApp, copyReceipt, rebuildFromReceipt, agentRequest, uninstallApp,
} from './apps.js';

const inv = (cmd, args = {}) => window.__TAURI__.core.invoke(cmd, args);
const $ = (s) => document.querySelector(s);

const ROW = 30;

const state = {
  home: true,          // smartphone-style home screen (icon launchpad)
  cwd: '',
  entries: [],
  history: [],
  future: [],
  selected: new Set(), // names within cwd (list/icons views)
  selCol: null,        // selected rel (columns view)
  view: 'list',
  special: null,       // null | 'apps' | 'recents' | 'trash' | 'search'
  searchHits: [],
  searchQuery: '',
  clipboard: null,     // {op:'copy'|'cut', rel}
  app: { accent: '#0a84ff', recents: [] },
};

// ---- click-to-paint instrumentation ------------------------------------
// markPaint() arms a timer at action start; render() logs the delta after
// the next two animation frames (input → layout → paint).
let paintArmed = 0;
function markPaint() {
  paintArmed = performance.now();
}
function logPaint(kind, meta) {
  const ms = +(performance.now() - paintArmed).toFixed(2);
  paintArmed = 0;
  inv('bench_log', { kind, ms, meta }).catch(() => {});
}

// ------------------------------------------------------------ utilities

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 2400);
}

// Capability API factory for app iframes (Tier 1/2): the injected app
// bootstrap calls this with its app dir; enforcement stays server-side.
window.__coveAppApiFactory = (dir) => ({
  read: (sub, rel) => inv('app_fs_read', { app: dir, sub, rel }).then((r) => r.content),
  write: (sub, rel, content) => inv('app_fs_write', { app: dir, sub, rel, content }),
  list: (sub) => inv('app_fs_list', { app: dir, sub }),
  notify: (msg) => toast(msg),
});

function relOf(name) {
  return joinRel(state.cwd, name);
}

function selectedRels() {
  return [...state.selected].map(relOf);
}

async function try_(p, label) {
  try {
    return await p;
  } catch (e) {
    toast(`${label}: ${e}`);
    return null;
  }
}

async function fileToB64(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < buf.length; i += CH) {
    bin += String.fromCharCode(...buf.subarray(i, i + CH));
  }
  return btoa(bin);
}

// ------------------------------------------------------------ app state

function applyAccent(hex) {
  state.app.accent = hex;
  document.documentElement.style.setProperty('--accent', hex);
}

async function bootAppState() {
  const saved = await try_(inv('state_load'), 'Could not load settings');
  if (saved && typeof saved === 'object') {
    if (typeof saved.accent === 'string') state.app.accent = saved.accent;
    if (Array.isArray(saved.recents)) state.app.recents = saved.recents;
    state.app.benchDone = saved.benchDone === true;
  }
  const ls = localStorage.getItem('cove.accent');
  if (ls) state.app.accent = ls;
  applyAccent(state.app.accent);
  return saved;
}

async function persistAppState() {
  localStorage.setItem('cove.accent', state.app.accent);
  await try_(inv('state_save', {
    v: {
      accent: state.app.accent,
      recents: state.app.recents,
      benchDone: state.app.benchDone === true,
    },
  }), 'Could not save settings');
}

async function pushRecent(rel) {
  state.app.recents = [rel, ...state.app.recents.filter((r) => r !== rel)].slice(0, 20);
  await persistAppState();
}

// ------------------------------------------------------------ navigation

async function load(rel, { push = true } = {}) {
  markPaint();
  const entries = await try_(inv('list_dir', { rel }), `Could not open “${rel}”`);
  if (entries === null) return;
  if (push && state.cwd !== rel) {
    state.history.push(state.cwd);
    state.future = [];
  }
  state.cwd = rel;
  state.entries = entries;
  state.selected.clear();
  state.selCol = null;
  state.special = null;
  state.home = false;
  render();
}

// smartphone home screen — icon launchpad, the startup view
function goHome() {
  markPaint();
  state.home = true;
  state.special = null;
  state.selected.clear();
  state.history = [];
  state.future = [];
  state.cwd = '';
  render();
}

function reload() {
  return load(state.cwd, { push: false });
}

function goBack() {
  if (!state.history.length) return;
  state.future.push(state.cwd);
  load(state.history.pop(), { push: false });
}

function goForward() {
  if (!state.future.length) return;
  state.history.push(state.cwd);
  load(state.future.pop(), { push: false });
}

async function showSpecial(kind) {
  state.home = false;
  if (kind === 'apps') {
    state.special = 'apps';
    state.selected.clear();
    await openMyApps();
  } else if (kind === 'recents') {
    state.special = 'recents';
    state.selected.clear();
    render();
  } else if (kind === 'trash') {
    const entries = await try_(inv('list_trash'), 'Could not read Trash');
    if (entries === null) return;
    state.special = 'trash';
    state.entries = entries;
    state.selected.clear();
    render();
  }
}

// ------------------------------------------------------------ modals

function showModal(html) {
  $('#modal-card').innerHTML = html;
  $('#modal').classList.remove('hidden');
}
function closeModal() {
  $('#modal').classList.add('hidden');
  $('#modal-card').innerHTML = '';
}

function promptModal(title, initial, okLabel, onOk) {  showModal(`
    <h3>${esc(title)}</h3>
    <input class="rename" id="pm-input" value="${esc(initial)}" spellcheck="false" />
    <div class="mrow">
      <button data-act="cancel">Cancel</button>
      <button data-act="ok" class="primary">${esc(okLabel)}</button>
    </div>`);
  const input = $('#pm-input');
  input.focus();
  input.select();
  const submit = () => {
    const v = input.value.trim();
    if (!v) return;
    closeModal();
    onOk(v);
  };
  input.onkeydown = (ev) => {
    if (ev.key === 'Enter') submit();
    if (ev.key === 'Escape') closeModal();
  };
  $('#modal-card').onclick = (ev) => {
    if (ev.target.dataset.act === 'cancel') closeModal();
    if (ev.target.dataset.act === 'ok') submit();
  };
}

function infoModal(name, e) {
  showModal(`
    <h3>${esc(name)}</h3>
    <pre>kind:     ${e.kind === 'dir' ? 'Folder' : 'File'}
size:     ${e.kind === 'file' ? formatBytes(e.size) : '--'}
modified: ${formatDate(e.mtime)}
where:    /${esc(state.cwd)}</pre>
    <div class="mrow"><button data-act="close" class="primary">OK</button></div>`);
  $('#modal-card').onclick = (ev) => {
    if (ev.target.dataset.act === 'close') closeModal();
  };
}

function previewModalText(name, content, truncated) {
  showModal(`
    <h3>${esc(name)}</h3>
    <pre>${esc(content)}${truncated ? '\n\n… (truncated)' : ''}</pre>
    <div class="mrow"><button data-act="close" class="primary">Close</button></div>`);
  $('#modal-card').onclick = (ev) => {
    if (ev.target.dataset.act === 'close') closeModal();
  };
}

function previewModalImage(name, b64) {
  showModal(`
    <h3>${esc(name)}</h3>
    <img class="preview-img" src="data:${mimeFor(name)};base64,${b64}" alt="${esc(name)}" />
    <div class="mrow"><button data-act="close" class="primary">Close</button></div>`);
  $('#modal-card').onclick = (ev) => {
    if (ev.target.dataset.act === 'close') closeModal();
  };
}

function settingsModal() {
  const swatches = ['#0a84ff', '#5e5ce6', '#bf5af2', '#ff375f', '#ff9f0a', '#30d158', '#8e8e93'];
  showModal(`
    <h3>Appearance</h3>
    <p style="color:var(--text-dim)">Accent — apps rebuilt from receipts will wear this too.</p>
    <div class="swatches">
      ${swatches.map((c) => `<div class="sw ${c === state.app.accent ? 'on' : ''}" data-c="${c}" style="background:${c}"></div>`).join('')}
    </div>
    <div class="mrow"><button data-act="close" class="primary">Done</button></div>`);
  $('#modal-card').onclick = (ev) => {
    const c = ev.target.dataset.c;
    if (c) {
      applyAccent(c);
      persistAppState();
      document.querySelectorAll('#modal-card .sw').forEach((el) => el.classList.toggle('on', el.dataset.c === c));
    }
    if (ev.target.dataset.act === 'close') closeModal();
  };
}

// ------------------------------------------------------------ previews

function confirmModal(message, onYes) {
  const card = document.getElementById('modal-card');
  card.innerHTML = `
    <h3>${esc(message)}</h3>
    <div class="mrow">
      <button data-act="cancel">Cancel</button>
      <button data-act="ok" class="primary">Confirm</button>
    </div>`;
  document.getElementById('modal').classList.remove('hidden');
  card.onclick = (ev) => {
    if (ev.target.dataset.act === 'cancel') document.getElementById('modal').classList.add('hidden');
    if (ev.target.dataset.act === 'ok') { document.getElementById('modal').classList.add('hidden'); onYes(); }
  };
}

// New App… — plain-language description OR a pasted receipt (receipt/v1)
function newAppDialog() {
  const card = document.getElementById('modal-card');
  card.innerHTML = `
    <h3>New App</h3>
    <p style="color:var(--text-dim)">Describe it in a sentence — or paste a receipt from someone else.</p>
    <textarea id="na-text" rows="4" style="width:100%;font:inherit;padding:8px;border:1px solid var(--border);border-radius:8px;outline:none" placeholder="a habit tracker with streaks and a weekly view"></textarea>
    <div class="mrow">
      <button data-act="cancel">Cancel</button>
      <button data-act="ok" class="primary">Build with Agent</button>
    </div>`;
  document.getElementById('modal').classList.remove('hidden');
  const ta = document.getElementById('na-text');
  ta.focus();
  const submit = () => {
    const v = ta.value.trim();
    if (!v) return;
    document.getElementById('modal').classList.add('hidden');
    if (v.startsWith('receipt/')) rebuildFromReceipt(v);
    else agentRequest('new-app', v);
  };
  ta.onkeydown = (ev) => { if (ev.key === 'Escape') document.getElementById('modal').classList.add('hidden'); };
  card.onclick = (ev) => {
    if (ev.target.dataset.act === 'cancel') document.getElementById('modal').classList.add('hidden');
    if (ev.target.dataset.act === 'ok') submit();
  };
}

async function openRel(rel) {
  const name = baseName(rel);
  const kind = previewKind(name);
  if (kind === null) {
    toast(`No viewer yet for “${name.split('.').pop() || name}” files`);
    return;
  }
  if (kind === 'pdf') {
    const b64 = await try_(inv('read_file_b64', { rel }), 'Could not read PDF');
    if (b64) {
      const card = document.getElementById('modal-card');
      card.innerHTML = `
        <h3>${esc(name)}</h3>
        <iframe src="data:application/pdf;base64,${b64}" style="width:100%;height:58vh;border:0;border-radius:8px;background:#fff"></iframe>
        <div class="mrow"><button data-act="close" class="primary">Close</button></div>`;
      document.getElementById('modal').classList.remove('hidden');
      card.onclick = (ev) => {
        if (ev.target.dataset.act === 'close') closeModal();
      };
      pushRecent(rel);
    }
    return;
  }
  if (kind === 'text') {
    const f = await try_(inv('read_text_file', { rel }), 'Could not read file');
    if (f) {
      previewModalText(name, f.content, f.truncated);
      pushRecent(rel);
    }
  } else {
    const b64 = await try_(inv('read_file_b64', { rel }), 'Could not read image');
    if (b64) {
      previewModalImage(name, b64);
      pushRecent(rel);
    }
  }
}

// ------------------------------------------------------------ file ops

function newFolder() {
  promptModal('New Folder', 'untitled folder', 'Create', async (name) => {
    await try_(inv('mkdir', { rel: joinRel(state.cwd, name) }), 'Could not create folder');
    reload();
  });
}

function newFile() {
  promptModal('New Text File', 'untitled.txt', 'Create', async (name) => {
    await try_(inv('write_text_file', { rel: joinRel(state.cwd, name), content: '' }), 'Could not create file');
    reload();
  });
}

function renameSelected(rowName) {
  promptModal('Rename', rowName, 'Rename', async (newName) => {
    const err = await try_(inv('rename_entry', { rel: relOf(rowName), newName }), 'Rename failed');
    if (err === null) {
      state.selected.clear();
      state.selected.add(newName);
      reload();
    }
  });
}

async function trashSelection(rowName) {
  const names = rowName ? [rowName] : [...state.selected];
  if (!names.length) return;
  for (const n of names) {
    const err = await try_(inv('trash_entry', { rel: relOf(n) }), `Could not trash “${n}”`);
    if (err !== null) return;
  }
  state.selected.clear();
  reload();
}

function copySelection(op) {
  if (!state.selected.size) return;
  const name = [...state.selected][0];
  state.clipboard = { op, rel: relOf(name) };
  toast(op === 'copy' ? `Copied “${name}”` : `Cut “${name}”`);
}

async function pasteInto(dirRel) {
  if (!state.clipboard) return;
  const { op, rel } = state.clipboard;
  const label = baseName(rel);
  const cmd = op === 'copy' ? 'copy_entry' : 'move_entry';
  const err = await try_(inv(cmd, { relFrom: rel, relToDir: dirRel }), `Paste failed for “${label}”`);
  if (err === null) {
    if (op === 'cut') state.clipboard = null;
    reload();
  }
}

// ------------------------------------------------------------ context menu

function showMenu(x, y, items) {
  const m = $('#ctxmenu');
  m.innerHTML = '';
  for (const it of items) {
    if (it === 'sep') {
      const s = document.createElement('div');
      s.className = 'sep';
      m.appendChild(s);
      continue;
    }
    const d = document.createElement('div');
    d.className = 'mi' + (it.disabled ? ' disabled' : '');
    d.innerHTML = `<span>${esc(it.label)}</span>${it.hint ? `<span style="color:var(--text-dim)">${esc(it.hint)}</span>` : ''}`;
    if (!it.disabled) d.onclick = () => { hideMenu(); it.fn(); };
    m.appendChild(d);
  }
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = `${Math.min(x, window.innerWidth - r.width - 8)}px`;
  m.style.top = `${Math.min(y, window.innerHeight - r.height - 8)}px`;
}

function hideMenu() {
  $('#ctxmenu').classList.add('hidden');
}

function menuFor(targetRow) {
  if (!targetRow) {
    return [
      { label: 'New App…', hint: 'agent', fn: newAppDialog },
      { label: 'New Folder', fn: newFolder },
      { label: 'New Text File', fn: newFile },
      'sep',
      { label: 'Paste', disabled: !state.clipboard, fn: () => pasteInto(state.cwd) },
    ];
  }
  const { name, kind } = targetRow.dataset;
  const isDir = kind === 'dir';
  const items = [];
  if (isDir) items.push({ label: 'Open', fn: () => load(relOf(name)) });
  else items.push({ label: 'Open', fn: () => openRel(relOf(name)) });
  items.push(
    { label: 'Rename…', fn: () => renameSelected(name) },
    'sep',
    { label: 'Copy', fn: () => { state.selected.clear(); state.selected.add(name); copySelection('copy'); } },
    { label: 'Cut', fn: () => { state.selected.clear(); state.selected.add(name); copySelection('cut'); } },
    { label: 'Paste Into', disabled: !state.clipboard || !isDir, fn: () => pasteInto(relOf(name)) },
    'sep',
    { label: 'Copy Receipt', hint: 'v0.6', disabled: true, fn: () => {} },
    { label: 'Move to Trash', fn: () => trashSelection(name) },
    'sep',
    { label: 'Get Info', fn: () => { const e = state.entries.find((x) => x.name === name); if (e) infoModal(name, e); } },
  );
  return items;
}

// ------------------------------------------------------------ renderers

function render() {
  if (state.home) {
    renderHomeScreen();
    return;
  }
  renderBreadcrumbs();
  const c = $('#content');
  c.onscroll = null;
  if (state.special === 'recents') renderRecents();
  else if (state.special === 'trash') renderSpecialList('Trash');
  else if (state.special === 'search') renderSearch();
  else if (state.special === 'apps') openMyApps();
  else if (state.view === 'icons') renderIcons();
  else if (state.view === 'columns') renderColumns();
  else renderList();
  renderStatus();
  $('#btn-back').disabled = !state.history.length;
  $('#btn-fwd').disabled = !state.future.length;
  if (paintArmed) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (paintArmed) {
        logPaint('click-to-paint', `${state.special ? state.special : state.view}@${state.entries.length}`);
      }
    }));
  }
}

// smartphone-style home screen: icon launchpad, single-click like a phone
function homeTile(t) {
  const d = document.createElement('div');
  d.className = 'tile';
  d.innerHTML = `<div class="tile-glyph">${t.glyph}</div><div class="tile-label">${esc(t.label)}</div>`;
  d.onclick = () => {
    if (t.path) load(t.path);
    else if (t.kind === 'action') t.fn();
    else if (t.kind === 'apps') showSpecial('apps');
    else if (t.kind === 'recents') showSpecial('recents');
    else if (t.kind === 'trash') showSpecial('trash');
    else if (t.kind === 'settings') settingsModal();
  };
  if (t.path) wireDirDrop(d, t.path); // drop files onto folder tiles
  return d;
}

async function renderHomeScreen() {
  const c = $('#content');
  c.className = 'home-screen';
  c.onscroll = null;
  c.innerHTML = '';

  const FAVORITES = [
    { glyph: '🌐', label: 'Internet', kind: 'action', fn: () => try_(inv('open_browser', { url: null }), 'Could not launch browser') },
    { glyph: '📄', label: 'Documents', path: 'Documents' },
    { glyph: '⬇️', label: 'Downloads', path: 'Downloads' },
    { glyph: '🖼️', label: 'Pictures', path: 'Pictures' },
    { glyph: '📝', label: 'Notes', path: 'Notes' },
    { glyph: '🧩', label: 'My Apps', kind: 'apps' },
    { glyph: '🕘', label: 'Recents', kind: 'recents' },
    { glyph: '🗑️', label: 'Trash', kind: 'trash' },
    { glyph: '⚙️', label: 'Settings', kind: 'settings' },
  ];
  const grid = document.createElement('div');
  grid.className = 'home-grid';
  for (const t of FAVORITES) grid.appendChild(homeTile(t));
  c.appendChild(grid);

  const apps = await try_(inv('app_list'), 'Could not list apps');
  if (apps?.length) {
    const label = document.createElement('div');
    label.className = 'home-section';
    label.textContent = 'Agent Apps';
    const grid2 = document.createElement('div');
    grid2.className = 'home-grid';
    for (const a of apps) {
      const name = a.manifest?.name ?? a.dir;
      const cell = document.createElement('div');
      cell.className = 'tile';
      cell.innerHTML = `<div class="tile-glyph app">${a.manifest ? '🧩' : '⚠️'}</div><div class="tile-label">${esc(name)}</div>`;
      cell.onclick = () => launchApp(a);
      cell.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        window.__coveAppMenu(ev, a);
      });
      grid2.appendChild(cell);
    }
    c.appendChild(label);
    c.appendChild(grid2);
  }
  const n = apps?.length ?? 0;
  if (state.home) {
    // async continuation: don't clobber the status bar if the user navigated away
    $('#status').textContent = `Home · ${n} app${n === 1 ? '' : 's'} installed`;
  }
}

function renderBreadcrumbs() {
  const bc = $('#breadcrumbs');
  bc.innerHTML = '';
  const segs = state.cwd ? state.cwd.split('/') : [];
  const add = (label, rel, here) => {
    const s = document.createElement('span');
    s.className = 'crumb' + (here ? ' here' : '');
    s.textContent = label;
    if (!here) {
      s.onclick = () => load(rel);
      // dropping a dragged entry on a crumb moves it into that folder
      s.addEventListener('dragover', (ev) => ev.preventDefault());
      s.addEventListener('drop', (ev) => dropInto(rel, ev));
    }
    bc.appendChild(s);
  };
  add('Cove', '', segs.length === 0);
  segs.forEach((seg, i) => {
    const sep = document.createElement('span');
    sep.className = 'sep';
    sep.textContent = '›';
    bc.appendChild(sep);
    add(seg, segs.slice(0, i + 1).join('/'), i === segs.length - 1);
  });
}

function renderStatus() {
  let where = state.cwd || 'Home';
  let n = state.entries.length;
  if (state.special === 'recents') { where = 'Recents'; n = state.app.recents.length; }
  else if (state.special === 'trash') where = 'Trash';
  else if (state.special === 'search') { where = `results for “${state.searchQuery}”`; n = state.searchHits.length; }
  $('#status').innerHTML = `<span>${esc(where)}</span><span>${n} item${n === 1 ? '' : 's'}</span>`;
}

function rowHtml(e, extra = '') {
  return `
    <span class="glyph">${e.kind === 'dir' ? '📁' : '📄'}</span>
    <span class="nm">${esc(e.name)}</span>${extra}
    <span class="mt">${formatDate(e.mtime)}</span>
    <span class="sz">${e.kind === 'file' ? formatBytes(e.size) : '--'}</span>`;
}

// list view — windowed: only visible rows exist in the DOM
function renderList() {
  const c = $('#content');
  c.className = 'view-list';
  c.innerHTML = '';
  const entries = [...state.entries].sort(compareEntries);
  const inner = document.createElement('div');
  inner.className = 'list-inner';
  const topPad = document.createElement('div');
  const botPad = document.createElement('div');
  c.append(topPad, inner, botPad);
  const draw = () => {
    const total = entries.length;
    const start = Math.max(0, Math.floor(c.scrollTop / ROW) - 10);
    const end = Math.min(total, start + Math.ceil(c.clientHeight / ROW) + 20);
    topPad.style.height = `${start * ROW}px`;
    botPad.style.height = `${(total - end) * ROW}px`;
    inner.innerHTML = '';
    for (let i = start; i < end; i++) {
      const e = entries[i];
      const row = document.createElement('div');
      row.className = 'row' + (state.selected.has(e.name) ? ' sel' : '');
      row.dataset.name = e.name;
      row.dataset.kind = e.kind;
      row.dataset.rel = joinRel(state.cwd, e.name);
      row.draggable = true;
      row.style.height = `${ROW}px`;
      row.innerHTML = rowHtml(e);
      if (e.kind === 'dir') wireDirDrop(row, joinRel(state.cwd, e.name));
      inner.appendChild(row);
    }
  };
  draw();
  c.onscroll = draw;
}

// icon view — chunk-paged (≤400 cells in DOM, more on scroll via sentinel)
function renderIcons() {
  const c = $('#content');
  c.className = 'view-icons';
  c.innerHTML = '';
  const entries = [...state.entries].sort(compareEntries);
  const PAGE = 400;
  let drawn = 0;
  const sentinel = document.createElement('div');
  sentinel.style.gridColumn = '1 / -1';
  c.appendChild(sentinel);
  const drawMore = () => {
    const slice = entries.slice(drawn, drawn + PAGE);
    for (const e of slice) {
      const cell = document.createElement('div');
      cell.className = 'icon-cell' + (state.selected.has(e.name) ? ' sel' : '');
      cell.dataset.name = e.name;
      cell.dataset.kind = e.kind;
      cell.dataset.rel = joinRel(state.cwd, e.name);
      cell.draggable = true;
      cell.innerHTML = `<div class="glyph">${e.kind === 'dir' ? '📁' : '📄'}</div><div class="nm">${esc(e.name)}</div>`;
      if (e.kind === 'dir') wireDirDrop(cell, joinRel(state.cwd, e.name));
      c.insertBefore(cell, sentinel);
    }
    drawn += slice.length;
    if (drawn >= entries.length) sentinel.remove();
  };
  drawMore();
  new IntersectionObserver((obs) => {
    if (obs[0].isIntersecting && drawn < entries.length) drawMore();
  }).observe(sentinel);
}

// column view — one column per ancestor of cwd, plus cwd itself
const colCache = new Map(); // rel -> entries (small, cleared on navigation)

async function entriesFor(rel) {
  if (rel === state.cwd) return state.entries;
  if (colCache.has(rel)) return colCache.get(rel);
  const entries = await inv('list_dir', { rel });
  if (colCache.size > 40) colCache.clear();
  colCache.set(rel, entries);
  return entries;
}

async function renderColumns() {
  const c = $('#content');
  c.className = 'view-columns';
  c.innerHTML = '';
  const segs = state.cwd ? state.cwd.split('/') : [];
  const prefixes = [''];
  for (let i = 0; i < segs.length; i++) prefixes.push(segs.slice(0, i + 1).join('/'));

  const cols = await Promise.all(
    prefixes.map(async (rel) => ({ rel, entries: await entriesFor(rel) })),
  );
  for (const { rel, entries } of cols) {
    c.appendChild(buildColumn(rel, entries));
  }
}

function buildColumn(rel, entries) {
  const col = document.createElement('div');
  col.className = 'col';
  col.dataset.rel = rel;
  const sorted = [...entries].sort(compareEntries);
  for (const e of sorted) {
    const childRel = joinRel(rel, e.name);
    const row = document.createElement('div');
    row.className = 'row';
    row.dataset.name = e.name;
    row.dataset.kind = e.kind;
    row.dataset.rel = childRel;
    row.draggable = true;
    const isSel = state.selCol === childRel;
    if (isSel) row.classList.add('sel');
    row.innerHTML = rowHtml(e, '<span class="more">' + (e.kind === 'dir' ? '›' : '') + '</span>');
    if (e.kind === 'dir') {
      row.onclick = () => load(childRel);
      wireDirDrop(row, childRel);
    }
    col.appendChild(row);
  }
  if (!sorted.length) {
    col.innerHTML = '<div style="padding:10px;color:var(--text-dim);font-size:12px">Empty</div>';
  }
  return col;
}

// recents / trash / search — simple row lists with a path sub-label
function renderSimpleList(rows) {
  const c = $('#content');
  c.className = 'view-list';
  c.innerHTML = '';
  const inner = document.createElement('div');
  inner.className = 'list-inner';
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'row';
    row.dataset.rel = r.rel;
    row.dataset.kind = r.kind || 'file';
    row.innerHTML = `
      <span class="glyph">${r.kind === 'dir' ? '📁' : '📄'}</span>
      <span class="nm">${esc(r.name)}<span class="path"> — ${esc(r.sub)}</span></span>
      <span class="mt">${r.date || ''}</span>
      <span class="sz">${r.size ?? ''}</span>`;
    row.onclick = () => r.onclickFn();
    row.ondblclick = () => r.ondblclickFn();
    inner.appendChild(row);
  }
  if (!rows.length) {
    inner.innerHTML = '<div style="padding:16px;color:var(--text-dim)">Nothing here yet</div>';
  }
  c.appendChild(inner);
}

function renderRecents() {
  const rows = state.app.recents.map((rel) => ({
    rel,
    name: baseName(rel),
    sub: parentRel(rel) || 'Home',
    kind: previewKind(baseName(rel)) === 'image' ? 'file' : 'file',
    onclickFn: () => load(parentRel(rel)),
    ondblclickFn: () => openRel(rel),
  }));
  renderSimpleList(rows);
}

function renderSpecialList() {
  const rows = state.entries.map((e) => ({
    rel: e.name,
    name: e.name,
    sub: '~/.Trash',
    kind: e.kind,
    size: e.kind === 'file' ? formatBytes(e.size) : '--',
    date: formatDate(e.mtime),
    onclickFn: () => {},
    ondblclickFn: () => toast('Items in Trash are managed by macOS'),
  }));
  renderSimpleList(rows);
}

function renderSearch() {
  const rows = state.searchHits.map((h) => ({
    rel: joinRel(h.rel_dir, h.name),
    name: h.name,
    sub: h.rel_dir || 'Home',
    kind: h.kind,
    size: h.kind === 'file' ? formatBytes(h.size) : '--',
    date: formatDate(h.mtime),
    onclickFn: () => {
      if (h.kind === 'dir') load(joinRel(h.rel_dir, h.name));
      else openRel(joinRel(h.rel_dir, h.name));
    },
    ondblclickFn: () => {
      if (h.kind === 'dir') load(joinRel(h.rel_dir, h.name));
      else openRel(joinRel(h.rel_dir, h.name));
    },
  }));
  renderSimpleList(rows);
}

// ------------------------------------------------------------ drag & drop

function dropInto(dirRel, ev) {
  ev.preventDefault();
  ev.stopPropagation();
  const coveRel = ev.dataTransfer.getData('application/x-cove-rel');
  if (coveRel) {
    const cmd = ev.altKey ? 'copy_entry' : 'move_entry';
    try_(inv(cmd, { relFrom: coveRel, relToDir: dirRel }), 'Drop failed').then((err) => {
      if (err === null) reload();
    });
    return;
  }
  if ([...ev.dataTransfer.types].includes('Files')) importFiles(ev.dataTransfer.files, dirRel);
}

function wireDirDrop(el, dirRel) {
  el.addEventListener('dragover', (ev) => {
    if (ev.dataTransfer.types.includes('application/x-cove-rel') || ev.dataTransfer.types.includes('Files')) {
      ev.preventDefault();
    }
  });
  el.addEventListener('drop', (ev) => dropInto(dirRel, ev));
}

async function importFiles(files, dirRel) {
  for (const f of files) {
    if (f.size > 8 * 1024 * 1024) {
      toast(`Skipped “${f.name}” — over the 8 MB import limit`);
      continue;
    }
    const existing = new Set(state.entries.map((e) => e.name));
    const rel = joinRel(dirRel, uniqueName(existing, f.name));
    const b64 = await fileToB64(f);
    const err = await try_(inv('write_file_b64', { rel, data: b64 }), `Could not import “${f.name}”`);
    if (err !== null) break;
  }
  if (dirRel === state.cwd) reload();
  else toast(`Imported into ${dirRel || 'Home'}`);
}

// ------------------------------------------------------------ events

function rowFromEvent(ev) {
  return ev.target.closest('.row, .icon-cell');
}

function handleActivate(row) {
  if (state.special === 'recents' || state.special === 'search') {
    // simple-list rows handle their own clicks; nothing here
    return;
  }
  if (row.dataset.kind === 'dir') load(row.dataset.rel);
  else openRel(row.dataset.rel);
}

function wireEvents() {
  // smartphone dock — always reachable, any view
  document.querySelectorAll('.dock-btn').forEach((b) => {
    b.onclick = () => {
      const g = b.dataset.go;
      if (g === 'internet') try_(inv('open_browser', { url: null }), 'Could not launch browser');
      else if (g === 'home') goHome();
      else if (g === 'apps') showSpecial('apps');
      else if (g === 'trash') showSpecial('trash');
    };
    // dock trash target accepts drops
    b.addEventListener('dragover', (ev) => ev.preventDefault());
    b.addEventListener('drop', (ev) => {
      if (b.dataset.go === 'trash') {
        ev.preventDefault();
        const rel = ev.dataTransfer.getData('application/x-cove-rel');
        if (rel) {
          try_(inv('trash_entry', { rel }), 'Trash failed').then((err) => { if (err === null) reload(); });
        }
      }
    });
  });


  // shell bridges used by the app runtime (ui/apps.js)
  window.__coveToast = toast;
  window.__coveAppMenu = (ev, appEntry) => {
    const name = appEntry.manifest?.name ?? appEntry.dir;
    showMenu(ev.clientX, ev.clientY, [
      { label: 'Open', fn: () => launchApp(appEntry) },
      { label: 'Copy Receipt', fn: () => copyReceipt(appEntry.dir, appEntry.manifest ?? {}) },
      { label: 'Fix with Agent…', fn: () => {
        promptModal(`What should change in “${name}”?`, '', 'Send to Agent', (text) => {
          if (text.trim()) agentRequest('fix', text.trim(), name);
        });
      } },
      'sep',
      { label: 'Uninstall', fn: () => confirmModal(`Uninstall “${name}”? Its data folder is removed too.`, () => uninstallApp(appEntry.dir).then(() => showSpecial('apps'))) },
    ]);
  };

  $('#btn-back').onclick = goBack;
  $('#btn-fwd').onclick = goForward;
  // Settings lives on the Home screen grid (sidebar was removed)

  document.querySelectorAll('#viewtoggle button').forEach((b) => {
    b.onclick = () => {
      state.view = b.dataset.view;
      document.querySelectorAll('#viewtoggle button').forEach((x) => x.classList.toggle('on', x === b));
      render();
    };
  });
  document.querySelector('#viewtoggle button[data-view="list"]').classList.add('on');

  const search = $('#search');
  search.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      const q = ev.target.value.trim();
      if (!q) { reload(); return; }
      doSearch(q);
    }
    if (ev.key === 'Escape') {
      ev.target.value = '';
      ev.target.blur();
      if (state.special === 'search') reload();
    }
  });

  // content: selection, activation, menus, dnd (delegated)
  const c = $('#content');
  c.addEventListener('click', (ev) => {
    const row = rowFromEvent(ev);
    if (state.special) return;
    if (!row) { state.selected.clear(); state.selCol = null; render(); return; }
    if (state.view === 'columns') {
      state.selCol = row.dataset.rel;
      render();
      return;
    }
    const multi = ev.metaKey || ev.ctrlKey;
    if (!multi) state.selected.clear();
    const name = row.dataset.name;
    state.selected.has(name) ? state.selected.delete(name) : state.selected.add(name);
    render();
  });

  c.addEventListener('dblclick', (ev) => {
    const row = rowFromEvent(ev);
    if (!row || state.special) return;
    handleActivate(row);
  });

  c.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    if (state.special) return;
    const row = rowFromEvent(ev);
    if (row && !state.selected.has(row.dataset.name)) {
      state.selected.clear();
      state.selected.add(row.dataset.name);
      render();
    }
    showMenu(ev.clientX, ev.clientY, menuFor(row && !state.special ? row : null));
  });

  c.addEventListener('dragstart', (ev) => {
    const row = rowFromEvent(ev);
    if (row && row.dataset.rel) {
      ev.dataTransfer.setData('application/x-cove-rel', row.dataset.rel);
      ev.dataTransfer.effectAllowed = 'copyMove';
    }
  });

  c.addEventListener('dragover', (ev) => {
    // allow drops on the background (imports/pastes into cwd)
    if (ev.dataTransfer.types.includes('Files')) ev.preventDefault();
  });
  c.addEventListener('drop', (ev) => {
    if ([...ev.dataTransfer.types].includes('Files') && !rowFromEvent(ev)) {
      dropInto(state.cwd, ev);
    }
  });

  // keep the webview from navigating when a file is dropped outside targets
  window.addEventListener('dragover', (ev) => ev.preventDefault());
  window.addEventListener('drop', (ev) => ev.preventDefault());

  // global menu dismissal
  document.addEventListener('click', (ev) => {
    if (!ev.target.closest('#ctxmenu')) hideMenu();
  });
  window.addEventListener('blur', hideMenu);
  c.addEventListener('scroll', hideMenu);

  // modal backdrop click closes
  $('#modal').addEventListener('click', (ev) => {
    if (ev.target.id === 'modal') closeModal();
  });

  // keyboard
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { hideMenu(); closeModal(); }
    const typing = ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA';
    if (typing || state.special) return;
    if ((ev.key === 'Backspace' && ev.metaKey) || ev.key === 'Delete') {
      ev.preventDefault();
      trashSelection(null);
    } else if ((ev.metaKey || ev.ctrlKey) && ev.key === 'c') {
      copySelection('copy');
    } else if ((ev.metaKey || ev.ctrlKey) && ev.key === 'x') {
      copySelection('cut');
    } else if ((ev.metaKey || ev.ctrlKey) && ev.key === 'v') {
      pasteInto(state.cwd);
    } else if ((ev.metaKey || ev.ctrlKey) && ev.key === 'f') {
      ev.preventDefault();
      search.focus();
    } else if ((ev.metaKey || ev.ctrlKey) && ev.key === 'n') {
      ev.preventDefault();
      newFolder();
    } else if (ev.key === 'Enter' && state.selected.size === 1 && state.view !== 'columns') {
      handleActivate(document.querySelector(`.row[data-name="${CSS.escape([...state.selected][0])}"], .icon-cell[data-name="${CSS.escape([...state.selected][0])}"]`) || { dataset: { kind: 'dir', rel: relOf([...state.selected][0]) } });
    }
  });
}

// ---- first-run auto-benchmark -------------------------------------------
// Seeds 2,000 files and measures navigation paint latency in both primary
// views. Runs once per data root; results go to ~/Cove/.cove/benchmarks.jsonl
// and are summarized in BENCHMARKS.md at each release.
function syncViewToggle() {
  document.querySelectorAll('#viewtoggle button').forEach((x) => x.classList.toggle('on', x.dataset.view === state.view));
}

async function autobench() {
  const rel = await try_(inv('bench_seed', { count: 2000 }), 'benchmark seed failed');
  if (!rel) return;
  state.view = 'list';
  syncViewToggle();
  await load(rel);
  await new Promise((r) => setTimeout(r, 300));
  state.view = 'icons';
  syncViewToggle();
  markPaint();
  render();
  await new Promise((r) => setTimeout(r, 300));
  state.app.benchDone = true;
  await persistAppState();
  toast('First-run benchmark done — numbers in BENCHMARKS.md / ~/Cove/.cove/benchmarks.jsonl');
}

async function doSearch(q) {
  state.home = false;
  const hits = await try_(inv('search_dir', { rel: state.cwd, query: q }), 'Search failed');
  if (hits === null) return;
  state.special = 'search';
  state.searchHits = hits;
  state.searchQuery = q;
  state.selected.clear();
  render();
}

bootAppState().then((saved) => {
  wireEvents();
  goHome();
  if (!saved || saved.benchDone !== true) autobench();
});
