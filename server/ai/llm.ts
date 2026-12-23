/**
 * One client for every provider the brief suggests: Gemini, Groq and OpenRouter
 * all speak the OpenAI chat-completions format. If several keys are set, the
 * next provider is tried when one fails.
 */
import '../config.ts'; // reads .env and repairs it first
import { scrub } from '../clean.ts';

interface Provider { name: string; url: string; key: string; model: string; pausedUntil: number; extra: Record<string, unknown> }

const env = process.env;
const all: (Omit<Provider, 'key' | 'pausedUntil'> & { key?: string })[] = [
  { name: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', key: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL || 'gemini-3.1-flash-lite', extra: { reasoning_effort: 'minimal' } },
  { name: 'groq', url: 'https://api.groq.com/openai/v1/chat/completions', key: env.GROQ_API_KEY,
    model: env.GROQ_MODEL || 'openai/gpt-oss-20b', extra: { reasoning_effort: 'low' } },
  { name: 'openrouter', url: 'https://openrouter.ai/api/v1/chat/completions', key: env.OPENROUTER_API_KEY,
    model: env.OPENROUTER_MODEL || 'google/gemini-3.1-flash-lite', extra: {} },
];
if (env.LLM_BASE_URL && env.LLM_API_KEY && env.LLM_MODEL) {
  all.unshift({ name: 'custom', url: `${env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, key: env.LLM_API_KEY, model: env.LLM_MODEL, extra: {} });
}
const providers: Provider[] = all.filter((x) => x.key).map((x) => ({ ...x, key: x.key!, pausedUntil: 0 }));

export const llmProviders = providers.map((x) => `${x.name}:${x.model}`);
export const llmAvailable = () => providers.some((x) => x.pausedUntil < Date.now());

/** Ask for a JSON object. Returns null on any failure: every caller has a rule-based fallback. */
export async function llmJson<T = any>(system: string, user: string, opts: { timeoutMs: number; maxTokens?: number }): Promise<T | null> {
  const deadline = Date.now() + opts.timeoutMs;
  for (const x of providers) {
    const left = deadline - Date.now();
    if (x.pausedUntil > Date.now() || left < 200) continue;
    try {
      const res = await fetch(x.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${x.key}` },
        body: JSON.stringify({
          model: x.model, temperature: 0.5, max_tokens: opts.maxTokens ?? 600, response_format: { type: 'json_object' }, ...x.extra,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        }),
        signal: AbortSignal.timeout(left),
      });
      if (!res.ok) {
        // Quota or bad key: stop asking for a while instead of failing on every ball.
        const wait = res.status === 429 ? Math.min(Number(res.headers.get('retry-after')) || 30, 600) : res.status < 500 ? 300 : 20;
        x.pausedUntil = Date.now() + wait * 1000;
        console.error(`[ai] ${x.name} answered ${res.status}; pausing it for ${wait}s. ${scrub((await res.text()).slice(0, 200), x.key)}`);
        continue;
      }
      const text: string = ((await res.json()) as any).choices?.[0]?.message?.content ?? '';
      return JSON.parse(text.replace(/^\s*```(?:json)?|```\s*$/g, '')) as T;
    } catch (e) {
      console.error(`[ai] ${x.name}:`, scrub((e as Error).message, x.key));
    }
  }
  return null;
}
