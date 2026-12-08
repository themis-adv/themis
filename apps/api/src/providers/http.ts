/** Erro de provedor externo com mensagem legível (nunca inclui a chave de API). */
export class ProviderError extends Error {
  constructor(public provider: string, public status: number, message: string, public body?: unknown) {
    super(message);
  }
}

export async function providerFetch(provider: string, url: string, init: { method?: string; headers: Record<string, string>; body?: unknown; timeoutMs?: number }) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), init.timeoutMs ?? 20_000);
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? 'GET',
      headers: { Accept: 'application/json', ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'User-Agent': 'THEMIS/1.0', ...init.headers },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: ctl.signal,
    });
  } catch (e) {
    const msg = (e as Error).name === 'AbortError' ? 'tempo de resposta esgotado' : (e as Error).message;
    throw new ProviderError(provider, 0, `${provider} indisponível: ${msg}`);
  } finally {
    clearTimeout(t);
  }
  const text = await res.text();
  let body: unknown = text;
  try { body = text ? JSON.parse(text) : null; } catch { /* corpo não-JSON */ }
  if (!res.ok) {
    const b = body as Record<string, unknown> | null;
    const detail = (b && typeof b === 'object' && (
      (Array.isArray(b.errors) && (b.errors as { description?: string }[]).map((x) => x.description).filter(Boolean).join('; ')) ||
      b.detail || b.message || b.error)) || (typeof body === 'string' ? body.slice(0, 200) : '');
    const kind = res.status === 401 || res.status === 403 ? 'credencial recusada' : res.status === 429 ? 'limite de requisições do provedor atingido' : `erro ${res.status}`;
    throw new ProviderError(provider, res.status, `${provider}: ${kind}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`, body);
  }
  return body;
}
