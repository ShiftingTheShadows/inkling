//! The local web server. The web app expects an http origin (its IndexedDB data
//! is keyed by it), so the window loads http://127.0.0.1:<port> exactly like the
//! Electron build did. The server hands out the embedded web bundle and runs the
//! three /api handlers.
use crate::{anthropic, bridge, imgupload, search, util::*};
use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{header, StatusCode};
use axum::response::Response;
use axum::Router;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::AppHandle;

#[derive(Clone)]
pub struct AppState {
    pub app: AppHandle,
    pub token: Arc<str>,
    pub port: u16,
    pub origin: String,
    pub version: String,
    pub log_path: PathBuf,
    /// Update progress, shared with the page (see updater.rs).
    pub update: Arc<std::sync::Mutex<String>>,
}

pub struct Started {
    pub fell_back: bool,
}

/// A stable port matters: the data is keyed by origin, so a different port on
/// every launch would look like an empty install. A busy port falls back to a
/// random one, which the caller warns about.
pub async fn start(app: AppHandle, preferred: u16, token: String, log_path: PathBuf) -> Result<(Started, AppState), String> {
    let (listener, fell_back) = match tokio::net::TcpListener::bind(("127.0.0.1", preferred)).await {
        Ok(l) => (l, false),
        Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && preferred != 0 => (
            tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| e.to_string())?,
            true,
        ),
        Err(e) => return Err(e.to_string()),
    };
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let state = AppState {
        version: app.package_info().version.to_string(),
        app, token: token.into(), port, origin: format!("http://127.0.0.1:{port}"), log_path,
        update: Arc::new(std::sync::Mutex::new(String::new())),
    };
    let router = Router::new()
        .fallback(route)
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024))
        .with_state(state.clone());
    tauri::async_runtime::spawn(async move { let _ = axum::serve(listener, router).await; });
    Ok((Started { fell_back }, state))
}

async fn route(State(state): State<AppState>, req: Request) -> Response {
    // Refuse requests whose Host isn't us (DNS-rebinding protection).
    let host = req.headers().get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
    if host != format!("127.0.0.1:{}", state.port) && host != format!("localhost:{}", state.port) {
        return text_response(403, "Forbidden");
    }
    let path = req.uri().path().to_string();
    if let Some(name) = path.strip_prefix("/api/") {
        return match name {
            "anthropic" => anthropic::handle(req).await,
            "search" => search::handle(req).await,
            "imgupload" => imgupload::handle(req).await,
            _ => text_response(404, "Not found"),
        };
    }
    if path.starts_with("/__inkling/") { return bridge::handle(state, req).await; }

    // Static: the built web app, embedded in the binary. Unknown paths fall
    // back to index.html, as the Electron server did.
    let rel = percent_encoding::percent_decode_str(&path).decode_utf8_lossy().into_owned();
    let rel = if rel.ends_with('/') { format!("{rel}index.html") } else { rel };
    let resolver = state.app.asset_resolver();
    let asset = resolver.get(rel.trim_start_matches('/').to_string())
        .or_else(|| resolver.get("index.html".to_string()));
    match asset {
        Some(a) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, a.mime_type)
            .header(header::CACHE_CONTROL, "no-cache")
            .body(Body::from(a.bytes.to_vec()))
            .unwrap(),
        None => text_response(404, "Not found"),
    }
}
