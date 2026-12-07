'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ContactPicker } from '@/components/contact-picker';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Button, Checkbox, Empty, ErrorBox, fieldErrors, Input, Loading, Modal, PageHeader, Select, Table, Textarea, useApi, useToast } from '@/components/ui';
import { api, brl, fmtDate, label } from '@/lib/api';

// Atendimento e consulta jurídica (05.03)
function Attendances() {
  const sp = useSearchParams();
  const router = useRouter();
  const { me, can } = useSession();
  const toast = useToast();
  const r = useApi('/crm/attendances');
  const { options, name } = useMembers();
  const blank = { contactId: '', leadId: sp.get('leadId') ?? '', professionalId: me!.user.id, scheduledAt: '', modality: 'video', paid: false, amount: '', summary: '', guidance: '', nextSteps: '', confidentialNotes: '', status: 'agendado' };
  const [edit, setEdit] = useState<any>(sp.get('novo') ? blank : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async () => {
    setErrors({});
    const body: any = { ...edit, amountCents: edit.paid && edit.amount ? Math.round(Number(String(edit.amount).replace(',', '.')) * 100) : null, scheduledAt: edit.scheduledAt ? new Date(edit.scheduledAt).toISOString() : '' };
    delete body.amount; delete body.id;
    for (const k of ['contactId', 'leadId', 'summary', 'guidance', 'nextSteps', 'confidentialNotes']) if (!body[k]) body[k] = null;
    if (body.confidentialNotes === '[restrito ao profissional responsável]') delete body.confidentialNotes;
    try {
      if (edit.id) await api(`/crm/attendances/${edit.id}`, { method: 'PATCH', body }); else await api('/crm/attendances', { body });
      setEdit(null); router.replace('/crm/atendimentos'); r.reload(); toast('Atendimento salvo');
    } catch (e) { setErrors(fieldErrors(e)); toast((e as Error).message, 'erro'); }
  };
  return (
    <>
      <PageHeader title="Atendimentos" back={{ href: '/crm', label: 'CRM' }} actions={can('crm', 'create') && <Button onClick={() => setEdit(blank)}>Novo atendimento</Button>} />
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : !r.data.length ? <Empty title="Nenhum atendimento" /> : (
        <Table head={['Data', 'Profissional', 'Modalidade', 'Tipo', 'Status', '']}>
          {r.data.map((a: any) => (
            <tr key={a.id}>
              <td>{fmtDate(a.scheduledAt, true)}</td><td>{name(a.professionalId)}</td><td>{label(a.modality)}</td>
              <td>{a.paid ? `Consulta remunerada · ${brl(a.amountCents)}` : 'Atendimento gratuito'}</td><td>{label(a.status)}</td>
              <td>{can('crm', 'edit') && <Button size="sm" variant="ghost" onClick={() => setEdit({ ...a, scheduledAt: new Date(a.scheduledAt).toISOString().slice(0, 16), amount: a.amountCents ? a.amountCents / 100 : '', contactId: a.contactId ?? '', leadId: a.leadId ?? '' })}>Abrir</Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!edit} onClose={() => { setEdit(null); router.replace('/crm/atendimentos'); }} title={edit?.id ? 'Atendimento' : 'Novo atendimento'} wide footer={<Button onClick={save}>Salvar</Button>}>
        {edit && <div className="grid gap-4 sm:grid-cols-2">
          {!edit.leadId && <div className="sm:col-span-2"><ContactPicker label="Contato" value={edit.contactId} onChange={(id) => setEdit({ ...edit, contactId: id })} /></div>}
          {edit.leadId && <p className="text-sm text-slate-600 sm:col-span-2">Vinculado ao lead.</p>}
          <Select label="Profissional" value={edit.professionalId} onChange={(e) => setEdit({ ...edit, professionalId: e.target.value })} options={options} />
          <Input label="Data e hora" type="datetime-local" required value={edit.scheduledAt} error={errors.scheduledAt} onChange={(e) => setEdit({ ...edit, scheduledAt: e.target.value })} />
          <Select label="Modalidade" value={edit.modality} onChange={(e) => setEdit({ ...edit, modality: e.target.value })} options={['presencial', 'video', 'telefone'].map((v) => ({ value: v, label: label(v) }))} />
          <Select label="Status" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })} options={['agendado', 'realizado', 'cancelado'].map((v) => ({ value: v, label: label(v) }))} />
          <div className="sm:col-span-2"><Checkbox label="Consulta remunerada" checked={edit.paid} onChange={(e) => setEdit({ ...edit, paid: e.target.checked })} /></div>
          {edit.paid && <Input label="Valor (R$)" inputMode="decimal" value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} />}
          <div className="sm:col-span-2"><Textarea label="Resumo" value={edit.summary ?? ''} onChange={(e) => setEdit({ ...edit, summary: e.target.value })} /></div>
          <div className="sm:col-span-2"><Textarea label="Orientações dadas" value={edit.guidance ?? ''} onChange={(e) => setEdit({ ...edit, guidance: e.target.value })} /></div>
          <div className="sm:col-span-2"><Textarea label="Próximos passos" value={edit.nextSteps ?? ''} onChange={(e) => setEdit({ ...edit, nextSteps: e.target.value })} /></div>
          <div className="sm:col-span-2"><Textarea label="Anotações sigilosas" hint="Visíveis apenas ao profissional do atendimento e a administradores." value={edit.confidentialNotes ?? ''}
            disabled={edit.id && edit.professionalId !== me!.user.id && me!.role !== 'admin'} onChange={(e) => setEdit({ ...edit, confidentialNotes: e.target.value })} /></div>
          <p className="text-xs text-slate-500 sm:col-span-2">Anexos entram com o módulo de documentos (fase 4).</p>
        </div>}
      </Modal>
    </>
  );
}
export default function Page() { return <Suspense><Attendances /></Suspense>; }
