// Thin shell: opens the window. No font logic lives here (see AGENTS.md rule 3).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Typemason");
}
