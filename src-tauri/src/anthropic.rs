//! Streaming proxy to the Anthropic Messages API — a port of api/anthropic.js.
//! The client sends its own key; nothing is stored. Streams SSE straight through.
use crate::util::*;
use axum::body::{to_bytes, Body};
use axum::extract::Request;
use axum::http::{header, Method, StatusCode};
use axum::response::Response;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().build().expect("http client"))
}

pub enum BuildError {
    Bad(&'static str),
}

/// Validates the browser payload and builds the upstream request body.
/// Pure, so the rules (thinking budget, sampling params per model) are tested.
pub fn build_body(p: &Value) -> Result<(String, Value), BuildError> {
    let api_key = p.get("apiKey").and_then(Value::as_str).unwrap_or("");
    if api_key.is_empty() {
        return Err(BuildError::Bad("Missing Anthropic API key"));
    }
    let messages = match p.get("messages") {
        Some(Value::Array(a)) if !a.is_empty() => a.clone(),
        _ => return Err(BuildError::Bad("Missing messages")),
    };

    // Thinking tokens count against max_tokens and the budget must be >= 1024,
    // so max_tokens is raised above it instead of the request being rejected.
    let th = p.get("thinking");
    let budget = num(th.and_then(|t| t.get("budget_tokens"))).floor().max(0.0);
    let wants_thinking = th.and_then(|t| t.get("type")).and_then(Value::as_str) == Some("enabled") && budget >= 1024.0;

    let model = match p.get("model").and_then(Value::as_str) {
        Some(m) if !m.is_empty() => m.to_string(),
        _ => "claude-haiku-4-5".to_string(),
    };
    let mut max = num(p.get("maxTokens"));
    if max == 0.0 {
        max = 1024.0;
    }
    let floor = if wants_thinking { budget + 1024.0 } else { 0.0 };
    let max_tokens = max.max(floor).min(32000.0) as i64;

    let mut body = Map::new();
    body.insert("model".into(), json!(model));
    body.insert("max_tokens".into(), json!(max_tokens));
    if let Some(Value::String(s)) = p.get("system") {
        if !s.is_empty() {
            body.insert("system".into(), json!(s));
        }
    }
    body.insert("messages".into(), Value::Array(messages));
    body.insert("stream".into(), json!(truthy(p.get("stream"))));

    // Anthropic's server-side web search tool.
    let ws = p.get("webSearch");
    if truthy(ws) {
        let mut uses = num(ws.and_then(|w| w.get("maxUses")));
        if uses == 0.0 {
            uses = 3.0;
        }
        let uses = uses.min(8.0).max(1.0) as i64;
        body.insert("tools".into(), json!([{ "type": "web_search_20250305", "name": "web_search", "max_uses": uses }]));
    }
    // Stop sequences: the cheapest way to keep a model from writing the user's next line.
    if let Some(Value::Array(a)) = p.get("stopSequences") {
        let stops: Vec<String> = a
            .iter()
            .filter_map(|v| match v {
                Value::String(s) => Some(s.clone()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
            .filter(|s| !s.is_empty())
            .take(4)
            .collect();
        if !stops.is_empty() {
            body.insert("stop_sequences".into(), json!(stops));
        }
    }
    // Thinking is incompatible with temperature / top_p / top_k.
    if wants_thinking {
        body.insert("thinking".into(), json!({ "type": "enabled", "budget_tokens": budget as i64, "display": "summarized" }));
    }
    // Sampling params are rejected (400) by newer models; only forward them to
    // the ones that still accept them.
    if !wants_thinking && (model.starts_with("claude-haiku-4-5") || model.starts_with("claude-sonnet-4-6")) {
        if non_null(p.get("temperature")) {
            body.insert("temperature".into(), json!(num(p.get("temperature")).clamp(0.0, 1.0)));
        }
        if non_null(p.get("topP")) {
            body.insert("top_p".into(), json!(num(p.get("topP")).clamp(0.0, 1.0)));
        }
        let top_k = num(p.get("topK"));
        if top_k > 0.0 {
            body.insert("top_k".into(), json!(top_k.clamp(1.0, 500.0) as i64));
        }
    }
    Ok((api_key.to_string(), Value::Object(body)))
}

pub async fn handle(req: Request) -> Response {
    if req.method() != Method::POST {
        return text_response(405, "Method not allowed");
    }
    let bytes = match to_bytes(req.into_body(), 64 * 1024 * 1024).await {
        Ok(b) => b,
        Err(_) => return json_error(400, "Invalid JSON body"),
    };
    let payload: Value = match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(_) => return json_error(400, "Invalid JSON body"),
    };
    let (key, body) = match build_body(&payload) {
        Ok(x) => x,
        Err(BuildError::Bad(m)) => return json_error(400, m),
    };

    let upstream = client()
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await;
    let upstream = match upstream {
        Ok(u) => u,
        Err(e) => return json_error(502, &format!("Could not reach Anthropic: {e}")),
    };

    // Pass the upstream body straight through (SSE when streaming, JSON otherwise).
    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let ctype = upstream
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/json")
        .to_string();
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, ctype)
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from_stream(upstream.bytes_stream()))
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(p: Value) -> Value {
        match build_body(&p) {
            Ok((_, b)) => b,
            Err(_) => panic!("rejected"),
        }
    }

    #[test]
    fn needs_key_and_messages() {
        assert!(build_body(&json!({ "messages": [{}] })).is_err());
        assert!(build_body(&json!({ "apiKey": "k", "messages": [] })).is_err());
    }

    #[test]
    fn defaults_and_clamps() {
        let b = body(json!({ "apiKey": "k", "messages": [{ "role": "user", "content": "hi" }] }));
        assert_eq!(b["model"], "claude-haiku-4-5");
        assert_eq!(b["max_tokens"], 1024);
        assert_eq!(b["stream"], false);
        let b = body(json!({ "apiKey": "k", "messages": [{}], "maxTokens": 999999 }));
        assert_eq!(b["max_tokens"], 32000);
    }

    #[test]
    fn thinking_raises_max_and_drops_sampling() {
        let b = body(json!({ "apiKey": "k", "model": "claude-haiku-4-5", "messages": [{}], "maxTokens": 2000,
            "temperature": 0.7, "thinking": { "type": "enabled", "budget_tokens": 4096 } }));
        assert_eq!(b["max_tokens"], 5120);
        assert_eq!(b["thinking"]["budget_tokens"], 4096);
        assert!(b.get("temperature").is_none());
        // below the minimum budget thinking is not requested at all
        let b = body(json!({ "apiKey": "k", "messages": [{}], "thinking": { "type": "enabled", "budget_tokens": 100 } }));
        assert!(b.get("thinking").is_none());
    }

    #[test]
    fn sampling_only_for_models_that_accept_it() {
        let p = |m: &str| json!({ "apiKey": "k", "model": m, "messages": [{}], "temperature": 3, "topP": 0.5, "topK": 900 });
        let old = body(p("claude-sonnet-4-6"));
        assert_eq!(old["temperature"], 1.0);
        assert_eq!(old["top_p"], 0.5);
        assert_eq!(old["top_k"], 500);
        let new = body(p("claude-opus-5-5"));
        assert!(new.get("temperature").is_none() && new.get("top_k").is_none());
    }

    #[test]
    fn web_search_and_stops() {
        let b = body(json!({ "apiKey": "k", "messages": [{}], "webSearch": { "maxUses": 50 }, "stopSequences": ["a", "", "b", "c", "d", "e"] }));
        assert_eq!(b["tools"][0]["max_uses"], 8);
        assert_eq!(b["stop_sequences"], json!(["a", "b", "c", "d"]));
        let b = body(json!({ "apiKey": "k", "messages": [{}], "webSearch": true }));
        assert_eq!(b["tools"][0]["max_uses"], 3);
    }
}
