'use client';

import { useState } from 'react';
import { ContactPicker } from '@/components/contact-picker';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Select, Table, Tabs, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtDate, label } from '@/lib/api';

const KINDS: Record<string, string> = { acesso: 'Acesso', correcao: 'Correção', exclusao: 'Exclusão/anonimização', portabilidade: 'Portabilidade', oposicao: 'Oposição', informacao: 'Informação' };
const REC: Record<string, string> = { finalidade: 'Finalidades e bases legais', suboperador: 'Suboperadores', retencao: 'Retenção', incidente: 'Incidentes' };
const FIELD: Record<string, string> = { pais: 'País', dados: 'Dados', finalidade: 'Finalidade', observacao: 'Observação', usadoQuando: 'Usado quando', descricao: 'Descrição', baseLegal: 'Base legal', prazo: 'Prazo' };
const ST_TONE: Record<string, 'atencao' | 'blue' | 'green' | 'neutral'> = { recebida: 'atencao', em_analise: 'blue', concluida: 'green', recusada: 'neutral' };

function Panel() {
  const { can } = useSession();
  const toast = useToast();
  const r = useApi('/lgpd/panel');
  const [ed, setEd] = useState<any>(null);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const p = r.data;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-4">
        {[['Pedidos em aberto', p.requests.open], ['Pedidos atrasados (15 dias)', p.requests.overdue], ['Contatos sem base legal registrada', p.contacts.withoutLegalBasis], ['Anonimizados', p.contacts.anonymized]].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-2xl font-semibold">{v}</p><p className="text-xs text-slate-600">{k}</p></div>
        ))}
      </div>
      <Card title="Princípios"><ul className="list-disc pl-5 text-sm text-slate-700">{p.principles.map((x: string) => <li key={x}>{x}</li>)}</ul></Card>
      {Object.entries(REC).map(([kind, title]) => (
        <Card key={kind} title={title} actions={can('lgpd', 'edit') && <Button size="sm" variant="secondary" onClick={() => setEd({ kind, title: '', data: [{ k: 'descricao', v: '' }], active: true })}>Adicionar</Button>}>
          {!p.records.filter((x: any) => x.kind === kind).length ? <p className="text-sm text-slate-500">Nenhum registro.</p> : (
            <ul className="divide-y divide-slate-100">{p.records.filter((x: any) => x.kind === kind).map((x: any) => (
              <li key={x.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                <div><p className="font-medium">{x.title}{!x.active && <> <Badge>Inativo</Badge></>}</p><dl className="text-xs text-slate-600">{Object.entries(x.data).map(([k, v]) => <div key={k}><dt className="inline font-medium">{FIELD[k] ?? label(k)}: </dt><dd className="inline">{String(v)}</dd></div>)}</dl></div>
                {can('lgpd', 'edit') && <Button size="sm" variant="ghost" onClick={() => setEd({ id: x.id, kind: x.kind, title: x.title, active: x.active, data: Object.entries(x.data).map(([k, v]) => ({ k, v: String(v) })) })}>Editar</Button>}
              </li>
            ))}</ul>
          )}
        </Card>
      ))}
      <Card title="Registro de exportações e relatórios gerados">
        {!p.exports.length ? <p className="text-sm text-slate-500">Nenhuma exportação.</p> : <Table head={['Quando', 'Tipo', 'Formato', 'Downloads']}>{p.exports.map((x: any) => <tr key={x.id}><td>{fmtDate(x.createdAt, true)}</td><td>{label(x.kind)}{x.report ? ` · ${label(x.report)}` : ''}</td><td>{x.format}</td><td>{x.downloads}</td></tr>)}</Table>}
      </Card>
      <Modal wide open={!!ed} onClose={() => setEd(null)} title={ed?.id ? 'Editar registro' : `Novo registro: ${REC[ed?.kind] ?? ''}`} footer={<Button onClick={async () => {
        const body = { kind: ed.kind, title: ed.title, active: ed.active, data: Object.fromEntries(ed.data.filter((d: any) => d.k.trim()).map((d: any) => [d.k.trim(), d.v])) };
        try { await api(ed.id ? `/lgpd/records/${ed.id}` : '/lgpd/records', { method: ed.id ? 'PUT' : 'POST', body }); toast('Registro salvo'); setEd(null); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
      }}>Salvar</Button>}>
        {ed && <div className="space-y-3">
          <Input label="Título" required value={ed.title} onChange={(e) => setEd({ ...ed, title: e.target.value })} />
          {ed.data.map((d: any, i: number) => (
            <div key={i} className="grid gap-2 sm:grid-cols-3">
              <Input label="Campo" value={d.k} onChange={(e) => setEd({ ...ed, data: ed.data.map((x: any, j: number) => (j === i ? { ...x, k: e.target.value } : x)) })} />
              <div className="sm:col-span-2"><Input label="Valor" value={d.v} onChange={(e) => setEd({ ...ed, data: ed.data.map((x: any, j: number) => (j === i ? { ...x, v: e.target.value } : x)) })} /></div>
            </div>
          ))}
          <Button size="sm" variant="ghost" onClick={() => setEd({ ...ed, data: [...ed.data, { k: '', v: '' }] })}>Adicionar campo</Button>
          <Checkbox label="Ativo" checked={ed.active} onChange={(e) => setEd({ ...ed, active: e.target.checked })} />
        </div>}
      </Modal>
    </div>
  );
}

function Requests() {
  const { can } = useSession();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const r = useApi(`/lgpd/requests${status ? `?status=${status}` : ''}`);
  const [nw, setNw] = useState<any>(null);
  const [sel, setSel] = useState<any>(null);
  const [assess, setAssess] = useState({ assessment: '', retention: '' });
  const [resp, setResp] = useState({ status: 'concluida', response: '', notify: true });
  const [retention, setRetention] = useState<string[] | null>(null);
  const run = async (fn: () => Promise<any>, ok: string) => { try { const x = await fn(); toast(ok); r.reload(); return x; } catch (e: any) { if (e.body?.retention) setRetention(e.body.retention); toast(e.message, 'erro'); return null; } };
  const refresh = (x: any) => { if (x) setSel({ ...sel, ...(x.r ?? x) }); };
  return (
    <Card title="Pedidos de titulares" actions={<div className="flex items-end gap-2">
      <Select label="Situação" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: '', label: 'Todas' }, ...Object.keys(ST_TONE).map((v) => ({ value: v, label: label(v) }))]} />
      {can('lgpd', 'create') && <Button size="sm" onClick={() => setNw({ contactId: '', requesterName: '', requesterEmail: '', kind: 'acesso', description: '' })}>Registrar pedido</Button>}
    </div>}>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : !r.data.length ? <Empty title="Nenhum pedido" /> : (
        <Table head={['Nº', 'Titular', 'Tipo', 'Recebido', 'Prazo', 'Situação', '']}>{r.data.map((x: any) => (
          <tr key={x.id}><td>{x.number}</td><td>{x.requesterName}</td><td>{KINDS[x.kind]}</td><td>{fmtDate(x.createdAt)}</td><td>{fmtDate(x.dueDate)}</td><td><Badge tone={ST_TONE[x.status]}>{label(x.status)}</Badge></td>
            <td><Button size="sm" variant="ghost" onClick={() => { setSel(x); setRetention(null); setAssess({ assessment: x.assessment ?? '', retention: (x.retention ?? []).join('\n') }); setResp({ status: 'concluida', response: x.response ?? '', notify: !!x.requesterEmail }); }}>Abrir</Button></td></tr>
        ))}</Table>
      )}
      <p className="mt-3 text-xs text-slate-500">Prazo de resposta: 15 dias (LGPD, art. 19, II). O sigilo profissional prevalece sobre pedidos que exponham estratégia do cliente ou dados de terceiros.</p>

      <Modal open={!!nw} onClose={() => setNw(null)} title="Registrar pedido de titular" footer={<Button onClick={async () => {
        const x = await run(() => api('/lgpd/requests', { body: { ...nw, contactId: nw.contactId || null, requesterEmail: nw.requesterEmail || null, description: nw.description || null } }), 'Pedido registrado');
        if (x) setNw(null);
      }}>Registrar</Button>}>
        {nw && <div className="space-y-3">
          <ContactPicker label="Contato no sistema (se houver)" value={nw.contactId} onChange={(id, name) => setNw({ ...nw, contactId: id, requesterName: nw.requesterName || name || '' })} />
          <Input label="Nome do titular" required value={nw.requesterName} onChange={(e) => setNw({ ...nw, requesterName: e.target.value })} />
          <Input label="E-mail para resposta" type="email" value={nw.requesterEmail} onChange={(e) => setNw({ ...nw, requesterEmail: e.target.value })} />
          <Select label="Tipo" value={nw.kind} onChange={(e) => setNw({ ...nw, kind: e.target.value })} options={Object.entries(KINDS).map(([value, l]) => ({ value, label: l }))} />
          <Textarea label="Descrição" value={nw.description} onChange={(e) => setNw({ ...nw, description: e.target.value })} />
        </div>}
      </Modal>

      <Modal wide open={!!sel} onClose={() => setSel(null)} title={sel ? `Pedido nº ${sel.number} · ${KINDS[sel.kind]}` : ''}>
        {sel && <div className="space-y-5 text-sm">
          <p>{sel.requesterName}{sel.requesterEmail ? ` · ${sel.requesterEmail}` : ''} · prazo {fmtDate(sel.dueDate)} · <Badge tone={ST_TONE[sel.status]}>{label(sel.status)}</Badge></p>
          {sel.description && <p className="whitespace-pre-line text-slate-700">{sel.description}</p>}
          <section className="space-y-2">
            <h3 className="font-semibold">1. Avaliação da base jurídica</h3>
            <Textarea label="Avaliação" disabled={!can('lgpd', 'edit') || ['concluida', 'recusada'].includes(sel.status)} value={assess.assessment} onChange={(e) => setAssess({ ...assess, assessment: e.target.value })} />
            <Textarea label="Deveres de guarda adicionais (um por linha)" hint="Vínculos com casos, processos, contratos e financeiro são detectados automaticamente." value={assess.retention} onChange={(e) => setAssess({ ...assess, retention: e.target.value })} />
            {can('lgpd', 'edit') && !['concluida', 'recusada'].includes(sel.status) && <Button size="sm" onClick={async () => refresh(await run(() => api(`/lgpd/requests/${sel.id}/assess`, { body: { assessment: assess.assessment, retention: assess.retention.split('\n').map((s) => s.trim()).filter(Boolean) } }), 'Avaliação registrada'))}>Registrar avaliação</Button>}
            {sel.retention?.length > 0 && <ul className="list-disc pl-5 text-xs text-amber-800">{sel.retention.map((x: string) => <li key={x}>{x}</li>)}</ul>}
          </section>
          {sel.status === 'em_analise' && sel.contactId && can('lgpd', 'approve') && (
            <section className="space-y-2">
              <h3 className="font-semibold">2. Executar</h3>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={async () => { const x = await run(() => api(`/lgpd/requests/${sel.id}/execute`, { body: { action: 'exportar' } }), 'Arquivo do titular gerado'); if (x?.exportId) location.href = `/api/lgpd/exports/${x.exportId}/download`; }}>Exportar dados do titular</Button>
                <Button size="sm" variant="secondary" onClick={async () => refresh(await run(() => api(`/lgpd/requests/${sel.id}/execute`, { body: { action: 'oposicao' } }), 'Oposição registrada: comunicações suspensas'))}>Registrar oposição</Button>
                <Button size="sm" variant="secondary" onClick={async () => { if (confirm('Anonimizar o contato? Não há como desfazer.')) refresh(await run(() => api(`/lgpd/requests/${sel.id}/execute`, { body: { action: 'anonimizar' } }), 'Contato anonimizado')); }}>Anonimizar</Button>
              </div>
              {retention && <div className="rounded border border-amber-200 bg-amber-50 p-3 text-xs">
                <p className="font-medium">Há dever de guarda; a exclusão total não é possível:</p>
                <ul className="list-disc pl-5">{retention.map((x) => <li key={x}>{x}</li>)}</ul>
                <Button size="sm" className="mt-2" onClick={async () => { if (confirm('Anonimizar só os dados de contato, mantendo a identificação ligada aos processos?')) { refresh(await run(() => api(`/lgpd/requests/${sel.id}/execute`, { body: { action: 'anonimizar', partial: true } }), 'Anonimização parcial feita')); setRetention(null); } }}>Anonimização parcial</Button>
              </div>}
            </section>
          )}
          {!['concluida', 'recusada'].includes(sel.status) && can('lgpd', 'approve') && (
            <section className="space-y-2">
              <h3 className="font-semibold">3. Responder ao titular</h3>
              <Select label="Resultado" value={resp.status} onChange={(e) => setResp({ ...resp, status: e.target.value })} options={[{ value: 'concluida', label: 'Atendido' }, { value: 'recusada', label: 'Recusado (com fundamento)' }]} />
              <Textarea label="Resposta" rows={5} value={resp.response} onChange={(e) => setResp({ ...resp, response: e.target.value })} />
              {sel.requesterEmail && <Checkbox label="Enviar por e-mail ao titular" checked={resp.notify} onChange={(e) => setResp({ ...resp, notify: e.target.checked })} />}
              <Button size="sm" onClick={async () => { const x = await run(() => api(`/lgpd/requests/${sel.id}/respond`, { body: resp }), 'Pedido encerrado'); if (x) setSel(null); }}>Encerrar pedido</Button>
            </section>
          )}
          {sel.response && ['concluida', 'recusada'].includes(sel.status) && <p className="whitespace-pre-line rounded bg-slate-50 p-3">{sel.response}</p>}
        </div>}
      </Modal>
    </Card>
  );
}

function Portability() {
  const toast = useToast();
  const r = useApi('/lgpd/exports');
  const [files, setFiles] = useState(true);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  return (
    <Card title="Portabilidade dos dados do escritório">
      <p className="mb-3 text-sm text-slate-700">Gera um arquivo ZIP com todos os dados do escritório em JSON e CSV, com um LEIAME que descreve as relações entre as tabelas. Não inclui senhas, sessões, credenciais de integrações nem trilha de auditoria.</p>
      <Checkbox label="Incluir os arquivos dos documentos" checked={files} onChange={(e) => setFiles(e.target.checked)} />
      <div className="mt-3"><Button onClick={async () => { try { await api('/lgpd/portability', { body: { includeFiles: files } }); toast('Gerando; atualize em instantes'); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } }}>Gerar exportação completa</Button></div>
      <div className="mt-5">{!r.data.length ? <p className="text-sm text-slate-500">Nenhuma exportação.</p> : (
        <Table head={['Quando', 'Tipo', 'Tamanho', 'Situação', 'Expira', '']}>{r.data.map((x: any) => (
          <tr key={x.id}><td>{fmtDate(x.createdAt, true)}</td><td>{label(x.kind)}</td><td>{x.size ? `${(x.size / 1048576).toFixed(1)} MB` : '—'}</td><td>{label(x.status)}</td><td>{fmtDate(x.expiresAt, true)}</td>
            <td>{x.status === 'pronto' && new Date(x.expiresAt) > new Date() && <a className="text-action hover:underline" href={`/api/lgpd/exports/${x.id}/download`}>Baixar</a>}</td></tr>
        ))}</Table>
      )}</div>
      <Button className="mt-3" size="sm" variant="ghost" onClick={r.reload}>Atualizar</Button>
    </Card>
  );
}

// 19.05/19.06/20.07 Privacidade: registros, pedidos de titulares e portabilidade.
export default function LgpdPage() {
  const { can } = useSession();
  const [tab, setTab] = useState('painel');
  return (
    <>
      <PageHeader title="Privacidade e LGPD" />
      <Tabs tabs={[{ key: 'painel', label: 'Painel e registros' }, { key: 'pedidos', label: 'Pedidos de titulares' }, ...(can('lgpd', 'export') ? [{ key: 'portabilidade', label: 'Portabilidade' }] : [])]} value={tab} onChange={setTab} />
      {tab === 'painel' && <Panel />}
      {tab === 'pedidos' && <Requests />}
      {tab === 'portabilidade' && <Portability />}
    </>
  );
}
