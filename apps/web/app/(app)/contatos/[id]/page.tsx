'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { LinkedContracts, LinkedDocuments, LinkedFinance } from '@/components/linked';
import { useSession } from '@/components/session';
import { Badge, Button, ButtonLink, Card, Empty, ErrorBox, History, KV, Loading, PageHeader, Table, Tabs, useApi, useToast } from '@/components/ui';
import { api, brl, fmtDate, fmtDoc, label, procNumber } from '@/lib/api';

// Ficha 360º do cliente (04.03)
export default function ContactDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useSession();
  const toast = useToast();
  const r = useApi(`/contacts/${id}`);
  const [tab, setTab] = useState('resumo');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  if (r.data.mergedIntoId) {
    return (
      <Card title="Contato mesclado">
        <p className="text-sm">Este registro foi mesclado em outro contato. <Link className="text-action underline" href={`/contatos/${r.data.mergedIntoId}`}>Abrir contato atual</Link></p>
        {can('contatos', 'edit') && <Button className="mt-4" variant="secondary" onClick={async () => { try { const x = await api(`/contacts/${id}/undo-merge`, { method: 'POST' }); toast(x.note); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } }}>Desfazer mesclagem</Button>}
      </Card>
    );
  }
  const { contact: c, cases, processes, attendances, leads, proposals, history, indicators, roles, finance } = r.data;
  const tabs = [
    { key: 'resumo', label: 'Resumo' },
    { key: 'casos', label: 'Casos', count: cases.length },
    { key: 'processos', label: 'Processos', count: processes.length },
    ...(attendances ? [{ key: 'atendimentos', label: 'Atendimentos', count: attendances.length }] : []),
    { key: 'documentos', label: 'Documentos' },
    { key: 'contratos', label: 'Contratos' },
    { key: 'mensagens', label: 'Mensagens' },
    ...(finance ? [{ key: 'financeiro', label: 'Financeiro' }] : []),
    { key: 'historico', label: 'Histórico' },
  ];
  const addr = c.address ?? {};
  return (
    <>
      <PageHeader back={{ href: '/contatos', label: 'Contatos' }} title={c.name}
        subtitle={<span className="flex flex-wrap items-center gap-2">{c.kind === 'PF' ? 'Pessoa física' : 'Pessoa jurídica'} · {fmtDoc(c.document)} {c.isClient && <Badge tone="blue">Cliente</Badge>}</span>}
        actions={<>
          {can('casos', 'create') && <ButtonLink variant="secondary" href={`/casos/novo?clientId=${c.id}`}>Novo caso</ButtonLink>}
          {can('contatos', 'edit') && <ButtonLink variant="secondary" href={`/contatos/${c.id}/editar`}>Editar</ButtonLink>}
          {can('contatos', 'delete') && <Button variant="ghost" onClick={async () => { if (!confirm('Excluir este contato?')) return; try { await api(`/contacts/${c.id}`, { method: 'DELETE' }); router.push('/contatos'); } catch (e) { toast((e as Error).message, 'erro'); } }}>Excluir</Button>}
        </>} />
      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs uppercase text-slate-500">Casos ativos</p><p className="text-2xl font-semibold text-navy">{indicators.casosAtivos}</p></div>
        <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs uppercase text-slate-500">Processos ativos</p><p className="text-2xl font-semibold text-navy">{indicators.processosAtivos}</p></div>
      </div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'resumo' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Dados"><KV items={[['E-mail', c.email], ['Telefone', c.phone], ['Nascimento', c.birthDate ? fmtDate(c.birthDate) : null], ['Representante', c.representative],
            ['Endereço', [addr.logradouro, addr.numero, addr.complemento, addr.bairro, addr.cidade && `${addr.cidade}/${addr.uf ?? ''}`, addr.cep].filter(Boolean).join(', ') || null], ['Base legal', c.consentNotes]]} />
            {c.notes && <p className="mt-4 whitespace-pre-wrap text-sm text-slate-700">{c.notes}</p>}
          </Card>
          <Card title="Papéis nos casos e processos">
            {!roles.length ? <p className="text-sm text-slate-500">Sem vínculos.</p> : (
              <ul className="space-y-1 text-sm">{roles.map((x: any, i: number) => <li key={i}><Link className="text-action hover:underline" href={`/${x.scope === 'caso' ? 'casos' : 'processos'}/${x.id}`}>{x.scope}</Link> — {label(x.role)}{x.pole ? ` (polo ${x.pole})` : ''}{x.ended ? ' · encerrado' : ''}</li>)}</ul>
            )}
          </Card>
        </div>
      )}
      {tab === 'casos' && (!cases.length ? <Empty title="Sem casos visíveis" /> : (
        <Table head={['Nº', 'Título', 'Área', 'Status']}>{cases.map((k: any) => <tr key={k.id}><td>#{k.number}</td><td><Link className="text-action hover:underline" href={`/casos/${k.id}`}>{k.title}</Link></td><td>{k.area ?? '—'}</td><td>{label(k.status)}</td></tr>)}</Table>
      ))}
      {tab === 'processos' && (!processes.length ? <Empty title="Sem processos visíveis" /> : (
        <Table head={['Número', 'Tribunal', 'Classe', 'Papel', 'Status']}>{processes.map((p: any) => <tr key={p.id}><td><Link className="text-action hover:underline" href={`/processos/${p.id}`}>{procNumber(p)}</Link></td><td>{p.court ?? '—'}</td><td>{p.className ?? '—'}</td><td>{label(p.role)}</td><td>{label(p.status)}</td></tr>)}</Table>
      ))}
      {tab === 'atendimentos' && attendances && (
        <div className="space-y-6">
          {!attendances.length ? <Empty title="Sem atendimentos" /> : (
            <Table head={['Data', 'Modalidade', 'Remunerado', 'Status', 'Resumo']}>{attendances.map((a: any) => <tr key={a.id}><td>{fmtDate(a.scheduledAt, true)}</td><td>{label(a.modality)}</td><td>{a.paid ? brl(a.amountCents) : 'Gratuito'}</td><td>{label(a.status)}</td><td className="max-w-sm truncate">{a.summary ?? '—'}</td></tr>)}</Table>
          )}
          {!!leads?.length && <Card title="Leads">{leads.map((l: any) => <p key={l.id} className="text-sm"><Link className="text-action hover:underline" href={`/crm/leads/${l.id}`}>{l.name}</Link> — {label(l.stage)}</p>)}</Card>}
          {!!proposals?.length && <Card title="Propostas">{proposals.map((p: any) => <p key={p.id} className="text-sm">v{p.version} · {brl(p.amountCents)} · {label(p.status)}</p>)}</Card>}
        </div>
      )}
      {tab === 'documentos' && <LinkedDocuments ctx={{ contactId: c.id }} />}
      {tab === 'contratos' && <LinkedContracts ctx={{ contactId: c.id }} />}
      {tab === 'mensagens' && <Empty title="Módulo em desenvolvimento">Mensagens ao cliente chegam com o portal (fase 5).</Empty>}
      {tab === 'financeiro' && <LinkedFinance ctx={{ contactId: c.id }} />}
      {tab === 'historico' && <Card><History rows={history} /></Card>}
    </>
  );
}
