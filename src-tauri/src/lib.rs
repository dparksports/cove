//! Cove — command layer. Thin Tauri wrappers around `fsops`; all paths
//! arriving from the UI are relative and must pass through `fsops::resolve`.

mod fsops;

use fsops::{EntryMeta, Hit, TextFile};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

#[tauri::command]
fn list_dir(rel: String) -> Result<Vec<EntryMeta>, String> {
    let root = fsops::data_root();
    fsops::list_entries(&fsops::resolve(&root, &rel)?)
}

#[tauri::command]
fn read_text_file(rel: String) -> Result<TextFile, String> {
    let root = fsops::data_root();
    fsops::read_text(&fsops::resolve(&root, &rel)?, 512 * 1024)
}

#[tauri::command]
fn read_file_b64(rel: String) -> Result<String, String> {
    let root = fsops::data_root();
    fsops::read_b64(&fsops::resolve(&root, &rel)?, 8 * 1024 * 1024)
}

#[tauri::command]
fn write_text_file(rel: String, content: String) -> Result<(), String> {
    let root = fsops::data_root();
    let p = fsops::resolve(&root, &rel)?;
    fsops::write_bytes(&p, content.as_bytes())
}

#[tauri::command]
fn write_file_b64(rel: String, data: String) -> Result<(), String> {
    use base64::Engine;
    let root = fsops::data_root();
    let p = fsops::resolve(&root, &rel)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|e| e.to_string())?;
    fsops::write_bytes(&p, &bytes)
}

#[tauri::command]
fn mkdir(rel: String) -> Result<(), String> {
    let root = fsops::data_root();
    fsops::mkdir(&fsops::resolve(&root, &rel)?)
}

#[tauri::command]
fn rename_entry(rel: String, new_name: String) -> Result<(), String> {
    let root = fsops::data_root();
    fsops::rename(&fsops::resolve(&root, &rel)?, &new_name)
}

#[tauri::command]
fn trash_entry(rel: String) -> Result<(), String> {
    let root = fsops::data_root();
    let p = fsops::resolve(&root, &rel)?;
    if p == root {
        return Err("cannot trash the root".into());
    }
    fsops::trash(&root, &p)?;
    Ok(())
}

#[tauri::command]
fn delete_entry(rel: String) -> Result<(), String> {
    let root = fsops::data_root();
    let p = fsops::resolve(&root, &rel)?;
    if p == root {
        return Err("cannot delete the root".into());
    }
    fsops::delete_entry(&p)
}

#[tauri::command]
fn copy_entry(rel_from: String, rel_to_dir: String) -> Result<(), String> {
    let root = fsops::data_root();
    let from = fsops::resolve(&root, &rel_from)?;
    let to_dir = fsops::resolve(&root, &rel_to_dir)?;
    fsops::copy_entry(&from, &to_dir)?;
    Ok(())
}

#[tauri::command]
fn move_entry(rel_from: String, rel_to_dir: String) -> Result<(), String> {
    let root = fsops::data_root();
    let from = fsops::resolve(&root, &rel_from)?;
    let to_dir = fsops::resolve(&root, &rel_to_dir)?;
    if from.starts_with(&to_dir) {
        return Err("cannot move a folder into itself".into());
    }
    fsops::move_entry(&from, &to_dir)?;
    Ok(())
}

#[tauri::command]
fn search_dir(rel: String, query: String) -> Result<Vec<Hit>, String> {
    let root = fsops::data_root();
    let dir = fsops::resolve(&root, &rel)?;
    fsops::search_entries(&root, &dir, &query, 200, 5000)
}

#[tauri::command]
fn list_trash() -> Result<Vec<EntryMeta>, String> {
    fsops::list_trash()
}

#[tauri::command]
fn state_load() -> Value {
    fsops::state_load(&fsops::data_root())
}

#[tauri::command]
fn state_save(v: Value) -> Result<(), String> {
    fsops::state_save(&fsops::data_root(), &v)
}

#[tauri::command]
fn bench_log(kind: String, ms: f64, meta: String) -> Result<(), String> {
    fsops::bench_log(&fsops::data_root(), &kind, ms, &meta)
}

#[tauri::command]
fn bench_seed(count: u32) -> Result<String, String> {
    fsops::bench_seed(&fsops::data_root(), count.min(20_000) as usize)
}

// ---------------------------------------------------------------- apps (v0.6)

/// List installed app bundles: [{dir, manifest|null, manifestError|null}]
#[tauri::command]
fn app_list() -> Result<Vec<Value>, String> {
    let root = fsops::data_root();
    let dir = fsops::apps_dir(&root);
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let app_dir = dir.join(&name);
        if !app_dir.is_dir() {
            continue;
        }
        let item = match fsops::read_manifest(&app_dir) {
            Ok(m) => serde_json::json!({"dir": name, "manifest": m, "manifestError": null}),
            Err(e) => serde_json::json!({"dir": name, "manifest": null, "manifestError": e}),
        };
        out.push(item);
    }
    out.sort_by(|a, b| {
        a["dir"]
            .as_str()
            .unwrap_or("")
            .to_lowercase()
            .cmp(&b["dir"].as_str().unwrap_or("").to_lowercase())
    });
    Ok(out)
}

/// App-scoped file access. Enforces: manifest capability coverage AND the
/// user's grant for that capability — server-side, on every call.
fn app_fs_check(root: &Path, app: &str, action: &str, sub: &str) -> Result<PathBuf, String> {
    let app_dir = fsops::apps_dir(root).join(app);
    if !app_dir.is_dir() {
        return Err("app not installed".into());
    }
    let manifest = fsops::read_manifest(&app_dir)?;
    let caps: Vec<String> = manifest["capabilities"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();

    let slug = fsops::slugify(app);
    let grants = fsops::grants_load(root);
    let granted: Vec<String> = grants[&slug]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();

    if !fsops::cap_covers(&caps, action, sub) {
        return Err(format!(
            "manifest does not grant files:{action} on \"{sub}\""
        ));
    }
    if !fsops::cap_covers(&granted, action, sub) {
        return Err("permission not granted by user".into());
    }
    let base = if sub == "." {
        fsops::appdata_dir(root, &slug)
    } else {
        fsops::appdata_dir(root, &slug).join(sub)
    };
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    Ok(base)
}

#[tauri::command]
fn app_fs_list(app: String, sub: String) -> Result<Vec<EntryMeta>, String> {
    let root = fsops::data_root();
    let base = app_fs_check(&root, &app, "read", &sub)?;
    fsops::list_entries(&base)
}

#[tauri::command]
fn app_fs_read(app: String, sub: String, rel: String) -> Result<TextFile, String> {
    let root = fsops::data_root();
    let base = app_fs_check(&root, &app, "read", &sub)?;
    let p = fsops::resolve(&base, &rel)?;
    // 8 MB: app data is sandboxed per-app, so a generous cap is safe
    fsops::read_text(&p, 8 * 1024 * 1024)
}

#[tauri::command]
fn app_fs_write(app: String, sub: String, rel: String, content: String) -> Result<(), String> {
    let root = fsops::data_root();
    let base = app_fs_check(&root, &app, "write", &sub)?;
    let p = fsops::resolve(&base, &rel)?;
    fsops::write_bytes(&p, content.as_bytes())
}

#[tauri::command]
fn grant_load() -> Value {
    fsops::grants_load(&fsops::data_root())
}

#[tauri::command]
fn grant_save(v: Value) -> Result<(), String> {
    fsops::grants_save(&fsops::data_root(), &v)
}

/// Hand a request to the Cove Agent (requests live under ~/Cove/.cove/agent/).
#[tauri::command]
fn app_agent_request(kind: String, payload: Value) -> Result<String, String> {
    fsops::agent_request(&fsops::data_root(), &kind, &payload)
}

/// Install an app bundle from a staging folder under ~/Cove (e.g. Inbox/).
#[tauri::command]
fn app_install(from_rel: String) -> Result<String, String> {
    let root = fsops::data_root();
    let from = fsops::resolve(&root, &from_rel)?;
    if !from.is_dir() {
        return Err("app folder not found".into());
    }
    // manifest must exist and parse
    fsops::read_manifest(&from)?;
    let name = from
        .file_name()
        .ok_or("bad folder name")?
        .to_string_lossy()
        .to_string();
    let dest_dir = fsops::apps_dir(&root);
    fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;
    let dest = fsops::unique_destination(&dest_dir, &name);
    fs::rename(&from, &dest).map_err(|e| e.to_string())?;
    Ok(dest.file_name().unwrap().to_string_lossy().to_string())
}

/// Uninstall: remove bundle + the app's AppData.
#[tauri::command]
fn app_uninstall(app: String) -> Result<(), String> {
    let root = fsops::data_root();
    let app_dir = fsops::apps_dir(&root).join(&app);
    if !app_dir.is_dir() {
        return Err("app not installed".into());
    }
    fs::remove_dir_all(&app_dir).map_err(|e| e.to_string())?;
    let data = fsops::appdata_dir(&root, &fsops::slugify(&app));
    if data.exists() {
        fs::remove_dir_all(&data).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Network access for apps — enforced exactly like the file capabilities:
/// manifest must declare `net` AND the user must have granted it.
fn app_net_check(root: &Path, app: &str) -> Result<(), String> {
    let app_dir = fsops::apps_dir(root).join(app);
    if !app_dir.is_dir() {
        return Err("app not installed".into());
    }
    let manifest = fsops::read_manifest(&app_dir)?;
    let caps: Vec<String> = manifest["capabilities"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    if !caps.iter().any(|c| c == "net") {
        return Err("manifest does not grant net".into());
    }
    let slug = fsops::slugify(app);
    let grants = fsops::grants_load(root);
    let granted = grants[&slug]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    if !granted.iter().any(|c| c == "net") {
        return Err("permission not granted by user".into());
    }
    Ok(())
}

/// GET a URL as text (≤ 1 MB) on behalf of an app with the net capability.
#[tauri::command]
async fn app_net_fetch(app: String, url: String) -> Result<String, String> {
    let root = fsops::data_root();
    app_net_check(&root, &app)?;
    let parsed = reqwest::Url::parse(&url).map_err(|_| "invalid url".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("only http(s) allowed".into());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(parsed).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let len = resp.content_length().unwrap_or(0);
    if len > 1024 * 1024 {
        return Err("response over the 1 MB text limit".into());
    }
    resp.text().await.map_err(|e| e.to_string())
}

/// Launch Cove Browser (WKWebView engine), optionally at a URL.
#[tauri::command]
fn open_browser(url: Option<String>) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe.parent().ok_or("no exe dir")?;
    let candidates = [
        dir.join("cove-browser"),              // bundled next to binary
        dir.join("../Resources/cove-browser"), // .app resources (flat)
        // .app resources — Tauri maps "../" into a literal _up_ folder
        dir.join("../Resources/_up_/browser/.build/release/cove-browser"),
        dir.join("../../browser/.build/release/cove-browser"), // dev tree
        PathBuf::from("browser/.build/release/cove-browser"),  // dev tree (repo cwd)
    ];
    let bin = candidates
        .iter()
        .find(|p| p.is_file())
        .ok_or("cove-browser binary not found — run: (cd browser && swift build -c release)")?;
    // bundle resources can lose the execute bit — self-heal before spawn
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(md) = std::fs::metadata(bin) {
            if md.permissions().mode() & 0o111 == 0 {
                let _ = std::fs::set_permissions(bin, std::fs::Permissions::from_mode(0o755));
            }
        }
    }
    let mut cmd = std::process::Command::new(bin);
    if let Some(u) = url {
        cmd.arg(u);
    }
    cmd.spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            list_dir,
            read_text_file,
            read_file_b64,
            write_text_file,
            write_file_b64,
            mkdir,
            rename_entry,
            trash_entry,
            delete_entry,
            copy_entry,
            move_entry,
            search_dir,
            list_trash,
            state_load,
            state_save,
            bench_log,
            bench_seed,
            app_list,
            app_fs_list,
            app_fs_read,
            app_fs_write,
            grant_load,
            grant_save,
            app_agent_request,
            app_install,
            app_uninstall,
            app_net_fetch,
            open_browser,
        ])
        .setup(|_app| {
            fsops::ensure_root(&fsops::data_root())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
