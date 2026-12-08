'use client';

import Link from 'next/link';
import { use, useEffect, useRef, useState } from 'react';
import { ContractData, ContractFields, LEVEL_HELP, LEVELS, STATUS_TONE, toBody } from '@/components/contract-form';
import { DocHtml, RichEditor } from '@/components/rich-editor';
import { Badge, Button, Card, ErrorBox, Input, KV, Loading, Modal, PageHeader, Select, Table, Textarea, useApi, useToast } from '@/components/ui';
import { api, ApiError, FIN_STATUS, fmtDate, fmtDoc, fmtIso, label, money } from '@/lib/api';

const FLOW = ['rascunho', 'em_revisao', 'aprovado', 'enviado', 'assinado', 'arquivado'];
const SIG_TONE: Record<string, 'neutral' | 'atencao' | 'green' | 'critico'> = { enviando: 'neutral', aguardando: 'atencao', concluido: 'green', recusado: 'critico', expirado: 'critico', cancelado: 'neutral', erro: 'critico' };

export default function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const r = useApi(`/contracts/${id}`);
  const toast = useToast();
  const [modal, setModal] = useState<null | 'transition' | 'send' | 'manual' | 'installments' | 'edit'>(null);
  const [to, setTo] = useState('');
  if (r.loading && !r.data) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const c = r.data;
  const locked = ['enviado', 'assinado', 'arquivado', 'cancelado'].includes(c.status);
  const go = (t: string) => { setTo(t); setModal('transition'); };
  const sigAct = async (reqId: string, action: string, body: object = {}) => {
    try { const x = await api(`/contracts/signatures/${reqId}/${action}`, { body }); toast(action === 'sync' ? `Situação no provedor: ${label(x.status)}` : action === 'remind' ? 'Lembrete enviado' : 'Pedido cancelado'); r.reload(); }
    catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <>
      <PageHeader back={{ href: '/contratos', label: 'Contratos' }} title={`Contrato nº ${c.number} — ${c.title}`}
        subtitle={<span className="space-x-2"><Badge tone={STATUS_TONE[c.status]}>{label(c.status)}</Badge> <span>{label(c.kind)}{c.relation !== 'original' && ` · ${label(c.relation)} do nº ${c.parent?.number}`} · versão {c.currentVersion}</span></span>}
        actions={<div className="flex flex-wrap gap-2">
          <a className="rounded-lg border border-slate-300 px-3 py-2 text-sm" href={`/api/contracts/${id}/pdf`}>PDF da versão atual</a>
          {c.can.edit && !locked && <Button variant="secondary" onClick={() => setModal('edit')}>Editar dados</Button>}
          {c.can.edit && c.status === 'rascunho' && <Button onClick={() => go('em_revisao')}>Enviar para revisão</Button>}
          {c.can.approve && c.status === 'em_revisao' && <><Button onClick={() => go('aprovado')}>Aprovar</Button><Button variant="secondary" onClick={() => go('rascunho')}>Devolver</Button></>}
          {c.can.approve && c.status === 'aprovado' && <Button onClick={() => setModal(c.signatureLevel === 'qualificada' ? 'manual' : 'send')}>{c.signatureLevel === 'qualificada' ? 'Registrar assinatura' : 'Enviar para assinatura'}</Button>}
          {c.can.approve && c.status === 'aprovado' && c.signatureLevel !== 'qualificada' && <Button variant="ghost" onClick={() => setModal('manual')}>Registrar assinatura manual</Button>}
          {c.status === 'assinado' && c.fees && <Button variant="secondary" onClick={() => setModal('installments')}>Parcelas</Button>}
          {c.status === 'assinado' && c.can.edit && c.relation === 'original' && <><Link className="rounded-lg border border-slate-300 px-3 py-2 text-sm" href={`/contratos/novo?pai=${id}&tipo=aditivo`}>Aditivo</Link><Link className="rounded-lg border border-slate-300 px-3 py-2 text-sm" href={`/contratos/novo?pai=${id}&tipo=distrato`}>Distrato</Link></>}
          {c.can.edit && c.status === 'assinado' && <Button variant="ghost" onClick={() => go('arquivado')}>Arquivar</Button>}
          {c.can.approve && ['rascunho', 'em_revisao', 'aprovado'].includes(c.status) && <Button variant="danger" onClick={() => go('cancelado')}>Cancelar</Button>}
        </div>} />
      <ol aria-label="Etapas do contrato" className="mb-6 flex flex-wrap gap-1 text-xs">
        {FLOW.map((s, i) => { const done = FLOW.indexOf(c.status) >= i; return <li key={s} aria-current={c.status === s ? 'step' : undefined} className={`rounded-full px-3 py-1 ${c.status === s ? 'bg-navy text-white' : done ? 'bg-slate-200 dark:bg-slate-700' : 'border border-slate-200 text-slate-500'}`}>{i + 1}. {label(s)}</li>; })}
      </ol>
      {c.missing?.length > 0 && !locked && <p className="mb-4 rounded bg-amber-50 p-3 text-sm text-amber-900">Para aprovar, falta: {c.missing.join('; ')}.</p>}
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <TextCard c={c} locked={locked} onSaved={r.reload} />
          <Card title="Assinaturas">
            {!c.signatures.length ? <p className="text-sm text-slate-500">Nenhum envio ainda.</p> : c.signatures.map((s: any) => (
              <div key={s.id} className="mb-4 rounded border border-slate-200 p-3 text-sm dark:border-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span><Badge tone={SIG_TONE[s.status]}>{label(s.status)}</Badge> {s.provider === 'manual' ? 'Registro manual' : 'ZapSign'} · {label(s.level)} · versão {s.version} · {fmtDate(s.createdAt, true)}</span>
                  {s.status === 'aguardando' && s.provider === 'zapsign' && (
                    <span className="space-x-2">
                      <Button size="sm" variant="secondary" onClick={() => sigAct(s.id, 'sync')}>Consultar provedor</Button>
                      {c.can.edit && <Button size="sm" variant="secondary" onClick={() => sigAct(s.id, 'remind')}>Lembrar signatários</Button>}
                      {c.can.approve && <Button size="sm" variant="danger" onClick={() => { const reason = prompt('Motivo do cancelamento'); if (reason && reason.trim().length >= 2) sigAct(s.id, 'cancel', { reason }); }}>Cancelar envio</Button>}
                    </span>
                  )}
                </div>
                {s.statusReason && <p className="mt-1 text-xs text-critical">{s.statusReason}</p>}
                <ul className="mt-2 space-y-0.5 text-xs">{s.signers.map((x: any, i: number) => <li key={i}>{x.name} ({x.email ?? '—'}) — {x.status}{x.signedAt ? ` em ${fmtDate(x.signedAt, true)}` : ''}</li>)}</ul>
                <p className="mt-1 font-mono text-[11px] text-slate-500">PDF enviado: {s.pdfSha256?.slice(0, 24)}…{s.signedSha256 && ` · assinado: ${s.signedSha256.slice(0, 24)}…`}</p>
              </div>
            ))}
            {c.documentId && <p className="text-sm"><Link className="text-action hover:underline" href={`/documentos/${c.documentId}`}>Abrir PDF assinado arquivado</Link></p>}
            <p className="mt-2 text-xs text-slate-500">A situação vem do provedor (webhook com nova consulta à API). Contrato assinado não é alterado: use aditivo ou distrato.</p>
          </Card>
          {c.entries?.length > 0 && (
            <Card title="Contas a receber geradas">
              <Table head={['Parcela', 'Vencimento', 'Valor', 'Situação']}>{c.entries.map((e: any) => (
                <tr key={e.id}><td><Link className="text-action hover:underline" href={`/financeiro/lancamentos/${e.id}`}>{e.installment ? `${e.installment}/${e.installments}` : e.description}</Link></td><td>{fmtIso(e.dueDate.slice(0, 10))}</td><td>{money(e.amount)}</td><td>{FIN_STATUS[e.status] ?? e.status}</td></tr>
              ))}</Table>
            </Card>
          )}
        </div>
        <div className="space-y-6">
          <Card title="Dados">
            <KV items={[['Cliente', c.contact ? <Link className="text-action hover:underline" href={`/contatos/${c.contact.id}`}>{c.contact.name}</Link> : '—'], ['CPF/CNPJ', fmtDoc(c.contact?.document)], ['Responsável', c.names[c.responsibleId] ?? '—'],
              ['Objeto', c.scope ?? '—'], ['Nível de assinatura', label(c.signatureLevel)], ['Vigência', c.effectiveFrom ? `${fmtDate(c.effectiveFrom)} a ${c.effectiveTo ? fmtDate(c.effectiveTo) : 'indeterminado'}` : '—'],
              ['Honorários', c.fees ? `${label(c.fees.modality)}${c.fees.total ? ` · ${money(c.fees.total)}` : ''}${c.fees.installments ? ` em ${c.fees.installments}x` : ''}${c.fees.successPercent ? ` · êxito ${c.fees.successPercent}%` : ''}${c.fees.hourlyRate ? ` · ${money(c.fees.hourlyRate)}/h` : ''}` : '—'],
              ['Honorários aprovados', c.feesApprovedAt ? fmtDate(c.feesApprovedAt, true) : 'Não']]} />
            {c.parent && <p className="mt-3 text-sm">Contrato original: <Link className="text-action hover:underline" href={`/contratos/${c.parent.id}`}>nº {c.parent.number}</Link></p>}
            {c.children?.length > 0 && <ul className="mt-3 text-sm">{c.children.map((x: any) => <li key={x.id}><Link className="text-action hover:underline" href={`/contratos/${x.id}`}>{label(x.relation)} nº {x.number}</Link> — {label(x.status)}</li>)}</ul>}
          </Card>
          <Card title="Histórico">
            <ol className="space-y-2 text-sm">{c.events.map((e: any) => (
              <li key={e.id}><span className="font-medium">{e.fromStatus ? `${label(e.fromStatus)} → ` : ''}{label(e.toStatus)}</span> <span className="text-xs text-slate-500">v{e.version ?? '—'} · {e.actorId ? c.names[e.actorId] ?? '—' : 'provedor'} · {fmtDate(e.at, true)}</span>{e.note && <p className="text-xs text-slate-600">{e.note}</p>}</li>
            ))}</ol>
          </Card>
          <Card title="Versões do texto">
            <ul className="space-y-1 text-sm">{c.versions.map((v: any) => <li key={v.id}><a className="text-action hover:underline" href={`/api/contracts/${id}/pdf?version=${v.version}`}>v{v.version}</a> · {c.names[v.createdById] ?? '—'} · {fmtDate(v.createdAt, true)}{v.version === c.sentVersion && ' · enviada'}{v.version === c.signedVersion && ' · assinada'}{v.note && <span className="block text-xs text-slate-500">{v.note}</span>}</li>)}</ul>
          </Card>
        </div>
      </div>
      <TransitionModal open={modal === 'transition'} to={to} id={id} onClose={() => setModal(null)} onDone={() => { setModal(null); r.reload(); }} />
      <SendModal open={modal === 'send'} c={c} onClose={() => setModal(null)} onDone={() => { setModal(null); r.reload(); }} />
      <ManualModal open={modal === 'manual'} c={c} onClose={() => setModal(null)} onDone={() => { setModal(null); r.reload(); }} />
      {modal === 'installments' && <InstallmentsModal c={c} onClose={() => setModal(null)} onDone={() => { setModal(null); r.reload(); }} />}
      {modal === 'edit' && <EditModal c={c} onClose={() => setModal(null)} onDone={() => { setModal(null); r.reload(); }} />}
    </>
  );
}

function TextCard({ c, locked, onSaved }: { c: any; locked: boolean; onSaved: () => void }) {
  const [edit, setEdit] = useState(false);
  const [html, setHtml] = useState(c.html);
  const [note, setNote] = useState('');
  const toast = useToast();
  useEffect(() => setHtml(c.html), [c.html]);
  const save = async () => {
    try { await api(`/contracts/${c.id}/text`, { method: 'PUT', body: { html, baseVersion: c.currentVersion, note: note || null } }); toast(c.status === 'aprovado' ? 'Nova versão salva — o contrato voltou para rascunho e precisa de nova aprovação' : 'Nova versão salva'); setEdit(false); onSaved(); }
    catch (e) { toast(e instanceof ApiError && e.status === 409 ? (e as Error).message : (e as Error).message, 'erro'); }
  };
  return (
    <Card title={`Texto — versão ${c.currentVersion}`} actions={c.can.edit && !locked && c.status !== 'em_revisao' && !edit ? <Button size="sm" variant="secondary" onClick={() => setEdit(true)}>Editar texto</Button> : undefined}>
      {edit ? (
        <div className="space-y-3">
          <RichEditor label="Texto do contrato" value={html} onChange={setHtml} />
          <Input label="Nota da versão" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2"><Button onClick={save}>Salvar nova versão</Button><Button variant="ghost" onClick={() => { setEdit(false); setHtml(c.html); }}>Descartar</Button></div>
        </div>
      ) : <DocHtml html={c.html} />}
      {locked && <p className="mt-3 text-xs text-slate-500">Texto travado: a versão {c.sentVersion ?? c.currentVersion} foi enviada para assinatura.</p>}
    </Card>
  );
}

function TransitionModal({ open, to, id, onClose, onDone }: { open: boolean; to: string; id: string; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const needNote = to === 'rascunho' || to === 'cancelado';
  const run = async () => {
    setBusy(true);
    try { await api(`/contracts/${id}/transition`, { body: { to, note: note || null } }); toast(`Contrato: ${label(to)}`); setNote(''); onDone(); }
    catch (e) { const m = e instanceof ApiError && e.body?.missing ? `${(e as Error).message}: ${e.body.missing.join('; ')}` : (e as Error).message; toast(m, 'erro'); }
    finally { setBusy(false); }
  };
  const titles: Record<string, string> = { em_revisao: 'Enviar para revisão', aprovado: 'Aprovar contrato', rascunho: 'Devolver para ajustes', arquivado: 'Arquivar contrato', cancelado: 'Cancelar contrato' };
  return (
    <Modal open={open} onClose={onClose} title={titles[to] ?? to} footer={<Button loading={busy} disabled={needNote && note.trim().length < 2} onClick={run} variant={to === 'cancelado' ? 'danger' : 'primary'}>Confirmar</Button>}>
      {to === 'aprovado' && <p className="mb-3 text-sm text-slate-600">A aprovação confirma texto, dados essenciais e honorários. Quem escreveu a versão atual não pode aprová-la.</p>}
      <Textarea label={needNote ? 'Motivo (obrigatório)' : 'Observação'} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
    </Modal>
  );
}

function SendModal({ open, c, onClose, onDone }: { open: boolean; c: any; onClose: () => void; onDone: () => void }) {
  const [days, setDays] = useState('15');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const send = async () => {
    setBusy(true);
    try { await api(`/contracts/${c.id}/send`, { body: { expiresInDays: Number(days), message: message || null } }); toast('Enviado para assinatura pela ZapSign'); onDone(); }
    catch (e) { toast(e instanceof ApiError && e.status === 503 ? 'Conecte a conta ZapSign em Configurações › Integrações' : (e as Error).message, 'erro'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Enviar para assinatura (ZapSign)" footer={<Button loading={busy} onClick={send}>Enviar</Button>}>
      <div className="space-y-3 text-sm">
        <p>Nível: <strong>{label(c.signatureLevel)}</strong>. {LEVEL_HELP[c.signatureLevel]}</p>
        <p>Signatários: {(c.signers ?? []).map((s: any) => `${s.name} <${s.email ?? 'sem e-mail'}>`).join(', ')}</p>
        <p className="text-xs text-slate-500">A versão {c.currentVersion} será travada. Alterações depois do envio exigem cancelar o pedido e gerar nova versão.</p>
        <Select label="Prazo para assinar" value={days} onChange={(e) => setDays(e.target.value)} options={[5, 10, 15, 30, 60].map((d) => ({ value: String(d), label: `${d} dias` }))} />
        <Textarea label="Mensagem aos signatários (opcional)" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
      </div>
    </Modal>
  );
}

function ManualModal({ open, c, onClose, onDone }: { open: boolean; c: any; onClose: () => void; onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [level, setLevel] = useState(c.signatureLevel);
  const [signedAt, setSignedAt] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const send = async () => {
    const f = ref.current?.files?.[0];
    if (!f || !signedAt) { toast('Informe o PDF assinado e a data', 'erro'); return; }
    const form = new FormData();
    form.append('file', f); form.append('level', level); form.append('signedAt', signedAt); form.append('note', note);
    setBusy(true);
    try { await api(`/contracts/${c.id}/manual-signature`, { form }); toast('Assinatura registrada'); onDone(); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Registrar assinatura colhida fora do THEMIS" footer={<Button loading={busy} onClick={send}>Registrar</Button>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Use para assinatura qualificada (certificado ICP-Brasil) ou contrato assinado em papel e digitalizado. O PDF fica arquivado com hash.</p>
        <div><label htmlFor="sig-pdf" className="block text-sm font-medium">PDF assinado</label><input id="sig-pdf" ref={ref} type="file" accept=".pdf" className="mt-1 text-sm" /></div>
        <Select label="Nível" value={level} onChange={(e) => setLevel(e.target.value)} options={LEVELS.map((l) => ({ value: l, label: label(l) }))} />
        <Input label="Data da assinatura" type="date" value={signedAt} onChange={(e) => setSignedAt(e.target.value)} />
        <Textarea label="Observação" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Modal>
  );
}

function InstallmentsModal({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [prev, setPrev] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => { api(`/contracts/${c.id}/installments`, { body: { confirm: false } }).then(setPrev).catch((e) => toast((e as Error).message, 'erro')); }, [c.id, toast]);
  const confirm = async () => {
    setBusy(true);
    try { const r = await api(`/contracts/${c.id}/installments`, { body: { confirm: true } }); toast(r.created ? `${r.created} parcela(s) lançada(s) no financeiro` : 'Nenhuma parcela nova: já estavam lançadas'); onDone(); }
    catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Parcelas de honorários" footer={c.can.finance ? <Button loading={busy} disabled={!prev?.schedule?.length} onClick={confirm}>Confirmar e lançar no financeiro</Button> : undefined}>
      {!prev ? <Loading /> : (
        <div className="space-y-3 text-sm">
          {prev.schedule.length ? <Table head={['Parcela', 'Vencimento', 'Valor']}>{prev.schedule.map((p: any) => <tr key={p.n}><td>{p.n}/{p.of}</td><td>{fmtIso(p.dueDate)}</td><td>{money(p.amount)}</td></tr>)}</Table> : <p>Sem parcelas fixas neste contrato.</p>}
          {prev.success && <p className="rounded bg-slate-50 p-2">Êxito de {prev.success.percent}% ({prev.success.trigger}): {prev.success.note}</p>}
          {prev.hourly && <p>Honorários por hora ({money(prev.hourly)}/h): faturados a partir das horas aprovadas.</p>}
          {prev.alreadyGenerated && <p className="text-amber-800">Já há parcelas lançadas; confirmar de novo não duplica.</p>}
          {!c.can.finance && <p className="text-slate-500">Lançar no financeiro exige permissão no módulo financeiro.</p>}
        </div>
      )}
    </Modal>
  );
}

function EditModal({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const str = (v: any) => (v == null ? '' : String(v));
  const [f, setF] = useState<ContractData>({
    kind: c.kind, title: c.title, contactId: c.contactId, responsibleId: c.responsibleId, scope: c.scope ?? '', signatureLevel: c.signatureLevel,
    signers: (c.signers ?? []).map((s: any) => ({ name: s.name ?? '', email: s.email ?? '', cpf: s.cpf ?? '', phone: s.phone ?? '', role: s.role ?? '' })),
    fees: c.fees ? { modality: c.fees.modality, total: str(c.fees.total), installments: str(c.fees.installments), firstDueDate: str(c.fees.firstDueDate), successPercent: str(c.fees.successPercent), successTrigger: str(c.fees.successTrigger), hourlyRate: str(c.fees.hourlyRate) } : null,
    effectiveFrom: c.effectiveFrom?.slice(0, 10) ?? '', effectiveTo: c.effectiveTo?.slice(0, 10) ?? '',
  });
  const save = async () => {
    try { await api(`/contracts/${c.id}`, { method: 'PATCH', body: toBody(f) }); toast(c.status === 'aprovado' ? 'Salvo — o contrato voltou para rascunho' : 'Salvo'); onDone(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <Modal open wide onClose={onClose} title="Editar dados do contrato" footer={<Button onClick={save}>Salvar</Button>}>
      <ContractFields f={f} set={setF} />
    </Modal>
  );
}
