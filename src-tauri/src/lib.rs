//! Inkling (Tauri), desktop and Android. A native window around the same local
//! web server the Electron build used, so the web app, its API proxies and its
//! data model are unchanged.

#[cfg(target_os = "android")]
mod android;
mod anthropic;
mod bridge;
mod imgupload;
mod search;
mod server;
mod updater;
mod util;

use std::io::Write;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

const DEFAULT_PORT: u16 = 47831;

fn log_line(path: &std::path::Path, msg: &str) {
    let line = format!("{} {}\n", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0), msg);
    print!("{line}");
    if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) { let _ = f.write_all(line.as_bytes()); }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // A black or blank window on Linux is almost always GPU compositing in
    // WebKitGTK (Wayland, NVIDIA, VMs, newer Mesa). A text chat app does not
    // need it. INKLING_GPU=1 opts back in.
    #[cfg(target_os = "linux")]
    if std::env::var_os("INKLING_GPU").is_none() {
        for (k, v) in [("WEBKIT_DISABLE_COMPOSITING_MODE", "1"), ("WEBKIT_DISABLE_DMABUF_RENDERER", "1")] {
            if std::env::var_os(k).is_none() { std::env::set_var(k, v); }
        }
    }

    let builder = tauri::Builder::default();
    // Desktop-only plugins: Android keeps one instance and one window itself, and
    // updates through the system installer (android.rs) instead of the updater.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::init());

    builder
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let log_path = app.path().app_log_dir().unwrap_or_else(|_| std::env::temp_dir()).join("inkling.log");
            let port = std::env::var("INKLING_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(DEFAULT_PORT);
            let token = uuid::Uuid::new_v4().simple().to_string();

            let (started, state) = tauri::async_runtime::block_on(server::start(handle.clone(), port, token.clone(), log_path.clone()))
                .map_err(|e| format!("Inkling could not start: {e}"))?;
            log_line(&log_path, &format!("starting, origin {} version {}", state.origin, state.version));

            updater::start_background(state.clone());
            let mut script = bridge::init_script(&state.origin, &token);
            #[cfg(target_os = "android")]
            script.push_str(&bridge::download_script(&state.origin, &token));
            if started.fell_back {
                // Saved characters live under the usual port's origin, so say so.
                script.push_str(&format!(
                    "\nwindow.addEventListener('DOMContentLoaded',()=>{{const d=document.createElement('div');d.style.cssText='position:fixed;z-index:99999;left:0;right:0;top:0;padding:8px 12px;background:#7a4b00;color:#fff;font:12px monospace';d.textContent='Port {port} is in use, so Inkling started on a temporary port. Your saved characters and chats will not appear this session. Close whatever uses that port (or set INKLING_PORT) and relaunch.';document.body.appendChild(d);}});"
                ));
            }

            let origin = state.origin.clone();
            let nav_app = handle.clone();
            let url = state.origin.parse().map_err(|e| format!("bad url: {e}"))?;
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .background_color(tauri::window::Color(10, 10, 10, 255))
                .initialization_script(script)
                .on_navigation(move |u| {
                    if u.as_str().starts_with(&origin) || !matches!(u.scheme(), "http" | "https") { return true; }
                    let _ = nav_app.opener().open_url(u.as_str(), None::<&str>);
                    false
                });
            #[cfg(desktop)]
            let window = window.title("Inkling").inner_size(1280.0, 850.0).min_inner_size(420.0, 520.0);
            window.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Inkling");
}
