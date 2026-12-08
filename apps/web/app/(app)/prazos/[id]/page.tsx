'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Attachments } from '@/components/attachments';
import { CalcMemory } from '@/components/deadline-calc';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, ErrorBox, Input, KV, Loading, Modal, PageHeader, Select, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtDate, fmtIso, isoToLocal, label, localToIso, procNumber, URGENCY_TONE } from '@/lib/api';

const ACTIONS: Record<string, { label: string; from: string[]; note?: 'required' | 'optional'; variant?: 'secondary' | 'danger' }> = {
  iniciar: { label: 'Iniciar minuta', from: ['aberto'], variant: 'secondary' },
  pronto: { label: 'Peça pronta', from: ['aberto', 'em_minuta'] },
  aprovar: { label: 'Aprovar', from: ['em_revisao'], note: 'optional' },
  rejeitar: { label: 'Devolver', from: ['em_revisao'], note: 'required', variant: 'secondary' },
  cumprir: { label: 'Marcar como cumprido', from: ['protocolado'], variant: 'secondary' },
  reabrir: { label: 'Reabrir', from: ['cumprido', 'cancelado', 'protocolado'], note: 'required', variant: 'secondary' },
  cancelar: { label: 'Cancelar prazo', from: ['aberto', 'em_minuta', 'em_revisao', 'aprovado'], note: 'required', variant: 'danger' },
};

export default function DeadlineDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const toast = useToast();
  const { name } = useMembers();
  const r = useApi(`/deadlines/${id}`);
  const [action, setAction] = useState<string | null>(null);
  const [validateOpen, setValidateOpen] = useState(false);
  const [protoOpen, setProtoOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const d = r.data;
  const edit = can('prazos', 'edit');
  const run = async (fn: () => Promise<unknown>, ok: string, after?: () => void) => {
    setBusy(true);
    try { await fn(); toast(ok); after?.(); await r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  const canProtocol = d.validatedDate && (d.requireReview ? d.status === 'aprovado' : ['aberto', 'em_minuta', 'aprovado'].includes(d.status));

  return (
    <>
      <PageHeader back={{ href: '/prazos', label: 'Prazos' }} title={d.title}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge tone="blue">{label(d.status)}</Badge>
          {d.needsRecalc && <Badge tone="critico">Recalcular</Badge>}{d.urgency && <Badge tone={URGENCY_TONE[d.urgency]}>{label(d.urgency)}</Badge>}
          {d.process && <Link className="text-action hover:underline" href={`/processos/${d.process.id}`}>{procNumber(d.process)}</Link>}</span>}
        actions={edit && <>
          {Object.entries(ACTIONS).filter(([, x]) => x.from.includes(d.status)).map(([k, x]) => (
            <Button key={k} variant={x.variant} onClick={() => (x.note ? setAction(k) : run(() => api(`/deadlines/${id}/transition`, { body: { action: k } }), 'Etapa atualizada'))}>{x.label}</Button>
          ))}
          {canProtocol && <Button onClick={() => setProtoOpen(true)}>Registrar protocolo</Button>}
        </>} />

      {d.needsRecalc && (
        <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <span><strong>O calendário forense mudou depois deste cálculo.</strong> {d.recalcReason} Recalcule e valide novamente.</span>
          {edit && <Button size="sm" loading={busy} onClick={() => run(() => api(`/deadlines/${id}/recalculate`, { body: { reason: 'Calendário alterado' } }), 'Recalculado — valide a nova data')}>Recalcular</Button>}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Datas">
            <div className="grid gap-4 sm:grid-cols-4">
              <DateBox title="Sugerida" value={d.suggestedDate} note="IA ou outra fonte; não vale sozinha" />
              <DateBox title="Calculada" value={d.calculatedDate} note={d.calcStatus === 'definitivo' ? 'calendário conferido' : 'provisória'} />
              <DateBox title="Validada (fatal)" value={d.validatedDate} note={d.validatedDate ? `por ${name(d.validatedById)} em ${fmtDate(d.validatedAt, true)}` : 'pendente de validação'} strong />
              <DateBox title="Prazo interno" value={d.internalDate} note={d.internalDaysLeft != null ? `${d.internalDaysLeft} dia(s) útil(eis)` : undefined} />
            </div>
            {d.validationNote && <p className="mt-3 text-sm">Nota da validação: {d.validationNote}</p>}
            {edit && !['cumprido', 'cancelado', 'protocolado'].includes(d.status) && (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" variant={d.validatedDate ? 'secondary' : 'primary'} disabled={d.needsRecalc} onClick={() => setValidateOpen(true)}>{d.validatedDate ? 'Revalidar data' : 'Validar data fatal'}</Button>
                <Button size="sm" variant="secondary" onClick={() => setEditOpen(true)}>Corrigir parâmetros</Button>
              </div>
            )}
          </Card>
          <Card title="Memória de cálculo"><CalcMemory c={d.calculation} /></Card>
          {d.protocol && (
            <Card title="Protocolo (registrado pela equipe)">
              <p className="mb-2 text-xs text-slate-500">O protocolo foi feito fora do THEMIS (portal do tribunal). Aqui fica apenas o registro informado pela pessoa.</p>
              <KV items={[['Data/hora', fmtDate(d.protocol.at, true)], ['Canal', d.protocol.channel], ['Número', d.protocol.protocolNumber], ['Registrado por', `${name(d.protocol.registeredById)} em ${fmtDate(d.protocol.registeredAt, true)}`],
                ['Comprovante', d.protocol.receiptAttachmentId ? <a key="c" className="text-action hover:underline" href={`/api/attachments/file/${d.protocol.receiptAttachmentId}`}>baixar</a> : `ausente — ${d.protocol.noReceiptReason}`], ['Observações', d.protocol.notes]]} />
            </Card>
          )}
          <Card title={`Versões (${d.versions.length})`}>
            <p className="mb-2 text-xs text-slate-500">Cada alteração guarda o estado anterior. Nenhum cálculo é apagado.</p>
            {!d.versions.length ? <p className="text-sm text-slate-500">Nenhuma alteração ainda.</p> : (
              <ol className="space-y-2 text-sm">
                {d.versions.map((v: any) => (
                  <li key={v.id}><details><summary className="cursor-pointer">v{v.version} · {v.reason} <span className="text-xs text-slate-500">{fmtDate(v.createdAt, true)} · {name(v.createdById)}</span></summary>
                    <p className="mt-1 text-xs">Calculada: {fmtIso(String(v.snapshot.calculatedDate ?? '').slice(0, 10) || null)} · Validada: {fmtIso(String(v.snapshot.validatedDate ?? '').slice(0, 10) || null)} · Status: {label(v.snapshot.status)}</p></details></li>
                ))}
              </ol>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Dados">
            <KV items={[['Regra', label(d.procedure)], ['Dias', `${d.days}${d.doubled ? ' (em dobro)' : ''}`], ['Evento', `${label(d.eventType)} — ${fmtIso(d.eventDate)}`], ['Tribunal', d.court], ['Comarca', d.locality],
              ['Fundamento', d.legalBasis], ['Responsável', name(d.responsibleId)], ['Revisor', d.reviewerId ? name(d.reviewerId) : d.requireReview ? 'Qualquer pessoa com permissão de aprovar' : 'Sem revisão']]} />
            {d.reviewNote && <p className="mt-3 text-sm">Última revisão: {d.reviewNote}</p>}
            {d.publication && <p className="mt-3 text-sm">Origem: <Link className="text-action hover:underline" href={`/publicacoes/${d.publication.id}`}>publicação de {fmtDate(d.publication.availableAt)}</Link></p>}
          </Card>
          <Card title="Anexos"><Attachments type="deadline" id={id} canUpload={edit} /></Card>
          {d.tasks.length > 0 && <Card title="Tarefas vinculadas"><ul className="text-sm">{d.tasks.map((t: any) => <li key={t.id}><Link className="text-action hover:underline" href={`/tarefas/${t.id}`}>{t.title}</Link> · {label(t.status)}</li>)}</ul></Card>}
        </div>
      </div>

      <NoteModal action={action} onClose={() => setAction(null)} onSave={(note) => run(() => api(`/deadlines/${id}/transition`, { body: { action, note } }), 'Etapa atualizada', () => setAction(null))} />
      <ValidateModal open={validateOpen} calculated={d.calculatedDate} onClose={() => setValidateOpen(false)} onSave={(b) => run(() => api(`/deadlines/${id}/validate`, { body: b }), 'Data fatal validada', () => setValidateOpen(false))} />
      <ProtocolModal open={protoOpen} id={id} onClose={() => setProtoOpen(false)} onSave={(b) => run(async () => { const y = await api(`/deadlines/${id}/protocol`, { body: b }); if (y.late) toast('Atenção: protocolo registrado após a data fatal validada.', 'erro'); }, 'Protocolo registrado', () => setProtoOpen(false))} />
      <EditModal open={editOpen} d={d} onClose={() => setEditOpen(false)} onSave={(b) => run(() => api(`/deadlines/${id}`, { method: 'PATCH', body: b }), 'Prazo atualizado — valide novamente', () => setEditOpen(false))} />
    </>
  );
}

function DateBox({ title, value, note, strong }: { title: string; value?: string | null; note?: string; strong?: boolean }) {
  return (
    <div className={strong ? 'rounded-lg border-2 border-navy p-3 dark:border-slate-300' : 'rounded-lg border border-slate-200 p-3 dark:border-slate-700'}>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{title}</p>
      <p className="mt-1 text-lg font-semibold">{fmtIso(value)}</p>
      {note && <p className="text-xs text-slate-500">{note}</p>}
    </div>
  );
}

function NoteModal({ action, onClose, onSave }: { action: string | null; onClose: () => void; onSave: (note: string | null) => void }) {
  const [note, setNote] = useState('');
  const x = action ? ACTIONS[action] : null;
  return (
    <Modal open={!!action} onClose={onClose} title={x?.label ?? ''} footer={<><Button variant="secondary" onClick={onClose}>Voltar</Button><Button disabled={x?.note === 'required' && note.trim().length < 3} onClick={() => onSave(note.trim() || null)}>{x?.label}</Button></>}>
      <Textarea label={x?.note === 'required' ? 'Motivo' : 'Observação'} required={x?.note === 'required'} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
    </Modal>
  );
}

function ValidateModal({ open, calculated, onClose, onSave }: { open: boolean; calculated: string | null; onClose: () => void; onSave: (b: { date: string; note: string | null }) => void }) {
  const [date, setDate] = useState(calculated ?? '');
  const [note, setNote] = useState('');
  const differs = !!calculated && date !== calculated;
  return (
    <Modal open={open} onClose={onClose} title="Validar data fatal"
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={!date || (differs && note.trim().length < 3)} onClick={() => onSave({ date, note: note.trim() || null })}>Validar</Button></>}>
      <div className="space-y-3">
        <p className="text-sm">Confira a memória de cálculo, o calendário do tribunal e a intimação antes de validar. A data validada passa a ser a data fatal efetiva.</p>
        <Input label="Data fatal" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        {differs && <p className="text-sm text-amber-800">A data é diferente da calculada ({fmtIso(calculated)}). Explique o motivo.</p>}
        <Textarea label="Nota" required={differs} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Modal>
  );
}

function ProtocolModal({ open, id, onClose, onSave }: { open: boolean; id: string; onClose: () => void; onSave: (b: any) => void }) {
  const [v, setV] = useState({ at: isoToLocal(new Date().toISOString()), channel: '', protocolNumber: '', notes: '', receiptAttachmentId: '', noReceiptReason: '', markDone: false });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <Modal open={open} onClose={onClose} title="Registrar protocolo" wide
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={!v.channel || (!v.receiptAttachmentId && !v.noReceiptReason.trim())}
        onClick={() => onSave({ at: localToIso(v.at), channel: v.channel, protocolNumber: v.protocolNumber || null, notes: v.notes || null, receiptAttachmentId: v.receiptAttachmentId || null, noReceiptReason: v.receiptAttachmentId ? null : v.noReceiptReason || null, markDone: v.markDone })}>Registrar</Button></>}>
      <div className="space-y-3">
        <p className="rounded bg-slate-50 p-2 text-xs text-slate-600 dark:bg-slate-800">O THEMIS não protocola no tribunal. Informe aqui o protocolo que você fez no sistema do tribunal.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Data e hora do protocolo (Brasília)" type="datetime-local" required value={v.at} onChange={set('at')} />
          <Input label="Canal" required value={v.channel} onChange={set('channel')} placeholder="PJe, e-SAJ, Projudi, balcão…" />
          <Input label="Número do protocolo" value={v.protocolNumber} onChange={set('protocolNumber')} />
          <Textarea label="Observações" rows={2} value={v.notes} onChange={set('notes')} />
        </div>
        <div><p className="mb-1 text-sm font-medium">Comprovante</p>
          <Attachments type="deadline" id={id} canUpload onUploaded={(att) => setV((x) => ({ ...x, receiptAttachmentId: att.id }))} />
          {v.receiptAttachmentId && <p className="mt-1 text-xs text-emerald-700">Comprovante anexado e vinculado ao protocolo.</p>}
        </div>
        {!v.receiptAttachmentId && <Input label="Sem comprovante? Justifique" value={v.noReceiptReason} onChange={set('noReceiptReason')} />}
        <Checkbox label="Marcar o prazo como cumprido" checked={v.markDone} onChange={set('markDone')} />
      </div>
    </Modal>
  );
}

function EditModal({ open, d, onClose, onSave }: { open: boolean; d: any; onClose: () => void; onSave: (b: any) => void }) {
  const [v, setV] = useState({ title: d.title, procedure: d.procedure, eventDate: d.eventDate, days: String(d.days), court: d.court ?? '', legalBasis: d.legalBasis ?? '', reason: '' });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal open={open} onClose={onClose} title="Corrigir parâmetros do prazo"
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={v.reason.trim().length < 3}
        onClick={() => onSave({ title: v.title, procedure: v.procedure, eventDate: v.eventDate, days: Number(v.days), court: v.court || null, legalBasis: v.legalBasis || null, reason: v.reason.trim() })}>Salvar nova versão</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Input label="Natureza" value={v.title} onChange={set('title')} /></div>
        <Select label="Regra" value={v.procedure} onChange={set('procedure')} options={['cpc', 'clt', 'jec', 'cpp', 'corridos'].map((x) => ({ value: x, label: label(x) }))} />
        <Input label="Data do evento" type="date" value={v.eventDate} onChange={set('eventDate')} />
        <Input label="Dias" type="number" min={1} value={v.days} onChange={set('days')} />
        <Input label="Tribunal" value={v.court} onChange={set('court')} />
        <div className="sm:col-span-2"><Input label="Fundamento" value={v.legalBasis} onChange={set('legalBasis')} /></div>
        <div className="sm:col-span-2"><Textarea label="Motivo da alteração" required rows={2} value={v.reason} onChange={set('reason')} hint="Mudanças em data, dias ou regra recalculam o prazo e exigem nova validação. A versão anterior fica guardada." /></div>
      </div>
    </Modal>
  );
}
