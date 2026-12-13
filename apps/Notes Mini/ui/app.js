// Notes Mini — built by the Cove Agent. Data: notes.json in the app's own
// sandboxed folder (capabilities: files:read/. files:write/. notify).
var notes = [];
var editingId = null;

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

async function load() {
  try {
    var data = await window.cove.read('.', 'notes.json');
    notes = data ? JSON.parse(data) : [];
  } catch (e) {
    notes = [];
    render();
    var list = document.getElementById('list');
    if (list) list.innerHTML = '<div class="empty">⚠️ Read failed: ' + esc(String(e)) + '</div>';
    return;
  }
  render();
}

async function save() {
  await window.cove.write('.', 'notes.json', JSON.stringify(notes, null, 2));
}

function parseTags(s) {
  return s.split(',').map(function (t) { return t.trim().replace(/^#/, ''); }).filter(Boolean);
}

function render() {
  var q = document.getElementById('nm-search').value.toLowerCase();
  var list = document.getElementById('list');
  var shown = notes.filter(function (n) {
    if (!q) return true;
    return (n.title + ' ' + n.body + ' ' + n.tags.join(' ')).toLowerCase().indexOf(q) !== -1;
  });
  if (!shown.length) {
    list.innerHTML = '<div class="empty">' + (notes.length ? 'No notes match.' : 'No notes yet — add your first one above.') + '</div>';
    return;
  }
  list.innerHTML = shown.map(function (n) {
    return '<div class="note" data-id="' + n.id + '">' +
      '<button class="del" title="Delete">✕</button>' +
      '<div class="t">' + esc(n.title) + '</div>' +
      '<div class="b">' + esc(n.body) + '</div>' +
      '<div class="tags">' + n.tags.map(function (t) { return '<span class="tag">#' + esc(t) + '</span>'; }).join('') + '</div>' +
      '</div>';
  }).join('');
}

function byId(id) {
  return notes.find(function (n) { return n.id === id; });
}

document.getElementById('ni-add').onclick = async function () {
  var title = document.getElementById('ni-title').value.trim();
  if (!title) { window.cove.notify('Give the note a title'); return; }
  notes.unshift({
    id: 'n' + Date.now(),
    title: title,
    body: '',
    tags: parseTags(document.getElementById('ni-tags').value),
    updated: new Date().toISOString()
  });
  document.getElementById('ni-title').value = '';
  document.getElementById('ni-tags').value = '';
  await save();
  render();
  window.cove.notify('Note added');
};

document.getElementById('list').onclick = function (ev) {
  var root = ev.target.closest('.note');
  if (!root) return;
  var n = byId(root.dataset.id);
  if (!n) return;
  if (ev.target.classList.contains('del')) {
    notes = notes.filter(function (x) { return x.id !== n.id; });
    save(); render();
    window.cove.notify('Note deleted');
    return;
  }
  if (ev.target.classList.contains('tag')) {
    document.getElementById('nm-search').value = '#' + ev.target.textContent.slice(1);
    render();
    return;
  }
  editingId = n.id;
  document.getElementById('editor').style.display = 'grid';
  document.getElementById('e-title').value = n.title;
  document.getElementById('e-body').value = n.body;
};

document.getElementById('e-save').onclick = async function () {
  var n = byId(editingId);
  if (!n) return;
  n.title = document.getElementById('e-title').value.trim() || n.title;
  n.body = document.getElementById('e-body').value;
  n.updated = new Date().toISOString();
  await save();
  document.getElementById('editor').style.display = 'none';
  render();
  window.cove.notify('Saved');
};

document.getElementById('e-del').onclick = function () {
  notes = notes.filter(function (x) { return x.id !== editingId; });
  document.getElementById('editor').style.display = 'none';
  save(); render();
};

document.getElementById('nm-search').oninput = render;

load();
