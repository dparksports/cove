//! Filesystem layer: sandboxed path resolution and file operations.
//!
//! Every user-visible path is a *relative* path under the data root
//! (`~/Cove`, overridable with `COVE_ROOT` for tests). `resolve` is the
//! security boundary — nothing outside it is reachable from the UI.

use base64::Engine;
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const HIDDEN_DIR: &str = ".cove";

#[derive(Serialize)]
pub struct EntryMeta {
    pub name: String,
    pub kind: String, // "dir" | "file"
    pub size: u64,
    pub mtime: i64, // unix seconds
}

#[derive(Serialize)]
pub struct Hit {
    pub name: String,
    pub rel_dir: String, // dir containing the hit, relative to root
    pub kind: String,
    pub size: u64,
    pub mtime: i64,
}

#[derive(Serialize)]
pub struct TextFile {
    pub content: String,
    pub truncated: bool,
}

pub fn data_root() -> PathBuf {
    if let Ok(p) = std::env::var("COVE_ROOT") {
        return PathBuf::from(p);
    }
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Cove")
}

pub fn ensure_root(root: &Path) -> std::io::Result<()> {
    for d in ["Documents", "Downloads", "Pictures", "Notes"] {
        fs::create_dir_all(root.join(d))?;
    }
    fs::create_dir_all(root.join(HIDDEN_DIR))?;
    let welcome = root.join("Welcome.txt");
    if !welcome.exists() {
        fs::write(
            &welcome,
            "Welcome to Cove.\n\n\
             This folder is your entire desktop: files, apps and receipts all \
             live here. Double-click to open, right-click for actions.\n",
        )?;
    }
    Ok(())
}

/// Resolve a UI-supplied relative path under `root`. Rejects absolute paths,
/// `..` traversal, and (when the path exists) symlink escapes. The component
/// check runs on the *relative* portion only — the joined path's own leading
/// `RootDir` (the absolute root) must not trip it.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let trimmed = rel.trim().trim_start_matches('/');
    if trimmed.is_empty() {
        return Ok(root.to_path_buf());
    }
    let rel_path = Path::new(trimmed);
    for comp in rel_path.components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("illegal path component in {rel:?}"))
            }
            _ => {}
        }
    }
    let p = root.join(rel_path);
    if let Ok(canon) = p.canonicalize() {
        let root_canon = root.canonicalize().map_err(|e| e.to_string())?;
        if !canon.starts_with(&root_canon) {
            return Err("path escapes the data root".into());
        }
    }
    Ok(p)
}

pub fn split_name(name: &str) -> (String, String) {
    match name.rsplit_once('.') {
        Some((b, e)) if !b.is_empty() => (b.to_string(), e.to_string()),
        _ => (name.to_string(), String::new()),
    }
}

pub fn unique_destination(dir: &Path, name: &str) -> PathBuf {
    let mut candidate = dir.join(name);
    let mut n = 2;
    while candidate.exists() {
        let (base, ext) = split_name(name);
        candidate = dir.join(if ext.is_empty() {
            format!("{base} ({n})")
        } else {
            format!("{base} ({n}).{ext}")
        });
        n += 1;
    }
    candidate
}

pub fn list_entries(dir: &Path) -> Result<Vec<EntryMeta>, String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let md = entry.metadata().map_err(|e| e.to_string())?;
        out.push(EntryMeta {
            kind: if md.is_dir() { "dir" } else { "file" }.into(),
            name,
            size: md.len(),
            mtime: mtime_secs(&md),
        });
    }
    out.sort_by(|a, b| {
        a.kind
            .cmp(&b.kind)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(out)
}

fn mtime_secs(md: &fs::Metadata) -> i64 {
    md.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn read_text(path: &Path, cap: usize) -> Result<TextFile, String> {
    let md = fs::metadata(path).map_err(|e| e.to_string())?;
    if !md.is_file() {
        return Err("not a file".into());
    }
    let truncated = md.len() > cap as u64;
    let f = fs::File::open(path).map_err(|e| e.to_string())?;
    use std::io::Read;
    let mut buf = Vec::new();
    f.take(cap as u64)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    Ok(TextFile {
        content: String::from_utf8_lossy(&buf).into_owned(),
        truncated,
    })
}

pub fn read_b64(path: &Path, cap: usize) -> Result<String, String> {
    let md = fs::metadata(path).map_err(|e| e.to_string())?;
    if md.len() > cap as u64 {
        return Err(format!("file larger than {} MB limit", cap / 1024 / 1024));
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

pub fn write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(path, bytes).map_err(|e| e.to_string())
}

pub fn mkdir(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|e| e.to_string())
}

pub fn rename(from: &Path, new_name: &str) -> Result<(), String> {
    if new_name.is_empty() || new_name.contains('/') || new_name.starts_with('.') {
        return Err("invalid name".into());
    }
    let dest = from.with_file_name(new_name);
    if dest.exists() {
        return Err("name already taken".into());
    }
    fs::rename(from, dest).map_err(|e| e.to_string())
}

pub fn copy_entry(from: &Path, to_dir: &Path) -> Result<PathBuf, String> {
    let name = from
        .file_name()
        .ok_or("bad source name")?
        .to_string_lossy()
        .to_string();
    let dest = unique_destination(to_dir, &name);
    if from.is_dir() {
        copy_dir_recursive(from, &dest)?;
    } else {
        fs::copy(from, &dest).map_err(|e| e.to_string())?;
    }
    Ok(dest)
}

fn copy_dir_recursive(from: &Path, to: &Path) -> Result<(), String> {
    fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(from).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name == HIDDEN_DIR {
            continue;
        }
        let src = entry.path();
        let dst = to.join(&name);
        if src.is_dir() {
            copy_dir_recursive(&src, &dst)?;
        } else {
            fs::copy(&src, &dst).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub fn move_entry(from: &Path, to_dir: &Path) -> Result<PathBuf, String> {
    let name = from
        .file_name()
        .ok_or("bad source name")?
        .to_string_lossy()
        .to_string();
    let dest = unique_destination(to_dir, &name);
    match fs::rename(from, &dest) {
        Ok(()) => Ok(dest),
        Err(_) => {
            // cross-device fallback: copy then delete
            if from.is_dir() {
                copy_dir_recursive(from, &dest)?;
                fs::remove_dir_all(from).map_err(|e| e.to_string())?;
            } else {
                fs::copy(from, &dest).map_err(|e| e.to_string())?;
                fs::remove_file(from).map_err(|e| e.to_string())?;
            }
            Ok(dest)
        }
    }
}

pub fn trash(root: &Path, from: &Path) -> Result<PathBuf, String> {
    let home = dirs::home_dir().ok_or("no home dir")?;
    let trash_dir = home.join(".Trash");
    fs::create_dir_all(&trash_dir).map_err(|e| e.to_string())?;
    let _ = root; // kept for interface symmetry / future put-back metadata
    let name = from
        .file_name()
        .ok_or("bad name")?
        .to_string_lossy()
        .to_string();
    let dest = unique_destination(&trash_dir, &name);
    fs::rename(from, &dest).map_err(|e| e.to_string())?;
    Ok(dest)
}

pub fn delete_entry(from: &Path) -> Result<(), String> {
    if from.is_dir() {
        fs::remove_dir_all(from).map_err(|e| e.to_string())
    } else {
        fs::remove_file(from).map_err(|e| e.to_string())
    }
}

pub fn list_trash() -> Result<Vec<EntryMeta>, String> {
    let home = dirs::home_dir().ok_or("no home dir")?;
    let trash_dir = home.join(".Trash");
    if !trash_dir.exists() {
        return Ok(Vec::new());
    }
    list_entries(&trash_dir)
}

/// Breadth-first filename search under `dir`, capped by visited-entry budget.
pub fn search_entries(
    root: &Path,
    dir: &Path,
    query: &str,
    max_hits: usize,
    budget: usize,
) -> Result<Vec<Hit>, String> {
    let q = query.to_lowercase();
    let mut hits = Vec::new();
    let mut queue = std::collections::VecDeque::new();
    queue.push_back(dir.to_path_buf());
    let mut visited = 0usize;
    while let Some(d) = queue.pop_front() {
        let entries = match fs::read_dir(&d) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            visited += 1;
            if visited > budget {
                return Ok(hits);
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name == HIDDEN_DIR {
                continue;
            }
            let path = entry.path();
            let is_dir = path.is_dir();
            if name.to_lowercase().contains(&q) {
                let md = entry.metadata().map_err(|e| e.to_string())?;
                let rel_dir = d
                    .strip_prefix(root)
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_default();
                hits.push(Hit {
                    name,
                    rel_dir,
                    kind: if is_dir { "dir" } else { "file" }.into(),
                    size: md.len(),
                    mtime: mtime_secs(&md),
                });
                if hits.len() >= max_hits {
                    return Ok(hits);
                }
            }
            if is_dir {
                queue.push_back(path);
            }
        }
    }
    Ok(hits)
}

// ---------------------------------------------------------------- apps (v0.6)

pub fn apps_dir(root: &Path) -> PathBuf {
    root.join("Apps")
}

pub fn appdata_dir(root: &Path, slug: &str) -> PathBuf {
    root.join("AppData").join(slug)
}

pub fn slugify(name: &str) -> String {
    let s: String = name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let s = s.trim_matches('-').to_string();
    if s.is_empty() {
        "app".into()
    } else {
        s
    }
}

/// Does `caps` grant `action` (read|write) on `rel` (relative to the app's
/// AppData root)? `files:read:<scope>` covers rel == scope or rel under scope/.
/// Scope "." is the AppData root and covers everything.
pub fn cap_covers(caps: &[String], action: &str, rel: &str) -> bool {
    let prefix = format!("files:{action}:");
    caps.iter().any(|c| {
        if let Some(scope) = c.strip_prefix(&prefix) {
            let scope = scope.trim();
            return scope == "." || rel == scope || rel.starts_with(&format!("{scope}/"));
        }
        false
    })
}

pub fn manifest_path(app_dir: &Path) -> PathBuf {
    app_dir.join("manifest.json")
}

pub fn read_manifest(app_dir: &Path) -> Result<serde_json::Value, String> {
    let raw = fs::read(manifest_path(app_dir)).map_err(|e| format!("manifest: {e}"))?;
    serde_json::from_slice(&raw).map_err(|e| format!("manifest json: {e}"))
}

pub fn grants_path(root: &Path) -> PathBuf {
    root.join(HIDDEN_DIR).join("grants.json")
}

pub fn grants_load(root: &Path) -> serde_json::Value {
    fs::read(grants_path(root))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(serde_json::Value::Null)
}

pub fn grants_save(root: &Path, v: &serde_json::Value) -> Result<(), String> {
    let p = grants_path(root);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

/// Persist an agent request (New App / Fix with Agent). Returns the rel path.
pub fn agent_request(
    root: &Path,
    kind: &str,
    payload: &serde_json::Value,
) -> Result<String, String> {
    let dir = root.join(HIDDEN_DIR).join("agent").join("requests");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ts = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let name = format!("{ts}-{kind}.json");
    fs::write(
        dir.join(&name),
        serde_json::to_vec_pretty(payload).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(format!("{HIDDEN_DIR}/agent/requests/{name}"))
}

// ---------------------------------------------------------------- state/bench

pub fn state_path(root: &Path) -> PathBuf {
    root.join(HIDDEN_DIR).join("state.json")
}

pub fn state_load(root: &Path) -> serde_json::Value {
    fs::read(state_path(root))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(serde_json::Value::Null)
}

pub fn state_save(root: &Path, v: &serde_json::Value) -> Result<(), String> {
    let p = state_path(root);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

pub fn bench_log(root: &Path, kind: &str, ms: f64, meta: &str) -> Result<(), String> {
    let p = root.join(HIDDEN_DIR).join("benchmarks.jsonl");
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    use std::io::Write;
    let ts = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let line = format!(
        "{}\n",
        serde_json::json!({"ts": ts, "kind": kind, "ms": ms, "meta": meta})
    );
    (std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(p)
        .map_err(|e| e.to_string())?)
    .write_all(line.as_bytes())
    .map_err(|e| e.to_string())
}

pub fn bench_seed(root: &Path, count: usize) -> Result<String, String> {
    let ts = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let dir = root.join("Bench").join(format!("autobench-{ts}"));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for i in 0..count {
        fs::write(
            dir.join(format!("file-{i:05}.txt")),
            format!("bench item {i}\n"),
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(dir
        .strip_prefix(root)
        .unwrap()
        .to_string_lossy()
        .to_string())
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn temp_root(tag: &str) -> PathBuf {
        let t = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let p = std::env::temp_dir()
            .join(format!("cove-test-{tag}-{}", std::process::id()) + &format!("-{t}"));
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn resolve_rejects_traversal_and_jails_absolutes() {
        let root = temp_root("trav");
        assert!(resolve(&root, "../etc").is_err());
        assert!(resolve(&root, "a/../../b").is_err());
        assert!(resolve(&root, "ok/path.txt").is_ok());
        // "/etc/passwd" has its leading '/' stripped, so it resolves *inside*
        // the root — the invariant is that every resolved path stays jailed.
        let jailed = resolve(&root, "/etc/passwd").unwrap();
        assert!(jailed.starts_with(&root));
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn unique_names_collide_correctly() {
        let dir = temp_root("uniq");
        fs::write(dir.join("a.txt"), "x").unwrap();
        let d = unique_destination(&dir, "a.txt");
        assert_eq!(d.file_name().unwrap().to_string_lossy(), "a (2).txt");
        fs::write(dir.join("a (2).txt"), "x").unwrap();
        assert_eq!(
            unique_destination(&dir, "a.txt")
                .file_name()
                .unwrap()
                .to_string_lossy(),
            "a (3).txt"
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn split_handles_dotfiles_and_multi_dots() {
        assert_eq!(
            split_name(".profile"),
            (".profile".to_string(), "".to_string())
        );
        assert_eq!(
            split_name("a.tar.gz"),
            ("a.tar".to_string(), "gz".to_string())
        );
    }

    #[test]
    fn list_sorts_dirs_first_and_hides_dotfiles() {
        let dir = temp_root("sort");
        fs::create_dir_all(dir.join("zdir")).unwrap();
        fs::create_dir_all(dir.join(".hidden")).unwrap();
        fs::write(dir.join("afile.txt"), "x").unwrap();
        let entries = list_entries(&dir).unwrap();
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["zdir", "afile.txt"]);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn copy_move_collide_with_suffix() {
        let root = temp_root("copymove");
        let a = root.join("A");
        let b = root.join("B");
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(a.join("f.txt"), "v1").unwrap();
        fs::write(b.join("f.txt"), "v2").unwrap();
        let dest = copy_entry(&a.join("f.txt"), &b).unwrap();
        assert_eq!(dest.file_name().unwrap().to_string_lossy(), "f (2).txt");
        let moved = move_entry(&dest, &a).unwrap();
        assert!(moved.exists());
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn trash_moves_out_of_root() {
        let root = temp_root("trash");
        fs::write(root.join("gone.txt"), "bye").unwrap();
        let dest = trash(&root, &root.join("gone.txt")).unwrap();
        assert!(!root.join("gone.txt").exists());
        assert!(dest.starts_with(dirs::home_dir().unwrap().join(".Trash")));
        delete_entry(&dest).unwrap();
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn search_finds_nested_and_is_capped() {
        let root = temp_root("search");
        fs::create_dir_all(root.join("deep/deeper")).unwrap();
        fs::write(root.join("deep/deeper/needle.txt"), "x").unwrap();
        let hits = search_entries(&root, &root, "needle", 10, 500).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].rel_dir.replace('\\', "/"), "deep/deeper");
        let capped = search_entries(&root, &root, "file", 3, 500).unwrap();
        assert!(capped.len() <= 3);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn state_roundtrip() {
        let root = temp_root("state");
        let v = serde_json::json!({"accent": "#0a84ff", "recents": [1, 2]});
        state_save(&root, &v).unwrap();
        assert_eq!(state_load(&root), v);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn bench_seed_creates_files() {
        let root = temp_root("bench");
        let rel = bench_seed(&root, 25).unwrap();
        let dir = root.join(&rel);
        let n = fs::read_dir(&dir).unwrap().count();
        assert_eq!(n, 25);
        let mut seen = BTreeSet::new();
        seen.insert(rel);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn cap_covers_scopes_correctly() {
        let caps = vec![
            "files:read:Recordings".to_string(),
            "files:write:.".to_string(),
            "net".to_string(),
        ];
        assert!(cap_covers(&caps, "read", "Recordings/a.txt"));
        assert!(cap_covers(&caps, "read", "Recordings"));
        assert!(
            !cap_covers(&caps, "read", "RecordingsX/a.txt"),
            "prefix must match at path-segment boundary"
        );
        let read_only = vec!["files:read:Recordings".to_string()];
        assert!(
            !cap_covers(&read_only, "write", "Recordings/a.txt"),
            "read does not imply write"
        );
        assert!(
            cap_covers(&caps, "write", "anything/here.txt"),
            "'. covers appdata root"
        );
        assert!(
            !cap_covers(&caps, "read", "net"),
            "bare caps are not file scopes"
        );
    }

    #[test]
    fn slugify_is_stable() {
        assert_eq!(slugify("Voice Memos!"), "voice-memos");
        assert_eq!(slugify("---"), "app");
    }

    #[test]
    fn agent_requests_persist() {
        let root = temp_root("agent");
        let payload = serde_json::json!({"prompt": "a todo app", "caps": []});
        let rel = agent_request(&root, "new-app", &payload).unwrap();
        assert!(root.join(&rel).exists());
        let raw = fs::read(root.join(&rel)).unwrap();
        let v: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        assert_eq!(v["prompt"], "a todo app");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn grants_roundtrip() {
        let root = temp_root("grants");
        let v = serde_json::json!({"notes-mini": ["files:read:.", "notify"]});
        grants_save(&root, &v).unwrap();
        assert_eq!(grants_load(&root), v);
        fs::remove_dir_all(&root).ok();
    }
}
