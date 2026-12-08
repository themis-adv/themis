'use client';

import { Lock } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { CATEGORIES, REVIEW_TONE } from '@/components/doc-shared';
import { STATUS_TONE } from '@/components/contract-form';
import { FIN_TONE } from '@/components/finance';
import { useSession } from '@/components/session';
import { Badge, Button, Checkbox, Empty, ErrorBox, Input, Loading, Modal, Select, Table, useApi, useToast } from '@/components/ui';
import { api, FIN_STATUS, fmtDate, label, money } from '@/lib/api';

/** Vínculo de contexto usado nas fichas de cliente, caso e processo. */
export type LinkCtx = { contactId?: string; caseId?: string; processId?: string };
const qs = (ctx: LinkCtx, extra: Record<string, string> = {}) =>
  new URLSearchParams({ ...extra, ...Object.fromEntries(Object.entries(ctx).filter(([, v]) => v)) as Record<string, string> }).toString();

/** Documentos vinculados ao contexto, com envio de arquivo já vinculado (13.01). */
export function LinkedDocuments({ ctx }: { ctx: LinkCtx }) {
  const { can } = useSession();
  const r = useApi(can('documentos', 'view') ? `/documents?${qs(ctx, { page: '1', pageSize: '50' })}` : null);
  const [open, setOpen] = useState(false);
  if (!can('documentos', 'view')) return <Empty title="Sem acesso a documentos">Seu perfil não permite ver documentos.</Empty>;
  return (
    <div className="space-y-3">
      {can('documentos', 'create') && <div className="flex gap-2"><Button size="sm" onClick={() => setOpen(true)}>Enviar arquivo</Button><Link className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" href="/documentos/nova-minuta">Nova minuta de modelo</Link></div>}
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data.rows.length ? <Empty title="Nenhum documento vinculado" /> : (
        <Table head={['Documento', 'Categoria', 'Versão', 'Situação', 'Atualizado']}>{r.data.rows.map((d: any) => (
          <tr key={d.id}>
            <td><Link className="font-medium text-action hover:underline" href={`/documentos/${d.id}`}>{d.title}</Link> {d.restricted && <Lock className="inline h-3 w-3" aria-label="Sigiloso" />}</td>
            <td>{label(d.category)}</td><td>v{d.currentVersion}</td>
            <td className="space-x-1">{d.kind === 'minuta' && <Badge tone={REVIEW_TONE[d.reviewStatus]}>{label(d.reviewStatus)}</Badge>}{d.isEvidence && <Badge tone="blue">Prova</Badge>}{d.source === 'cliente' && <Badge tone="atencao">Enviado pelo cliente</Badge>}</td>
            <td>{fmtDate(d.updatedAt, true)}</td>
          </tr>
        ))}</Table>
      )}
      {open && <LinkedUpload ctx={ctx} onClose={() => setOpen(false)} onDone={() => { setOpen(false); r.reload(); }} />}
    </div>
  );
}

function LinkedUpload({ ctx, onClose, onDone }: { ctx: LinkCtx; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ title: '', category: '', tags: '', isEvidence: false, restricted: false });
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const fl = file.current?.files?.[0];
    if (!fl) { toast('Escolha um arquivo', 'erro'); return; }
    const form = new FormData();
    form.append('file', fl);
    Object.entries({ ...f, ...ctx }).forEach(([k, v]) => { if (v !== undefined) form.append(k, String(v)); });
    setBusy(true);
    try {
      const x = await api('/documents', { form });
      toast(x.scanStatus === 'nao_verificado' ? 'Arquivo enviado (antivírus não configurado: marcado como não verificado)' : 'Arquivo enviado e verificado');
      onDone();
    } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Enviar arquivo" footer={<Button loading={busy} onClick={send}>Enviar</Button>}>
      <div className="space-y-3">
        <div><label className="block text-sm font-medium" htmlFor="linked-file">Arquivo <span className="text-critical" aria-hidden>*</span></label>
          <input id="linked-file" ref={file} type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.odt,.txt" className="mt-1 block text-sm" />
          <p className="text-xs text-slate-500">Fica vinculado a esta ficha. PDF, imagem, DOCX, XLSX, ODT ou TXT.</p></div>
        <Input label="Título" hint="Se vazio, usa o nome do arquivo" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <Select label="Categoria" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="—" options={CATEGORIES.map((c) => ({ value: c, label: label(c) }))} />
        <Input label="Etiquetas" hint="Separadas por vírgula" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} />
        <Checkbox label="É prova (versões nunca são apagadas)" checked={f.isEvidence} onChange={(e) => setF({ ...f, isEvidence: e.target.checked })} />
        <Checkbox label="Sigiloso (só responsáveis e concessões)" checked={f.restricted} onChange={(e) => setF({ ...f, restricted: e.target.checked })} />
      </div>
    </Modal>
  );
}

/** Contratos vinculados ao contexto. */
export function LinkedContracts({ ctx }: { ctx: LinkCtx }) {
  const { can } = useSession();
  const r = useApi(can('contratos', 'view') ? `/contracts?${qs(ctx, { page: '1' })}` : null);
  if (!can('contratos', 'view')) return <Empty title="Sem acesso a contratos">Seu perfil não permite ver contratos.</Empty>;
  return (
    <div className="space-y-3">
      {can('contratos', 'create') && <Link className="inline-block rounded-lg border border-slate-300 px-3 py-1.5 text-sm" href="/contratos/novo">Novo contrato</Link>}
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data.rows.length ? <Empty title="Nenhum contrato" /> : (
        <Table head={['Nº', 'Contrato', 'Tipo', 'Situação', 'Atualizado']}>{r.data.rows.map((c: any) => (
          <tr key={c.id}>
            <td>{c.number}</td>
            <td><Link className="font-medium text-action hover:underline" href={`/contratos/${c.id}`}>{c.title}</Link>{c.relation !== 'original' && <span className="text-xs text-slate-500"> · {label(c.relation)}</span>}</td>
            <td>{label(c.kind)}</td><td><Badge tone={STATUS_TONE[c.status]}>{label(c.status)}</Badge></td><td>{fmtDate(c.updatedAt, true)}</td>
          </tr>
        ))}</Table>
      )}
    </div>
  );
}

/** Lançamentos vinculados ao contexto (valores vêm do financeiro, nunca digitados aqui). */
export function LinkedFinance({ ctx }: { ctx: LinkCtx }) {
  const { can } = useSession();
  const r = useApi(can('financeiro', 'view') ? `/finance/entries?${qs(ctx, { page: '1', pageSize: '50' })}` : null);
  if (!can('financeiro', 'view')) return <Empty title="Sem acesso ao financeiro">Seu perfil não permite ver o financeiro.</Empty>;
  return r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data.rows.length ? <Empty title="Nenhum lançamento vinculado" /> : (
    <div className="space-y-2">
      <Table head={['Vencimento', 'Descrição', 'Valor', 'Saldo', 'Situação']}>{r.data.rows.map((e: any) => (
        <tr key={e.id}>
          <td>{String(e.dueDate).slice(0, 10).split('-').reverse().join('/')}</td>
          <td><Link className="font-medium text-action hover:underline" href={`/financeiro/lancamentos/${e.id}`}>{e.description}</Link><div className="text-xs text-slate-500">{label(e.type)} · {label(e.nature)}</div></td>
          <td className={`tabular-nums ${e.type === 'despesa' ? 'text-critical' : ''}`}>{e.type === 'despesa' ? '−' : ''}{money(e.amount)}</td>
          <td className="tabular-nums">{money(e.remaining)}</td>
          <td className="space-x-1"><Badge tone={FIN_TONE[e.status]}>{FIN_STATUS[e.status]}</Badge>{e.overdue && <Badge tone="critico">Vencido</Badge>}</td>
        </tr>
      ))}</Table>
      <p className="text-sm text-slate-600">Total: <strong>{money(r.data.sum)}</strong></p>
    </div>
  );
}

const dmy = (v?: string | null) => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '—');

/** Prazos e tarefas vinculados ao caso ou processo. */
export function LinkedWork({ ctx }: { ctx: LinkCtx }) {
  const { can } = useSession();
  const d = useApi(can('prazos', 'view') ? `/deadlines?${qs(ctx, { page: '1', open: 'true' })}` : null);
  const t = useApi(can('tarefas', 'view') ? `/tasks?${qs(ctx, { page: '1', pageSize: '50', open: 'true' })}` : null);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {can('prazos', 'view') && (
        <div className="space-y-2">
          <h3 className="font-semibold">Prazos em aberto</h3>
          {d.loading ? <Loading /> : d.error ? <ErrorBox error={d.error} onRetry={d.reload} /> : !d.data.rows.length ? <Empty title="Nenhum prazo em aberto" /> : (
            <Table head={['Prazo', 'Data interna', 'Fatal', 'Situação']}>{d.data.rows.map((x: any) => (
              <tr key={x.id}><td><Link className="font-medium text-action hover:underline" href={`/prazos/${x.id}`}>{x.title}</Link></td><td>{dmy(x.internalDate)}</td><td>{dmy(x.effectiveDate)}</td><td>{label(x.status)}</td></tr>
            ))}</Table>
          )}
        </div>
      )}
      {can('tarefas', 'view') && (
        <div className="space-y-2">
          <h3 className="font-semibold">Tarefas em aberto</h3>
          {t.loading ? <Loading /> : t.error ? <ErrorBox error={t.error} onRetry={t.reload} /> : !t.data.rows.length ? <Empty title="Nenhuma tarefa em aberto" /> : (
            <Table head={['Tarefa', 'Vence', 'Situação']}>{t.data.rows.map((x: any) => (
              <tr key={x.id}><td><Link className="font-medium text-action hover:underline" href={`/tarefas/${x.id}`}>{x.title}</Link></td><td>{x.dueAt ? fmtDate(x.dueAt, true) : '—'}{x.overdue && <Badge tone="critico">Atrasada</Badge>}</td><td>{label(x.status)}</td></tr>
            ))}</Table>
          )}
        </div>
      )}
      {!can('prazos', 'view') && !can('tarefas', 'view') && <Empty title="Sem acesso a prazos e tarefas" />}
    </div>
  );
}
