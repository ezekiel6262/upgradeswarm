/**
 * Minimal OpenAI-compatible chat client (no SDK) pointed at Fireworks Nexus by default.
 * With model "auto", Nexus Auto picks the cheapest model that can handle each turn;
 * we record the model it actually routed to, so the dashboard can show the routing live.
 */

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  /** escalation ladder: attempt N uses models[min(N, len-1)] */
  models: string[];
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ToolSpec {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatResult {
  message: { content: string | null; tool_calls?: ToolCall[] };
  requestedModel: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  /** 'length' when the reply was cut off at the output-token limit. */
  finishReason?: string;
  ms: number;
}

export function loadLlmConfig(env = process.env): LlmConfig {
  return {
    baseUrl: (env.USWARM_BASE_URL ?? 'https://api.fireworks.ai/inference/v1').replace(/\/+$/, ''),
    apiKey: env.USWARM_API_KEY ?? env.NEXUS_API_KEY ?? env.FIREWORKS_API_KEY ?? '',
    models: (env.USWARM_MODELS ?? 'auto').split(',').map((s) => s.trim()).filter(Boolean),
    maxTokens: Number(env.USWARM_MAX_TOKENS ?? 4096),
    temperature: Number(env.USWARM_TEMPERATURE ?? 0.2),
    timeoutMs: Number(env.USWARM_TIMEOUT_MS ?? 180_000),
  };
}

export function modelForAttempt(cfg: LlmConfig, attempt: number): string {
  return cfg.models[Math.min(attempt, cfg.models.length - 1)] ?? 'auto';
}

/** "accounts/fireworks/models/kimi-k2-instruct" -> "kimi-k2-instruct" */
export function shortModel(m: string): string {
  return m.split('/').pop() || m;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function chat(cfg: LlmConfig, model: string, messages: Message[], tools?: ToolSpec[], maxTokens = cfg.maxTokens): Promise<ChatResult> {
  const body: Record<string, unknown> = {
    model,
    messages,
    max_tokens: maxTokens,
    temperature: cfg.temperature,
  };
  if (tools?.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  let lastErr: unknown;
  for (let i = 0; i < 7; i++) {
    const start = Date.now();
    try {
      const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey || 'missing-key'}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
      const text = await res.text();
      const transient = res.status === 408 || res.status === 429 || res.status >= 500 || (res.status === 402 && /in.?flight|retry/i.test(text));
      if (transient) {
        lastErr = new Error(`LLM HTTP ${res.status}: ${text.slice(0, 200)}`);
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Math.min(30_000, retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** i) + Math.random() * 750);
        continue;
      }
      // Some providers/models reject max_tokens or temperature; adapt once and retry.
      if (res.status === 400 && /max_tokens/.test(text) && 'max_tokens' in body) {
        body.max_completion_tokens = body.max_tokens;
        delete body.max_tokens;
        i--;
        continue;
      }
      if (res.status === 400 && /temperature/.test(text) && 'temperature' in body) {
        delete body.temperature;
        i--;
        continue;
      }
      if (!res.ok) throw Object.assign(new Error(`LLM HTTP ${res.status}: ${text.slice(0, 500)}`), { fatal: true });
      const json = JSON.parse(text);
      const choice = json.choices?.[0];
      if (!choice?.message) throw new Error(`LLM returned no message: ${text.slice(0, 300)}`);
      return {
        message: { content: choice.message.content ?? null, tool_calls: choice.message.tool_calls?.length ? choice.message.tool_calls : undefined },
        requestedModel: model,
        model: json.model ?? model,
        promptTokens: json.usage?.prompt_tokens ?? 0,
        completionTokens: json.usage?.completion_tokens ?? 0,
        finishReason: choice.finish_reason ?? undefined,
        ms: Date.now() - start,
      };
    } catch (err) {
      if ((err as { fatal?: boolean }).fatal) throw err;
      lastErr = err;
      await sleep(1000 * 2 ** i + Math.random() * 500);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
