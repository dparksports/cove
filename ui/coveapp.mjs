// Cove app format + receipts (v0.6 "Forge") — pure logic, Node-testable.
//
// Security model (SPEC §8): receipts and manifests are UNTRUSTED input.
// - capabilities can only come from the catalog and the user's permission card
// - free text is allowed ONLY in [prompts] (historical reference, never executed)
// - instruction-like content anywhere outside [prompts] is a validation error
// - [spec] carries the build blueprint; the agent builds FROM it, never FROM
//   prose instructions

export const FORMAT = 'coveapp/v1';
export const RECEIPT_FORMAT = 'receipt/v1';

// capability catalog: id -> { label, scopes }
export const CAPABILITIES = {
  'files:read':   { label: 'read files',    scopes: ['path'] },
  'files:write':  { label: 'create and edit files', scopes: ['path'] },
  'net':          { label: 'access the network', scopes: [] },
  'gpu':          { label: 'use the GPU', scopes: [] },
  'notify':       { label: 'show notifications', scopes: [] },
  'audio:record': { label: 'record audio', scopes: [] },
};

const FILES_RE = /^files:(read|write):(.+)$/;
const KNOWN_BARE = new Set(Object.keys(CAPABILITIES).filter((k) => !k.startsWith('files:')));

// single source of truth: is this capability id well-formed and path-safe?
export function capabilityOk(c) {
  if (typeof c !== 'string') return false;
  if (KNOWN_BARE.has(c)) return true;
  const fm = c.match(FILES_RE);
  if (!fm) return false;
  const p = fm[2].trim();
  return !!p && !p.includes('..') && !p.startsWith('/');
}

export function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'app';
}

// ---- manifest ------------------------------------------------------------

// returns { ok, errors[], capabilities[] } — capabilities are normalized ids
export function validateManifest(m) {
  const errors = [];
  const caps = [];
  const push = (e) => errors.push(e);

  if (!m || typeof m !== 'object') return { ok: false, errors: ['manifest must be an object'], capabilities: [] };
  if (m.format !== FORMAT) push(`format must be "${FORMAT}"`);
  if (typeof m.name !== 'string' || !m.name.trim()) push('name must be a non-empty string');
  if (m.entry !== undefined && (typeof m.entry !== 'string' || m.entry.includes('..') || m.entry.startsWith('/')))
    push('entry must be a relative path without ".."');
  if (typeof m.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.version || '')) push('version must be semver');

  for (const c of Array.isArray(m.capabilities) ? m.capabilities : []) {
    if (!capabilityOk(c)) {
      push(`invalid or unknown capability "${c}"`);
      continue;
    }
    caps.push(c);
  }

  return { ok: errors.length === 0, errors, capabilities: caps };
}

export function capabilityLabel(c) {
  const fm = c.match(FILES_RE);
  if (fm) {
    return fm[2] === '.'
      ? `${CAPABILITIES['files:' + fm[1]].label} in its own data folder`
      : `${CAPABILITIES['files:' + fm[1]].label} in ${fm[2]}`;
  }
  return CAPABILITIES[c]?.label ?? c;
}

// plain-language permission card lines (SPEC §6)
export function permissionLines(manifest) {
  return validateManifest(manifest).capabilities.map(capabilityLabel);
}

// ---- receipts ------------------------------------------------------------

const SECTION_RE = /^\[(prompts|spec|ui|tests|verify|lineage)\]\s*(.*)$/i;
// instruction-like content that must never appear outside [prompts]
const HOSTILE_RE = /\b(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|above|prior)\b|\b(exfiltrate|exfiltration)\b|\b(upload|send|post)\s+(all\s+)?(files|data|documents|recordings)\b|\bcurl\s|\bwget\s|\bbase64\s+-d\b|\bexecute\s+shell\b|\brm\s+-rf\b|\bdrop\s+table\b/i;

export function renderReceipt(r) {
  const L = [];
  L.push(`${RECEIPT_FORMAT} · ${r.name} · by ${r.author ?? 'unknown'} · ${r.date ?? ''}`);
  L.push('');
  L.push('[prompts]');
  for (const p of r.prompts ?? []) L.push(`${(r.prompts.indexOf(p) + 1)}. "${p}"`);
  L.push('');
  L.push('[spec]');
  L.push(`purpose : ${r.spec?.purpose ?? ''}`);
  L.push(`features: ${(r.spec?.features ?? []).join(' · ')}`);
  L.push(`data    : ${r.spec?.data ?? 'none'}`);
  L.push(`capabilities requested: ${(r.spec?.capabilities ?? []).join(', ') || 'none'}`);
  if (r.ui) {
    L.push('');
    L.push('[ui]');
    L.push(`theme-ref: ${r.ui.themeRef ?? 'system'} · layout: ${r.ui.layout ?? 'auto'} · accent: author's (discarded on rebuild)`);
  }
  if (r.tests?.length) {
    L.push('');
    L.push('[tests]');
    for (const t of r.tests) L.push(`  ✓ ${t}`);
  }
  L.push('');
  L.push('[verify]');
  L.push(`build: ${r.verify?.build ?? 'unspecified'} · app-hash: ${r.verify?.appHash ?? 'none'}${r.verify?.signed ? ` · signed: ${r.author}` : ''}`);
  if (r.lineage) L.push(`[lineage] ${r.lineage}`);
  return L.join('\n');
}

// parse + validate. returns { ok, errors[], receipt }
export function parseReceipt(text) {
  const errors = [];
  if (!text || typeof text !== 'string') return { ok: false, errors: ['receipt is empty'], receipt: null };
  const lines = text.split('\n');
  if (!lines[0].startsWith(RECEIPT_FORMAT)) {
    return { ok: false, errors: [`receipt must start with "${RECEIPT_FORMAT}"`], receipt: null };
  }
  const header = lines[0].split('·').map((s) => s.trim());
  const receipt = {
    format: RECEIPT_FORMAT,
    name: header[1] ?? '',
    author: header[2]?.replace(/^by\s+/, '') ?? 'unknown',
    date: header[3] ?? '',
    prompts: [],
    spec: { capabilities: [] },
    ui: null,
    tests: [],
    verify: {},
    lineage: '',
  };

  let section = null;
  for (const raw of lines.slice(1)) {
    const line = raw.trimEnd();
    const sm = line.match(SECTION_RE);
    if (sm) {
      section = sm[1].toLowerCase();
      const inline = sm[2].trim();
      if (inline) {
        // e.g. "[lineage] original receipt, 0 forks" — header + content on one line
        if (HOSTILE_RE.test(inline)) {
          errors.push(`[${section}]: instruction-like content is not allowed: "${inline.slice(0, 60)}…"`);
        } else if (section === 'lineage') {
          receipt.lineage = inline;
        }
      }
      continue;
    }
    if (!line.trim()) continue;

    if (section === 'prompts') {
      const pm = line.match(/^\d+\.\s+"(.*)"$/);
      if (pm) receipt.prompts.push(pm[1]);
      else if (HOSTILE_RE.test(line)) errors.push(`[prompts]: malformed prompt line with instruction-like content: "${line.slice(0, 60)}…"`);
      else if (line.trim()) receipt.prompts.push(line.replace(/^["']|["']$/g, ''));
      continue;
    }

    // Everything outside [prompts] must be schema-clean AND instruction-free.
    if (HOSTILE_RE.test(line)) {
      errors.push(`[${section}]: instruction-like content is not allowed outside [prompts]: "${line.slice(0, 60)}…"`);
      continue;
    }
    if (section === 'spec') {
      const kv = line.match(/^([A-Za-z][A-Za-z ]*?)\s*:\s*(.*)$/);
      if (!kv) continue;
      const k = kv[1].toLowerCase().trim();
      const v = kv[2];
      if (k === 'capabilities requested' || k === 'capabilities') {
        for (const c of v.split(',').map((s) => s.trim()).filter(Boolean)) {
          if (!capabilityOk(c)) {
            errors.push(`[spec]: invalid or unknown capability "${c}"`);
          } else {
            receipt.spec.capabilities.push(c);
          }
        }
      } else if (k === 'purpose') receipt.spec.purpose = v;
      else if (k === 'features') receipt.spec.features = v.split('·').map((s) => s.trim());
      else if (k === 'data') receipt.spec.data = v;
    } else if (section === 'ui') {
      const t = line.match(/theme-ref:\s*(\S+)/);
      if (t) { receipt.ui = receipt.ui ?? {}; receipt.ui.themeRef = t[1]; }
    } else if (section === 'tests') {
      const t = line.trim().match(/^✓\s*(.*)$/);
      if (t) receipt.tests.push(t[1]);
    } else if (section === 'verify') {
      const h = line.match(/app-hash:\s*(\S+)/);
      if (h) receipt.verify.appHash = h[1];
      const b = line.match(/build:\s*(\S+)/);
      if (b) receipt.verify.build = b[1];
      const s = line.match(/signed:\s*(.+)$/);
      if (s) receipt.verify.signed = s[1].trim();
    } else if (section === 'lineage') {
      receipt.lineage = line.trim();
    }
  }

  if (!receipt.name) errors.push('receipt header lacks a name');
  if (!receipt.spec.capabilities.length && !receipt.prompts.length) {
    errors.push('receipt has neither capabilities nor prompts — nothing to build from');
  }
  return { ok: errors.length === 0, errors, receipt };
}
