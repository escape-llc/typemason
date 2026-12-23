// Thin shell: opens the window and lets the app read and write the workspace folder it opens. No font logic lives here (see AGENTS.md rule 3).
use tauri_plugin_fs::FsExt;

/// Adds the folder (recursively) to the filesystem scope for this run only.
#[tauri::command]
fn open_workspace(app: tauri::AppHandle, path: String) -> Result<(), String> {
    app.fs_scope().allow_directory(&path, true).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![open_workspace])
        .run(tauri::generate_context!())
        .expect("error while running Typemason");
}
