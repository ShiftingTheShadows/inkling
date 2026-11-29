// Streaming proxy to the Anthropic Messages API.
// The client sends its own API key (stored locally in the browser); nothing is
// persisted server-side. Exists so the "Claude (built-in)" provider works as a
// real API call with model choice, sampling, and SSE streaming.

export const config = { runtime: 'edge' };

export default async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  let payload;
  try {
    payload = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { apiKey, model, system, messages, maxTokens, temperature, stream, webSearch, topP, topK, stopSequences, thinking } = payload;
  if (!apiKey) return Response.json({ error: 'Missing Anthropic API key' }, { status: 400 });
  if (!Array.isArray(messages) || !messages.length) {
    return Response.json({ error: 'Missing messages' }, { status: 400 });
  }

  // Extended thinking: the client asks for a budget it can afford. Thinking
  // tokens count against max_tokens and the budget must be at least 1024, so
  // max_tokens is raised above it rather than the request being rejected.
  const budget = Math.max(0, Math.floor(Number(thinking?.budget_tokens) || 0));
  const wantsThinking = thinking?.type === 'enabled' && budget >= 1024;

  const body = {
    model: model || 'claude-haiku-4-5',
    max_tokens: Math.min(Math.max(Number(maxTokens) || 1024, wantsThinking ? budget + 1024 : 0), 32000),
    system: system || undefined,
    messages,
    stream: !!stream,
  };
  // Anthropic's server-side web search tool (must be enabled for the org in the Console)
  if (webSearch) {
    body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: Math.max(1, Math.min(Number(webSearch.maxUses) || 3, 8)) }];
  }
  // Stop sequences are accepted everywhere; they are the cheapest way to keep a
  // model from writing the user's next line.
  if (Array.isArray(stopSequences)) {
    const stops = stopSequences.map(String).filter(Boolean).slice(0, 4);
    if (stops.length) body.stop_sequences = stops;
  }
  // Thinking is incompatible with temperature / top_p / top_k, so a thinking
  // request sends none of them; supported models summarise their reasoning.
  if (wantsThinking) {
    body.thinking = { type: 'enabled', budget_tokens: budget, display: 'summarized' };
  }
  // Sampling params are rejected with a 400 on Opus 4.7+ / Sonnet 5 — only
  // forward them to models that still accept them.
  if (!wantsThinking && /^claude-(haiku-4-5|sonnet-4-6)/.test(body.model)) {
    if (temperature != null) body.temperature = Math.max(0, Math.min(1, Number(temperature)));
    if (topP != null) body.top_p = Math.max(0, Math.min(1, Number(topP)));
    if (topK > 0) body.top_k = Math.max(1, Math.min(500, Number(topK)));
  }

  const upstream = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
  });

  // Pass the upstream body straight through (SSE when streaming, JSON otherwise)
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store',
    },
  });
};
