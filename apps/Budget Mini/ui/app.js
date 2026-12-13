// Budget Mini — built by the Cove Agent. Data: budget.json (sandboxed folder).
var entries = [];

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

async function load() {
  try {
    var data = await window.cove.read('.', 'budget.json');
    entries = data ? JSON.parse(data) : [];
  } catch (e) { entries = []; }
  render();
}

async function save() {
  await window.cove.write('.', 'budget.json', JSON.stringify(entries, null, 2));
}

function money(v) { return v.toFixed(2); }

function render() {
  var balance = entries.reduce(function (acc, e) {
    return acc + (e.type === 'in' ? e.amount : -e.amount);
  }, 0);
  var b = document.getElementById('balance');
  b.innerHTML = 'Balance: <span class="' + (balance < 0 ? 'neg' : '') + '">' + money(balance) + '</span>';

  var list = document.getElementById('list');
  if (!entries.length) {
    list.innerHTML = '<div style="color:#86868b;padding:14px 0">No entries yet.</div>';
  } else {
    list.innerHTML = entries.map(function (e, i) {
      return '<div class="entry" data-i="' + i + '">' +
        '<span class="lbl">' + esc(e.label) + '</span>' +
        '<span class="cat">' + esc(e.cat) + '</span>' +
        '<span class="amt ' + (e.type === 'in' ? 'in' : 'out') + '">' +
          (e.type === 'in' ? '+' : '−') + money(e.amount) + '</span>' +
        '<button class="del">✕</button></div>';
    }).join('');
  }

  var byCat = {};
  entries.forEach(function (e) {
    var d = byCat[e.cat] = byCat[e.cat] || { in: 0, out: 0 };
    d[e.type === 'in' ? 'in' : 'out'] += e.amount;
  });
  var rows = Object.keys(byCat).map(function (c) {
    var net = byCat[c].in - byCat[c].out;
    return '<tr><td>' + esc(c) + '</td><td>' + money(net) + '</td></tr>';
  });
  document.getElementById('cats').innerHTML =
    '<tr><th>Category</th><th>Net</th></tr>' + (rows.join('') || '<tr><td colspan="2">—</td></tr>');
}

document.getElementById('f').onsubmit = async function (ev) {
  ev.preventDefault();
  var label = document.getElementById('lbl').value.trim();
  var amount = parseFloat(document.getElementById('amt').value);
  var cat = document.getElementById('cat').value.trim() || 'general';
  if (!label || !(amount > 0)) { window.cove.notify('Label and a positive amount are required'); return; }
  entries.unshift({
    id: 'e' + Date.now(),
    label: label,
    type: document.getElementById('type').value,
    cat: cat,
    amount: amount,
  });
  document.getElementById('lbl').value = '';
  document.getElementById('amt').value = '';
  await save(); render();
  window.cove.notify('Entry added');
};

document.getElementById('list').onclick = async function (ev) {
  var root = ev.target.closest('.entry');
  if (!root) return;
  if (ev.target.classList.contains('del')) {
    entries.splice(Number(root.dataset.i), 1);
    await save(); render();
    window.cove.notify('Entry deleted');
  }
};

load();
