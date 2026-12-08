'use client';

import clsx from 'clsx';
import { AlertTriangle, Inbox, Loader2, X } from 'lucide-react';
import Link from 'next/link';
import { createContext, ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';

// ---------- Dados ----------

export function useApi<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path);
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}

// ---------- Toast ----------

const ToastCtx = createContext<(msg: string, kind?: 'ok' | 'erro') => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: string; kind: 'ok' | 'erro' }[]>([]);
  const push = useCallback((msg: string, kind: 'ok' | 'erro' = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={clsx('rounded-lg px-4 py-3 text-sm text-white shadow-lg', t.kind === 'ok' ? 'bg-navy' : 'bg-critical')}>
            {t.kind === 'erro' && <span className="sr-only">Erro: </span>}{t.msg}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- Controles ----------

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; loading?: boolean; size?: 'sm' | 'md' };
export function Button({ variant = 'primary', loading, size = 'md', className, children, disabled, ...p }: BtnProps) {
  return (
    <button
      {...p}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-60',
        size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-4 py-2 text-sm',
        variant === 'primary' && 'bg-action text-white hover:bg-action-hover',
        variant === 'secondary' && 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100',
        variant === 'ghost' && 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800',
        variant === 'danger' && 'bg-critical text-white hover:bg-red-700',
        className,
      )}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function ButtonLink({ href, children, variant = 'primary', className }: { href: string; children: ReactNode; variant?: 'primary' | 'secondary'; className?: string }) {
  return (
    <Link href={href} className={clsx('inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium', variant === 'primary' ? 'bg-action text-white hover:bg-action-hover' : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50', className)}>
      {children}
    </Link>
  );
}

const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-action focus:outline-none focus:ring-2 focus:ring-action/20 aria-[invalid=true]:border-critical dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';

export function Field({ label, error, hint, children, required }: { label: string; error?: string; hint?: string; children: (id: string, describedBy?: string) => ReactNode; required?: boolean }) {
  const id = useId();
  const errId = `${id}-err`;
  const hintId = `${id}-hint`;
  const describedBy = [error ? errId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700 dark:text-slate-200">
        {label}{required && <span className="text-critical" aria-hidden> *</span>}
      </label>
      {children(id, describedBy)}
      {hint && !error && <p id={hintId} className="text-xs text-slate-500">{hint}</p>}
      {error && <p id={errId} className="text-xs text-critical">{error}</p>}
    </div>
  );
}

export function Input({ label, error, hint, required, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  return <Field label={label} error={error} hint={hint} required={required}>{(id, d) => <input id={id} aria-describedby={d} aria-invalid={!!error} required={required} className={inputCls} {...p} />}</Field>;
}

export function Textarea({ label, error, hint, required, ...p }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string; hint?: string }) {
  return <Field label={label} error={error} hint={hint} required={required}>{(id, d) => <textarea id={id} aria-describedby={d} aria-invalid={!!error} required={required} rows={4} className={inputCls} {...p} />}</Field>;
}

export function Select({ label, error, hint, options, required, placeholder, ...p }: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string; hint?: string; options: { value: string; label: string }[]; placeholder?: string }) {
  return (
    <Field label={label} error={error} hint={hint} required={required}>
      {(id, d) => (
        <select id={id} aria-describedby={d} aria-invalid={!!error} required={required} className={inputCls} {...p}>
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}
    </Field>
  );
}

export function Checkbox({ label, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <input id={id} type="checkbox" className="mt-0.5 h-4 w-4 rounded border-slate-300 text-action" {...p} />
      <label htmlFor={id} className="text-sm text-slate-700 dark:text-slate-200">{label}</label>
    </div>
  );
}

/** Extrai mensagens por campo de um ApiError. */
export function fieldErrors(e: unknown): Record<string, string> {
  if (!(e instanceof ApiError)) return {};
  return Object.fromEntries(e.issues.map((i) => [i.path, i.message]));
}

// ---------- Layout ----------

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        {back && <Link href={back.href} className="mb-1 inline-block text-sm text-action hover:underline">← {back.label}</Link>}
        <h1 className="text-2xl font-semibold tracking-tight text-navy dark:text-white">{title}</h1>
        {subtitle && <div className="mt-1 text-sm text-slate-600 dark:text-slate-400">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={clsx('rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900', className)}>
      {(title || actions) && (
        <div className="mb-4 flex items-center justify-between gap-2">
          {title && <h2 className="text-base font-semibold text-navy dark:text-white">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

const badgeTone = {
  neutral: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  blue: 'bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
  green: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  critico: 'bg-red-50 text-red-800 ring-1 ring-red-200',
  urgente: 'bg-orange-50 text-orange-800 ring-1 ring-orange-200',
  atencao: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
};
export function Badge({ tone = 'neutral', children }: { tone?: keyof typeof badgeTone; children: ReactNode }) {
  return <span className={clsx('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', badgeTone[tone])}>{children}</span>;
}

/** Gravidade com texto (não depende só de cor). */
export function Severity({ level }: { level: 'critico' | 'urgente' | 'atencao' | 'info' }) {
  const map = { critico: ['critico', 'Crítico'], urgente: ['urgente', 'Urgente'], atencao: ['atencao', 'Atenção'], info: ['blue', 'Informativo'] } as const;
  const [tone, text] = map[level];
  return <Badge tone={tone as any}>{text}</Badge>;
}

export function Loading({ label = 'Carregando…' }: { label?: string }) {
  return <div className="flex items-center gap-2 py-10 text-sm text-slate-500" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{label}</div>;
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = error as ApiError;
  return (
    <div role="alert" className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="flex-1">
        <p className="font-medium">{e?.status === 403 ? 'Sem permissão' : e?.status === 404 ? 'Não encontrado' : 'Não foi possível carregar'}</p>
        <p>{e?.message}</p>
        {e?.body?.requestId && <p className="mt-1 text-xs">Código: {e.body.requestId}</p>}
      </div>
      {onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>Tentar de novo</Button>}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-slate-300 px-6 py-12 text-center dark:border-slate-700">
      <Inbox className="h-8 w-8 text-slate-400" aria-hidden />
      <p className="mt-3 font-medium text-slate-800 dark:text-slate-100">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-slate-600 dark:text-slate-400">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Table({ head, children, caption }: { head: ReactNode[]; children: ReactNode; caption?: string }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <table className="min-w-full divide-y divide-slate-200 text-sm dark:divide-slate-700">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="bg-slate-50 dark:bg-slate-800">
          <tr>{head.map((h, i) => <th key={i} scope="col" className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 [&_td]:px-4 [&_td]:py-3">{children}</tbody>
      </table>
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const programmatic = useRef(false);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) { programmatic.current = true; d.close(); }
  }, [open]);
  // Fechamento feito pelo próprio componente (open=false) não deve disparar onClose de novo.
  const handleClose = () => { if (programmatic.current) { programmatic.current = false; return; } onClose(); };
  return (
    <dialog ref={ref} onClose={handleClose} aria-labelledby={titleId} className={clsx('m-auto w-[calc(100%-2rem)] rounded-xl p-0 shadow-2xl backdrop:bg-slate-900/50 dark:bg-slate-900 dark:text-slate-100', wide ? 'max-w-3xl' : 'max-w-lg')}>
      {open && (
        <div>
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 dark:border-slate-700">
            <h2 id={titleId} className="font-semibold text-navy dark:text-white">{title}</h2>
            <button onClick={onClose} aria-label="Fechar" className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="h-4 w-4" /></button>
          </div>
          <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-700">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: string; count?: number }[]; value: string; onChange: (k: string) => void }) {
  return (
    <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-700">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={clsx('whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', value === t.key ? 'border-action text-action' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400')}>
          {t.label}{t.count !== undefined && <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600 dark:bg-slate-800">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav aria-label="Paginação" className="mt-3 flex items-center justify-between text-sm text-slate-600">
      <span>{total} registro(s)</span>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</Button>
        <span>Página {page} de {pages}</span>
        <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Próxima</Button>
      </div>
    </nav>
  );
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{k}</dt>
          <dd className="mt-0.5 text-sm text-slate-900 dark:text-slate-100">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function History({ rows }: { rows: { id: string; action: string; actorName?: string | null; createdAt: string; changes: any }[] | null }) {
  if (!rows) return <p className="text-sm text-slate-500">Histórico disponível para perfis com acesso à auditoria.</p>;
  if (!rows.length) return <p className="text-sm text-slate-500">Sem registros.</p>;
  return (
    <ol className="space-y-3 border-l border-slate-200 pl-4">
      {rows.map((h) => (
        <li key={h.id} className="relative">
          <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-action" aria-hidden />
          <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{ACTION_LABELS[h.action] ?? h.action}</p>
          <p className="text-xs text-slate-500">{new Date(h.createdAt).toLocaleString('pt-BR')}{h.actorName ? ` · ${h.actorName}` : ''}</p>
          {h.changes && Object.keys(h.changes).length > 0 && (
            <details className="mt-1 text-xs text-slate-600"><summary className="cursor-pointer">Detalhes</summary><pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded bg-slate-50 p-2 dark:bg-slate-800">{JSON.stringify(h.changes, null, 2)}</pre></details>
          )}
        </li>
      ))}
    </ol>
  );
}

export const ACTION_LABELS: Record<string, string> = {
  'case.created': 'Caso criado', 'case.updated': 'Caso alterado', 'case.status_changed': 'Status alterado', 'case.reopened': 'Caso reaberto', 'case.judicialized': 'Caso judicializado',
  'case.process_linked': 'Processo vinculado', 'case.party_added': 'Parte adicionada', 'case.party_removed': 'Parte removida', 'case.access_changed': 'Acesso alterado',
  'process.created': 'Processo cadastrado', 'process.updated': 'Processo alterado', 'process.closed': 'Processo encerrado', 'process.reopened': 'Processo reaberto',
  'process.party_added': 'Parte adicionada', 'process.party_ended': 'Participação encerrada', 'process.linked': 'Processo relacionado', 'process.unlinked': 'Relação removida',
  'process.access_changed': 'Acesso alterado', 'process.movement_added': 'Movimentação manual', 'process.monitoring_on': 'Monitoramento ligado', 'process.monitoring_off': 'Monitoramento suspenso',
  'contact.created': 'Contato criado', 'contact.updated': 'Contato alterado', 'contact.merged': 'Contatos mesclados', 'contact.merge_undone': 'Mesclagem desfeita',
  'lead.created': 'Lead criado', 'lead.updated': 'Lead alterado', 'lead.stage_changed': 'Etapa alterada', 'lead.converted': 'Convertido em caso',
};
