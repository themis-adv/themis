'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useMembers } from '@/components/members';
import { useSession } from '@/components/session';
import { Badge, Button, ButtonLink, Card, ErrorBox, History, Input, KV, Loading, Modal, PageHeader, Select, Table, Textarea, useApi, useToast } from '@/components/ui';
import { api, brl, fmtDate, label } from '@/lib/api';

export default function LeadDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { me, can } = useSession();
  const toast = useToast();
  const r = useApi(`/crm/leads/${id}`);
  const { options, name } = useMembers();
  const [prop, setProp] = useState<any>(null);
  const [conv, setConv] = useState<any>(null);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const { lead: l, attendances, proposals, history } = r.data;
  const act = async (fn: () => Promise<any>, ok: string) => { try { const x = await fn(); toast(x?.note ?? ok); r.reload(); return x; } catch (e) { toast((e as Error).message, 'erro'); } };
  return (
    <>
      <PageHeader back={{ href: '/crm', label: 'CRM' }} title={l.name} subtitle={<span className="flex gap-2"><Badge tone="blue">{label(l.stage)}</Badge>{label(l.source)}</span>}
        actions={<>
          {can('crm', 'create') && <ButtonLink variant="secondary" href={`/crm/atendimentos?novo=1&leadId=${l.id}`}>Agendar atendimento</ButtonLink>}
          {can('crm', 'create') && !l.caseId && <Button variant="secondary" onClick={() => setProp({ scope: '', exclusions: '', amount: '', installments: '1', validUntil: new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10) })}>Nova proposta</Button>}
          {can('casos', 'create') && !l.caseId && <Button onClick={() => setConv({ title: `${l.area ?? 'Caso'} — ${l.name}`, area: l.area ?? '', responsibleId: l.ownerId ?? me!.user.id })}>Converter em caso</Button>}
          {l.caseId && <ButtonLink href={`/casos/${l.caseId}`}>Abrir caso</ButtonLink>}
        </>} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Dados"><KV items={[['E-mail', l.email], ['Telefone', l.phone], ['Área', l.area], ['Origem', `${label(l.source)}${l.sourceDetail ? ` — ${l.sourceDetail}` : ''}`], ['Responsável', name(l.ownerId)], ['Próxima ação', l.nextAction ? `${l.nextAction}${l.nextActionAt ? ` (${fmtDate(l.nextActionAt, true)})` : ''}` : null], ['Contato vinculado', l.contactId ? <Link className="text-action underline" href={`/contatos/${l.contactId}`}>abrir</Link> : null]]} />
            {l.story && <p className="mt-4 whitespace-pre-wrap text-sm">{l.story}</p>}
          </Card>
          <Card title="Atendimentos">{!attendances.length ? <p className="text-sm text-slate-500">Nenhum.</p> : (
            <Table head={['Data', 'Modalidade', 'Valor', 'Status']}>{attendances.map((a: any) => <tr key={a.id}><td>{fmtDate(a.scheduledAt, true)}</td><td>{label(a.modality)}</td><td>{a.paid ? brl(a.amountCents) : 'Gratuito'}</td><td>{label(a.status)}</td></tr>)}</Table>
          )}</Card>
          <Card title="Propostas de honorários">{!proposals.length ? <p className="text-sm text-slate-500">Nenhuma.</p> : (
            <Table head={['Versão', 'Valor', 'Parcelas', 'Validade', 'Status', '']}>{proposals.map((p: any) => (
              <tr key={p.id}><td>v{p.version}</td><td>{brl(p.amountCents)}</td><td>{p.installments}x</td><td>{fmtDate(p.validUntil)}</td><td>{label(p.status)}</td>
                <td className="space-x-1 whitespace-nowrap">{can('crm', 'approve') && p.status === 'rascunho' && <Button size="sm" variant="secondary" onClick={() => act(() => api(`/crm/proposals/${p.id}/status`, { body: { status: 'enviada' } }), 'Marcada como enviada')}>Enviada</Button>}
                  {can('crm', 'approve') && p.status === 'enviada' && <><Button size="sm" variant="secondary" onClick={() => act(() => api(`/crm/proposals/${p.id}/status`, { body: { status: 'aceita' } }), 'Aceite registrado')}>Aceita</Button><Button size="sm" variant="ghost" onClick={() => act(() => api(`/crm/proposals/${p.id}/status`, { body: { status: 'recusada' } }), 'Recusa registrada')}>Recusada</Button></>}</td></tr>
            ))}</Table>
          )}</Card>
        </div>
        <Card title="Histórico"><History rows={history} /></Card>
      </div>
      <Modal open={!!prop} onClose={() => setProp(null)} title="Nova proposta (gera nova versão)" wide
        footer={<Button onClick={async () => { const ok = await act(() => api('/crm/proposals', { body: { leadId: l.id, scope: prop.scope, exclusions: prop.exclusions || undefined, amountCents: Math.round(Number(prop.amount.replace(',', '.')) * 100), installments: Number(prop.installments), validUntil: prop.validUntil } }), 'Proposta criada'); if (ok) setProp(null); }}>Salvar</Button>}>
        {prop && <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-3"><Textarea label="Escopo" required value={prop.scope} onChange={(e) => setProp({ ...prop, scope: e.target.value })} /></div>
          <div className="sm:col-span-3"><Textarea label="Exclusões" value={prop.exclusions} onChange={(e) => setProp({ ...prop, exclusions: e.target.value })} /></div>
          <Input label="Valor total (R$)" inputMode="decimal" value={prop.amount} onChange={(e) => setProp({ ...prop, amount: e.target.value })} />
          <Input label="Parcelas" type="number" min={1} max={120} value={prop.installments} onChange={(e) => setProp({ ...prop, installments: e.target.value })} />
          <Input label="Válida até" type="date" value={prop.validUntil} onChange={(e) => setProp({ ...prop, validUntil: e.target.value })} />
        </div>}
      </Modal>
      <Modal open={!!conv} onClose={() => setConv(null)} title="Converter em caso"
        footer={<Button onClick={async () => { const x = await act(() => api(`/crm/leads/${l.id}/convert`, { body: { title: conv.title, area: conv.area || undefined, responsibleId: conv.responsibleId } }), 'Caso criado'); if (x) router.push(`/casos/${x.caseId}`); }}>Converter</Button>}>
        {conv && <div className="space-y-4">
          <p className="text-sm text-slate-600">O contato é reaproveitado (pelo vínculo ou e-mail) ou criado; atendimentos e histórico seguem para o caso.</p>
          <Input label="Título do caso" value={conv.title} onChange={(e) => setConv({ ...conv, title: e.target.value })} />
          <Input label="Área" value={conv.area} onChange={(e) => setConv({ ...conv, area: e.target.value })} />
          <Select label="Responsável" value={conv.responsibleId} onChange={(e) => setConv({ ...conv, responsibleId: e.target.value })} options={options} />
        </div>}
      </Modal>
    </>
  );
}
