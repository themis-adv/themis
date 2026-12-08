'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useMembers } from '@/components/members';
import { ProcessSearch } from '@/components/process-search';
import { useSession } from '@/components/session';
import { Badge, Button, ButtonLink, Card, ErrorBox, KV, Loading, Modal, PageHeader, Select, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtCnj, fmtDate, fmtIso, label, procNumber } from '@/lib/api';

export default function PublicationDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const toast = useToast();
  const { options, name } = useMembers();
  const r = useApi(`/publications/${id}`);
  const ai = useApi('/ai/status');
  const [notes, setNotes] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState<null | string>(null);
  const [relOpen, setRelOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const edit = can('publicacoes', 'edit');
  const p = r.data;

  useEffect(() => {
    if (p && !p.readAt) api(`/publications/${id}/read`, { body: { read: true } }).catch(() => {});
  }, [p, id]);

  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try { await fn(); toast(ok); await r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(''); }
  };
  const pre = p.prefill;
  const q = (o: Record<string, unknown>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])).toString();
  const act = p.activities;
  const nActs = act.deadlines.length + act.tasks.length + act.events.length;

  return (
    <>
      <PageHeader back={{ href: '/publicacoes', label: 'Publicações' }}
        title={<>{p.kind ?? 'Publicação'} <span className="text-base font-normal text-slate-500">· {fmtIso(p.availableAt)}</span></>}
        subtitle={<span className="flex flex-wrap items-center gap-2"><Badge>{label(p.source)}</Badge><Badge tone={p.status === 'tratada' ? 'green' : 'blue'}>{label(p.status)}</Badge>
          {p.risk === 'alto' && <Badge tone="critico">Risco alto</Badge>}{p.relation !== 'nova' && <Badge tone="atencao">{label(p.relation)}</Badge>}</span>}
        actions={edit && <>
          {p.status !== 'tratada' && <Button onClick={() => setStatusOpen('tratada')}>Concluir tratamento</Button>}
          {p.status === 'tratada' && <Button variant="secondary" onClick={() => setStatusOpen('em_tratamento')}>Reabrir</Button>}
          <Button variant="secondary" onClick={() => run('read', () => api(`/publications/${id}/read`, { body: { read: false } }), 'Marcada como não lida')}>Marcar não lida</Button>
        </>} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Texto original" actions={p.link && <a href={p.link} target="_blank" rel="noopener noreferrer" className="text-sm text-action hover:underline">Abrir na fonte ↗</a>}>
            <p className="mb-2 text-xs text-slate-500">Conteúdo preservado exatamente como recebido. Não é editável nem substituído por resumo.</p>
            <pre className="max-h-[32rem] overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-4 font-sans text-sm leading-relaxed text-slate-900 dark:bg-slate-800 dark:text-slate-100">{p.text}</pre>
          </Card>

          <AiPanel pub={p} status={ai.data} canEdit={edit} onChange={r.reload} />

          <Card title="Observações do escritório">
            <p className="mb-2 text-xs text-slate-500">Anotações internas, separadas do texto original.</p>
            <Textarea label="Observações" value={notes ?? p.notes ?? ''} onChange={(e) => setNotes(e.target.value)} disabled={!edit} rows={4} />
            {edit && notes !== null && notes !== (p.notes ?? '') && (
              <div className="mt-2"><Button size="sm" loading={busy === 'notes'} onClick={() => run('notes', () => api(`/publications/${id}`, { method: 'PATCH', body: { notes } }).then(() => setNotes(null)), 'Observações salvas')}>Salvar observações</Button></div>
            )}
          </Card>

          <Card title={`Providências (${nActs})`} actions={edit && <div className="flex flex-wrap gap-2">
            {can('prazos', 'create') && <ButtonLink variant="secondary" href={`/prazos/novo?${q(pre.deadline)}`}>Criar prazo</ButtonLink>}
            {can('tarefas', 'create') && <ButtonLink variant="secondary" href={`/tarefas?nova=1&${q(pre.task)}`}>Criar tarefa</ButtonLink>}
            {can('agenda', 'create') && <ButtonLink variant="secondary" href={`/agenda?novo=1&${q(pre.event)}`}>Agendar audiência</ButtonLink>}
          </div>}>
            {!nActs ? <p className="text-sm text-slate-500">Nenhuma providência criada a partir desta publicação. Ao criar um prazo, tarefa ou compromisso, a publicação passa a "em tratamento".</p> : (
              <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
                {act.deadlines.map((d: any) => <li key={d.id} className="flex justify-between py-2"><Link className="text-action hover:underline" href={`/prazos/${d.id}`}>Prazo: {d.title}</Link><span>{fmtDate(d.validatedDate ?? d.calculatedDate)} · {label(d.status)}</span></li>)}
                {act.tasks.map((t: any) => <li key={t.id} className="flex justify-between py-2"><Link className="text-action hover:underline" href={`/tarefas/${t.id}`}>Tarefa: {t.title}</Link><span>{label(t.status)}</span></li>)}
                {act.events.map((e: any) => <li key={e.id} className="flex justify-between py-2"><Link className="text-action hover:underline" href={`/agenda?evento=${e.id}`}>{label(e.type)}: {e.title}</Link><span>{fmtDate(e.startsAt, true)}</span></li>)}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Processo">
            {p.process ? (
              <p className="text-sm"><Link className="font-medium text-action hover:underline" href={`/processos/${p.process.id}`}>{procNumber(p.process)}</Link><span className="block text-xs text-slate-500">Vínculo confirmado</span></p>
            ) : p.suggestedProcess ? (
              <div className="space-y-2 text-sm">
                <p>Sugestão pelo número: <Link className="text-action hover:underline" href={`/processos/${p.suggestedProcess.id}`}>{procNumber(p.suggestedProcess)}</Link></p>
                <p className="text-xs text-slate-500">O vínculo só vale após confirmação.</p>
                {edit && <Button size="sm" loading={busy === 'link'} onClick={() => run('link', () => api(`/publications/${id}/link`, { body: { processId: p.suggestedProcess.id } }), 'Vínculo confirmado')}>Confirmar vínculo</Button>}
              </div>
            ) : (
              <p className="text-sm text-slate-600">{p.linkStatus === 'ambigua' ? 'Mais de um processo corresponde ao número informado. Escolha manualmente.' : `Número na publicação: ${p.cnj ? fmtCnj(p.cnj) : p.processNumberRaw ?? 'não identificado'}`}</p>
            )}
            {edit && <button className="mt-3 text-sm text-action hover:underline" onClick={() => setLinkOpen(true)}>{p.process ? 'Alterar ou remover vínculo' : 'Vincular a outro processo'}</button>}
          </Card>

          <Card title="Dados">
            <KV items={[
              ['Disponibilização', fmtIso(p.availableAt)], ['Publicação considerada', fmtIso(p.publishedAt)], ['Tribunal', p.court], ['Órgão', p.organ],
              ['Classe', p.className], ['OAB de origem', p.oab ? `${p.oab.number}/${p.oab.uf}${p.oab.lawyerName ? ` — ${p.oab.lawyerName}` : ''}` : '—'],
            ]} />
            {edit && (
              <div className="mt-4 grid gap-3">
                <Select label="Responsável" value={p.assigneeId ?? ''} placeholder="Sem responsável" options={options}
                  onChange={(e) => run('assignee', () => api(`/publications/${id}`, { method: 'PATCH', body: { assigneeId: e.target.value || null } }), 'Responsável atualizado')} />
                <Select label="Revisor" value={p.reviewerId ?? ''} placeholder="Sem revisor" options={options}
                  onChange={(e) => run('reviewer', () => api(`/publications/${id}`, { method: 'PATCH', body: { reviewerId: e.target.value || null } }), 'Revisor atualizado')} />
                <Select label="Risco" value={p.risk} options={['baixo', 'normal', 'alto'].map((v) => ({ value: v, label: label(v) }))}
                  onChange={(e) => run('risk', () => api(`/publications/${id}`, { method: 'PATCH', body: { risk: e.target.value } }), 'Risco atualizado')} />
              </div>
            )}
            {!edit && <p className="mt-3 text-sm">Responsável: {name(p.assigneeId)}</p>}
          </Card>

          <Card title="Relação com outras publicações" actions={edit && <button className="text-sm text-action hover:underline" onClick={() => setRelOpen(true)}>Alterar</button>}>
            <p className="text-sm">{label(p.relation)}{p.relationReason ? ` — ${p.relationReason}` : ''}</p>
            {p.related && <p className="mt-1 text-sm">Relacionada a: <Link className="text-action hover:underline" href={`/publicacoes/${p.related.id}`}>{fmtIso(String(p.related.availableAt).slice(0, 10))} · {label(p.related.source)}</Link></p>}
            {p.relatedBy.map((x: any) => <p key={x.id} className="mt-1 text-sm">{label(x.relation)}: <Link className="text-action hover:underline" href={`/publicacoes/${x.id}`}>{fmtIso(String(x.availableAt).slice(0, 10))}</Link></p>)}
            <p className="mt-2 text-xs text-slate-500">Duplicadas e republicações nunca são apagadas; os dois registros ficam preservados.</p>
          </Card>

          <Card title="Histórico">
            <ol className="space-y-2 text-sm">
              {p.history.map((h: any, i: number) => <li key={i}><span className="font-medium">{h.action.replace('publication.', '')}</span> <span className="text-xs text-slate-500">{fmtDate(h.createdAt, true)} · {name(h.actorId)}</span></li>)}
              {!p.history.length && <li className="text-slate-500">Sem registros.</li>}
            </ol>
          </Card>
        </div>
      </div>

      <LinkModal open={linkOpen} onClose={() => setLinkOpen(false)} current={p.processId} onSave={(processId, reason) => run('link', () => api(`/publications/${id}/link`, { body: { processId, reason } }).then(() => setLinkOpen(false)), processId ? 'Vínculo confirmado' : 'Vínculo removido')} />
      <StatusModal to={statusOpen} hasActs={nActs > 0} onClose={() => setStatusOpen(null)} onSave={(note) => run('status', () => api(`/publications/${id}/status`, { body: { to: statusOpen, note } }).then(() => setStatusOpen(null)), 'Status atualizado')} />
      <RelationModal open={relOpen} onClose={() => setRelOpen(false)} value={p.relation} onSave={(b) => run('rel', () => api(`/publications/${id}/relation`, { body: b }).then(() => setRelOpen(false)), 'Relação atualizada')} />
    </>
  );
}

function LinkModal({ open, onClose, current, onSave }: { open: boolean; onClose: () => void; current: string | null; onSave: (processId: string | null, reason: string | null) => void }) {
  const [pid, setPid] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Modal open={open} onClose={onClose} title="Vínculo com processo"
      footer={<>{current && <Button variant="danger" onClick={() => onSave(null, reason || null)}>Remover vínculo</Button>}<Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={!pid} onClick={() => onSave(pid, reason || null)}>Confirmar vínculo</Button></>}>
      <div className="space-y-3">
        <ProcessSearch label="Processo" value={pid} onChange={(v) => setPid(v)} />
        <Textarea label="Motivo (opcional)" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="text-xs text-slate-500">Confira partes e órgão antes de confirmar: números parecidos ou homônimos não são vinculados automaticamente.</p>
      </div>
    </Modal>
  );
}

function StatusModal({ to, hasActs, onClose, onSave }: { to: string | null; hasActs: boolean; onClose: () => void; onSave: (note: string | null) => void }) {
  const [note, setNote] = useState('');
  const reopen = to !== 'tratada';
  return (
    <Modal open={!!to} onClose={onClose} title={reopen ? 'Reabrir publicação' : 'Concluir tratamento'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={() => onSave(note.trim() || null)}>{reopen ? 'Reabrir' : 'Concluir'}</Button></>}>
      <Textarea label={reopen ? 'Motivo da reabertura' : hasActs ? 'Observação (opcional)' : 'Justificativa'} required={reopen || !hasActs} rows={3} value={note} onChange={(e) => setNote(e.target.value)}
        hint={!reopen && !hasActs ? 'Sem prazo, tarefa ou compromisso criado, explique por que não há providência (ex.: mero expediente).' : undefined} />
    </Modal>
  );
}

function RelationModal({ open, onClose, value, onSave }: { open: boolean; onClose: () => void; value: string; onSave: (b: { relation: string; reason: string }) => void }) {
  const [rel, setRel] = useState(value);
  const [reason, setReason] = useState('');
  return (
    <Modal open={open} onClose={onClose} title="Relação com outras publicações"
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button disabled={reason.trim().length < 3} onClick={() => onSave({ relation: rel, reason: reason.trim() })}>Salvar</Button></>}>
      <div className="space-y-3">
        <Select label="Classificação" value={rel} onChange={(e) => setRel(e.target.value)} options={['nova', 'duplicada', 'retificacao', 'republicacao'].map((v) => ({ value: v, label: label(v) }))} />
        <Textarea label="Motivo" required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
    </Modal>
  );
}

function AiPanel({ pub, status, canEdit, onChange }: { pub: any; status: any; canEdit: boolean; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const last = pub.analyses?.[0];
  const run = async () => {
    setBusy(true);
    try { await api(`/ai/publications/${pub.id}/triage`, { method: 'POST' }); toast('Análise gerada — revise antes de usar'); onChange(); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  const decide = async (decision: 'aceita' | 'rejeitada') => {
    try { await api(`/ai/analyses/${last.id}/decision`, { body: { decision } }); toast(decision === 'aceita' ? 'Sugestão aceita' : 'Sugestão rejeitada'); onChange(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  const o = last?.output;
  return (
    <Card title={<>Triagem por IA {last && <Badge tone={last.status === 'aceita' ? 'green' : last.status === 'erro' ? 'critico' : last.status === 'rejeitada' ? 'neutral' : 'atencao'}>{last.status === 'sugerida' ? 'Sugestão — revisar' : label(last.status)}</Badge>}</>}>
      {!status?.configured ? (
        <p className="text-sm text-slate-600">{status?.message ?? 'IA não configurada.'} Nenhuma análise é simulada.</p>
      ) : (
        <>
          {canEdit && (
            <div className="mb-4 space-y-2 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">
              <p className="text-xs text-slate-600 dark:text-slate-300">{status.dataNotice}</p>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />Entendo e quero enviar este texto para análise.</label>
              <Button size="sm" variant="secondary" loading={busy} disabled={!consent} onClick={run}>{last ? 'Analisar novamente' : 'Analisar com IA'}</Button>
            </div>
          )}
          {last?.status === 'erro' && <p className="text-sm text-critical">Falha na análise: {last.error}</p>}
          {o && (
            <div className="space-y-4 text-sm">
              <p className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">Sugestão automática. Não substitui a leitura do texto original nem cria prazos sozinha. Datas abaixo vêm do motor de prazos e só valem após validação humana.</p>
              <div><p className="font-medium">Resumo</p><p>{o.resumo}</p></div>
              <KV items={[['Ato', o.ato], ['Evento', o.evento], ['Urgência sugerida', label(o.urgencia)]]} />
              {o.providencias?.length > 0 && <div><p className="font-medium">Providências sugeridas</p><ul className="list-disc pl-5">{o.providencias.map((x: any, i: number) => <li key={i}>{x.descricao} <span className="text-xs text-slate-500">({label(x.urgencia)})</span></li>)}</ul></div>}
              {o.prazos?.length > 0 && (
                <div className="space-y-2"><p className="font-medium">Prazos identificados</p>
                  {o.prazos.map((x: any, i: number) => (
                    <div key={i} className="rounded border border-slate-200 p-3 dark:border-slate-700">
                      <p className="font-medium">{x.natureza} — {x.dias ?? '?'} dia(s) · {x.procedimento ? label(x.procedimento) : 'regra incerta'} <Badge tone={x.confianca === 'alta' ? 'green' : x.confianca === 'media' ? 'atencao' : 'critico'}>confiança {x.confianca}</Badge></p>
                      {x.fundamento && <p className="text-xs text-slate-600">Fundamento: {x.fundamento}</p>}
                      <blockquote className="mt-1 border-l-2 border-slate-300 pl-2 text-xs italic">“{x.trechoBase}” {!x.trechoEncontrado && <span className="not-italic text-critical">(trecho não localizado no original)</span>}</blockquote>
                      {x.calculoMotor && <p className="mt-1 text-xs">Motor de prazos: {fmtIso(x.calculoMotor.finalDate)} ({x.calculoMotor.status === 'provisorio' ? 'provisório — calendário não conferido' : 'definitivo'})</p>}
                      {x.ambiguidades?.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs text-amber-800">{x.ambiguidades.map((a: string, j: number) => <li key={j}>{a}</li>)}</ul>}
                      {canEdit && x.dias && x.procedimento && <Link className="mt-2 inline-block text-xs text-action hover:underline"
                        href={`/prazos/novo?${new URLSearchParams({ ...Object.fromEntries(Object.entries(pub.prefill.deadline).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])), title: x.natureza, days: String(x.dias), procedure: x.procedimento, ...(x.fundamento ? { legalBasis: x.fundamento } : {}), ...(x.calculoMotor ? { suggestedDate: x.calculoMotor.finalDate } : {}) })}`}>Criar prazo com estes dados (revisar antes de salvar)</Link>}
                    </div>
                  ))}
                </div>
              )}
              {o.audiencia && <p>Audiência mencionada: {o.audiencia.data ? fmtIso(o.audiencia.data) : 'data não identificada'} {o.audiencia.hora ?? ''} {o.audiencia.tipo ?? ''} {!o.audiencia.trechoEncontrado && <span className="text-critical">(trecho não localizado)</span>}</p>}
              <details><summary className="cursor-pointer font-medium">Rascunho de comunicação ao cliente</summary><p className="mt-1 whitespace-pre-wrap rounded bg-slate-50 p-2 dark:bg-slate-800">{o.minutaComunicacaoCliente}</p></details>
              {o.limitacoes?.length > 0 && <div><p className="font-medium">Limitações</p><ul className="list-disc pl-5 text-xs">{o.limitacoes.map((l: string, i: number) => <li key={i}>{l}</li>)}</ul></div>}
              <p className="text-xs text-slate-500">Gerada em {fmtDate(last.createdAt, true)} · versão do prompt {last.promptVersion}</p>
              {canEdit && last.status === 'sugerida' && <div className="flex gap-2"><Button size="sm" onClick={() => decide('aceita')}>Aceitar sugestão</Button><Button size="sm" variant="secondary" onClick={() => decide('rejeitada')}>Rejeitar</Button></div>}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
