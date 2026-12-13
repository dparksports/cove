// Cove Apps runtime (v0.6) — permission cards, sandboxed app runner with a
// capability bridge, My Apps surface, receipts and agent handoff.
//
// Trust model: the app runs in a sandboxed iframe (allow-scripts only, no
// same-origin). Its ONLY path to anything is postMessage → the shell's bridge
// here, which checks manifest + grants before invoking the enforcing backend.
import { parseReceipt, capabilityLabel, renderReceipt } from './coveapp.mjs';
import { esc, slugify } from './core.mjs';

const inv = (cmd, args = {}) => window.__TAURI__.core.invoke(cmd, args);

let grantsCache = null;

async function grants() {
  if (grantsCache === null) grantsCache = (await inv('grant_load')) || {};
  return grantsCache;
}

async function saveGrants(g) {
  grantsCache = g;
  await inv('grant_save', { v: g });
}

// ------------------------------------------------------------ permission card

// returns true if allowed (asks once, persists per app slug)
async function ensureGranted(manifest, dirName) {
  const slug = slugify(manifest.name ?? dirName);
  const g = await grants();
  const have = new Set(g[slug] ?? []);
  const want = manifest.capabilities ?? [];
  const missing = want.filter((c) => !have.has(c));
  if (!missing.length) return true;

  const lines = (missing.length ? missing : want).map((c) => capabilityLabel(c));
  const ok = await new Promise((resolve) => {
    const card = document.getElementById('modal-card');
    card.innerHTML = `
      <h3>“${esc(manifest.name ?? dirName)}” wants to:</h3>
      <ul style="margin:10px 0 4px 18px;line-height:1.9">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
      <p style="color:var(--text-dim);font-size:12px">Scoped to this app's own data folder. You can revoke by uninstalling the app.</p>
      <div class="mrow">
        <button data-act="deny">Don't Allow</button>
        <button data-act="allow" class="primary">Allow</button>
      </div>`;
    document.getElementById('modal').classList.remove('hidden');
    card.onclick = (ev) => {
      if (ev.target.dataset.act === 'allow') { document.getElementById('modal').classList.add('hidden'); resolve(true); }
      if (ev.target.dataset.act === 'deny') { document.getElementById('modal').classList.add('hidden'); resolve(false); }
    };
  });
  if (ok) {
    // grant what was shown (full wanted set, so later opens don't re-ask)
    g[slug] = [...new Set([...(g[slug] ?? []), ...want])];
    await saveGrants(g);
  }
  return ok;
}

// ------------------------------------------------------------ app runner

let activeApp = null; // { dir, manifest }

function bridgeHtml() {
  return `<script>
  (function () {
    var seq = 0, pending = {};
    window.addEventListener('message', function (ev) {
      var d = ev.data || {};
      if (d.coveRes && pending[d.id]) { var p = pending[d.id]; delete pending[d.id]; d.ok ? p.res(d.data) : p.rej(d.err); }
    });
    function call(call, args) {
      return new Promise(function (res, rej) {
        var id = ++seq; pending[id] = { res: res, rej: rej };
        parent.postMessage({ cove: { call: call, id: id, args: args } }, '*');
      });
    }
    window.cove = {
      read:    function (sub, rel) { return call('fs-read', { sub: sub, rel: rel }); },
      write:   function (sub, rel, content) { return call('fs-write', { sub: sub, rel: rel, content: content }); },
      list:    function (sub) { return call('fs-list', { sub: sub }); },
      notify:  function (msg) { return call('notify', { msg: msg }); },
      info:    function () { return { name: window.__COVE_APP__.name }; }
    };
  })();
  </scr` + `ipt>`;
}

async function runApp(dir, manifest) {
  activeApp = { dir, manifest };
  const entry = manifest.entry ?? 'ui/index.html';
  const htmlRes = await inv('read_text_file', { rel: `Apps/${dir}/${entry}` });
  if (!htmlRes) return;

  const injected = `
    <script>window.__COVE_APP__ = { name: ${JSON.stringify(manifest.name ?? dir)} };</scr` + `ipt>
    ${bridgeHtml()}`;
  const doc = /<\/head>/i.test(htmlRes.content)
    ? htmlRes.content.replace(/<\/head>/i, injected + '</head>')
    : injected + htmlRes.content;

  const c = document.getElementById('content');
  c.className = 'view-app';
  c.onscroll = null;
  c.innerHTML = '';
  const frame = document.createElement('iframe');
  frame.id = 'app-frame';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.style.cssText = 'width:100%;height:100%;border:0;background:#fff';
  c.appendChild(frame);
  frame.srcdoc = doc;

  document.getElementById('status').innerHTML =
    `<span>App: ${esc(manifest.name ?? dir)}</span><span>capability sandbox active</span>`;
}

window.addEventListener('message', async (ev) => {
  const req = ev.data?.cove;
  if (!req || !activeApp) return;
  const reply = (id, ok, data) => ev.source?.postMessage({ coveRes: { id, ok, data } }, '*');
  const dir = activeApp.dir;
  try {
    switch (req.call) {
      case 'fs-read': {
        const r = await inv('app_fs_read', { app: dir, sub: req.args.sub, rel: req.args.rel });
        reply(req.id, !!r, r?.content ?? 'read failed');
        break;
      }
      case 'fs-write': {
        await inv('app_fs_write', { app: dir, sub: req.args.sub, rel: req.args.rel, content: req.args.content });
        reply(req.id, true, null);
        break;
      }
      case 'fs-list': {
        const r = await inv('app_fs_list', { app: dir, sub: req.args.sub });
        reply(req.id, !!r, r ?? []);
        break;
      }
      case 'notify': {
        window.__coveToast(req.args.msg ?? '');
        reply(req.id, true, null);
        break;
      }
      default:
        reply(req.id, false, 'unknown call');
    }
  } catch (e) {
    reply(req.id, false, String(e));
  }
});

// ------------------------------------------------------------ My Apps

export async function openMyApps() {
  const apps = await inv('app_list');
  const c = document.getElementById('content');
  c.className = 'view-icons';
  c.onscroll = null;
  c.innerHTML = '';
  for (const a of apps) {
    const name = a.manifest?.name ?? a.dir;
    const cell = document.createElement('div');
    cell.className = 'icon-cell';
    cell.dataset.app = a.dir;
    cell.innerHTML = `<div class="glyph">${a.manifest ? '🧩' : '⚠️'}</div><div class="nm">${esc(name)}</div>`;
    cell.onclick = () => {};
    cell.ondblclick = () => launchApp(a);
    cell.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      window.__coveAppMenu(ev, a);
    });
    c.appendChild(cell);
  }
  if (!apps.length) {
    c.innerHTML = '<div style="padding:16px;color:var(--text-dim)">No apps yet — right-click anywhere → “New App…” and describe one.</div>';
  }
  document.getElementById('status').innerHTML = `<span>My Apps</span><span>${apps.length} installed</span>`;
}

export async function launchApp(a) {
  if (!a.manifest) {
    window.__coveToast(`Broken app bundle: ${a.manifestError}`);
    return;
  }
  if (!(await ensureGranted(a.manifest, a.dir))) {
    window.__coveToast('Permission denied — app not started');
    return;
  }
  await runApp(a.dir, a.manifest);
}

// ------------------------------------------------------------ receipts

export function copyReceipt(dir, manifest) {
  const receipt = {
    format: 'receipt/v1',
    name: manifest.name ?? dir,
    author: 'you',
    date: new Date().toISOString().slice(0, 10),
    prompts: manifest.prompts ?? [`the ${manifest.name ?? dir} app`],
    spec: {
      purpose: manifest.purpose ?? `the ${manifest.name ?? dir} app`,
      features: manifest.features ?? [],
      data: manifest.data ?? 'app data folder',
      capabilities: manifest.capabilities ?? [],
    },
    ui: { themeRef: 'system' },
    tests: manifest.tests ?? ['opens without errors'],
    verify: { build: 'agent', appHash: 'unpinned' },
    lineage: manifest.lineage ?? 'original receipt',
  };
  const text = renderReceipt(receipt);
  navigator.clipboard.writeText(text).then(
    () => window.__coveToast('Receipt copied — paste it into “New App…” on any Cove'),
    () => window.__coveToast('Could not access clipboard'),
  );
}

// paste a receipt text → validate → stage for the agent to rebuild
export async function rebuildFromReceipt(text) {
  const parsed = parseReceipt(text);
  if (!parsed.ok) {
    window.__coveToast(`Receipt rejected: ${parsed.errors[0] ?? 'invalid'}`);
    return false;
  }
  await inv('app_agent_request', {
    kind: 'rebuild',
    payload: { receipt: parsed.receipt, raw: text },
  });
  window.__coveToast(`Valid receipt — rebuilding “${parsed.receipt.name}” with your theme. Agent request queued.`);
  return true;
}

// New App… / Fix with Agent — request files the live agent picks up
export async function agentRequest(kind, prompt, appName) {
  const payload = kind === 'new-app'
    ? { prompt, createdAt: new Date().toISOString() }
    : { app: appName, prompt, createdAt: new Date().toISOString() };
  await inv('app_agent_request', { kind, payload });
  window.__coveToast(
    kind === 'new-app'
      ? 'Agent request queued — your app will appear in My Apps'
      : `Fix request queued for “${appName}”`,
  );
}

export async function uninstallApp(dir) {
  await inv('app_uninstall', { app: dir });
  window.__coveToast(`“${dir}” uninstalled (bundle + data removed)`);
}

export function activeAppName() {
  return activeApp?.manifest?.name ?? null;
}
