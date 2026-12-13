// Todo Mini — built by the Cove Agent. Data: todos.json (sandboxed folder).
var todos = [];

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

async function load() {
  try {
    var data = await window.cove.read('.', 'todos.json');
    todos = data ? JSON.parse(data) : [];
  } catch (e) { todos = []; }
  render();
}

async function save() {
  await window.cove.write('.', 'todos.json', JSON.stringify(todos, null, 2));
}

function render() {
  var list = document.getElementById('list');
  if (!todos.length) {
    list.innerHTML = '<div class="empty">Nothing to do. Enjoy that.</div>';
  } else {
    var open = todos.filter(function (t) { return !t.done; });
    var done = todos.filter(function (t) { return t.done; });
    list.innerHTML = open.concat(done).map(function (t) {
      return '<div class="task' + (t.done ? ' done' : '') + '" data-id="' + t.id + '">' +
        '<input type="checkbox"' + (t.done ? ' checked' : '') + '>' +
        '<span class="txt">' + esc(t.text) + '</span>' +
        '<button class="del" title="Delete">✕</button></div>';
    }).join('');
  }
  var left = todos.filter(function (t) { return !t.done; }).length;
  document.getElementById('count').textContent =
    todos.length ? left + ' open · ' + (todos.length - left) + ' done' : '';
}

document.getElementById('add').onclick = async function () {
  var v = document.getElementById('txt').value.trim();
  if (!v) { window.cove.notify('Type a task first'); return; }
  todos.unshift({ id: 't' + Date.now(), text: v, done: false });
  document.getElementById('txt').value = '';
  await save(); render();
};

document.getElementById('txt').onkeydown = function (ev) {
  if (ev.key === 'Enter') document.getElementById('add').click();
};

document.getElementById('list').onclick = async function (ev) {
  var root = ev.target.closest('.task');
  if (!root) return;
  var t = todos.find(function (x) { return x.id === root.dataset.id; });
  if (!t) return;
  if (ev.target.classList.contains('del')) {
    todos = todos.filter(function (x) { return x.id !== t.id; });
    await save(); render();
    window.cove.notify('Task deleted');
    return;
  }
  if (ev.target.type === 'checkbox') {
    t.done = ev.target.checked;
    await save(); render();
  }
};

document.getElementById('clear').onclick = async function () {
  var n = todos.filter(function (t) { return t.done; }).length;
  if (!n) { window.cove.notify('No completed tasks'); return; }
  todos = todos.filter(function (t) { return !t.done; });
  await save(); render();
  window.cove.notify(n + ' completed task(s) cleared');
};

load();
