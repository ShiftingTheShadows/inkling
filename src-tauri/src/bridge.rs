//! Desktop bridge for the web app (`window.inklingDesktop`). Electron exposed
//! this through a preload script; here it rides the same local server under
//! /__inkling/, guarded by a per-launch token that only the injected script
//! knows, plus an Origin check on anything that changes state.
use crate::server::AppState;
use crate::util::*;
use axum::body::to_bytes;
use axum::extract::Request;
use axum::http::Method;
use axum::response::Response;
use serde_json::{json, Value};
use tauri_plugin_opener::OpenerExt;


pub fn init_script(origin: &str, token: &str) -> String {
    format!(r#"(() => {{
  if (location.origin !== {origin:?}) return;
  const T = {token:?};
  const call = (path, method, body) => fetch('/__inkling/' + path, {{
    method, headers: {{ 'x-inkling-token': T, 'content-type': 'application/json' }},
    body: body ? JSON.stringify(body) : undefined,
  }}).then(r => r.json());
  const listeners = new Set();
  const emit = s => listeners.forEach(f => {{ try {{ f(s); }} catch (e) {{}} }});
  const bridge = Object.freeze({{
    isDesktop: true,
    info: () => call('info', 'GET'),
    // The check runs in the background; poll its status until it settles.
    checkForUpdates: async () => {{
      emit('checking');
      try {{
        await call('check-updates', 'POST');
        let last = '';
        for (let i = 0; i < 1800; i++) {{
          await new Promise(r => setTimeout(r, 700));
          const {{ status }} = await call('update-status', 'GET');
          if (status !== last) {{ last = status; emit(status); }}
          if (!/^(checking|available:|downloading:)/.test(status)) return status;
        }}
        return last;
      }} catch (e) {{ const s = 'error:' + ((e && e.message) || e); emit(s); return s; }}
    }},
    restart: () => call('restart', 'POST'),
    openExternal: url => call('open-external', 'POST', {{ url }}),
    onUpdateStatus: cb => {{ listeners.add(cb); return () => listeners.delete(cb); }},
  }});
  Object.defineProperty(window, 'inklingDesktop', {{ value: bridge }});
  // Anything that is not our own origin opens in the real browser.
  const foreign = href => {{
    try {{ const u = new URL(href, location.href); return /^https?:$/.test(u.protocol) && u.origin !== location.origin ? u.href : null; }}
    catch (e) {{ return null; }}
  }};
  document.addEventListener('click', e => {{
    const a = e.target && e.target.closest && e.target.closest('a[href]');
    const u = a && foreign(a.href);
    if (u) {{ e.preventDefault(); bridge.openExternal(u); }}
  }}, true);
  const realOpen = window.open;
  window.open = function (url) {{
    const u = url && foreign(String(url));
    if (u) {{ bridge.openExternal(u); return null; }}
    return realOpen.apply(window, arguments);
  }};
}})();"#)
}

/// Android's WebView ignores `<a download>` on blob URLs, so every export would
/// silently do nothing. Send the blob to the app, which puts it in Downloads.
#[cfg_attr(desktop, allow(dead_code))]
pub fn download_script(origin: &str, token: &str) -> String {
    format!(r#"
;(() => {{
  if (location.origin !== {origin:?}) return;
  const T = {token:?};
  const blobs = new Map();
  const make = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = o => {{ const u = make(o); if (o instanceof Blob) blobs.set(u, o); return u; }};
  URL.revokeObjectURL = u => {{ blobs.delete(u); revoke(u); }};
  // Takes the blob at once: callers revoke the URL right after clicking.
  const save = a => {{
    const blob = a.download && blobs.get(a.href);
    if (!blob) return false;
    const name = a.download;
    const fail = () => window.alert('Could not save ' + name);
    fetch('/__inkling/save?name=' + encodeURIComponent(name), {{
      method: 'POST', body: blob,
      headers: {{ 'x-inkling-token': T, 'content-type': blob.type || 'application/octet-stream' }},
    }}).then(r => {{ if (!r.ok) fail(); }}, fail);
    return true;
  }};
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {{ if (!save(this)) click.call(this); }};
  document.addEventListener('click', e => {{
    const a = e.target && e.target.closest && e.target.closest('a[download]');
    if (a && save(a)) e.preventDefault();
  }}, true);
}})();"#)
}

/// A download name with nothing that could leave its folder.
#[cfg_attr(desktop, allow(dead_code))]
pub fn file_name(raw: &str) -> String {
    let clean: String = raw.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '_' } else { c }).collect();
    let clean = clean.trim_start_matches('.').trim();
    if clean.is_empty() { "inkling-export".into() } else { clean.chars().take(120).collect() }
}

pub async fn handle(state: AppState, req: Request) -> Response {
    let ok_token = req.headers().get("x-inkling-token").and_then(|v| v.to_str().ok()) == Some(state.token.as_ref());
    // State-changing calls must come from our own page, not another site that
    // can reach 127.0.0.1.
    let origin_ok = match req.headers().get("origin").and_then(|v| v.to_str().ok()) {
        Some(o) => o == state.origin,
        None => req.method() == Method::GET,
    };
    if !ok_token || !origin_ok { return json_error(403, "Forbidden"); }

    let path = req.uri().path().trim_start_matches("/__inkling/").to_string();
    match (req.method().clone(), path.as_str()) {
        (Method::GET, "info") => json_response(200, &json!({
            "version": state.version,
            "runtime": format!("Tauri {} · {}", tauri::VERSION, std::env::consts::OS),
            "platform": std::env::consts::OS,
            "canSelfUpdate": crate::updater::can_self_update(),
            "updateStatus": crate::updater::status(&state),
            "logPath": state.log_path.to_string_lossy(),
        })),
        (Method::GET, "update-status") => json_response(200, &json!({ "status": crate::updater::status(&state) })),
        // Starts the check and returns at once; the page polls update-status.
        (Method::POST, "check-updates") => {
            tauri::async_runtime::spawn(crate::updater::run_check(state.clone(), true));
            json_response(200, &json!({ "status": "checking" }))
        }
        #[cfg(target_os = "android")]
        (Method::POST, "save") => crate::android::save_request(&state, req).await,
        // On Android "restart" is the INSTALL button: hand the APK to the system.
        #[cfg(target_os = "android")]
        (Method::POST, "restart") => {
            let status = crate::updater::status(&state);
            if let Some(v) = status.strip_prefix("downloaded:") { crate::android::install(&state, v); }
            json_response(200, &json!({ "ok": true }))
        }
        #[cfg(desktop)]
        (Method::POST, "restart") => {
            let app = state.app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                app.restart();
            });
            json_response(200, &json!({ "ok": true }))
        }
        (Method::POST, "open-external") => {
            let bytes = to_bytes(req.into_body(), 64 * 1024).await.unwrap_or_default();
            let url = serde_json::from_slice::<Value>(&bytes).ok()
                .and_then(|v| v["url"].as_str().map(String::from)).unwrap_or_default();
            let lower = url.to_lowercase();
            if lower.starts_with("http://") || lower.starts_with("https://") {
                let _ = state.app.opener().open_url(url, None::<&str>);
            }
            json_response(200, &json!({ "ok": true }))
        }
        _ => json_error(404, "Not found"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_names_stay_in_the_folder() {
        assert_eq!(file_name("../../etc/passwd"), "_.._etc_passwd");
        assert_eq!(file_name("Aria_chat_2026-12-26.md"), "Aria_chat_2026-12-26.md");
        assert_eq!(file_name("..."), "inkling-export");
    }

    #[test]
    fn script_embeds_origin_and_token() {
        let s = init_script("http://127.0.0.1:47831", "abc");
        assert!(s.contains("\"http://127.0.0.1:47831\"") && s.contains("\"abc\""));
    }
}
