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

pub const RELEASES_URL: &str = "https://github.com/ShiftingTheShadows/inkling/releases";
const LATEST_API: &str = "https://api.github.com/repos/ShiftingTheShadows/inkling/releases/latest";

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
    checkForUpdates: async () => {{
      emit('checking');
      try {{ const r = await call('check-updates', 'POST'); emit(r.status); return r.status; }}
      catch (e) {{ const s = 'error:' + ((e && e.message) || e); emit(s); return s; }}
    }},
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

async fn check_updates(state: &AppState) -> String {
    let res = reqwest::Client::new().get(LATEST_API)
        .header("User-Agent", "inkling-desktop").header("Accept", "application/vnd.github+json")
        .timeout(std::time::Duration::from_secs(15)).send().await;
    let res = match res { Ok(r) => r, Err(e) => return format!("error:{e}") };
    if res.status().as_u16() == 404 { return "none".into(); } // no release published yet
    if !res.status().is_success() { return format!("error:GitHub answered {}", res.status().as_u16()); }
    let j: Value = match res.json().await { Ok(j) => j, Err(e) => return format!("error:{e}") };
    let tag = j["tag_name"].as_str().unwrap_or("");
    if tag.is_empty() { return "none".into(); }
    if is_newer(tag, &state.version) {
        let _ = state.app.opener().open_url(RELEASES_URL, None::<&str>);
        format!("update:{}", tag.trim_start_matches('v'))
    } else {
        "none".into()
    }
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
            "canSelfUpdate": false,
            "logPath": state.log_path.to_string_lossy(),
        })),
        (Method::POST, "check-updates") => json_response(200, &json!({ "status": check_updates(&state).await })),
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
    fn version_compare() {
        assert!(is_newer("v0.2.1", "0.2.0"));
        assert!(is_newer("v1.0", "0.9.9"));
        assert!(is_newer("0.10.0", "0.9.0"));
        assert!(!is_newer("v0.2.0", "0.2.0"));
        assert!(!is_newer("v0.1.9", "0.2.0"));
        assert!(!is_newer("garbage", "0.2.0"));
    }

    #[test]
    fn script_embeds_origin_and_token() {
        let s = init_script("http://127.0.0.1:47831", "abc");
        assert!(s.contains("\"http://127.0.0.1:47831\"") && s.contains("\"abc\""));
    }
}
