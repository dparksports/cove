// Cove Finder — v0.1 commit 1 of the UI: list view, navigation, breadcrumbs.
// Icon/column views, context menus, drag-drop, preview and search follow in
// the next commit.
import { joinRel, parentRel, baseName, compareEntries, formatBytes, formatDate, esc } from './core.mjs';

const inv = (cmd, args = {}) => window.__TAURI__.core.invoke(cmd, args);
const $ = (s) => document.querySelector(s);

const state = {
  cwd: '', // rel path under root; '' = root
  entries: [],
  history: [],
  future: [],
  selected: new Set(),
  view: 'list',
  special: null, // 'recents' | 'trash' | 'search'
  searchHits: [],
  searchQuery: '',
  columns: [], // column-view chain of {rel, entries}
};

const ROW = 30;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 2400);
}

// ------------------------------------------------------------ navigation

async function load(rel, { push = true } = {}) {
  try {
    state.entries = await inv('list_dir', { rel });
  } catch (e) {
    toast(`Could not open “${rel}”: ${e}`);
    return;
  }
  if (push && state.cwd !== rel) {
    state.history.push(state.cwd);
    state.future = [];
  }
  state.cwd = rel;
  state.special = null;
  state.selected.clear();
  render();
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

// ------------------------------------------------------------ rendering

function render() {
  renderSidebar();
  renderBreadcrumbs();
  if (state.special === 'search') renderSearch();
  else if (state.view === 'list') renderList();
  renderStatus();
  $('#btn-back').disabled = !state.history.length;
  $('#btn-fwd').disabled = !state.future.length;
}

function renderSidebar() {
  document.querySelectorAll('.side-item').forEach((el) => {
    const path = el.dataset.path;
    const special = el.dataset.special;
    el.classList.toggle('active', state.special === special && special !== undefined ||
      (special === undefined && path === state.cwd));
  });
}

function renderBreadcrumbs() {
  const bc = $('#breadcrumbs');
  bc.innerHTML = '';
  const segs = state.cwd ? state.cwd.split('/') : [];
  const add = (label, rel, here) => {
    const s = document.createElement('span');
    s.className = 'crumb' + (here ? ' here' : '');
    s.textContent = label;
    if (!here) s.onclick = () => load(rel);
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
  const n = state.entries.length;
  const where = state.special === 'search'
    ? `results for “${state.searchQuery}”`
    : state.cwd || 'Home';
  $('#status').innerHTML = `<span>${esc(where)}</span><span>${n} item${n === 1 ? '' : 's'}</span>`;
}

// list view — windowed rendering, only visible rows exist in the DOM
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
      row.style.height = `${ROW}px`;
      row.innerHTML = `
        <span class="glyph">${e.kind === 'dir' ? '📁' : '📄'}</span>
        <span class="nm">${esc(e.name)}</span>
        <span class="mt">${formatDate(e.mtime)}</span>
        <span class="sz">${e.kind === 'file' ? formatBytes(e.size) : '--'}</span>`;
      inner.appendChild(row);
    }
  };
  draw();
  c.onscroll = draw;
}

// ------------------------------------------------------------ interaction

function rowFromEvent(ev) {
  return ev.target.closest('.row');
}

function wireEvents() {
  // sidebar
  document.querySelectorAll('.side-item[data-path]').forEach((el) => {
    el.onclick = () => load(el.dataset.path);
  });
  document.querySelectorAll('.side-item[data-special]').forEach((el) => {
    el.onclick = () => toast('Recents & Trash arrive later in this release');
  });

  $('#btn-back').onclick = goBack;
  $('#btn-fwd').onclick = goForward;

  document.querySelectorAll('#viewtoggle button').forEach((b) => {
    b.onclick = () => {
      const v = b.dataset.view;
      if (v !== state.view) toast(`${v} view arrives later in this release`);
    };
  });

  $('#search').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') toast('Search arrives later in this release');
    if (ev.key === 'Escape') { ev.target.value = ''; ev.target.blur(); }
  });

  $('#content').addEventListener('click', (ev) => {
    const row = rowFromEvent(ev);
    if (!row) { state.selected.clear(); render(); return; }
    const multi = ev.metaKey || ev.ctrlKey;
    if (!multi) state.selected.clear();
    state.selected.has(row.dataset.name)
      ? state.selected.delete(row.dataset.name)
      : state.selected.add(row.dataset.name);
    render();
  });

  $('#content').addEventListener('dblclick', (ev) => {
    const row = rowFromEvent(ev);
    if (!row) return;
    if (row.dataset.kind === 'dir') {
      load(joinRel(state.cwd, row.dataset.name));
    } else {
      toast(`“${row.dataset.name}” — file opening arrives later in this release`);
    }
  });

  $('#content').addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    toast('Context menu arrives later in this release');
  });

  // settings stub
  $('#btn-settings').onclick = () => toast('Settings arrive later in this release');
}

wireEvents();
load('');
