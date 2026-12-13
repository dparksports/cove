// Memos Mini — built by the Cove Agent. Data: memos.json (sandboxed folder).
var memos = [];

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function fmtTs(iso) {
  var d = new Date(iso);
  return d.toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

async function load() {
  try {
    var data = await window.cove.read('.', 'memos.json');
    memos = data ? JSON.parse(data) : [];
  } catch (e) { memos = []; }
  render();
}

async function save() {
  await window.cove.write('.', 'memos.json', JSON.stringify(memos, null, 2));
}

function render() {
  var q = document.getElementById('search').value.toLowerCase();
  var list = document.getElementById('list');
  var shown = memos.filter(function (m) {
    return !q || m.text.toLowerCase().indexOf(q) !== -1;
  });
  if (!shown.length) {
    list.innerHTML = '<div class="empty">' +
      (memos.length ? 'No memos match.' : 'No memos yet — capture your first thought.') + '</div>';
    return;
  }
  list.innerHTML = shown.map(function (m, i) {
    return '<div class="memo" data-i="' + memos.indexOf(m) + '">' +
      '<button class="del">✕</button>' +
      '<div class="txt">' + esc(m.text) + '</div>' +
      '<div class="ts">' + fmtTs(m.ts) + '</div></div>';
  }).join('');
}

document.getElementById('add').onclick = async function () {
  var v = document.getElementById('txt').value.trim();
  if (!v) { window.cove.notify('Type a memo first'); return; }
  memos.unshift({ id: 'm' + Date.now(), text: v, ts: new Date().toISOString() });
  document.getElementById('txt').value = '';
  await save(); render();
  window.cove.notify('Memo captured');
};

document.getElementById('txt').onkeydown = function (ev) {
  if (ev.key === 'Enter') document.getElementById('add').click();
};

document.getElementById('search').oninput = render;

document.getElementById('list').onclick = async function (ev) {
  var root = ev.target.closest('.memo');
  if (!root || !ev.target.classList.contains('del')) return;
  memos.splice(Number(root.dataset.i), 1);
  await save(); render();
  window.cove.notify('Memo deleted');
};

load();
