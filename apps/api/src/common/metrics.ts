/**
 * Métricas de processo (20.04), em memória: contagem e latência por rota (modelo da rota, nunca a URL
 * com IDs ou tokens). Expostas em /api/metrics (formato Prometheus, protegido por METRICS_TOKEN) e
 * resumidas na tela de saúde do escritório. Reiniciam com o processo.
 */
const BUCKETS = [25, 50, 100, 250, 500, 1000, 2500, 5000];
type RouteStat = { count: number; errors5xx: number; errors4xx: number; sumMs: number; buckets: number[] };
const routes = new Map<string, RouteStat>();
export const startedAt = new Date();

export function record(method: string, route: string, status: number, ms: number) {
  const key = `${method} ${route}`;
  let r = routes.get(key);
  if (!r) { r = { count: 0, errors5xx: 0, errors4xx: 0, sumMs: 0, buckets: BUCKETS.map(() => 0) }; routes.set(key, r); }
  r.count++; r.sumMs += ms;
  if (status >= 500) r.errors5xx++; else if (status >= 400) r.errors4xx++;
  BUCKETS.forEach((b, i) => { if (ms <= b) r!.buckets[i]++; });
}

export function snapshot() {
  let count = 0, e5 = 0, sum = 0;
  const top = [...routes.entries()].map(([k, r]) => {
    count += r.count; e5 += r.errors5xx; sum += r.sumMs;
    const p95i = r.buckets.findIndex((c) => c >= r.count * 0.95);
    return { route: k, count: r.count, errors5xx: r.errors5xx, errors4xx: r.errors4xx, avgMs: Math.round(r.sumMs / r.count), p95Ms: p95i >= 0 ? BUCKETS[p95i] : null };
  }).sort((a, b) => b.count - a.count);
  return { since: startedAt.toISOString(), requests: count, errors5xx: e5, avgMs: count ? Math.round(sum / count) : 0, routes: top.slice(0, 30) };
}

export function prometheus(extra: Record<string, number>) {
  const lines: string[] = ['# HELP themis_http_requests_total Requisições por rota e classe de status', '# TYPE themis_http_requests_total counter'];
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  for (const [k, r] of routes) {
    lines.push(`themis_http_requests_total{route="${esc(k)}",class="ok"} ${r.count - r.errors4xx - r.errors5xx}`);
    lines.push(`themis_http_requests_total{route="${esc(k)}",class="4xx"} ${r.errors4xx}`);
    lines.push(`themis_http_requests_total{route="${esc(k)}",class="5xx"} ${r.errors5xx}`);
  }
  lines.push('# TYPE themis_http_request_duration_ms histogram');
  for (const [k, r] of routes) {
    BUCKETS.forEach((b, i) => lines.push(`themis_http_request_duration_ms_bucket{route="${esc(k)}",le="${b}"} ${r.buckets[i]}`));
    lines.push(`themis_http_request_duration_ms_bucket{route="${esc(k)}",le="+Inf"} ${r.count}`);
    lines.push(`themis_http_request_duration_ms_sum{route="${esc(k)}"} ${r.sumMs}`);
    lines.push(`themis_http_request_duration_ms_count{route="${esc(k)}"} ${r.count}`);
  }
  const typed = new Set<string>();
  for (const [k, v] of Object.entries(extra)) {
    const base = k.split('{')[0];
    if (!typed.has(base)) { typed.add(base); lines.push(`# TYPE themis_${base} gauge`); }
    lines.push(`themis_${k} ${v}`);
  }
  return lines.join('\n') + '\n';
}
