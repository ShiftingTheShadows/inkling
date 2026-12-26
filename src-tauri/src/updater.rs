//! Self-update. An AppImage can replace itself: tauri-plugin-updater reads
//! latest.json from the newest GitHub release, checks its minisign signature
//! against the public key in tauri.conf.json, downloads the new AppImage and
//! swaps it in. Every other install (a pacman/deb binary, `cargo run`) is owned
//! by something else, so it only learns that a newer release exists and opens
//! the Releases page. Android downloads the release's APK and hands it to the
//! system installer (android.rs).
//!
//! Progress lives in one status string that the web app polls. The vocabulary
//! is the one Settings → About already understands:
//!   checking | available:<v> | downloading:<pct> | downloaded:<v> | none |
//!   update:<v> (manual installs) | error:<message>
use crate::server::AppState;
use tauri_plugin_opener::OpenerExt;
#[cfg(desktop)]
use tauri_plugin_updater::UpdaterExt;

pub const RELEASES_URL: &str = "https://github.com/ShiftingTheShadows/inkling/releases";
pub const LATEST_API: &str = "https://api.github.com/repos/ShiftingTheShadows/inkling/releases/latest";
const FIRST_CHECK_DELAY_SECS: u64 = 8;
const CHECK_INTERVAL_SECS: u64 = 6 * 60 * 60;

/// True when this install can update itself: an AppImage running from its own
/// image, or the Android app.
pub fn can_self_update() -> bool {
    cfg!(target_os = "android") || std::env::var_os("APPIMAGE").is_some()
}

pub fn status(state: &AppState) -> String {
    state.update.lock().map(|s| s.clone()).unwrap_or_default()
}

pub fn set(state: &AppState, s: impl Into<String>) {
    if let Ok(mut g) = state.update.lock() { *g = s.into(); }
}

pub fn is_busy(s: &str) -> bool {
    s == "checking" || s.starts_with("available:") || s.starts_with("downloading:")
}

fn parse_ver(s: &str) -> Vec<u64> {
    s.trim().trim_start_matches('v').split(['.', '-', '+']).map_while(|p| p.parse().ok()).collect()
}

/// True when `latest` is a newer version than `current`.
pub fn is_newer(latest: &str, current: &str) -> bool {
    let (mut a, mut b) = (parse_ver(latest), parse_ver(current));
    let n = a.len().max(b.len());
    a.resize(n, 0);
    b.resize(n, 0);
    a > b
}

/// Runs one check to completion, leaving the outcome in the shared status.
/// `manual` is a click on CHECK FOR UPDATES: only then does a non-AppImage
/// install open the Releases page.
pub async fn run_check(state: AppState, manual: bool) {
    if is_busy(&status(&state)) { return; }
    set(&state, "checking");
    let out = if can_self_update() { self_update(&state).await } else { notify_only(&state, manual).await };
    // A release without a latest.json (nothing built by the Tauri workflow yet)
    // is "nothing to update to", not a failure worth showing.
    let out = out.unwrap_or_else(|e| if e.contains("valid release JSON") { "none".to_string() } else { format!("error:{e}") });
    println!("update check ({}): {out}", if manual { "manual" } else { "background" });
    set(&state, out.clone());
    // A background check that found something asks once; a manual one already
    // shows an INSTALL button in Settings.
    #[cfg(target_os = "android")]
    if !manual { if let Some(v) = out.strip_prefix("downloaded:") { crate::android::offer(&state, v); } }
}

#[cfg(target_os = "android")]
use crate::android::self_update;

#[cfg(desktop)]
async fn self_update(state: &AppState) -> Result<String, String> {
    let updater = state.app.updater().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else { return Ok("none".into()) };
    let version = update.version.clone();
    set(state, format!("available:{version}"));
    let mut got: u64 = 0;
    let progress_state = state.clone();
    update
        .download_and_install(
            move |chunk, total| {
                got += chunk as u64;
                if let Some(t) = total.filter(|t| *t > 0) {
                    set(&progress_state, format!("downloading:{}", (got * 100 / t).min(100)));
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(format!("downloaded:{version}"))
}

async fn notify_only(state: &AppState, manual: bool) -> Result<String, String> {
    let res = reqwest::Client::new().get(LATEST_API)
        .header("User-Agent", "inkling-desktop").header("Accept", "application/vnd.github+json")
        .timeout(std::time::Duration::from_secs(15)).send().await.map_err(|e| e.to_string())?;
    if res.status().as_u16() == 404 { return Ok("none".into()); } // nothing published yet
    if !res.status().is_success() { return Err(format!("GitHub answered {}", res.status().as_u16())); }
    let j: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    let tag = j["tag_name"].as_str().unwrap_or("");
    if tag.is_empty() || !is_newer(tag, &state.version) { return Ok("none".into()); }
    if manual { let _ = state.app.opener().open_url(RELEASES_URL, None::<&str>); }
    Ok(format!("update:{}", tag.trim_start_matches('v')))
}

/// The APK attached to a GitHub release, when that release is newer than us.
#[derive(Debug, PartialEq)]
pub struct Apk {
    pub version: String,
    pub url: String,
    pub size: u64,
}

#[cfg_attr(desktop, allow(dead_code))]
pub fn pick_apk(release: &serde_json::Value, current: &str) -> Option<Apk> {
    let tag = release["tag_name"].as_str()?;
    if !is_newer(tag, current) { return None; }
    // The version ends up in a file name, so only version characters survive.
    let version: String = tag.trim_start_matches('v').chars().filter(|c| c.is_ascii_alphanumeric() || ".-+".contains(*c)).collect();
    let ours = format!("{RELEASES_URL}/download/");
    release["assets"].as_array()?.iter().find_map(|a| {
        let name = a["name"].as_str()?;
        let url = a["browser_download_url"].as_str()?;
        // A debug-signed APK could never install over a release-signed one.
        (name.ends_with(".apk") && !name.ends_with("-debug.apk") && url.starts_with(&ours))
            .then(|| Apk { version: version.clone(), url: url.to_string(), size: a["size"].as_u64().unwrap_or(0) })
    })
}

/// A quiet check shortly after launch and then every six hours, only where the
/// install can update itself.
pub fn start_background(state: AppState) {
    if !can_self_update() { return; }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(FIRST_CHECK_DELAY_SECS)).await;
        loop {
            run_check(state.clone(), false).await;
            tokio::time::sleep(std::time::Duration::from_secs(CHECK_INTERVAL_SECS)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_compare() {
        assert!(is_newer("v0.2.1", "0.2.0"));
        assert!(is_newer("v1.0", "0.9.9"));
        assert!(is_newer("0.10.0", "0.9.0"));
        assert!(!is_newer("v0.2.0", "0.2.0"));
        assert!(!is_newer("v0.1.9", "0.2.0"));
        assert!(!is_newer("garbage", "0.2.0"));
    }

    #[test]
    fn apk_is_picked_from_a_newer_release_only() {
        let url = format!("{RELEASES_URL}/download/v0.3.0/Inkling-0.3.0-arm64.apk");
        let r = serde_json::json!({ "tag_name": "v0.3.0", "assets": [
            { "name": "Inkling-0.3.0-x86_64.AppImage", "browser_download_url": url, "size": 1 },
            { "name": "Inkling-0.3.0-arm64-debug.apk", "browser_download_url": url, "size": 2 },
            { "name": "Inkling-0.3.0-arm64.apk", "browser_download_url": url, "size": 3 },
        ] });
        assert_eq!(pick_apk(&r, "0.2.1"), Some(Apk { version: "0.3.0".into(), url: url.clone(), size: 3 }));
        assert_eq!(pick_apk(&r, "0.3.0"), None);
        let elsewhere = serde_json::json!({ "tag_name": "v0.3.0", "assets": [{ "name": "x.apk", "browser_download_url": "https://example.com/x.apk" }] });
        assert_eq!(pick_apk(&elsewhere, "0.2.1"), None);
    }

    #[test]
    fn busy_states() {
        for s in ["checking", "available:1.0.0", "downloading:40"] { assert!(is_busy(s), "{s}"); }
        for s in ["", "none", "downloaded:1.0.0", "update:1.0.0", "error:x"] { assert!(!is_busy(s), "{s}"); }
    }
}
