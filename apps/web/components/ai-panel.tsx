'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api, fmtDate, fmtIso, label, localToIso } from '@/lib/api';
import { useMembers } from './members';
import { useSession } from './session';
import { Badge, Button, Card, Checkbox, Empty, Input, Modal, Select, Textarea, useApi, useToast } from './ui';

type Mov = { id: string; occurredAt: string; description: string };
const NOTICE = 'O texto selecionado é enviado à Anthropic (suboperadora) apenas para gerar a resposta. Tudo é sugestão: confira antes de usar.';

function Citations({ list }: { list: any[] }) {
  if (!list?.length) return null;
  return (
    <ul className="mt-1 space-y-1">{list.map((c, i) => (
      <li key={i} className="text-xs">
        <Badge tone={c.verificada ? 'green' : 'critico'}>{c.verificada ? 'fonte conferida' : 'fonte NÃO localizada'}</Badge>{' '}
        <span className="text-slate-500">{c.ref?.label ?? c.fonte}:</span> <q className="italic">{c.trecho}</q>
      </li>
    ))}</ul>
  );
}

/** IA contextual do processo (17.01–17.04, 17.07): resumo, agenda, linguagem clara, minuta e perguntas. */
export function AiPanel({ processId, caseId, movements, onDraft }: { processId?: string; caseId?: string | null; movements: Mov[]; onDraft?: () => void }) {
  const { can } = useSession();
  const toast = useToast();
  const { options } = useMembers();
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [res, setRes] = useState<{ kind: string; data: any } | null>(null);
  const [q, setQ] = useState('');
  const [piece, setPiece] = useState<any>(null);
  const [confirm, setConfirm] = useState<any>(null);
  const docs = useApi(piece ? `/documents?${processId ? `processId=${processId}` : `caseId=${caseId}`}&pageSize=50` : null, [!!piece]);
  if (!can('ia', 'create')) return <Card title="IA"><p className="text-sm text-slate-600">Seu perfil não tem acesso às funções de IA.</p></Card>;
  const items = sel.map((id) => ({ type: 'movement', id }));
  const call = async (kind: string, path: string, body: any) => {
    setBusy(kind);
    try {
      const x = await api(path, { body });
      const status = x.status ?? x.analysis?.status;
      if (status === 'erro') toast(`A IA não respondeu: ${x.error ?? x.analysis?.error}`, 'erro');
      setRes({ kind, data: x });
      if (kind === 'cliente' && x.draft) { toast('Rascunho criado na aba Portal do cliente — revise e publique'); onDraft?.(); }
    } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(''); }
  };
  const recent = movements.slice(0, 25);
  const o = res?.data?.output ?? res?.data?.analysis?.output;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {processId && <Card title="Selecionar andamentos">
        {!recent.length ? <Empty title="Sem andamentos" /> : (
          <ul className="max-h-96 space-y-2 overflow-auto">{recent.map((m) => (
            <li key={m.id} className="text-sm">
              <Checkbox label={<span><span className="text-xs text-slate-500">{fmtDate(m.occurredAt)}</span> {m.description.slice(0, 220)}{m.description.length > 220 ? '…' : ''}</span>}
                checked={sel.includes(m.id)} onChange={(e) => setSel(e.target.checked ? [...sel, m.id] : sel.filter((x) => x !== m.id))} />
            </li>
          ))}</ul>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" disabled={!sel.length} loading={busy === 'resumo'} onClick={() => call('resumo', '/ai/summarize', { processId, items })}>Resumir com fontes</Button>
          <Button size="sm" variant="secondary" disabled={!sel.length || sel.length > 10} loading={busy === 'agenda'} onClick={() => call('agenda', '/ai/agenda', { processId, items })}>Detectar prazos e audiências</Button>
          <Button size="sm" variant="secondary" disabled={sel.length !== 1} loading={busy === 'cliente'} onClick={() => call('cliente', '/ai/client-text', { processId, item: items[0] })}>Explicar ao cliente</Button>
          <Button size="sm" variant="secondary" onClick={() => setPiece({ pieceType: '', instructions: '', title: '', documentIds: [] })}>Primeira versão de peça</Button>
        </div>
        <p className="mt-3 text-xs text-slate-500">{NOTICE}</p>
      </Card>}
      <Card title={processId ? 'Perguntar sobre o processo' : 'Perguntar sobre o caso'} actions={!processId && <Button size="sm" variant="secondary" onClick={() => setPiece({ pieceType: '', instructions: '', title: '', documentIds: [] })}>Primeira versão de peça</Button>}>
        <Textarea label="Pergunta" rows={3} value={q} onChange={(e) => setQ(e.target.value)} hint="A resposta usa só andamentos, publicações, prazos, eventos e documentos que você pode ver, e cita cada fonte." />
        <div className="mt-2 flex gap-2">
          <Button size="sm" disabled={q.trim().length < 5} loading={busy === 'pergunta'} onClick={() => call('pergunta', '/ai/ask', { processId: processId ?? null, caseId: processId ? null : caseId, question: q })}>Perguntar</Button>
          {caseId && <Button size="sm" variant="ghost" disabled={q.trim().length < 5} loading={busy === 'pergunta-caso'} onClick={() => call('pergunta', '/ai/ask', { caseId, question: q })}>Perguntar sobre o caso inteiro</Button>}
        </div>
      </Card>

      {res && o && (
        <Card title="Resultado (sugestão para revisão)" className="lg:col-span-2" actions={<span className="text-xs text-slate-500">{o.respondidoPor}{o.fallback ? ' (modelo alternativo)' : ''}</span>}>
          {res.kind === 'resumo' && (
            <div className="space-y-3 text-sm">
              <p>{o.resumo}</p>
              {o.fatos?.length > 0 && <div><p className="font-semibold">Fatos</p><ul className="list-disc pl-5">{o.fatos.map((f: any, i: number) => <li key={i}>{f.texto}<Citations list={f.citacoes} /></li>)}</ul></div>}
              {o.providencias?.length > 0 && <div><p className="font-semibold">Providências</p><ul className="list-disc pl-5">{o.providencias.map((f: any, i: number) => <li key={i}><Badge tone={f.urgencia === 'alta' ? 'urgente' : 'neutral'}>{label(f.urgencia)}</Badge> {f.texto}<Citations list={f.citacoes} /></li>)}</ul></div>}
              {o.limitacoes?.length > 0 && <p className="text-xs text-slate-500">Limitações: {o.limitacoes.join('; ')}</p>}
            </div>
          )}
          {res.kind === 'agenda' && (
            <div className="space-y-3 text-sm">
              <p className="rounded bg-amber-50 p-2 text-amber-900">{o.aviso}</p>
              {o.prazos.map((p: any, i: number) => (
                <div key={i} className="rounded border border-slate-200 p-2">
                  <p className="font-medium">{p.natureza} — {p.dias ?? '?'} dia(s) {p.procedimento && `(${label(p.procedimento)})`} <Badge tone={p.confianca === 'alta' ? 'green' : p.confianca === 'media' ? 'atencao' : 'critico'}>confiança {p.confianca}</Badge></p>
                  <p className="text-xs"><q className="italic">{p.trechoBase}</q> {!p.trechoEncontrado && <Badge tone="critico">trecho não localizado</Badge>}</p>
                  {p.calculoMotor && <p className="text-xs">Cálculo do motor: vence em <strong>{fmtIso(p.calculoMotor.finalDate)}</strong> ({p.calculoMotor.status}) — evento em {fmtIso(p.calculoMotor.eventDate)}</p>}
                  {p.ambiguidades?.length > 0 && <p className="text-xs text-amber-800">Dúvidas: {p.ambiguidades.join('; ')}</p>}
                </div>
              ))}
              {o.audiencias.map((h: any, i: number) => <div key={`h${i}`} className="rounded border border-slate-200 p-2"><p className="font-medium">{label(h.tipo)}: {h.titulo} — {h.data ? fmtIso(h.data) : 'data ?'} {h.hora ?? ''} {h.modalidade ? `(${label(h.modalidade)})` : ''}</p><p className="text-xs"><q className="italic">{h.trechoBase}</q></p></div>)}
              {!o.prazos.length && !o.audiencias.length && <p>Nenhum prazo ou audiência identificado.</p>}
              {res.data.status === 'sugerida' && (o.prazos.length > 0 || o.audiencias.length > 0) && (
                <Button size="sm" onClick={() => setConfirm({
                  deadlines: o.prazos.filter((p: any) => p.dias && p.procedimento && p.calculoMotor).map((p: any) => ({ on: p.trechoEncontrado, title: p.natureza, procedure: p.procedimento, eventType: p.ref?.type === 'publicacao' ? 'disponibilizacao_dje' : 'intimacao', eventDate: p.calculoMotor.eventDate, days: p.dias, responsibleId: '', legalBasis: p.fundamento ?? '' })),
                  events: o.audiencias.filter((h: any) => h.data).map((h: any) => ({ on: h.trechoEncontrado, type: h.tipo, title: h.titulo, start: `${h.data}T${h.hora ?? '09:00'}`, minutes: 60, modality: h.modalidade ?? '', responsibleId: '' })),
                })}>Conferir e registrar…</Button>
              )}
            </div>
          )}
          {res.kind === 'cliente' && <div className="text-sm"><p className="font-semibold">{o.titulo}</p><p className="whitespace-pre-line">{o.texto}</p>{o.alertas?.length > 0 && <p className="mt-2 text-xs text-amber-800">Conferir: {o.alertas.join('; ')}</p>}<p className="mt-2 text-xs text-slate-500">Salvo como rascunho no portal; só aparece ao cliente depois de aprovado.</p></div>}
          {res.kind === 'pergunta' && <div className="text-sm"><p className="whitespace-pre-line">{o.resposta}</p>{o.semBase && <Badge tone="atencao">sem base nas fontes</Badge>}<Citations list={o.citacoes} />{o.acoesPropostas?.length > 0 && <p className="mt-2 text-xs">Ações sugeridas: {o.acoesPropostas.map((x: any) => `${x.tipo}: ${x.descricao}`).join('; ')}</p>}<p className="mt-2 text-xs text-slate-500">{o.consultadas?.length} fonte(s) consultada(s).</p></div>}
          {res.kind === 'peca' && res.data.document && <p className="text-sm">Minuta criada: <Link className="text-action hover:underline" href={`/documentos/${res.data.document.id}`}>{res.data.document.title}</Link>. Ela está em rascunho e precisa de revisão integral. Pontos a conferir: {o.pontosAConferir?.join('; ')}</p>}
        </Card>
      )}

      <Modal wide open={!!piece} onClose={() => setPiece(null)} title="Primeira versão de peça (IA)" footer={<Button loading={busy === 'peca'} onClick={async () => { await call('peca', '/ai/pieces', { processId: processId ?? null, caseId: caseId ?? null, ...piece }); setPiece(null); }}>Gerar minuta</Button>}>
        {piece && <div className="space-y-3">
          <Input label="Tipo de peça" required value={piece.pieceType} onChange={(e) => setPiece({ ...piece, pieceType: e.target.value })} placeholder="Ex.: contestação, manifestação sobre laudo" />
          <Input label="Título do documento" required value={piece.title} onChange={(e) => setPiece({ ...piece, title: e.target.value })} />
          <Textarea label="Instruções" required rows={4} value={piece.instructions} onChange={(e) => setPiece({ ...piece, instructions: e.target.value })} hint="Tese, pedidos, pontos a enfatizar. A IA não cita jurisprudência e marca [PREENCHER] onde faltar dado." />
          <fieldset><legend className="text-sm font-medium">Documentos de referência</legend>
            {(docs.data?.rows ?? []).map((d: any) => <Checkbox key={d.id} label={d.title} checked={piece.documentIds.includes(d.id)} onChange={(e) => setPiece({ ...piece, documentIds: e.target.checked ? [...piece.documentIds, d.id] : piece.documentIds.filter((x: string) => x !== d.id) })} />)}
            {!docs.data?.rows?.length && <p className="text-xs text-slate-500">Nenhum documento vinculado ao processo.</p>}
          </fieldset>
          <p className="text-xs text-slate-500">{NOTICE}</p>
        </div>}
      </Modal>

      <Modal wide open={!!confirm} onClose={() => setConfirm(null)} title="Confirmar prazos e eventos" footer={<Button onClick={async () => {
        try {
          const x = await api(`/ai/agenda/${res!.data.id}/confirm`, { body: {
            deadlines: confirm.deadlines.filter((d: any) => d.on).map(({ on, ...d }: any) => ({ ...d, legalBasis: d.legalBasis || null })),
            events: confirm.events.filter((e: any) => e.on).map((e: any) => ({ type: e.type, title: e.title, startsAt: localToIso(e.start), endsAt: new Date(new Date(localToIso(e.start)!).getTime() + e.minutes * 60_000).toISOString(), responsibleId: e.responsibleId, modality: e.modality || null })),
          } });
          toast(`${x.deadlines.length} prazo(s) criado(s) — aguardam validação da data fatal; ${x.events.length} evento(s) na agenda`);
          setConfirm(null); setRes({ ...res!, data: { ...res!.data, status: 'aceita' } });
        } catch (e) { toast((e as Error).message, 'erro'); }
      }}>Registrar selecionados</Button>}>
        {confirm && <div className="space-y-4 text-sm">
          {confirm.deadlines.map((d: any, i: number) => (
            <fieldset key={i} className="rounded border border-slate-200 p-3">
              <Checkbox label={<strong>Prazo: {d.title}</strong>} checked={d.on} onChange={(e) => { const x = [...confirm.deadlines]; x[i] = { ...d, on: e.target.checked }; setConfirm({ ...confirm, deadlines: x }); }} />
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                <Input label="Data do evento" type="date" value={d.eventDate} onChange={(e) => { const x = [...confirm.deadlines]; x[i] = { ...d, eventDate: e.target.value }; setConfirm({ ...confirm, deadlines: x }); }} />
                <Input label="Dias" type="number" value={d.days} onChange={(e) => { const x = [...confirm.deadlines]; x[i] = { ...d, days: Number(e.target.value) }; setConfirm({ ...confirm, deadlines: x }); }} />
                <Select label="Responsável" required placeholder="Escolha" value={d.responsibleId} options={options} onChange={(e) => { const x = [...confirm.deadlines]; x[i] = { ...d, responsibleId: e.target.value }; setConfirm({ ...confirm, deadlines: x }); }} />
              </div>
            </fieldset>
          ))}
          {confirm.events.map((ev: any, i: number) => (
            <fieldset key={`e${i}`} className="rounded border border-slate-200 p-3">
              <Checkbox label={<strong>{label(ev.type)}: {ev.title}</strong>} checked={ev.on} onChange={(e) => { const x = [...confirm.events]; x[i] = { ...ev, on: e.target.checked }; setConfirm({ ...confirm, events: x }); }} />
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                <Input label="Início" type="datetime-local" value={ev.start} onChange={(e) => { const x = [...confirm.events]; x[i] = { ...ev, start: e.target.value }; setConfirm({ ...confirm, events: x }); }} />
                <Input label="Duração (min)" type="number" value={ev.minutes} onChange={(e) => { const x = [...confirm.events]; x[i] = { ...ev, minutes: Number(e.target.value) }; setConfirm({ ...confirm, events: x }); }} />
                <Select label="Responsável" required placeholder="Escolha" value={ev.responsibleId} options={options} onChange={(e) => { const x = [...confirm.events]; x[i] = { ...ev, responsibleId: e.target.value }; setConfirm({ ...confirm, events: x }); }} />
              </div>
            </fieldset>
          ))}
          <p className="text-xs text-slate-500">O prazo nasce com a data calculada pelo motor e continua exigindo a validação da data fatal.</p>
        </div>}
      </Modal>
    </div>
  );
}
