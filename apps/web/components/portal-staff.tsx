'use client';

import { useState } from 'react';
import { api, fmtDate, label } from '@/lib/api';
import { useSession } from './session';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Input, Loading, Modal, Select, Table, Textarea, useApi, useToast } from './ui';

const TONE: Record<string, 'neutral' | 'green' | 'atencao'> = { rascunho: 'atencao', publicado: 'green', retirado: 'neutral' };

/** 16.02/16.03 Andamentos para o cliente (com aprovação) e links de visão restrita, por processo ou caso. */
export function PortalUpdates({ processId, caseId }: { processId?: string; caseId?: string }) {
  const { can } = useSession();
  const toast = useToast();
  const q = processId ? `processId=${processId}` : `caseId=${caseId}`;
  const u = useApi(`/client-portal/updates?${q}`);
  const l = useApi(`/client-portal/links?${q}`);
  const [draft, setDraft] = useState<any>(null);
  const [withdraw, setWithdraw] = useState<{ id: string; reason: string } | null>(null);
  const [link, setLink] = useState<any>(null);
  const [made, setMade] = useState<string | null>(null);
  const docs = useApi(link ? `/documents?${q}&pageSize=100` : null, [!!link]);
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); u.reload(); l.reload(); return true; } catch (e) { toast((e as Error).message, 'erro'); return false; } };
  if (u.loading) return <Loading />;
  if (u.error) return <ErrorBox error={u.error} onRetry={u.reload} />;
  return (
    <div className="space-y-6">
      <Card title="Andamentos para o cliente" actions={can('portal', 'create') && <Button size="sm" onClick={() => setDraft({ title: '', body: '' })}>Novo andamento</Button>}>
        <p className="mb-3 text-xs text-slate-500">O cliente só vê o que for publicado por quem tem permissão de aprovação. Rascunhos (inclusive os gerados por IA) ficam só aqui.</p>
        {!u.data.length ? <Empty title="Nenhum andamento para o cliente" /> : (
          <ul className="divide-y divide-slate-100">{u.data.map((x: any) => (
            <li key={x.id} className="py-3 text-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{x.title} <Badge tone={TONE[x.status]}>{label(x.status)}</Badge>{x.aiAnalysisId && <Badge>IA</Badge>}</p>
                  <p className="whitespace-pre-line text-slate-700">{x.body}</p>
                  <p className="text-xs text-slate-500">{x.publishedAt ? `Publicado em ${fmtDate(x.publishedAt, true)}` : `Criado em ${fmtDate(x.createdAt, true)}`}{x.withdrawReason ? ` · Retirado: ${x.withdrawReason}` : ''}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {x.status === 'rascunho' && can('portal', 'edit') && <Button size="sm" variant="ghost" onClick={() => setDraft(x)}>Editar</Button>}
                  {x.status === 'rascunho' && can('portal', 'approve') && <Button size="sm" onClick={() => confirm('Publicar para o cliente? Ele verá este texto no portal.') && run(() => api(`/client-portal/updates/${x.id}/publish`, { body: {} }), 'Publicado no portal')}>Aprovar e publicar</Button>}
                  {x.status === 'publicado' && can('portal', 'edit') && <Button size="sm" variant="secondary" onClick={() => setWithdraw({ id: x.id, reason: '' })}>Retirar</Button>}
                </div>
              </div>
            </li>
          ))}</ul>
        )}
      </Card>

      <Card title="Links de acompanhamento (visão restrita)" actions={can('portal', 'create') && <Button size="sm" variant="secondary" onClick={() => setLink({ expiresInDays: 7, status: true, updates: true, events: false, documentIds: [] })}>Criar link</Button>}>
        {made && <div role="status" className="mb-3 rounded bg-emerald-50 p-2 text-sm">Link criado (copie agora, ele não é exibido de novo): <code className="break-all">{made}</code></div>}
        {!l.data?.length ? <p className="text-sm text-slate-500">Nenhum link.</p> : (
          <Table head={['Criado', 'Expira', 'Seções', 'Acessos', 'Situação', '']}>
            {l.data.map((x: any) => (
              <tr key={x.id}>
                <td>{fmtDate(x.createdAt, true)}</td><td>{fmtDate(x.expiresAt, true)}</td>
                <td className="text-xs">{[x.sections.status && 'situação', x.sections.updates && 'andamentos', x.sections.events && 'audiências', x.sections.documentIds?.length && `${x.sections.documentIds.length} doc.`].filter(Boolean).join(', ')}</td>
                <td>{x.views}</td><td><Badge tone={x.state === 'ativo' ? 'green' : 'neutral'}>{x.state}</Badge></td>
                <td>{x.state === 'ativo' && can('portal', 'edit') && <Button size="sm" variant="ghost" onClick={() => run(() => api(`/client-portal/links/${x.id}/revoke`, { body: {} }), 'Link revogado')}>Revogar</Button>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? 'Editar rascunho' : 'Novo andamento para o cliente'} footer={<Button onClick={async () => {
        const ok = draft.id ? await run(() => api(`/client-portal/updates/${draft.id}`, { method: 'PATCH', body: { title: draft.title, body: draft.body } }), 'Rascunho salvo')
          : await run(() => api('/client-portal/updates', { body: { processId: processId ?? null, caseId: caseId ?? null, sourceType: 'manual', title: draft.title, body: draft.body } }), 'Rascunho criado');
        if (ok) setDraft(null);
      }}>Salvar rascunho</Button>}>
        {draft && <div className="space-y-3"><Input label="Título" required value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /><Textarea label="Texto para o cliente" rows={6} required value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} hint="Linguagem clara, sem prometer resultado." /></div>}
      </Modal>
      <Modal open={!!withdraw} onClose={() => setWithdraw(null)} title="Retirar do portal" footer={<Button onClick={async () => { if (await run(() => api(`/client-portal/updates/${withdraw!.id}/withdraw`, { body: { reason: withdraw!.reason } }), 'Retirado do portal')) setWithdraw(null); }}>Retirar</Button>}>
        <Textarea label="Motivo" required value={withdraw?.reason ?? ''} onChange={(e) => setWithdraw({ ...withdraw!, reason: e.target.value })} />
      </Modal>
      <Modal open={!!link} onClose={() => setLink(null)} title="Link de acompanhamento" footer={<Button onClick={async () => {
        try { const x = await api('/client-portal/links', { body: { processId: processId ?? null, caseId: caseId ?? null, expiresInDays: Number(link.expiresInDays), sections: { status: link.status, updates: link.updates, events: link.events, documentIds: link.documentIds } } }); setMade(x.url); setLink(null); l.reload(); }
        catch (e) { toast((e as Error).message, 'erro'); }
      }}>Criar</Button>}>
        {link && <div className="space-y-3">
          <Select label="Validade" value={String(link.expiresInDays)} onChange={(e) => setLink({ ...link, expiresInDays: e.target.value })} options={[1, 7, 15, 30].map((d) => ({ value: String(d), label: `${d} dia(s)` }))} />
          <Checkbox label="Situação do processo" checked={link.status} onChange={(e) => setLink({ ...link, status: e.target.checked })} />
          <Checkbox label="Andamentos publicados" checked={link.updates} onChange={(e) => setLink({ ...link, updates: e.target.checked })} />
          <Checkbox label="Próximas audiências e perícias" checked={link.events} onChange={(e) => setLink({ ...link, events: e.target.checked })} />
          <fieldset><legend className="text-sm font-medium">Documentos (só os marcados como visíveis ao cliente)</legend>
            {(docs.data?.rows ?? []).filter((d: any) => d.clientVisible && !d.restricted).map((d: any) => <Checkbox key={d.id} label={d.title} checked={link.documentIds.includes(d.id)} onChange={(e) => setLink({ ...link, documentIds: e.target.checked ? [...link.documentIds, d.id] : link.documentIds.filter((x: string) => x !== d.id) })} />)}
          </fieldset>
          <p className="text-xs text-slate-500">Quem tiver o link vê só o que foi marcado aqui, até a data de validade. Cada acesso é contado.</p>
        </div>}
      </Modal>
    </div>
  );
}
