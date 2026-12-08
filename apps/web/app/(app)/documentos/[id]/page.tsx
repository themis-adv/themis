'use client';

import { use, useEffect, useRef, useState } from 'react';
import { REVIEW_TONE, ShareModal } from '@/components/doc-shared';
import { blobUrl, DocHtml, RichEditor } from '@/components/rich-editor';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, ErrorBox, KV, Loading, PageHeader, Table, Textarea, useApi, useToast } from '@/components/ui';
import { api, ApiError, fmtDate, kb, label } from '@/lib/api';

export default function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const r = useApi(`/documents/${id}`);
  const { can } = useSession();
  const toast = useToast();
  const [shareOpen, setShareOpen] = useState(false);
  const [view, setView] = useState<number | null>(null);
  if (r.loading && !r.data) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const d = r.data;
  const v = view ?? d.currentVersion;
  const patch = async (body: object, msg: string) => {
    try { await api(`/documents/${id}`, { method: 'PATCH', body }); toast(msg); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <>
      <PageHeader back={{ href: '/documentos', label: 'Documentos' }} title={d.title}
        subtitle={<span className="space-x-2">{label(d.kind)} · {label(d.category)} {d.kind === 'minuta' && <Badge tone={REVIEW_TONE[d.reviewStatus]}>{label(d.reviewStatus)}</Badge>} {d.isEvidence && <Badge tone="blue">Prova</Badge>} {d.restricted && <Badge tone="atencao">Sigiloso</Badge>}</span>}
        actions={<div className="flex flex-wrap gap-2">
          {can('documentos', 'export') && <a className="rounded-lg border border-slate-300 px-3 py-2 text-sm" href={`/api/documents/${id}/export?format=pdf`}>Baixar PDF</a>}
          {can('documentos', 'export') && d.kind === 'minuta' && <a className="rounded-lg border border-slate-300 px-3 py-2 text-sm" href={`/api/documents/${id}/export?format=docx`}>Baixar DOCX</a>}
          {d.canApprove && <Button variant="secondary" onClick={() => setShareOpen(true)} disabled={!d.clientVisible || d.restricted || (d.kind === 'minuta' && d.reviewStatus !== 'revisada')}>Compartilhar</Button>}
        </div>} />
      {d.kind === 'minuta' && d.reviewStatus !== 'revisada' && <p className="mb-4 rounded bg-amber-50 p-3 text-sm text-amber-900">Minuta gerada a partir de modelo: precisa de revisão jurídica humana antes de ser usada ou compartilhada. Exportações saem marcadas como “MINUTA NÃO REVISADA”.</p>}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {d.kind === 'minuta' ? <DraftEditor doc={d} onSaved={r.reload} /> : <Preview id={id} version={v} />}
          <Card title="Versões">
            <Table head={['Versão', 'Arquivo', 'Autor', 'Data', 'Hash (SHA-256)', '']}>{d.versions.map((x: any) => (
              <tr key={x.version}>
                <td>v{x.version}{x.version === d.currentVersion && <span className="text-xs text-slate-500"> (atual)</span>}</td>
                <td>{x.filename ?? 'texto da minuta'} <span className="text-xs text-slate-500">{kb(x.size)}</span>{x.scanStatus && x.scanStatus !== 'limpo' && <div><Badge tone={x.scanStatus === 'infectado' ? 'critico' : 'atencao'}>{label(x.scanStatus)}</Badge></div>}{x.comment && <div className="text-xs text-slate-500">{x.comment}</div>}</td>
                <td>{d.names?.[x.createdById] ?? (x.createdById ? '—' : 'Sistema/cliente')}</td>
                <td>{fmtDate(x.createdAt, true)}</td>
                <td className="font-mono text-[11px]" title={x.sha256}>{x.sha256?.slice(0, 16)}…</td>
                <td className="space-x-2 whitespace-nowrap text-sm">
                  {d.kind !== 'minuta' && <button className="text-action hover:underline" onClick={() => setView(x.version)}>Ver</button>}
                  {d.kind !== 'minuta' && <a className="text-action hover:underline" href={`/api/documents/${id}/versions/${x.version}/file`}>Baixar</a>}
                  {d.canEdit && x.version !== d.currentVersion && <RestoreButton id={id} version={x.version} onDone={r.reload} />}
                </td>
              </tr>
            ))}</Table>
            <p className="mt-2 text-xs text-slate-500">Versões nunca são apagadas nem sobrescritas. Restaurar cria uma nova versão com o conteúdo antigo.</p>
            {d.canEdit && d.kind !== 'minuta' && <NewVersion id={id} onDone={r.reload} />}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Dados">
            <KV items={[['Etiquetas', d.tags?.join(', ') || '—'], ['Origem', d.source === 'cliente' ? 'Enviado pelo cliente' : d.source === 'assinatura' ? 'PDF assinado (provedor)' : d.source === 'modelo' ? 'Gerado de modelo' : 'Envio interno'],
              ['Criado em', fmtDate(d.createdAt, true)]]} />
            {d.canEdit && (
              <div className="mt-4 space-y-2">
                <Checkbox label="Compartilhável com o cliente" checked={d.clientVisible} onChange={(e) => patch({ clientVisible: e.target.checked }, 'Atualizado')} />
                {can('documentos', 'approve') && <Checkbox label="É prova" checked={d.isEvidence} onChange={(e) => patch({ isEvidence: e.target.checked }, 'Atualizado')} />}
                <Checkbox label="Sigiloso" checked={d.restricted} onChange={(e) => patch({ restricted: e.target.checked }, 'Atualizado')} />
                <Button size="sm" variant="ghost" onClick={() => patch({ status: d.status === 'ativo' ? 'arquivado' : 'ativo' }, d.status === 'ativo' ? 'Arquivado' : 'Reativado')}>{d.status === 'ativo' ? 'Arquivar' : 'Reativar'}</Button>
              </div>
            )}
          </Card>
          {d.kind === 'minuta' && <Review doc={d} onDone={r.reload} />}
          {d.shares?.length > 0 && (
            <Card title="Links deste documento">
              <ul className="space-y-1 text-sm">{d.shares.map((s: any) => <li key={s.id}>{s.title} · expira {fmtDate(s.expiresAt, true)} {s.revokedAt && <Badge>Revogado</Badge>}</li>)}</ul>
            </Card>
          )}
        </div>
      </div>
      <ShareModal open={shareOpen} onClose={() => { setShareOpen(false); r.reload(); }} documentIds={[id]} contactId={d.contactId} defaultTitle={d.title} />
    </>
  );
}

function Preview({ id, version }: { id: string; version: number }) {
  const p = useApi(`/documents/${id}/versions/${version}/preview`, [version]);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    setUrl(null);
    if (p.data?.kind === 'pdf' || p.data?.kind === 'image') blobUrl(`/documents/${id}/versions/${version}/file?inline=1`).then((x) => { u = x; setUrl(x); }).catch(() => {});
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [p.data, id, version]);
  return (
    <Card title={`Pré-visualização — v${version}`}>
      {p.loading ? <Loading /> : p.error ? <ErrorBox error={p.error} /> : p.data.kind === 'pdf' ? (url ? <object data={url} type="application/pdf" className="h-[640px] w-full" aria-label="PDF"><a href={url}>Abrir PDF</a></object> : <Loading />)
        : p.data.kind === 'image' ? (url ? <img src={url} alt="Pré-visualização" className="max-h-[640px]" /> : <Loading />)
        : p.data.kind === 'text' ? <pre className="max-h-[640px] overflow-auto whitespace-pre-wrap text-sm">{p.data.text}</pre>
        : p.data.kind === 'html' ? <>{p.data.note && <p className="mb-2 text-xs text-slate-500">{p.data.note}</p>}<DocHtml html={p.data.html} /></>
        : <p className="text-sm text-slate-500">Sem pré-visualização para este formato. Baixe o arquivo.</p>}
    </Card>
  );
}

function DraftEditor({ doc, onSaved }: { doc: any; onSaved: () => void }) {
  const p = useApi(`/documents/${doc.id}/versions/${doc.currentVersion}/preview`, [doc.currentVersion]);
  const [html, setHtml] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => { if (p.data?.html != null) setHtml(p.data.html); }, [p.data]);
  const editable = doc.canEdit && doc.reviewStatus !== 'em_revisao';
  const save = async () => {
    setBusy(true);
    try { await api(`/documents/${doc.id}/draft`, { method: 'PUT', body: { html, comment: comment || null, baseVersion: doc.currentVersion } }); toast('Nova versão salva'); setComment(''); onSaved(); }
    catch (e) { toast(e instanceof ApiError && e.status === 409 ? 'Outra pessoa salvou uma versão antes. Recarregue para ver as alterações.' : (e as Error).message, 'erro'); }
    finally { setBusy(false); }
  };
  if (p.loading || html == null) return <Loading />;
  return (
    <Card title={`Texto da minuta — v${doc.currentVersion}`}>
      <RichEditor label="Texto da minuta" value={html} onChange={setHtml} readOnly={!editable} />
      {editable && (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="flex-1"><Textarea label="Comentário da versão" rows={1} value={comment} onChange={(e) => setComment(e.target.value)} /></div>
          <Button loading={busy} onClick={save}>Salvar nova versão</Button>
        </div>
      )}
      {doc.reviewStatus === 'em_revisao' && <p className="mt-2 text-xs text-slate-500">Em revisão: o texto fica travado até a revisão ser concluída ou devolvida.</p>}
      {doc.reviewStatus === 'revisada' && <p className="mt-2 text-xs text-slate-500">Salvar alterações volta a minuta para rascunho e exige nova revisão.</p>}
    </Card>
  );
}

function Review({ doc, onDone }: { doc: any; onDone: () => void }) {
  const [note, setNote] = useState('');
  const toast = useToast();
  const act = async (decision: string) => {
    try { await api(`/documents/${doc.id}/review`, { body: { decision, note: note || null } }); toast('Registrado'); setNote(''); onDone(); } catch (e) { toast((e as Error).message, 'erro'); }
  };
  return (
    <Card title="Revisão jurídica">
      <p className="mb-2 text-sm text-slate-600">{doc.reviewStatus === 'rascunho' ? 'Envie para revisão quando o texto estiver pronto.' : doc.reviewStatus === 'em_revisao' ? 'Aguardando revisão por outra pessoa.' : `Revisada${doc.reviewedById ? ` por ${doc.names?.[doc.reviewedById] ?? '—'}` : ''}${doc.reviewedAt ? ` em ${fmtDate(doc.reviewedAt, true)}` : ''}.`}</p>
      {doc.canEdit && (
        <div className="space-y-2">
          <Textarea label="Observação" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            {doc.reviewStatus === 'rascunho' && <Button size="sm" onClick={() => act('enviar')}>Enviar para revisão</Button>}
            {doc.reviewStatus === 'em_revisao' && doc.canApprove && <Button size="sm" onClick={() => act('aprovar')}>Aprovar</Button>}
            {doc.reviewStatus !== 'rascunho' && doc.canApprove && <Button size="sm" variant="secondary" onClick={() => act('devolver')}>Devolver</Button>}
          </div>
        </div>
      )}
    </Card>
  );
}

function RestoreButton({ id, version, onDone }: { id: string; version: number; onDone: () => void }) {
  const toast = useToast();
  return <button className="text-action hover:underline" onClick={async () => {
    if (!confirm(`Restaurar a versão ${version}? Uma nova versão será criada; nada é apagado.`)) return;
    try { await api(`/documents/${id}/versions/${version}/restore`, { body: {} }); toast('Versão restaurada como nova versão'); onDone(); } catch (e) { toast((e as Error).message, 'erro'); }
  }}>Restaurar</button>;
}

function NewVersion({ id, onDone }: { id: string; onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const send = async () => {
    const f = ref.current?.files?.[0];
    if (!f) { toast('Escolha o arquivo', 'erro'); return; }
    const form = new FormData();
    form.append('file', f);
    form.append('comment', comment);
    setBusy(true);
    try { await api(`/documents/${id}/versions`, { form }); toast('Nova versão enviada'); setComment(''); if (ref.current) ref.current.value = ''; onDone(); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  return (
    <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
      <div><label htmlFor="nv-file" className="block text-sm font-medium">Nova versão</label><input id="nv-file" ref={ref} type="file" className="mt-1 text-sm" /></div>
      <div className="flex-1"><Textarea label="O que mudou" rows={1} value={comment} onChange={(e) => setComment(e.target.value)} /></div>
      <Button loading={busy} onClick={send} variant="secondary">Enviar versão</Button>
    </div>
  );
}
