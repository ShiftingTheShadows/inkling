//! Proxy for greeting image uploads — a port of api/imgupload.js.
//! freeimage.host (default), imgbb, or a custom endpoint. The custom endpoint is
//! user-supplied, so it goes through the same public-address gate as page reads.
use crate::search::{enc, pinned_client, safe_url};
use crate::util::*;
use axum::extract::{FromRequest, Multipart, Request};
use axum::http::Method;
use axum::response::Response;
use reqwest::multipart::{Form, Part};
use serde_json::{json, Value};

const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;

pub fn resolve_host(id: &str) -> &'static str {
    match id { "imgbb" => "imgbb", "custom" => "custom", _ => "freeimage" }
}

/// url, multipart field name, extra form fields
pub fn upload_target(host: &str, endpoint: &str, key: &str) -> (String, &'static str, Vec<(&'static str, &'static str)>) {
    match host {
        "imgbb" => (format!("https://api.imgbb.com/1/upload?key={}", enc(key.trim())), "image", vec![]),
        "custom" => (endpoint.trim().to_string(), "file", vec![]),
        _ => (format!("https://freeimage.host/api/1/upload?key={}", enc(key.trim())), "source", vec![("format", "json")]),
    }
}

/// Each host answers with a different envelope; a custom endpoint may also
/// answer with a bare URL as text.
pub fn url_from_response(host: &str, json: &Value, text: &str) -> Option<String> {
    let pick = |v: &Value| v.as_str().filter(|s| !s.is_empty()).map(String::from);
    match host {
        "imgbb" => pick(&json["data"]["url"]).or_else(|| pick(&json["data"]["display_url"])),
        "custom" => {
            let bare = text.trim();
            pick(&json["url"]).or_else(|| pick(&json["data"]["url"])).or_else(|| pick(&json["link"])).or_else(|| pick(&json["href"]))
                .or_else(|| (bare.starts_with("http") && !bare.contains(char::is_whitespace) && (bare.starts_with("http://") || bare.starts_with("https://"))).then(|| bare.to_string()))
        }
        _ => pick(&json["image"]["url"]).or_else(|| pick(&json["image"]["display_url"])),
    }
}

pub async fn handle(req: Request) -> Response {
    if req.method() != Method::POST { return text_response(405, "Method not allowed"); }
    let mut mp = match Multipart::from_request(req, &()).await {
        Ok(m) => m,
        Err(_) => return json_error(400, "Expected multipart/form-data with \"file\" and \"apiKey\" fields"),
    };
    let (mut file, mut fname, mut ftype) = (None::<Vec<u8>>, String::from("upload"), String::from("application/octet-stream"));
    let (mut host, mut api_key, mut endpoint) = (String::new(), String::new(), String::new());
    loop {
        let field = match mp.next_field().await {
            Ok(Some(f)) => f,
            Ok(None) => break,
            Err(_) => return json_error(400, "Expected multipart/form-data with \"file\" and \"apiKey\" fields"),
        };
        let name = field.name().unwrap_or("").to_string();
        match name.as_str() {
            "file" => {
                if let Some(n) = field.file_name() { if !n.is_empty() { fname = n.to_string(); } }
                if let Some(t) = field.content_type() { ftype = t.to_string(); }
                match field.bytes().await { Ok(b) => file = Some(b.to_vec()), Err(_) => return json_error(400, "Image too large (max 20MB)") }
            }
            "host" => host = field.text().await.unwrap_or_default(),
            "apiKey" => api_key = field.text().await.unwrap_or_default().trim().to_string(),
            "endpoint" => endpoint = field.text().await.unwrap_or_default().trim().to_string(),
            _ => {}
        }
    }
    let Some(file) = file else { return json_error(400, "Missing file") };
    let host = resolve_host(&host);
    if host != "custom" && api_key.is_empty() { return json_error(400, "Missing image host API key — add one in Settings"); }
    if file.len() > MAX_IMAGE_BYTES { return json_error(400, "Image too large (max 20MB)"); }
    if host == "custom" {
        if endpoint.is_empty() { return json_error(400, "Missing custom image host URL"); }
        if safe_url(&endpoint).is_none() { return json_error(400, "The custom image host URL must be a public http(s) address"); }
    }

    match upload(host, &endpoint, &api_key, file, fname, ftype).await {
        Ok(url) => json_response(200, &json!({ "url": url })),
        Err((status, msg)) => json_error(status, &msg),
    }
}

async fn upload(host: &str, endpoint: &str, api_key: &str, file: Vec<u8>, fname: String, ftype: String) -> Result<String, (u16, String)> {
    let (target, field, extra) = upload_target(host, endpoint, api_key);
    // The custom endpoint must resolve to a public address, and the connection
    // is pinned to what was checked.
    let client = if host == "custom" {
        pinned_client(&target, true).await.map_err(|e| (400, e))?.1
    } else {
        reqwest::Client::new()
    };
    let part = Part::bytes(file).file_name(fname).mime_str(&ftype).unwrap_or_else(|_| Part::bytes(vec![]));
    let mut form = Form::new().part(field, part);
    for (k, v) in extra { form = form.text(k, v); }
    if host == "custom" && !api_key.is_empty() { form = form.text("key", api_key.to_string()); }

    let res = client.post(&target).multipart(form).send().await.map_err(|e| (502, e.to_string()))?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    let j: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    match url_from_response(host, &j, &text) {
        Some(u) if status.is_success() => Ok(u),
        _ => {
            let msg = ["status_txt"].iter().filter_map(|k| j[*k].as_str()).next()
                .or_else(|| j["error"]["message"].as_str())
                .or_else(|| j["error"].as_str())
                .or_else(|| j["message"].as_str())
                .map(String::from)
                .unwrap_or_else(|| format!("Image host {}", status.as_u16()));
            Err((502, msg))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn targets_per_host() {
        let (u, f, e) = upload_target("freeimage", "", " k y ");
        assert_eq!((u.as_str(), f, e), ("https://freeimage.host/api/1/upload?key=k%20y", "source", vec![("format", "json")]));
        assert_eq!(upload_target("imgbb", "", "k").1, "image");
        assert_eq!(upload_target("custom", " https://x.io/up ", "").0, "https://x.io/up");
        assert_eq!(resolve_host("nonsense"), "freeimage");
    }

    #[test]
    fn response_envelopes() {
        assert_eq!(url_from_response("freeimage", &json!({ "image": { "url": "https://a/b.png" } }), "").as_deref(), Some("https://a/b.png"));
        assert_eq!(url_from_response("imgbb", &json!({ "data": { "display_url": "https://c/d" } }), "").as_deref(), Some("https://c/d"));
        assert_eq!(url_from_response("custom", &Value::Null, " https://e/f.png \n").as_deref(), Some("https://e/f.png"));
        assert_eq!(url_from_response("custom", &json!({ "link": "https://g/h" }), "").as_deref(), Some("https://g/h"));
        assert_eq!(url_from_response("custom", &Value::Null, "oops not a url"), None);
    }
}
