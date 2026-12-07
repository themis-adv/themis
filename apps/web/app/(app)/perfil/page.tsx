'use client';

import { useState } from 'react';
import { useSession } from '@/components/session';
import { Badge, Button, Card, fieldErrors, Input, PageHeader, Select, Table, useApi, useToast } from '@/components/ui';
import { api } from '@/lib/api';

// Preferências (01.07) e segurança: MFA, sessões, senha (01.03)
export default function Profile() {
  const { me, reload } = useSession();
  const toast = useToast();
  const p = me!.user.preferences;
  const [prefs, setPrefs] = useState({ name: me!.user.name, locale: p.locale, timezone: p.timezone, dateFormat: p.dateFormat, tableDensity: p.tableDensity, theme: p.theme });
  const sessions = useApi('/auth/sessions');
  const [mfa, setMfa] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [disable, setDisable] = useState({ code: '', password: '' });
  const [pw, setPw] = useState({ current: '', password: '' });
  const [pwErr, setPwErr] = useState<Record<string, string>>({});
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); } catch (e) { toast((e as Error).message, 'erro'); } };
  return (
    <>
      <PageHeader title="Meu perfil" subtitle="Preferências pessoais não alteram os dados do escritório." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Preferências">
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/auth/preferences', { method: 'PATCH', body: prefs }); await reload(); }, 'Preferências salvas'); }}>
            <Input label="Nome" value={prefs.name} onChange={(e) => setPrefs({ ...prefs, name: e.target.value })} />
            <Select label="Idioma" value={prefs.locale} onChange={(e) => setPrefs({ ...prefs, locale: e.target.value })} options={[{ value: 'pt-BR', label: 'Português (Brasil)' }, { value: 'en-US', label: 'English (em preparação)' }]} />
            <Select label="Fuso horário" value={prefs.timezone} onChange={(e) => setPrefs({ ...prefs, timezone: e.target.value })}
              options={['America/Sao_Paulo', 'America/Manaus', 'America/Cuiaba', 'America/Belem', 'America/Fortaleza', 'America/Recife', 'America/Rio_Branco', 'America/Noronha'].map((v) => ({ value: v, label: v.replace('America/', '').replace('_', ' ') }))} />
            <Select label="Formato de data" value={prefs.dateFormat} onChange={(e) => setPrefs({ ...prefs, dateFormat: e.target.value })} options={[{ value: 'dd/MM/yyyy', label: '31/12/2026' }, { value: 'yyyy-MM-dd', label: '2026-12-31' }]} />
            <Select label="Densidade das tabelas" value={prefs.tableDensity} onChange={(e) => setPrefs({ ...prefs, tableDensity: e.target.value })} options={[{ value: 'comfortable', label: 'Confortável' }, { value: 'compact', label: 'Compacta' }]} />
            <Select label="Tema" value={prefs.theme} onChange={(e) => setPrefs({ ...prefs, theme: e.target.value })} options={[{ value: 'light', label: 'Claro' }, { value: 'dark', label: 'Escuro' }, { value: 'system', label: 'Seguir o sistema' }]} />
            <Button type="submit">Salvar</Button>
          </form>
        </Card>
        <div className="space-y-6">
          <Card title="Verificação em duas etapas" actions={me!.user.mfaEnabled ? <Badge tone="green">Ativa</Badge> : <Badge tone="atencao">Inativa</Badge>}>
            {me!.user.mfaEnabled ? (
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/auth/mfa/disable', { body: disable }); await reload(); }, 'Verificação desativada'); }}>
                <p className="text-sm text-slate-600">Para desativar, confirme senha e código atual.</p>
                <Input label="Senha" type="password" value={disable.password} onChange={(e) => setDisable({ ...disable, password: e.target.value })} />
                <Input label="Código" inputMode="numeric" value={disable.code} onChange={(e) => setDisable({ ...disable, code: e.target.value })} />
                <Button variant="danger" type="submit">Desativar</Button>
              </form>
            ) : mfa ? (
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/auth/mfa/enable', { body: { code } }); setMfa(null); await reload(); }, 'Verificação em duas etapas ativada'); }}>
                <p className="text-sm text-slate-600">Escaneie com um aplicativo autenticador (Google Authenticator, Microsoft Authenticator, 1Password…).</p>
                <img src={mfa.qr} alt="QR code para configurar o autenticador" width={180} height={180} />
                <p className="text-xs text-slate-500">Ou digite a chave: <code className="break-all">{mfa.secret}</code></p>
                <Input label="Código gerado" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
                <Button type="submit">Ativar</Button>
              </form>
            ) : (
              <Button onClick={() => run(async () => setMfa(await api('/auth/mfa/setup', { method: 'POST' })), 'Escaneie o QR code')}>Configurar</Button>
            )}
          </Card>
          <Card title="Alterar senha">
            <form className="space-y-3" onSubmit={async (e) => {
              e.preventDefault(); setPwErr({});
              try { await api('/auth/change-password', { body: pw }); toast('Senha alterada; outras sessões foram encerradas'); setPw({ current: '', password: '' }); sessions.reload(); }
              catch (err) { setPwErr(fieldErrors(err)); toast((err as Error).message, 'erro'); }
            }}>
              <Input label="Senha atual" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
              <Input label="Nova senha" type="password" autoComplete="new-password" error={pwErr.password} value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} />
              <Button type="submit">Alterar</Button>
            </form>
          </Card>
        </div>
      </div>
      <Card title="Sessões ativas" className="mt-6" actions={<Button variant="secondary" size="sm" onClick={() => run(async () => { await api('/auth/sessions/revoke-others', { method: 'POST' }); sessions.reload(); }, 'Outras sessões encerradas')}>Encerrar as demais</Button>}>
        <Table head={['Dispositivo', 'IP', 'Início', 'Último uso', '']}>
          {sessions.data?.map((s: any) => (
            <tr key={s.id}>
              <td className="max-w-xs truncate" title={s.userAgent}>{s.userAgent ?? '—'} {s.current && <Badge tone="blue">Esta sessão</Badge>}</td>
              <td>{s.ip ?? '—'}</td>
              <td>{new Date(s.createdAt).toLocaleString('pt-BR')}</td>
              <td>{new Date(s.lastSeenAt).toLocaleString('pt-BR')}</td>
              <td>{!s.current && <Button variant="ghost" size="sm" onClick={() => run(async () => { await api(`/auth/sessions/${s.id}`, { method: 'DELETE' }); sessions.reload(); }, 'Sessão encerrada')}>Encerrar</Button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
