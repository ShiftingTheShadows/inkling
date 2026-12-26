//! The two things Android needs native code for: handing a downloaded APK to the
//! system installer, and saving exports to Downloads. The Kotlin side is
//! android/InklingPlugin.kt.
use crate::server::AppState;
use crate::updater::{pick_apk, set, Apk, LATEST_API};
use crate::util::*;
use axum::body::to_bytes;
use axum::extract::Request;
use axum::http::header;
use axum::response::Response;
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Wry};

struct Native(PluginHandle<Wry>);

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("inkling")
        .setup(|app, api| {
            let handle = api.register_android_plugin("app.inkling.plugin", "InklingPlugin")?;
            app.manage(Native(handle));
            Ok(())
        })
        .build()
}

fn call(state: &AppState, command: &str, args: Value) -> Result<(), String> {
    state.app.state::<Native>().0.run_mobile_plugin::<Value>(command, args).map(|_| ()).map_err(|e| e.to_string())
}

fn cache_dir(state: &AppState, sub: &str) -> Result<PathBuf, String> {
    Ok(state.app.path().app_cache_dir().map_err(|e| e.to_string())?.join(sub))
}

fn apk_path(state: &AppState, version: &str) -> Result<PathBuf, String> {
    Ok(cache_dir(state, "updates")?.join(format!("Inkling-{version}.apk")))
}

/// Finds a newer release and downloads its APK. Android itself refuses one that
/// is not signed with the key of the installed app.
pub async fn self_update(state: &AppState) -> Result<String, String> {
    let client = reqwest::Client::builder().connect_timeout(std::time::Duration::from_secs(15)).build().map_err(|e| e.to_string())?;
    let res = client.get(LATEST_API)
        .header("User-Agent", "inkling-android").header("Accept", "application/vnd.github+json")
        .timeout(std::time::Duration::from_secs(20)).send().await.map_err(|e| e.to_string())?;
    if res.status().as_u16() == 404 { return Ok("none".into()); } // nothing published yet
    if !res.status().is_success() { return Err(format!("GitHub answered {}", res.status().as_u16())); }
    let release: Value = res.json().await.map_err(|e| e.to_string())?;
    let Some(Apk { version, url, size }) = pick_apk(&release, &state.version) else { return Ok("none".into()) };

    let file = apk_path(state, &version)?;
    if size > 0 && std::fs::metadata(&file).map(|m| m.len() == size).unwrap_or(false) {
        return Ok(format!("downloaded:{version}"));
    }
    set(state, format!("available:{version}"));
    let dir = cache_dir(state, "updates")?;
    let _ = std::fs::remove_dir_all(&dir); // older downloads
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let res = client.get(&url).header("User-Agent", "inkling-android").send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() { return Err(format!("Download failed: {}", res.status().as_u16())); }
    let total = res.content_length().unwrap_or(size);
    let part = file.with_extension("part");
    let mut out = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut got: u64 = 0;
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        out.write_all(&chunk).map_err(|e| e.to_string())?;
        got += chunk.len() as u64;
        if total > 0 { set(state, format!("downloading:{}", (got * 100 / total).min(100))); }
    }
    if size > 0 && got != size { return Err("Download was cut short".into()); }
    std::fs::rename(&part, &file).map_err(|e| e.to_string())?;
    Ok(format!("downloaded:{version}"))
}

fn run_install(state: &AppState, version: &str, ask: bool) {
    let result = apk_path(state, version)
        .and_then(|p| call(state, "install", json!({ "path": p, "version": version, "ask": ask })));
    if let Err(e) = result {
        println!("install failed: {e}");
        set(state, format!("error:{e}"));
    }
}

/// Opens the system installer.
pub fn install(state: &AppState, version: &str) {
    run_install(state, version, false);
}

/// Asks first, once per version per launch.
pub fn offer(state: &AppState, version: &str) {
    static OFFERED: Mutex<String> = Mutex::new(String::new());
    match OFFERED.lock() {
        Ok(mut last) if *last != version => *last = version.to_string(),
        _ => return,
    }
    run_install(state, version, true);
}

pub async fn save_request(state: &AppState, req: Request) -> Response {
    let name = req.uri().query().and_then(|q| q.strip_prefix("name=")).unwrap_or("");
    let name = crate::bridge::file_name(&percent_encoding::percent_decode_str(name).decode_utf8_lossy());
    let mime = req.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream");
    let mime = mime.split(';').next().unwrap_or("").to_string();
    let bytes = match to_bytes(req.into_body(), 256 * 1024 * 1024).await {
        Ok(b) => b,
        Err(_) => return json_error(413, "File too large"),
    };
    let result = cache_dir(state, "exports").and_then(|dir| {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let file = dir.join(&name);
        std::fs::write(&file, &bytes).map_err(|e| e.to_string())?;
        let saved = call(state, "save", json!({ "path": file, "name": name, "mime": mime }));
        let _ = std::fs::remove_file(&file);
        saved
    });
    match result {
        Ok(()) => json_response(200, &json!({ "ok": true })),
        Err(e) => json_error(500, &e),
    }
}
