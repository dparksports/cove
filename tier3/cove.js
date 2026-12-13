// Cove Tier 3 — browser port backend.
//
// Implements the SAME invoke protocol as the Rust backend (command names,
// argument names, response shapes) on top of OPFS, so ui/app.js runs
// unmodified in a browser tab. Files persist across sessions.
// Security model: OPFS is already origin-sandboxed; capability checks for
// apps are re-implemented here (manifest + grants) to match Tier 1/2.
(function () {
  'use strict';

  let rootPromise = null;
  function root() {
    if (!rootPromise) rootPromise = navigator.storage.getDirectory();
    return rootPromise;
  }

  function slugify(name) {
    const s = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return s || 'app';
  }

  function segs(rel) {
    const t = String(rel ?? '').trim().replace(/^\/+/, '');
    if (!t) return [];
    const parts = t.split('/');
    for (const p of parts) {
      if (p === '' || p === '.' || p === '..') throw new Error(`illegal path component in "${rel}"`);
    }
    return parts;
  }

  async function dirHandle(rel, create) {
    let dir = await root();
    for (const part of segs(rel)) {
      dir = await dir.getDirectoryHandle(part, { create: !!create });
    }
    return dir;
  }

  async function fileHandle(rel, create) {
    const parts = segs(rel);
    if (!parts.length) throw new Error('empty path');
    const name = parts.pop();
    const dir = await dirHandle(parts.join('/'), create);
    return dir.getFileHandle(name, { create: !!create });
  }

  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder();

  async function writeText(rel, text) {
    const fh = await fileHandle(rel, true);
    const w = await fh.createWritable();
    await w.write(textEncoder.encode(text));
    await w.close();
  }

  async function readText(rel, cap) {
    const fh = await fileHandle(rel, false);
    const file = await fh.getFile();
    const truncated = file.size > cap;
    const text = truncated ? textDecoder.decode(await file.slice(0, cap).arrayBuffer()) : await file.text();
    return { content: text, truncated };
  }

  async function appendLine(rel, obj) {
    const fh = await fileHandle(rel, true);
    const file = await fh.getFile();
    const w = await fh.createWritable({ keepExistingData: true });
    await w.seek(file.size);
    await w.write(textEncoder.encode(JSON.stringify(obj) + '\n'));
    await w.close();
  }

  async function listEntries(dirRel) {
    const dir = await dirHandle(dirRel, false);
    const out = [];
    for await (const [name, handle] of dir.entries()) {
      if (name.startsWith('.')) continue;
      if (handle.kind === 'directory') {
        out.push({ name, kind: 'dir', size: 0, mtime: 0 });
      } else {
        const f = await handle.getFile();
        out.push({ name, kind: 'file', size: f.size, mtime: Math.floor(f.lastModified / 1000) });
      }
    }
    out.sort((a, b) => (a.kind === b.kind
      ? a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1
      : a.kind === 'dir' ? -1 : 1));
    return out;
  }

  async function copyRecursive(fromRel, toRel) {
    const src = await dirHandle(fromRel, false);
    const dst = await dirHandle(toRel, true);
    for await (const [name, handle] of src.entries()) {
      if (name === '.cove') continue;
      if (handle.kind === 'directory') {
        await copyRecursive(fromRel + '/' + name, toRel + '/' + name);
      } else {
        const data = await (await handle.getFile()).arrayBuffer();
        const wf = await dst.getFileHandle(name, { create: true });
        const w = await wf.createWritable();
        await w.write(data);
        await w.close();
      }
    }
  }

  async function deleteRecursive(rel) {
    const dir = await dirHandle(rel, false);
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === 'directory') await deleteRecursive(rel + '/' + name);
      else await dir.removeEntry(name);
    }
    const parent = await dirHandle(rel.split('/').slice(0, -1).join('/'), false);
    await parent.removeEntry(rel.split('/').pop(), { recursive: true });
  }

  function uniqueName(existing, name) {
    if (!existing.has(name)) return name;
    const i = name.lastIndexOf('.');
    const base = i > 0 ? name.slice(0, i) : name;
    const ext = i > 0 ? name.slice(i) : '';
    for (let n = 2; ; n++) {
      const c = `${base} (${n})${ext}`;
      if (!existing.has(c)) return c;
    }
  }

  async function dirNames(rel) {
    const names = new Set();
    try {
      const dir = await dirHandle(rel, false);
      for await (const [name] of dir.entries()) names.add(name);
    } catch (e) { /* missing dir */ }
    return names;
  }

  // ---- app capability enforcement (mirrors Tier 1/2 semantics) ----
  function capCovers(caps, action, sub) {
    const prefix = 'files:' + action + ':';
    return caps.some((c) => {
      if (!c.startsWith(prefix)) return false;
      const scope = c.slice(prefix.length).trim();
      return scope === '.' || sub === scope || sub.startsWith(scope + '/');
    });
  }

  async function appFsBase(app, action, sub) {
    const manifestRaw = await readText('Apps/' + app + '/manifest.json', 512 * 1024).catch(() => null);
    if (!manifestRaw) throw new Error('app not installed');
    const manifest = JSON.parse(manifestRaw.content);
    const caps = manifest.capabilities ?? [];
    if (!capCovers(caps, action, sub)) throw new Error(`manifest does not grant files:${action} on "${sub}"`);
    const g = (await ensureJson('grants.json')) || {};
    const granted = g[slugify(app)] ?? [];
    if (!capCovers(granted, action, sub)) throw new Error('permission not granted by user');
    return 'AppData/' + slugify(app) + (sub === '.' ? '' : '/' + sub);
  }

  async function ensureJson(rel) {
    const r = await readText(rel, 512 * 1024).catch(() => null);
    if (!r) return null;
    try { return JSON.parse(r.content); } catch (e) { return null; }
  }

  // ---- invoke implementation ----
  const b64Encode = (buf) => {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  };

  const HOST_ALIASES = {
    youtube: 'https://www.youtube.com', yahoo: 'https://www.yahoo.com',
    gmail: 'https://mail.google.com', google: 'https://www.google.com',
    wikipedia: 'https://www.wikipedia.org', github: 'https://github.com',
  };

  // diagnostics (dev harness only)
  window.__coveDebug = { dirHandle, copyRecursive, deleteRecursive, dirNames, writeText };

  window.__TAURI__ = {
    core: {
      async invoke(cmd, args = {}) {
        // Tier 1's Tauri layer maps snake_case → camelCase; mirror that here
        const a = {
          ...args,
          fromRel: args.fromRel ?? args.from_rel,
          relFrom: args.relFrom ?? args.rel_from,
          relToDir: args.relToDir ?? args.rel_to_dir,
          newName: args.newName ?? args.new_name,
        };
        switch (cmd) {
          case 'list_dir':
            return listEntries(a.rel);
          case 'read_text_file': {
            const r = await readText(a.rel, 512 * 1024);
            return r;
          }
          case 'read_file_b64': {
            const fh = await fileHandle(a.rel, false);
            const buf = await (await fh.getFile()).arrayBuffer();
            if (buf.byteLength > 8 * 1024 * 1024) throw new Error('file over 8 MB');
            return b64Encode(buf);
          }
          case 'write_text_file':
            await writeText(a.rel, a.content);
            return null;
          case 'write_file_b64': {
            const bin = atob(a.data);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const fh = await fileHandle(a.rel, true);
            const w = await fh.createWritable();
            await w.write(bytes);
            await w.close();
            return null;
          }
          case 'mkdir':
            await dirHandle(a.rel, true);
            return null;
          case 'rename_entry': {
            const from = segs(a.rel);
            const name = from.pop();
            const dir = await dirHandle(from.join('/'), false);
            const names = await dirNames(from.join('/'));
            if (names.has(a.newName)) throw new Error('name already taken');
            if ((await dir.getFileHandle(name).catch(() => null)) ) {
              const fh = await dir.getFileHandle(name);
              if (fh.move) await fh.move(a.newName);
              else { const src = await (await fh.getFile()).arrayBuffer(); const nf = await dir.getFileHandle(a.newName, { create: true }); const w = await nf.createWritable(); await w.write(src); await w.close(); await dir.removeEntry(name); }
            } else {
              // directory: copy + delete
              const toDir = segs(a.rel).join('/');
              await copyRecursive(toDir, toDir.split('/').slice(0, -1).join('/') + '/' + a.newName);
              await deleteRecursive(toDir);
            }
            return null;
          }
          case 'trash_entry': {
            const names = await dirNames('');
            const dest = uniqueName(new Set([...names].filter((n) => n !== '.Trash')), segs(a.rel).pop());
            const TrashDir = await dirHandle('.Trash', true);
            void TrashDir;
            const src = await dirHandle(segs(a.rel).slice(0, -1).join('/'), false);
            const fh = await src.getFileHandle(segs(a.rel).pop());
            if (fh.move) await fh.move('.Trash/' + dest);
            else { await copyRecursive(a.rel, '.Trash/' + dest); await deleteRecursive(a.rel); }
            return null;
          }
          case 'delete_entry':
            await deleteRecursive(a.rel);
            return null;
          case 'copy_entry':
            await copyRecursive(a.relFrom, a.relToDir + '/' + segs(a.relFrom).pop());
            return null;
          case 'move_entry':
            await copyRecursive(a.relFrom, a.relToDir + '/' + segs(a.relFrom).pop());
            await deleteRecursive(a.relFrom);
            return null;
          case 'search_dir': {
            const hits = [];
            const q = a.query.toLowerCase();
            let budget = 3000;
            async function walk(rel) {
              if (budget <= 0 || hits.length >= 200) return;
              let dir;
              try { dir = await dirHandle(rel, false); } catch (e) { return; }
              for await (const [name, handle] of dir.entries()) {
                budget--;
                if (name.startsWith('.') || name === '.cove') continue;
                const child = rel ? rel + '/' + name : name;
                const isDir = handle.kind === 'directory';
                if (name.toLowerCase().includes(q)) {
                  let size = 0, mtime = 0;
                  if (!isDir) { const f = await handle.getFile(); size = f.size; mtime = Math.floor(f.lastModified / 1000); }
                  hits.push({ name, rel_dir: rel, kind: isDir ? 'dir' : 'file', size, mtime });
                  if (hits.length >= 200) return;
                }
                if (isDir) await walk(child);
              }
            }
            await walk(a.rel);
            return hits;
          }
          case 'list_trash':
            return listEntries('.Trash');
          case 'state_load':
            return (await ensureJson('.cove/state.json')) ?? null;
          case 'state_save':
            await writeText('.cove/state.json', JSON.stringify(a.v, null, 2));
            return null;
          case 'grant_load':
            return (await ensureJson('grants.json')) ?? {};
          case 'grant_save':
            await writeText('grants.json', JSON.stringify(a.v, null, 2));
            return null;
          case 'bench_log': {
            const ts = Date.now();
            await appendLine('.cove/benchmarks.jsonl', { ts, kind: a.kind, ms: a.ms, meta: a.meta });
            return null;
          }
          case 'bench_seed': {
            const dir = 'Bench/autobench-' + Date.now();
            for (let i = 0; i < Math.min(a.count, 2000); i++) {
              await writeText(dir + '/file-' + String(i).padStart(5, '0') + '.txt', 'bench item ' + i + '\n');
            }
            return dir;
          }
          case 'app_list': {
            const out = [];
            try {
              const dir = await dirHandle('Apps', false);
              for await (const [name, handle] of dir.entries()) {
                if (handle.kind !== 'directory' || name.startsWith('.')) continue;
                const m = await readText('Apps/' + name + '/manifest.json', 512 * 1024).catch(() => null);
                if (m) {
                  try { out.push({ dir: name, manifest: JSON.parse(m.content), manifestError: null }); }
                  catch (e) { out.push({ dir: name, manifest: null, manifestError: 'manifest json: ' + e.message }); }
                } else {
                  out.push({ dir: name, manifest: null, manifestError: 'no manifest.json' });
                }
              }
            } catch (e) { /* no Apps dir yet */ }
            out.sort((x, y) => x.dir.toLowerCase() < y.dir.toLowerCase() ? -1 : 1);
            return out;
          }
          case 'app_fs_list': {
            const base = await appFsBase(a.app, 'read', a.sub);
            return listEntries(base);
          }
          case 'app_fs_read': {
            const base = await appFsBase(a.app, 'read', a.sub);
            return readText(base + '/' + segs(a.rel).join('/'), 8 * 1024 * 1024);
          }
          case 'app_fs_write': {
            const base = await appFsBase(a.app, 'write', a.sub);
            await writeText(base + '/' + segs(a.rel).join('/'), a.content);
            return null;
          }
          case 'app_agent_request': {
            const rel = '.cove/agent/requests/' + Date.now() + '-' + a.kind + '.json';
            await writeText(rel, JSON.stringify(a.payload, null, 2));
            return rel;
          }
          case 'app_install': {
            const names = await dirNames('');
            const dest = uniqueName(new Set([...names].filter((n) => n !== 'Apps')), segs(a.fromRel).pop());
            await dirHandle('Apps', true);
            await copyRecursive(a.fromRel, 'Apps/' + dest);
            await deleteRecursive(a.fromRel);
            return dest;
          }
          case 'app_uninstall': {
            await deleteRecursive('Apps/' + a.app);
            try { await deleteRecursive('AppData/' + slugify(a.app)); } catch (e) { /* may not exist */ }
            return null;
          }
          case 'open_browser':
            window.open(a.url, '_blank');
            return null;
          default:
            throw new Error('tier3 stub has no implementation for ' + cmd);
        }
      }
    }
  };
})();
