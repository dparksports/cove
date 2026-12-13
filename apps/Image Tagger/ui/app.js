// Image Tagger — built by the Cove Agent.
// Images stored as base64 text files in images/ of the app's sandboxed
// folder; tag index in tags.json.
var tags = {}; // file -> [tag]

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

async function load() {
  try {
    var data = await window.cove.read('.', 'tags.json');
    tags = data ? JSON.parse(data) : {};
  } catch (e) { tags = {}; }
  render();
}

async function save() {
  await window.cove.write('.', 'tags.json', JSON.stringify(tags, null, 2));
}

function render() {
  var q = document.getElementById('filter').value.trim().replace(/^#/, '').toLowerCase();
  var grid = document.getElementById('grid');
  var names = Object.keys(tags).filter(function (f) {
    return !q || tags[f].some(function (t) { return t.toLowerCase().indexOf(q) !== -1; });
  });
  if (!names.length) {
    grid.innerHTML = '<div class="empty">No images' + (q ? ' match #' + esc(q) : ' yet — import some') + '.</div>';
    return;
  }
  grid.innerHTML = names.map(function (f) {
    return '<div class="img" data-f="' + esc(f) + '">' +
      '<img data-f="' + esc(f) + '">' +
      '<div class="meta"><div class="tags">' + tags[f].map(function (t) {
        return '<span class="tagx" data-tag="' + esc(t) + '">#' + esc(t) + '</span>';
      }).join('') + '</div></div></div>';
  }).join('');
  // async load thumbnails through the capability bridge
  names.forEach(function (f) {
    window.cove.read('images', f + '.b64').then(function (b64) {
      var img = grid.querySelector('img[data-f="' + f.replace(/"/g, '\\"') + '"]');
      if (img && b64) img.src = 'data:image/*;base64,' + b64;
    });
  });
}

document.getElementById('import').onclick = function () {
  document.getElementById('file').click();
};

document.getElementById('file').onchange = async function (ev) {
  var files = Array.from(ev.target.files || []);
  for (var i = 0; i < files.length; i++) {
    var f = files[i];
    if (f.size > 6 * 1024 * 1024) { window.cove.notify('Skipped "' + f.name + '" — over 6 MB'); continue; }
    var buf = new Uint8Array(await f.arrayBuffer());
    var bin = '';
    for (var j = 0; j < buf.length; j += 0x8000) {
      bin += String.fromCharCode.apply(null, buf.subarray(j, j + 0x8000));
    }
    var b64 = btoa(bin);
    await window.cove.write('images', f.name + '.b64', b64);
    tags[f.name] = tags[f.name] || [];
  }
  await save(); render();
  window.cove.notify('Imported');
};

document.getElementById('grid').onclick = function (ev) {
  var root = ev.target.closest('.img');
  if (!root) return;
  var f = root.dataset.f;
  if (ev.target.classList.contains('tagx')) {
    var t = ev.target.dataset.tag;
    tags[f] = tags[f].filter(function (x) { return x !== t; });
    save(); render();
    return;
  }
  openViewer(f);
};

function openViewer(f) {
  document.getElementById('viewer').style.display = 'flex';
  document.getElementById('v-img').src = '';
  window.cove.read('images', f + '.b64').then(function (b64) {
    document.getElementById('v-img').src = 'data:image/*;base64,' + b64;
  });
  document.getElementById('v-tags').value = (tags[f] || []).join(', ');
  document.getElementById('v-tags').onkeydown = function (ev) {
    if (ev.key === 'Enter') {
      tags[f] = ev.target.value.split(',').map(function (s) {
        return s.trim().replace(/^#/, '');
      }).filter(Boolean);
      save(); render();
      document.getElementById('viewer').style.display = 'none';
      window.cove.notify('Tags saved');
    }
    if (ev.key === 'Escape') document.getElementById('viewer').style.display = 'none';
  };
}

document.getElementById('v-close').onclick = function () {
  document.getElementById('viewer').style.display = 'none';
};

document.getElementById('filter').oninput = render;

load();
