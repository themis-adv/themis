'use client';

import { useState } from 'react';
import { useSession } from './session';
import { Badge, Button, Card, Input, KV, Loading, Modal, Select, Table, Textarea, useApi, useToast } from './ui';
import { api, fmtDate, label } from '@/lib/api';

const HELP: Record<string, string> = {
  zapsign: 'Na ZapSign: Configurações › Integração › API, copie o token. Depois cadastre o webhook (URL e cabeçalho abaixo) para receber o status das assinaturas.',
  asaas: 'No Asaas: Integrações › Chaves de API, gere a chave. Depois em Integrações › Webhooks, cadastre a URL abaixo e use o token como “Token de autenticação”.',
};

/** Conexão de conta de provedor (ZapSign/Asaas): a chave é testada antes de ser guardada, cifrada. */
export function ProviderCard({ provider }: { provider: 'zapsign' | 'asaas' }) {
  const { can } = useSession();
  const r = useApi(`/providers/${provider}`);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ environment: 'sandbox', apiKey: '' });
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<any>(null);
  if (r.loading) return <Card><Loading /></Card>;
  if (r.error) return null;
  const s = r.data;
  const connect = async () => {
    setBusy(true);
    try { const x = await api(`/providers/${provider}`, { body: f }); setSecret(x); setOpen(false); setF({ environment: 'sandbox', apiKey: '' }); r.reload(); }
    catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  const check = async () => { try { const x = await api(`/providers/${provider}/check`, { method: 'POST' }); toast(x.ok ? 'Conexão funcionando' : `Falha: ${x.reason}`, x.ok ? 'ok' : 'erro'); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } };
  const revoke = async () => { if (!confirm('Desconectar? Envios e cobranças novas ficam indisponíveis até conectar de novo.')) return; try { await api(`/providers/${provider}`, { method: 'DELETE' }); toast('Desconectado'); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } };
  const c = s.credential;
  return (
    <Card title={<>{s.name} <Badge tone={s.configured ? 'green' : c ? 'critico' : 'atencao'}>{s.configured ? 'Conectado' : c ? 'Com falha' : 'Não conectado'}</Badge></>}
      actions={can('configuracoes', 'edit') ? <div className="flex gap-2">{c && <Button size="sm" variant="secondary" onClick={check}>Testar</Button>}<Button size="sm" onClick={() => setOpen(true)}>{c ? 'Trocar chave' : 'Conectar'}</Button>{c && <Button size="sm" variant="danger" onClick={revoke}>Desconectar</Button>}</div> : undefined}>
      {c ? (
        <KV items={[['Ambiente', label(c.environment)], ['Chave', `••••${c.secretHint}`], ['Última verificação', c.lastCheckAt ? fmtDate(c.lastCheckAt, true) : '—'], ...(c.statusReason ? [['Erro', c.statusReason] as [string, string]] : []),
          ['URL do webhook', <code key="u" className="break-all text-xs">{c.webhookUrl}</code>], ['Cabeçalho do webhook', <code key="h" className="text-xs">{c.webhookHeader}</code>]]} />
      ) : <p className="text-sm text-slate-600">{HELP[provider]}</p>}
      {s.events?.length > 0 && (
        <details className="mt-4"><summary className="cursor-pointer text-sm font-medium">Webhooks recebidos ({s.events.length})</summary>
          <Table head={['Recebido', 'Evento', 'Processado', 'Erro']}>{s.events.map((e: any) => <tr key={e.id}><td>{fmtDate(e.receivedAt, true)}</td><td>{e.type}</td><td>{e.processedAt ? fmtDate(e.processedAt, true) : `pendente (${e.attempts} tentativa[s])`}</td><td className="text-xs">{e.error ?? ''}</td></tr>)}</Table>
        </details>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={`Conectar ${s.name}`} footer={<Button loading={busy} onClick={connect} disabled={f.apiKey.trim().length < 16}>Testar e salvar</Button>}>
        <div className="space-y-3">
          <p className="text-sm text-slate-600">{HELP[provider]}</p>
          <Select label="Ambiente" value={f.environment} onChange={(e) => setF({ ...f, environment: e.target.value })} options={[{ value: 'sandbox', label: 'Sandbox (testes, sem cobrança real)' }, { value: 'producao', label: 'Produção' }]} />
          <Input label="Chave de API" type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} hint="A chave é testada no provedor antes de ser guardada (cifrada). Ela não volta a ser exibida." />
          {c && <p className="text-xs text-amber-800">Trocar a chave revoga a anterior e gera novo token de webhook: atualize o cadastro do webhook no provedor.</p>}
        </div>
      </Modal>
      <Modal open={!!secret} onClose={() => setSecret(null)} title="Cadastre o webhook no provedor" footer={<Button onClick={() => setSecret(null)}>Já copiei</Button>}>
        {secret && (
          <div className="space-y-3 text-sm">
            <p>Conexão validada. Copie agora: o token não será mostrado de novo.</p>
            <Textarea label="URL do webhook" readOnly rows={2} value={secret.webhookUrl} onFocus={(e) => e.currentTarget.select()} />
            <Input label={`Token (cabeçalho ${secret.webhookHeader})`} readOnly value={secret.webhookToken} onFocus={(e) => e.currentTarget.select()} />
            {provider === 'zapsign' && <p className="text-xs text-slate-500">Na ZapSign, adicione o cabeçalho personalizado “{secret.webhookHeader}” com este token.</p>}
          </div>
        )}
      </Modal>
    </Card>
  );
}
