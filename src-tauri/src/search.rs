//! Web search + page reader — a port of api/search.js.
//! Providers: tavily / brave (client supplies the key) and keyless DuckDuckGo,
//! falling back to Jina's reader search. `read` fetches a page behind a public-
//! address gate: every hop (including redirects) is resolved and refused if it
//! points at a private address, and the connection is pinned to the address
//! that was checked so a DNS rebind between check and connect cannot slip by.
use crate::util::*;
use axum::body::to_bytes;
use axum::extract::Request;
use axum::http::Method;
use axum::response::Response;
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use regex::Regex;
use reqwest::redirect::Policy;
use serde_json::{json, Value};
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;
use url::{Host, Url};

// A real browser UA: DuckDuckGo answers a bot UA with an "anomaly" page. Send
// ONLY the UA — extra Accept headers put DDG back on the anomaly page.
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const READER_PREFIX: &str = "https://r.jina.ai";
const READER_SEARCH: &str = "https://s.jina.ai";
const MIN_ARTICLE_CHARS: usize = 400;
const MAX_REDIRECTS: usize = 3;
const MAX_PAGE_BYTES: usize = 2_000_000;

// Same characters JavaScript's encodeURIComponent leaves alone.
const COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-').remove(b'_').remove(b'.').remove(b'!').remove(b'~')
    .remove(b'*').remove(b'\'').remove(b'(').remove(b')');
pub fn enc(s: &str) -> String {
    utf8_percent_encode(s, COMPONENT).to_string()
}

fn http() -> reqwest::Client {
    reqwest::Client::builder().timeout(Duration::from_secs(25)).build().expect("http client")
}

pub fn clip(s: &str, n: usize) -> String {
    let collapsed: Vec<&str> = s.split_whitespace().collect();
    collapsed.join(" ").chars().take(n).collect()
}

pub fn decode(s: &str) -> String {
    let tags = Regex::new(r"<[^>]+>").unwrap();
    let s = tags.replace_all(s, "");
    let s = s
        .replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
        .replace("&quot;", "\"").replace("&#x27;", "'").replace("&#39;", "'").replace("&nbsp;", " ");
    let num = Regex::new(r"&#(\d+);").unwrap();
    num.replace_all(&s, |c: &regex::Captures| {
        c[1].parse::<u32>().ok().and_then(char::from_u32).map(String::from).unwrap_or_default()
    }).into_owned()
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

async fn tavily(key: &str, query: &str, max: usize) -> Result<Vec<Value>, String> {
    let r = http().post("https://api.tavily.com/search")
        .bearer_auth(key)
        .json(&json!({ "query": query, "max_results": max, "search_depth": "basic", "include_answer": false }))
        .send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        let code = r.status().as_u16();
        return Err(format!("Tavily {code}: {}", clip(&r.text().await.unwrap_or_default(), 160)));
    }
    let j: Value = r.json().await.map_err(|e| e.to_string())?;
    Ok(j["results"].as_array().cloned().unwrap_or_default().iter().map(|x| json!({
        "title": x["title"], "url": x["url"],
        "snippet": clip(s(x, "content"), 400), "content": clip(s(x, "content"), 1500),
    })).collect())
}

async fn brave(key: &str, query: &str, max: usize) -> Result<Vec<Value>, String> {
    let r = http().get(format!("https://api.search.brave.com/res/v1/web/search?count={max}&q={}", enc(query)))
        .header("Accept", "application/json").header("X-Subscription-Token", key)
        .send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        let code = r.status().as_u16();
        return Err(format!("Brave {code}: {}", clip(&r.text().await.unwrap_or_default(), 160)));
    }
    let j: Value = r.json().await.map_err(|e| e.to_string())?;
    Ok(j["web"]["results"].as_array().cloned().unwrap_or_default().iter().map(|x| {
        let mut parts = vec![decode(s(x, "description"))];
        for e in x["extra_snippets"].as_array().cloned().unwrap_or_default() {
            parts.push(decode(e.as_str().unwrap_or("")));
        }
        json!({
            "title": decode(s(x, "title")), "url": x["url"],
            "snippet": clip(&decode(s(x, "description")), 400),
            "content": clip(&parts.join(" "), 1200),
        })
    }).collect())
}

/// Pure so the parsing is tested against captured DDG markup.
pub fn parse_duckduckgo(html: &str, max: usize) -> Vec<Value> {
    let link = Regex::new(r#"(?s)<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>"#).unwrap();
    let snip = Regex::new(r#"(?s)class="result__snippet"[^>]*>(.*?)</a>"#).unwrap();
    let redirect = Regex::new(r"[?&]uddg=([^&]+)").unwrap();
    let links: Vec<_> = link.captures_iter(html).collect();
    let mut out = Vec::new();
    for (i, m) in links.iter().enumerate() {
        if out.len() >= max { break; }
        let whole = m.get(0).unwrap();
        let end = links.get(i + 1).map(|n| n.get(0).unwrap().start()).unwrap_or(html.len());
        let block = &html[whole.end()..end];
        let snippet = snip.captures(block).map(|c| decode(&c[1])).unwrap_or_default();
        let mut url = m[1].replace("&amp;", "&");
        if let Some(r) = redirect.captures(&url) {
            url = percent_encoding::percent_decode_str(&r[1]).decode_utf8_lossy().into_owned();
        }
        if url.starts_with("//") { url = format!("https:{url}"); }
        if !(url.starts_with("http://") || url.starts_with("https://")) || url.contains("duckduckgo.com/y.js") { continue; }
        out.push(json!({ "title": clip(&decode(&m[2]), 140), "url": url, "snippet": clip(&snippet, 400) }));
    }
    out
}

async fn ddg(query: &str, max: usize) -> Result<Vec<Value>, String> {
    // GET, not POST: the POST form returns DDG's anomaly page.
    let r = http().get(format!("https://html.duckduckgo.com/html/?q={}", enc(query)))
        .header("User-Agent", UA).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() { return Err(format!("DuckDuckGo {}", r.status().as_u16())); }
    let html = r.text().await.map_err(|e| e.to_string())?;
    let out = parse_duckduckgo(&html, max);
    if out.is_empty() && Regex::new(r"(?i)anomaly|captcha|unusual traffic").unwrap().is_match(&html) {
        return Err("DuckDuckGo blocked the request — add a Tavily or Brave key in Settings".into());
    }
    Ok(out)
}

/// Reader results are markdown links, sometimes in a fenced block per result.
pub fn parse_reader_search(text: &str, max: usize) -> Vec<Value> {
    let re = Regex::new(r"\[([^\]\n]{3,160})\]\((https?://[^)\s]+)\)").unwrap();
    let jina = Regex::new(r"(^|\.)jina\.ai/").unwrap();
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for m in re.captures_iter(text) {
        let url = m[2].to_string();
        if jina.is_match(&url) || !seen.insert(url.clone()) { continue; }
        out.push(json!({ "title": clip(&decode(&m[1]), 140), "url": url, "snippet": "" }));
        if out.len() >= max { break; }
    }
    out
}

async fn jina_search(query: &str, max: usize) -> Result<Vec<Value>, String> {
    let r = http().get(format!("{READER_SEARCH}/{}", enc(query)))
        .header("User-Agent", UA).header("Accept", "text/plain").send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() { return Err(format!("Reader search {}", r.status().as_u16())); }
    let results = parse_reader_search(&r.text().await.map_err(|e| e.to_string())?, max);
    if results.is_empty() { return Err("Reader search returned no results".into()); }
    Ok(results)
}

// ── address sanity ──────────────────────────────────────────────────────────
/// True for anything that is not a public unicast destination.
pub fn is_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, ..] = v.octets();
            a == 0 || a == 10 || a == 127
                || (a == 169 && b == 254)           // link-local / cloud metadata
                || (a == 172 && (16..=31).contains(&b))
                || (a == 192 && b == 168)
                || (a == 100 && (64..=127).contains(&b)) // carrier-grade NAT
                || (a == 198 && (b == 18 || b == 19))    // benchmarking
                || a >= 224                              // multicast, reserved, broadcast
        }
        IpAddr::V6(v) => {
            if let Some(m) = v.to_ipv4_mapped() { return is_private_ip(IpAddr::V4(m)); }
            let first = v.segments()[0];
            v.is_unspecified() || v.is_loopback()
                || (first & 0xffc0) == 0xfe80 // link-local
                || (first & 0xfe00) == 0xfc00 // unique-local
                || (first & 0xff00) == 0xff00 // multicast
        }
    }
}

/// Refuse obviously internal targets by name; DNS is checked separately.
pub fn safe_url(raw: &str) -> Option<Url> {
    let u = Url::parse(raw.trim()).ok()?;
    if u.scheme() != "http" && u.scheme() != "https" { return None; }
    match u.host()? {
        Host::Ipv4(ip) => (!is_private_ip(IpAddr::V4(ip))).then_some(u),
        Host::Ipv6(ip) => (!is_private_ip(IpAddr::V6(ip))).then_some(u),
        Host::Domain(d) => {
            let h = d.to_lowercase();
            let bad = h == "localhost" || h.ends_with(".localhost") || h.ends_with(".local")
                || h.ends_with(".internal") || !h.contains('.'); // bare host, e.g. http://intranet/
            (!bad).then_some(u)
        }
    }
}

/// The one gate every outbound page request goes through: URL rules plus a
/// verified public address. Returns a client pinned to the checked address.
pub async fn pinned_client(raw: &str, redirects: bool) -> Result<(Url, reqwest::Client), String> {
    let u = safe_url(raw).ok_or("That URL is not allowed")?;
    let mut b = reqwest::Client::builder().timeout(Duration::from_secs(25));
    if !redirects { b = b.redirect(Policy::none()); }
    if let Some(Host::Domain(d)) = u.host() {
        let port = u.port_or_known_default().unwrap_or(443);
        let addrs: Vec<SocketAddr> = tokio::net::lookup_host((d, port)).await
            .map_err(|_| format!("Could not resolve {d}"))?.collect();
        if addrs.is_empty() { return Err(format!("Could not resolve {d}")); }
        if addrs.iter().any(|a| is_private_ip(a.ip())) { return Err("That URL points at a private address".into()); }
        b = b.resolve_to_addrs(d, &addrs);
    }
    Ok((u, b.build().map_err(|e| e.to_string())?))
}

async fn fetch_public(raw: &str) -> Result<(reqwest::Response, Url), String> {
    let mut target = raw.to_string();
    for _ in 0..=MAX_REDIRECTS {
        let (u, client) = pinned_client(&target, false).await?;
        let res = client.get(u.clone()).header("User-Agent", UA).send().await.map_err(|e| e.to_string())?;
        if res.status().is_redirection() {
            let loc = res.headers().get("location").and_then(|v| v.to_str().ok())
                .ok_or_else(|| format!("Page returned {} without a location", res.status().as_u16()))?;
            target = u.join(loc).map_err(|e| e.to_string())?.to_string();
            continue;
        }
        return Ok((res, u));
    }
    Err("Too many redirects".into())
}

async fn read_capped(mut res: reqwest::Response) -> String {
    let mut buf: Vec<u8> = Vec::new();
    while let Ok(Some(chunk)) = res.chunk().await {
        buf.extend_from_slice(&chunk);
        if buf.len() >= MAX_PAGE_BYTES { break; }
    }
    String::from_utf8_lossy(&buf).chars().take(600_000).collect()
}

pub fn extract_readable(html: &str) -> String {
    let mut body = html.to_string();
    for tag in ["head", "title", "script", "style", "noscript", "svg", "nav", "footer", "header", "form", "aside"] {
        body = Regex::new(&format!(r"(?is)<{tag}\b[^>]*>.*?</{tag}\s*>")).unwrap().replace_all(&body, " ").into_owned();
    }
    body = Regex::new(r"(?s)<!--.*?-->").unwrap().replace_all(&body, " ").into_owned();
    body = Regex::new(r"(?i)</(p|div|li|h[1-6]|tr|br|section|article)>").unwrap().replace_all(&body, "\n").into_owned();
    body = Regex::new(r"(?i)<br\s*/?>").unwrap().replace_all(&body, "\n").into_owned();
    let t = Regex::new(r"[ \t]+").unwrap().replace_all(&decode(&body), " ").into_owned();
    Regex::new(r"\n\s*\n+").unwrap().replace_all(&t, "\n").trim().to_string()
}

/// r.jina.ai renders the page (JS included). Its anonymous tier can answer an
/// IP with a JSON error, which counts as "no reader", not as page content.
async fn jina_read(url: &str) -> Option<(String, String)> {
    let r = http().get(format!("{READER_PREFIX}/{url}"))
        .header("User-Agent", UA).header("Accept", "text/plain").send().await.ok()?;
    if !r.status().is_success() { return None; }
    let raw = r.text().await.ok()?;
    let trimmed = raw.trim();
    if trimmed.starts_with('{') {
        if let Ok(j) = serde_json::from_str::<Value>(trimmed) {
            if j.get("code").is_some() || j.get("error").is_some() || j.get("data") == Some(&Value::Null) { return None; }
        }
    }
    let title = Regex::new(r"(?m)^Title:\s*(.+)$").unwrap().captures(&raw).map(|c| decode(&c[1])).unwrap_or_default();
    let stripped = Regex::new(r"(?m)^(Title|URL Source|Published Time|Description|Markdown Content):.*$").unwrap().replace_all(&raw, "");
    let stripped = Regex::new(r"(?i)^Markdown Content:\s*").unwrap().replace(&stripped, "");
    let text = decode(&stripped).trim().to_string();
    if text.chars().count() < 80 { return None; }
    Some((clip(title.trim(), 160), text.chars().take(20000).collect()))
}

pub async fn read_page(raw: &str) -> Result<Value, String> {
    let (res, url) = fetch_public(raw).await?;
    if !res.status().is_success() { return Err(format!("Page returned {}", res.status().as_u16())); }
    let ctype = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    if !Regex::new(r"text/|html|xml|json").unwrap().is_match(&ctype) {
        return Err(format!("Not a readable page ({})", if ctype.is_empty() { "unknown type" } else { &ctype }));
    }
    let html = read_capped(res).await;
    let title = Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap().captures(&html).map(|c| decode(&c[1])).unwrap_or_default();
    let direct = extract_readable(&html);

    // A JS-rendered page arrives as an empty shell: read it through the renderer.
    if ctype.to_lowercase().contains("text/html") && direct.chars().count() < MIN_ARTICLE_CHARS {
        if let Some((rt, rtext)) = jina_read(url.as_str()).await {
            if rtext.chars().count() > direct.chars().count() {
                let t = if rt.is_empty() { clip(&title, 160) } else { rt };
                return Ok(json!({ "url": url.as_str(), "title": t, "text": rtext.chars().take(7000).collect::<String>(), "reader": "jina" }));
            }
        }
    }
    Ok(json!({ "url": url.as_str(), "title": clip(&title, 160), "text": direct.chars().take(7000).collect::<String>(), "reader": "html" }))
}

async fn search_web(provider: &str, key: &str, query: &str, max: usize) -> Result<(String, Vec<Value>), String> {
    match provider {
        "tavily" => return Ok((provider.into(), tavily(key, query, max).await?)),
        "brave" => return Ok((provider.into(), brave(key, query, max).await?)),
        _ => {}
    }
    // No key at all is a supported state: DDG first, then the reader search.
    let mut ddg_err = None;
    match ddg(query, max).await {
        Ok(r) if !r.is_empty() => return Ok(("ddg".into(), r)),
        Ok(_) => {}
        Err(e) => ddg_err = Some(e),
    }
    match jina_search(query, max).await {
        Ok(r) => Ok(("ddg+reader".into(), r)),
        Err(e) => Err(ddg_err.unwrap_or(e)),
    }
}

pub async fn handle(req: Request) -> Response {
    if req.method() != Method::POST { return text_response(405, "Method not allowed"); }
    let bytes = match to_bytes(req.into_body(), 4 * 1024 * 1024).await {
        Ok(b) => b,
        Err(_) => return json_error(400, "Invalid JSON body"),
    };
    let p: Value = match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(_) => return json_error(400, "Invalid JSON body"),
    };

    if s(&p, "action") == "read" {
        return match read_page(s(&p, "url")).await {
            Ok(v) => json_ok_nostore(&v),
            Err(e) => json_error(502, &e),
        };
    }
    let query = clip(s(&p, "query"), 300);
    if query.is_empty() { return json_error(400, "Missing query"); }
    let mut max = num(p.get("max")); if max == 0.0 { max = 5.0; }
    let max = max.clamp(1.0, 10.0) as usize;
    let mut provider = s(&p, "provider").to_string();
    if provider.is_empty() || provider == "auto" {
        provider = if truthy(p.get("tavilyKey")) { "tavily" } else if truthy(p.get("braveKey")) { "brave" } else { "ddg" }.into();
    }
    let mut key = s(&p, "key").to_string();
    if key.is_empty() {
        key = match provider.as_str() { "tavily" => s(&p, "tavilyKey"), "brave" => s(&p, "braveKey"), _ => "" }.to_string();
    }
    if (provider == "tavily" || provider == "brave") && key.is_empty() {
        return json_error(400, &format!("No {provider} API key set"));
    }
    match search_web(&provider, &key, &query, max).await {
        Ok((used, results)) => json_ok_nostore(&json!({ "provider": used, "results": results })),
        Err(e) => json_error(502, &if e.is_empty() { "Search failed".to_string() } else { e }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_addresses_are_refused() {
        for ip in ["127.0.0.1", "10.1.2.3", "169.254.169.254", "172.16.0.1", "192.168.1.1", "100.64.0.1", "198.18.0.1", "224.0.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "ff02::1", "::ffff:127.0.0.1"] {
            assert!(is_private_ip(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"] {
            assert!(!is_private_ip(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn safe_url_rules() {
        assert!(safe_url("https://example.com/a").is_some());
        for bad in ["ftp://example.com", "http://localhost/", "http://foo.localhost/", "http://printer.local/", "http://intranet/", "http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/latest", "http://0x7f.1/", "not a url"] {
            assert!(safe_url(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn ddg_markup_is_parsed() {
        let html = r#"<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fx%3D1&amp;rut=abc">Example &amp; Co</a>
          <a class="result__snippet" href="x">The <b>best</b> example.</a>
          <a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Ad</a>
          <a class="result__a" href="https://second.org/">Second</a><a class="result__snippet" href="x">Two</a>"#;
        let r = parse_duckduckgo(html, 5);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0]["url"], "https://example.com/a?x=1");
        assert_eq!(r[0]["title"], "Example & Co");
        assert_eq!(r[0]["snippet"], "The best example.");
        assert_eq!(r[1]["url"], "https://second.org/");
        assert_eq!(parse_duckduckgo(html, 1).len(), 1);
    }

    #[test]
    fn reader_search_dedupes_and_skips_jina() {
        let t = "[Alpha post](https://a.com/x) and [Alpha again](https://a.com/x) [Self](https://r.jina.ai/foo) [Beta](https://b.org/y)";
        let r = parse_reader_search(t, 5);
        assert_eq!(r.iter().map(|x| x["url"].as_str().unwrap()).collect::<Vec<_>>(), ["https://a.com/x", "https://b.org/y"]);
    }

    #[test]
    fn readable_text_drops_chrome() {
        let html = "<html><head><title>T</title></head><body><nav>menu</nav><script>x()</script><p>Hello &amp; welcome</p><div>Second</div></body></html>";
        assert_eq!(extract_readable(html), "Hello & welcome\nSecond");
    }

    #[test]
    fn component_encoding_matches_js() {
        assert_eq!(enc("a b&c/ü"), "a%20b%26c%2F%C3%BC");
        assert_eq!(enc("it's (ok)"), "it's%20(ok)");
    }

    #[tokio::test]
    async fn private_hosts_never_connect() {
        assert!(pinned_client("http://127.0.0.1:1/", true).await.is_err());
        assert!(pinned_client("https://localhost/", true).await.is_err());
    }
}
