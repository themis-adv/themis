'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ContactPicker } from '@/components/contact-picker';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Select, Table, Textarea, useApi, useToast } from '@/components/ui';
import { api, ApiError, fmtDate, isoToLocal, label, localToIso, money, parseMoney } from '@/lib/api';

const TONE: Record<string, 'neutral' | 'atencao' | 'green' | 'critico' | 'blue'> = { rascunho: 'neutral', enviado: 'atencao', aprovado: 'green', rejeitado: 'critico', faturado: 'blue' };
const hm = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;

// 15.04 Timesheet: cronômetro ou lançamento manual, sem sobreposição; aprovação antes de faturar.
function Hours() {
  const { me, can } = useSession();
  const sp = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const r = useApi(`/timesheet${status ? `?status=${status}` : ''}`);
  const toast = useToast();
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState<null | 'manual' | 'timer'>(null);
  const ids = Object.keys(sel).filter((k) => sel[k]);
  const act = async (path: string, body: object, msg: string) => {
    try { const x = await api(path, { body }); toast(`${msg}${x.updated != null ? ` (${x.updated})` : x.submitted != null ? ` (${x.submitted})` : ''}`); setSel({}); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  const remove = async (id: string) => { try { await api(`/timesheet/${id}`, { method: 'DELETE' }); toast('Removido'); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } };
  return (
    <>
      <PageHeader title="Horas (timesheet)" subtitle="Só horas aprovadas por outra pessoa entram em fatura."
        actions={<div className="flex gap-2">
          {r.data?.running ? <Button onClick={() => act('/timesheet/stop', {}, 'Cronômetro parado')}>Parar cronômetro ({fmtDate(r.data.running.startedAt, true)})</Button> : can('timesheet', 'create') && <Button onClick={() => setForm('timer')}>Iniciar cronômetro</Button>}
          {can('timesheet', 'create') && <Button variant="secondary" onClick={() => setForm('manual')}>Lançar horas</Button>}
        </div>} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Select label="Situação" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="Todas" options={Object.keys(TONE).map((k) => ({ value: k, label: label(k) }))} />
        {ids.length > 0 && <Button size="sm" variant="secondary" onClick={() => act('/timesheet/submit', { ids }, 'Enviado para aprovação')}>Enviar selecionadas para aprovação</Button>}
        {ids.length > 0 && can('timesheet', 'approve') && <><Button size="sm" onClick={() => act('/timesheet/review', { ids, decision: 'aprovar' }, 'Aprovado')}>Aprovar</Button>
          <Button size="sm" variant="danger" onClick={() => { const note = prompt('Motivo da rejeição'); if (note && note.trim()) act('/timesheet/review', { ids, decision: 'rejeitar', note }, 'Rejeitado'); }}>Rejeitar</Button></>}
      </div>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data.rows.length ? <Empty title="Nenhum lançamento de horas" /> : (
        <>
          <Table head={['', 'Início', 'Duração', 'Profissional', 'Atividade', 'Valor', 'Situação', '']}>{r.data.rows.map((t: any) => (
            <tr key={t.id}>
              <td><input type="checkbox" aria-label={`Selecionar ${t.description}`} checked={!!sel[t.id]} onChange={(e) => setSel({ ...sel, [t.id]: e.target.checked })} /></td>
              <td>{fmtDate(t.startedAt, true)}</td><td>{t.minutes ? hm(t.minutes) : 'em andamento'}</td><td>{r.data.names[t.userId] ?? '—'}</td>
              <td>{t.description}{!t.billable && <span className="text-xs text-slate-500"> · não faturável</span>}{t.reviewNote && <div className="text-xs text-critical">{t.reviewNote}</div>}</td>
              <td className="tabular-nums">{t.billable && t.rate && t.minutes ? money(((t.minutes / 60) * Number(t.rate)).toFixed(2)) : '—'}</td>
              <td><Badge tone={TONE[t.status]}>{label(t.status)}</Badge></td>
              <td>{t.userId === me?.user.id && ['rascunho', 'rejeitado'].includes(t.status) && t.endedAt && <Button size="sm" variant="ghost" onClick={() => remove(t.id)}>Excluir</Button>}</td>
            </tr>
          ))}</Table>
          <p className="mt-2 text-sm text-slate-600">Total: {hm(r.data.totals.minutes)} · faturável {hm(r.data.totals.billableMinutes)} · {money(r.data.totals.amount)}</p>
        </>
      )}
      {form && <TimeModal timer={form === 'timer'} onClose={() => setForm(null)} onDone={() => { setForm(null); r.reload(); }} />}
    </>
  );
}

function TimeModal({ timer, onClose, onDone }: { timer: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const now = isoToLocal(new Date().toISOString());
  const [f, setF] = useState({ startedAt: now, endedAt: '', description: '', contactId: '', billable: true, rate: '' });
  const [conflicts, setConflicts] = useState<any[]>([]);
  const save = async () => {
    const base = { description: f.description, contactId: f.contactId || null, billable: f.billable, rate: f.rate ? parseMoney(f.rate) : null };
    try {
      if (timer) await api('/timesheet/start', { body: base });
      else await api('/timesheet', { body: { ...base, startedAt: localToIso(f.startedAt), endedAt: localToIso(f.endedAt) } });
      toast(timer ? 'Cronômetro iniciado' : 'Horas lançadas'); onDone();
    } catch (e) {
      if (e instanceof ApiError && e.body?.conflicts) setConflicts(e.body.conflicts);
      toast((e as Error).message, 'erro');
    }
  };
  return (
    <Modal open onClose={onClose} title={timer ? 'Iniciar cronômetro' : 'Lançar horas'} footer={<Button onClick={save} disabled={f.description.trim().length < 2}>{timer ? 'Iniciar' : 'Salvar'}</Button>}>
      <div className="space-y-3">
        <Textarea label="Atividade" required rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        {!timer && <div className="grid gap-3 sm:grid-cols-2"><Input label="Início" type="datetime-local" value={f.startedAt} onChange={(e) => setF({ ...f, startedAt: e.target.value })} /><Input label="Fim" type="datetime-local" value={f.endedAt} onChange={(e) => setF({ ...f, endedAt: e.target.value })} /></div>}
        <ContactPicker label="Cliente" value={f.contactId} onChange={(id) => setF({ ...f, contactId: id })} />
        <Checkbox label="Faturável" checked={f.billable} onChange={(e) => setF({ ...f, billable: e.target.checked })} />
        {f.billable && <Input label="Valor da hora (R$)" hint="Vazio: usa o acordo de honorários por hora do cliente" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />}
        {conflicts.length > 0 && <Card title="Conflito de horário"><ul className="text-sm">{conflicts.map((c) => <li key={c.id}>{fmtDate(c.startedAt, true)} – {c.endedAt ? fmtDate(c.endedAt, true) : 'em andamento'}: {c.description}</li>)}</ul></Card>}
      </div>
    </Modal>
  );
}
export default function Page() { return <Suspense fallback={<Loading />}><Hours /></Suspense>; }
