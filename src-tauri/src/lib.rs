//! Cove — command layer. Thin Tauri wrappers around `fsops`; all paths
//! arriving from the UI are relative and must pass through `fsops::resolve`.

mod fsops;

use fsops::{EntryMeta, Hit, TextFile};
use serde_json::Value;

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
        ])
        .setup(|_app| {
            fsops::ensure_root(&fsops::data_root())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
