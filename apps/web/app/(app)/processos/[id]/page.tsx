'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AccessEditor } from '@/components/access-editor';
import { ContactPicker } from '@/components/contact-picker';
import { LinkedDocuments, LinkedFinance, LinkedWork } from '@/components/linked';
import { useMembers } from '@/components/members';
import { blankProcess, ProcessFields, toProcessBody } from '@/components/process-fields';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, fieldErrors, History, Input, KV, Loading, Modal, PageHeader, Select, Table, Tabs, Textarea, useApi, useToast } from '@/components/ui';
import { api, brl, fmtDate, fmtDoc, label, MONITOR_TONE, procNumber } from '@/lib/api';

const OUTCOMES = ['procedente', 'parcialmente_procedente', 'improcedente', 'acordo', 'extinto_sem_merito', 'desistencia', 'outro'];
const today = () => new Date().toISOString().slice(0, 10);

// Ficha completa do processo (07.05)
export default function ProcessDetail() {
  const { id } = useParams<{ id: string }>();
  const { me, can } = useSession();
  const toast = useToast();
  const { name } = useMembers();
  const r = useApi(`/processes/${id}`);
  const teams = useApi('/teams');
  const [tab, setTab] = useState('resumo');
  const [edit, setEdit] = useState<any>(null);
  const [mov, setMov] = useState<any>(null);
  const [party, setParty] = useState<any>(null);
  const [link, setLink] = useState<any>(null);
  const [linkSearch, setLinkSearch] = useState('');
  const linkResults = useApi(link && linkSearch.length >= 3 ? `/processes?q=${encodeURIComponent(linkSearch)}&pageSize=10` : null, [linkSearch]);
  const [close, setClose] = useState<any>(null);
  const [reopen, setReopen] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [syncing, setSyncing] = useState(false);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const { process: p, case: theCase, parties, movements, links, grants, runs, history, indicators } = r.data;
  const editable = can('processos', 'edit') && p.status === 'ativo';
  const isOwner = p.responsibleId === me!.user.id || me!.role === 'admin';
  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) toast(ok); r.reload(); return true; } catch (e) { setErrors(fieldErrors(e)); toast((e as Error).message, 'erro'); return false; } };

  const tabs = [
    { key: 'resumo', label: 'Resumo' }, { key: 'andamentos', label: 'Andamentos', count: movements.length }, { key: 'partes', label: 'Partes', count: parties.filter((x: any) => !x.endedAt).length },
    { key: 'vinculos', label: 'Recursos e vínculos', count: links.length }, { key: 'monitoramento', label: 'Monitoramento' }, { key: 'acesso', label: 'Acesso' },
    { key: 'prazos', label: 'Prazos e tarefas' }, { key: 'documentos', label: 'Documentos' }, { key: 'financeiro', label: 'Financeiro' }, { key: 'historico', label: 'Histórico' },
  ];
  return (
    <>
      <PageHeader back={{ href: '/processos', label: 'Processos' }} title={p.cnjFormatted ?? p.nonCnjNumber}
        subtitle={<span className="flex flex-wrap items-center gap-2">
          <Badge tone={p.status === 'ativo' ? 'blue' : 'neutral'}>{label(p.status)}</Badge>
          {p.secret && <Badge tone="critico">Segredo de justiça</Badge>}
          {p.priority !== 'normal' && <Badge tone={p.priority === 'urgente' ? 'urgente' : 'neutral'}>Prioridade {label(p.priority)}</Badge>}
          <Badge tone={MONITOR_TONE[p.monitoring] ?? 'neutral'}>Monitoramento: {label(p.monitoring)}</Badge>
          {!p.cnj && <Badge>Número fora do padrão CNJ</Badge>}
          {theCase && <span>Caso <Link className="text-action hover:underline" href={`/casos/${theCase.id}`}>#{theCase.number} {theCase.title}</Link></span>}
        </span>}
        actions={<>
          {editable && <Button variant="secondary" onClick={() => setEdit({ ...blankProcess(p.responsibleId), ...Object.fromEntries(['court', 'organ', 'className', 'subject', 'phase', 'area'].map((k) => [k, p[k] ?? ''])), claimValue: p.claimValueCents ? (Number(p.claimValueCents) / 100).toFixed(2).replace('.', ',') : '', secret: p.secret, visibility: p.visibility, teamId: p.teamId ?? '', priority: p.priority, tags: (p.tags ?? []).join(', ') })}>Editar</Button>}
          {can('processos', 'approve') && (p.status === 'ativo'
            ? <Button variant="secondary" onClick={() => setClose({ outcome: 'procedente', success: 'exito', decidedAt: today(), finalJudgmentAt: '', amount: '', reason: '', notes: '', stopMonitoring: true })}>Encerrar</Button>
            : <Button variant="secondary" onClick={() => setReopen('')}>Reabrir</Button>)}
        </>} />
      {p.monitoring === 'falha' && (
        <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <strong>Falha no monitoramento.</strong> {p.monitoringReason?.replace(/\.?$/, '.')} Última captura válida: {p.lastSyncOkAt ? fmtDate(p.lastSyncOkAt, true) : 'nunca'}. Confira diretamente no tribunal.
        </div>
      )}
      {p.status !== 'ativo' && <div className="mb-4 rounded-lg border border-slate-300 bg-slate-50 p-3 text-sm">Encerrado internamente em {fmtDate(p.closedAt)}. Isso não equivale ao arquivamento judicial.</div>}
      <Tabs tabs={tabs} value={tab} onChange={setTab} />

      {tab === 'resumo' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Dados processuais" className="lg:col-span-2"><KV items={[
            ['Tribunal', p.court], ['Órgão julgador', p.organ], ['Classe', p.className], ['Assunto', p.subject], ['Fase', p.phase], ['Área', p.area],
            ['Valor da causa', p.claimValueCents != null ? brl(Number(p.claimValueCents)) : null], ['Responsável', name(p.responsibleId)], ['Acesso', label(p.visibility)],
            ['Origem do cadastro', p.source === 'datajud' ? 'Importado do DataJud' : 'Manual'], ['Etiquetas', p.tags?.join(', ') || null], ['Cadastrado em', fmtDate(p.createdAt, true)],
          ]} /></Card>
          <Card title="Indicadores"><KV items={[
            ['Movimentações', String(indicators.movimentos)], ['Último movimento', indicators.ultimoMovimento ? fmtDate(indicators.ultimoMovimento) : null],
            ['Dias sem movimento', indicators.diasSemMovimento != null ? String(indicators.diasSemMovimento) : null], ['Última sincronização válida', p.lastSyncOkAt ? fmtDate(p.lastSyncOkAt, true) : 'Nunca'],
          ]} />
            {p.outcome && <><h3 className="mt-4 text-sm font-semibold">Resultado</h3><KV items={[['Desfecho', label(p.outcome.outcome)], ['Êxito', label(p.outcome.success)], ['Decisão', fmtDate(p.outcome.decidedAt)], ['Trânsito em julgado', p.outcome.finalJudgmentAt ? fmtDate(p.outcome.finalJudgmentAt) : null], ['Valor', p.outcome.amountCents != null ? brl(p.outcome.amountCents) : null], ['Motivo', p.outcome.reason]]} /></>}
          </Card>
        </div>
      )}

      {tab === 'andamentos' && (
        <Card title="Linha do tempo" actions={editable && <Button size="sm" onClick={() => setMov({ occurredAt: today(), description: '' })}>Registrar andamento manual</Button>}>
          {!movements.length ? <p className="text-sm text-slate-500">Nenhuma movimentação registrada.</p> : (
            <ol className="space-y-3">{movements.map((m: any) => (
              <li key={m.id} className="border-l-2 border-slate-200 pl-3 text-sm">
                <p className="text-xs text-slate-500">{fmtDate(m.occurredAt, true)} · <Badge tone={m.source === 'datajud' ? 'blue' : 'neutral'}>{m.source === 'datajud' ? 'DataJud' : 'Manual'}</Badge>{m.code != null && <span> · código {m.code}</span>}</p>
                <p className="whitespace-pre-wrap">{m.description}</p>
              </li>
            ))}</ol>
          )}
          <p className="mt-4 text-xs text-slate-500">Movimentações informam o andamento; prazos só passam a valer quando cadastrados e validados por um responsável (fase 3).</p>
        </Card>
      )}

      {tab === 'partes' && (
        <Card actions={editable && <Button size="sm" onClick={() => setParty({ contactId: '', role: 'parte_contraria', pole: '' })}>Adicionar parte</Button>}>
          <p className="mb-3 text-xs text-slate-500">A API pública do DataJud não informa partes: elas são cadastradas manualmente. Partes encerradas permanecem no histórico.</p>
          {!parties.length ? <p className="text-sm text-slate-500">Nenhuma parte cadastrada.</p> : (
            <Table head={['Pessoa', 'Documento', 'Papel', 'Polo', 'Período', '']}>{parties.map((x: any) => (
              <tr key={x.id} className={x.endedAt ? 'opacity-60' : ''}>
                <td><Link className="text-action hover:underline" href={`/contatos/${x.contactId}`}>{x.contact?.name}</Link>{x.isClient && <span className="ml-1"><Badge tone="blue">Cliente</Badge></span>}</td>
                <td>{x.contact?.document ? fmtDoc(x.contact.document) : '—'}</td><td>{label(x.role)}</td><td>{x.pole ?? '—'}</td>
                <td>{fmtDate(x.startedAt)}{x.endedAt ? ` a ${fmtDate(x.endedAt)}` : ''}</td>
                <td>{editable && !x.endedAt && <Button size="sm" variant="ghost" onClick={() => confirm('Encerrar a participação desta parte? O registro continua no histórico.') && run(() => api(`/processes/${id}/parties/${x.id}/end`, { body: {} }), 'Participação encerrada')}>Encerrar</Button>}</td>
              </tr>
            ))}</Table>
          )}
        </Card>
      )}

      {tab === 'vinculos' && (
        <Card actions={editable && <Button size="sm" onClick={() => { setLink({ toId: '', kind: 'recurso' }); setLinkSearch(''); }}>Vincular processo</Button>}>
          {!links.length ? <p className="text-sm text-slate-500">Sem recursos, incidentes ou apensos vinculados.</p> : (
            <Table head={['Processo', 'Tipo', 'Relação', '']}>{links.map((l: any) => (
              <tr key={l.id}>
                <td>{l.process ? <Link className="text-action hover:underline" href={`/processos/${l.process.id}`}>{procNumber(l.process)}</Link> : <span className="text-slate-500">Processo restrito</span>}</td>
                <td>{label(l.kind)}</td><td>{l.direction === 'dependente' ? 'Vinculado a este' : 'Este é vinculado a ele'}</td>
                <td>{editable && <Button size="sm" variant="ghost" onClick={() => run(() => api(`/processes/${id}/links/${l.id}`, { method: 'DELETE' }), 'Vínculo removido')}>Remover</Button>}</td>
              </tr>
            ))}</Table>
          )}
        </Card>
      )}

      {tab === 'monitoramento' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Monitoramento DataJud">
            <KV items={[['Status', <Badge key="s" tone={MONITOR_TONE[p.monitoring] ?? 'neutral'}>{label(p.monitoring)}</Badge>], ['Detalhe', p.monitoringReason], ['Última tentativa', p.lastSyncAt ? fmtDate(p.lastSyncAt, true) : null], ['Última captura válida', p.lastSyncOkAt ? fmtDate(p.lastSyncOkAt, true) : 'Nunca']]} />
            {!p.cnj ? <p className="mt-3 text-sm text-slate-600">Monitoramento indisponível: o processo não tem número CNJ.</p> : editable && (
              <div className="mt-4 flex flex-wrap gap-2">
                {['ativo', 'pendente', 'falha'].includes(p.monitoring)
                  ? <Button variant="secondary" onClick={() => run(() => api(`/processes/${id}/monitoring`, { body: { on: false } }), 'Monitoramento suspenso')}>Suspender monitoramento</Button>
                  : <Button variant="secondary" onClick={async () => {
                      try { const x = await api(`/processes/${id}/monitoring`, { body: { on: true } }); r.reload(); if (x.monitoring === 'falha') toast(`Monitoramento não ativado: ${x.monitoringReason}`, 'erro'); else toast('Monitoramento ativado; aguardando a primeira consulta'); }
                      catch (e) { toast((e as Error).message, 'erro'); }
                    }}>Ativar monitoramento</Button>}
                <Button loading={syncing} onClick={async () => {
                  setSyncing(true);
                  try { const x = await api(`/processes/${id}/sync`, { body: {} }); toast(x.status === 'ok' ? `Sincronizado: ${x.imported} nova(s) movimentação(ões)` : x.status === 'enfileirado' ? 'Sincronização enfileirada' : `Falha: ${x.error ?? x.status}`, x.status === 'erro' ? 'erro' : 'ok'); r.reload(); }
                  catch (e) { toast((e as Error).message, 'erro'); } finally { setSyncing(false); }
                }}>Sincronizar agora</Button>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-500">Fonte: API Pública do DataJud (CNJ). Não cobre publicações nem processos em segredo de justiça. Em caso de falha, o sistema não presume ausência de movimentação.</p>
          </Card>
          <Card title="Execuções recentes">{!runs.length ? <p className="text-sm text-slate-500">Nenhuma execução.</p> : (
            <Table head={['Início', 'Status', 'Novas', 'Erro']}>{runs.map((x: any) => <tr key={x.id}><td>{fmtDate(x.startedAt, true)}</td><td><Badge tone={x.status === 'ok' ? 'green' : x.status === 'erro' ? 'critico' : 'neutral'}>{label(x.status)}</Badge></td><td>{x.imported ?? '—'}</td><td className="max-w-xs text-xs">{x.error ?? ''}</td></tr>)}</Table>
          )}</Card>
        </div>
      )}

      {tab === 'acesso' && <Card title="Pessoas com acesso explícito">
        <p className="mb-3 text-sm text-slate-600">{p.secret ? 'Segredo de justiça: além do responsável e administradores, somente as pessoas abaixo veem este processo — inclusive em buscas, exportações e relatórios.' : `Acesso atual: ${label(p.visibility)}. Concessões valem para processos privados, de equipe ou em segredo.`}</p>
        <AccessEditor path={`/processes/${id}/access`} grants={grants} onSaved={r.reload} canEdit={isOwner} />
      </Card>}
      {tab === 'prazos' && <LinkedWork ctx={{ processId: p.id }} />}
      {tab === 'documentos' && <LinkedDocuments ctx={{ processId: p.id }} />}
      {tab === 'financeiro' && <LinkedFinance ctx={{ processId: p.id }} />}
      {tab === 'historico' && <Card><History rows={history} /></Card>}

      <Modal open={!!edit} onClose={() => setEdit(null)} title="Editar processo" wide footer={<Button onClick={async () => {
        setErrors({});
        const { cnj: _c, nonCnjNumber: _n, ...body } = toProcessBody(edit);
        const changes: any = { ...body };
        if (!isOwner) { delete changes.secret; delete changes.visibility; }
        if (await run(() => api(`/processes/${id}`, { method: 'PATCH', body: changes }), 'Processo atualizado')) setEdit(null);
      }}>Salvar</Button>}>
        {edit && <><ProcessFields f={edit} setF={setEdit} errors={errors} teams={teams.data ?? []} hideNumber />{!isOwner && <p className="mt-3 text-xs text-slate-500">Somente o responsável ou um administrador altera sigilo e acesso.</p>}</>}
      </Modal>
      <Modal open={!!mov} onClose={() => setMov(null)} title="Andamento manual" footer={<Button onClick={async () => { if (await run(() => api(`/processes/${id}/movements`, { body: mov }), 'Andamento registrado')) setMov(null); }}>Registrar</Button>}>
        {mov && <div className="space-y-4"><Input label="Data" type="date" required value={mov.occurredAt} onChange={(e) => setMov({ ...mov, occurredAt: e.target.value })} /><Textarea label="Descrição" required rows={5} value={mov.description} error={errors.description} onChange={(e) => setMov({ ...mov, description: e.target.value })} /></div>}
      </Modal>
      <Modal open={!!party} onClose={() => setParty(null)} title="Adicionar parte" footer={<Button disabled={!party?.contactId} onClick={async () => { if (await run(() => api(`/processes/${id}/parties`, { body: { ...party, pole: party.pole || null } }), 'Parte adicionada')) setParty(null); }}>Adicionar</Button>}>
        {party && <div className="space-y-4">
          <ContactPicker label="Pessoa" value={party.contactId} onChange={(cid) => setParty({ ...party, contactId: cid })} />
          <Select label="Papel" value={party.role} onChange={(e) => setParty({ ...party, role: e.target.value })} options={['cliente', 'parte_contraria', 'testemunha', 'perito', 'representante', 'correspondente', 'advogado', 'terceiro'].map((v) => ({ value: v, label: label(v) }))} />
          <Select label="Polo" value={party.pole} placeholder="Não informado" onChange={(e) => setParty({ ...party, pole: e.target.value })} options={[{ value: 'ativo', label: 'Ativo' }, { value: 'passivo', label: 'Passivo' }, { value: 'terceiro', label: 'Terceiro' }]} />
          <p className="text-xs text-slate-500">O sistema bloqueia a mesma pessoa como cliente e parte contrária neste processo (conflito de interesses).</p>
        </div>}
      </Modal>
      <Modal open={!!link} onClose={() => setLink(null)} title="Vincular processo" footer={<Button disabled={!link?.toId} onClick={async () => { if (await run(() => api(`/processes/${id}/links`, { body: link }), 'Processo vinculado')) setLink(null); }}>Vincular</Button>}>
        {link && <div className="space-y-4">
          <Select label="Tipo" value={link.kind} onChange={(e) => setLink({ ...link, kind: e.target.value })} options={['recurso', 'incidente', 'apenso', 'dependente', 'conexo'].map((v) => ({ value: v, label: label(v) }))} />
          <Input label="Buscar processo" hint="Digite ao menos 3 caracteres do número ou classe" value={linkSearch} onChange={(e) => setLinkSearch(e.target.value)} />
          <ul className="max-h-60 space-y-1 overflow-auto" role="listbox" aria-label="Resultados">{(linkResults.data?.rows ?? []).filter((x: any) => x.id !== id).map((x: any) => (
            <li key={x.id}><button role="option" aria-selected={link.toId === x.id} onClick={() => setLink({ ...link, toId: x.id })} className={`w-full rounded px-2 py-1 text-left text-sm ${link.toId === x.id ? 'bg-blue-50 font-medium' : 'hover:bg-slate-50'}`}>{x.cnjFormatted ?? x.nonCnjNumber} · {x.className ?? ''}</button></li>
          ))}</ul>
        </div>}
      </Modal>
      <Modal open={!!close} onClose={() => setClose(null)} title="Encerrar processo" footer={<Button onClick={async () => {
        const body = { ...close, finalJudgmentAt: close.finalJudgmentAt || null, amountCents: close.amount ? Math.round(Number(close.amount.replace(/\./g, '').replace(',', '.')) * 100) : null, notes: close.notes || undefined };
        delete body.amount;
        try { const x = await api(`/processes/${id}/close`, { body }); setClose(null); r.reload(); toast(x.note); } catch (e) { setErrors(fieldErrors(e)); toast((e as Error).message, 'erro'); }
      }}>Encerrar</Button>}>
        {close && <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Desfecho" value={close.outcome} onChange={(e) => setClose({ ...close, outcome: e.target.value })} options={OUTCOMES.map((v) => ({ value: v, label: label(v) }))} />
          <Select label="Êxito" value={close.success} onChange={(e) => setClose({ ...close, success: e.target.value })} options={['exito', 'parcial', 'sem_exito', 'nao_aplicavel'].map((v) => ({ value: v, label: label(v) }))} />
          <Input label="Data da decisão" type="date" required value={close.decidedAt} onChange={(e) => setClose({ ...close, decidedAt: e.target.value })} />
          <Input label="Trânsito em julgado" type="date" value={close.finalJudgmentAt} onChange={(e) => setClose({ ...close, finalJudgmentAt: e.target.value })} />
          <Input label="Valor obtido (R$)" inputMode="decimal" value={close.amount} onChange={(e) => setClose({ ...close, amount: e.target.value })} />
          <div className="sm:col-span-2"><Textarea label="Motivo do encerramento" required value={close.reason} error={errors.reason} onChange={(e) => setClose({ ...close, reason: e.target.value })} /></div>
          <div className="sm:col-span-2"><Textarea label="Observações" value={close.notes} onChange={(e) => setClose({ ...close, notes: e.target.value })} /></div>
          <div className="sm:col-span-2"><Checkbox label="Suspender o monitoramento" checked={close.stopMonitoring} onChange={(e) => setClose({ ...close, stopMonitoring: e.target.checked })} /></div>
          <p className="text-xs text-slate-500 sm:col-span-2">O encerramento interno não equivale ao arquivamento judicial e não apaga histórico, documentos ou pendências financeiras.</p>
        </div>}
      </Modal>
      <Modal open={reopen !== null} onClose={() => setReopen(null)} title="Reabrir processo" footer={<Button onClick={async () => { if (await run(() => api(`/processes/${id}/reopen`, { body: { reason: reopen } }), 'Processo reaberto')) setReopen(null); }}>Reabrir</Button>}>
        <Textarea label="Motivo da reabertura" required value={reopen ?? ''} onChange={(e) => setReopen(e.target.value)} />
      </Modal>
    </>
  );
}
