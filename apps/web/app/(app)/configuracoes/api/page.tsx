'use client';

import { useState } from 'react';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Select, Table, useApi, useToast } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';

function Secret({ title, value, onClose }: { title: string; value: string | null; onClose: () => void }) {
  return (
    <Modal open={!!value} onClose={onClose} title={title} footer={<Button onClick={onClose}>Já copiei</Button>}>
      <p className="mb-2 text-sm">Copie agora: este valor não será exibido de novo.</p>
      <code className="block break-all rounded bg-slate-100 p-3 text-sm">{value}</code>
    </Modal>
  );
}

// 20.03 API pública (chaves com escopo) e 20.02 webhooks assinados.
export default function ApiPage() {
  const { can } = useSession();
  const toast = useToast();
  const keys = useApi('/saas/api-keys');
  const hooks = useApi('/saas/webhooks');
  const [nk, setNk] = useState<any>(null);
  const [nh, setNh] = useState<any>(null);
  const [secret, setSecret] = useState<{ title: string; value: string } | null>(null);
  const edit = can('configuracoes', 'edit');
  const act = async (fn: () => Promise<any>, ok: string) => { try { const x = await fn(); toast(ok); keys.reload(); hooks.reload(); return x; } catch (e) { toast((e as Error).message, 'erro'); return null; } };
  if (keys.loading || hooks.loading) return <Loading />;
  if (keys.error) return <ErrorBox error={keys.error} />;
  return (
    <>
      <PageHeader title="API e webhooks" subtitle={<>Documentação: <a className="text-action hover:underline" href="/api/v1/openapi.json" target="_blank" rel="noreferrer">OpenAPI (JSON)</a>. Autenticação: cabeçalho <code>Authorization: Bearer &lt;chave&gt;</code>.</>} />
      <Card title="Chaves de API" actions={edit && <Button size="sm" onClick={() => setNk({ name: '', scopes: [], expiresInDays: '365' })}>Nova chave</Button>}>
        {!keys.data.rows.length ? <Empty title="Nenhuma chave" /> : (
          <Table head={['Nome', 'Prefixo', 'Escopos', 'Último uso', 'Expira', '']}>{keys.data.rows.map((k: any) => (
            <tr key={k.id}><td>{k.name}</td><td><code>{k.prefix}</code></td><td className="text-xs">{k.scopes.join(', ')}</td><td>{fmtDate(k.lastUsedAt, true)}</td><td>{k.expiresAt ? fmtDate(k.expiresAt) : 'Não expira'}</td>
              <td>{k.revokedAt ? <Badge>Revogada</Badge> : edit && <Button size="sm" variant="ghost" onClick={() => confirm('Revogar a chave? Integrações que a usam param na hora.') && act(() => api(`/saas/api-keys/${k.id}/revoke`, { body: {} }), 'Chave revogada')}>Revogar</Button>}</td></tr>
          ))}</Table>
        )}
      </Card>
      <Card title="Webhooks" actions={edit && <Button size="sm" onClick={() => setNh({ url: 'https://', events: [] })}>Novo webhook</Button>}>
        <p className="mb-3 text-xs text-slate-500">{hooks.data?.signature}. Só HTTPS; endereços internos são bloqueados. Depois de falhas seguidas o webhook é pausado.</p>
        {!hooks.data?.rows.length ? <Empty title="Nenhum webhook" /> : (
          <Table head={['URL', 'Eventos', 'Situação', 'Falhas', '']}>{hooks.data.rows.map((h: any) => (
            <tr key={h.id}><td className="break-all">{h.url}</td><td className="text-xs">{h.events.join(', ')}</td><td><Badge tone={h.active ? 'green' : 'neutral'}>{h.active ? 'Ativo' : 'Pausado'}</Badge></td><td>{h.failures}</td>
              <td className="space-x-1 whitespace-nowrap">{edit && <>
                <Button size="sm" variant="ghost" onClick={() => act(() => api(`/saas/webhooks/${h.id}/ping`, { body: {} }), 'Teste enfileirado')}>Testar</Button>
                <Button size="sm" variant="ghost" onClick={() => act(() => api(`/saas/webhooks/${h.id}`, { method: 'PATCH', body: { active: !h.active } }), h.active ? 'Pausado' : 'Reativado')}>{h.active ? 'Pausar' : 'Reativar'}</Button>
                <Button size="sm" variant="ghost" onClick={async () => { const x = await act(() => api(`/saas/webhooks/${h.id}/rotate`, { body: {} }), 'Segredo trocado'); if (x) setSecret({ title: 'Novo segredo do webhook', value: x.secret }); }}>Trocar segredo</Button>
                <Button size="sm" variant="ghost" onClick={() => confirm('Excluir webhook?') && act(() => api(`/saas/webhooks/${h.id}`, { method: 'DELETE' }), 'Excluído')}>Excluir</Button>
              </>}</td></tr>
          ))}</Table>
        )}
      </Card>
      <Modal open={!!nk} onClose={() => setNk(null)} title="Nova chave de API" footer={<Button onClick={async () => {
        const x = await act(() => api('/saas/api-keys', { body: { name: nk.name, scopes: nk.scopes, expiresInDays: nk.expiresInDays ? Number(nk.expiresInDays) : null } }), 'Chave criada');
        if (x) { setNk(null); setSecret({ title: 'Chave de API', value: x.key }); }
      }}>Criar</Button>}>
        {nk && <div className="space-y-3">
          <Input label="Nome" required value={nk.name} onChange={(e) => setNk({ ...nk, name: e.target.value })} />
          <fieldset><legend className="text-sm font-medium">Escopos (o mínimo necessário)</legend>{Object.entries(keys.data.scopes).map(([k, v]) => <Checkbox key={k} label={`${k} — ${v}`} checked={nk.scopes.includes(k)} onChange={(e) => setNk({ ...nk, scopes: e.target.checked ? [...nk.scopes, k] : nk.scopes.filter((s: string) => s !== k) })} />)}</fieldset>
          <Select label="Validade" value={nk.expiresInDays} onChange={(e) => setNk({ ...nk, expiresInDays: e.target.value })} options={[{ value: '90', label: '90 dias' }, { value: '365', label: '1 ano' }, { value: '730', label: '2 anos' }, { value: '', label: 'Não expira' }]} />
        </div>}
      </Modal>
      <Modal wide open={!!nh} onClose={() => setNh(null)} title="Novo webhook" footer={<Button onClick={async () => {
        const x = await act(() => api('/saas/webhooks', { body: nh }), 'Webhook criado');
        if (x) { setNh(null); setSecret({ title: 'Segredo do webhook', value: x.secret }); }
      }}>Criar</Button>}>
        {nh && <div className="space-y-3">
          <Input label="URL (HTTPS)" required value={nh.url} onChange={(e) => setNh({ ...nh, url: e.target.value })} />
          <fieldset className="grid gap-1 sm:grid-cols-2"><legend className="text-sm font-medium">Eventos</legend>{Object.entries(hooks.data.events).map(([k, v]) => <Checkbox key={k} label={String(v)} checked={nh.events.includes(k)} onChange={(e) => setNh({ ...nh, events: e.target.checked ? [...nh.events, k] : nh.events.filter((s: string) => s !== k) })} />)}</fieldset>
        </div>}
      </Modal>
      <Secret title={secret?.title ?? ''} value={secret?.value ?? null} onClose={() => setSecret(null)} />
    </>
  );
}
