'use client';

import { useState } from 'react';
import { useSession } from '@/components/session';
import { Badge, Button, Card, Checkbox, ErrorBox, fieldErrors, Input, Loading, Modal, PageHeader, Select, Table, Tabs, useApi, useToast } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';

// 03.03 Membros, convites, equipes e transferência de responsabilidade
export default function Members() {
  const { me, can } = useSession();
  const toast = useToast();
  const r = useApi('/members');
  const roles = useApi('/roles');
  const teams = useApi('/teams');
  const [tab, setTab] = useState('membros');
  const [invite, setInvite] = useState<any>(null);
  const [team, setTeam] = useState<any>(null);
  const [transfer, setTransfer] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (r.loading || roles.loading || teams.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const { members, invites } = r.data;
  const roleOpts = (roles.data ?? []).map((x: any) => ({ value: x.id, label: x.name }));
  const active = members.filter((m: any) => m.status === 'ACTIVE');
  const userOpts = active.map((m: any) => ({ value: m.userId, label: m.name }));
  const nameOf = (uid?: string | null) => members.find((m: any) => m.userId === uid)?.name ?? '—';
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); r.reload(); teams.reload(); return true; } catch (e) { setErrors(fieldErrors(e)); toast((e as Error).message, 'erro'); return false; } };

  return (
    <>
      <PageHeader title="Membros e equipes" subtitle="Convide pessoas, defina perfis, organize equipes e transfira responsabilidades."
        actions={<>
          {can('equipe', 'edit') && <Button variant="secondary" onClick={() => { setTransfer({ fromUserId: '', toUserId: '', scope: ['cases', 'processes', 'leads'] }); setPreview(null); }}>Transferir responsabilidades</Button>}
          {can('equipe', 'create') && <Button onClick={() => setInvite({ email: '', roleId: roleOpts.find((o: any) => o.label === 'Advogado')?.value ?? roleOpts[0]?.value, teamId: '' })}>Convidar</Button>}
        </>} />
      <Tabs tabs={[{ key: 'membros', label: 'Membros', count: members.length }, { key: 'convites', label: 'Convites pendentes', count: invites.length }, { key: 'equipes', label: 'Equipes', count: teams.data?.length ?? 0 }]} value={tab} onChange={setTab} />
      {tab === 'membros' && (
        <Table head={['Nome', 'E-mail', 'Perfil', 'OAB', 'MFA', 'Status', '']}>{members.map((m: any) => (
          <tr key={m.id}>
            <td className="font-medium">{m.name}{m.userId === me!.user.id && <span className="ml-1 text-xs text-slate-500">(você)</span>}</td>
            <td>{m.email}</td>
            <td>{can('equipe', 'edit') && m.userId !== me!.user.id ? (
              <select aria-label={`Perfil de ${m.name}`} value={m.role.id} onChange={(e) => act(() => api(`/members/${m.id}`, { method: 'PATCH', body: { roleId: e.target.value } }), 'Perfil alterado. A mudança vale imediatamente.')} className="rounded border border-slate-300 px-2 py-1 text-sm dark:bg-slate-900">
                {roleOpts.map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : m.role.name}</td>
            <td>{m.oab ?? '—'}</td>
            <td>{m.mfa ? <Badge tone="green">Ativo</Badge> : <Badge tone="atencao">Desativado</Badge>}</td>
            <td>{m.status === 'ACTIVE' ? 'Ativo' : <Badge tone="critico">Suspenso</Badge>}</td>
            <td>{can('equipe', 'edit') && m.userId !== me!.user.id && (m.status === 'ACTIVE'
              ? <Button size="sm" variant="ghost" onClick={() => confirm(`Suspender ${m.name}? O acesso é revogado imediatamente e as sessões são encerradas. Os registros e o histórico permanecem.`) && act(() => api(`/members/${m.id}`, { method: 'PATCH', body: { status: 'SUSPENDED' } }), 'Acesso revogado')}>Suspender</Button>
              : <Button size="sm" variant="ghost" onClick={() => act(() => api(`/members/${m.id}`, { method: 'PATCH', body: { status: 'ACTIVE' } }), 'Acesso restabelecido')}>Reativar</Button>)}</td>
          </tr>
        ))}</Table>
      )}
      {tab === 'convites' && (!invites.length ? <p className="text-sm text-slate-500">Nenhum convite pendente.</p> : (
        <Table head={['E-mail', 'Perfil', 'Enviado', 'Expira', '']}>{invites.map((i: any) => (
          <tr key={i.id}><td>{i.email}</td><td>{i.role}</td><td>{fmtDate(i.createdAt, true)}</td><td>{fmtDate(i.expiresAt, true)}</td>
            <td>{can('equipe', 'delete') && <Button size="sm" variant="ghost" onClick={() => act(() => api(`/members/invites/${i.id}`, { method: 'DELETE' }), 'Convite revogado')}>Revogar</Button>}</td></tr>
        ))}</Table>
      ))}
      {tab === 'equipes' && (
        <Card actions={can('equipe', 'create') && <Button size="sm" onClick={() => setTeam({ id: null, name: '', leaderId: '', substituteId: '', memberIds: [] })}>Nova equipe</Button>}>
          {!teams.data?.length ? <p className="text-sm text-slate-500">Nenhuma equipe. Equipes permitem restringir casos e processos a um grupo.</p> : (
            <Table head={['Equipe', 'Líder', 'Substituto', 'Membros', '']}>{teams.data.map((t: any) => (
              <tr key={t.id}><td className="font-medium">{t.name}</td><td>{nameOf(t.leaderId)}</td><td>{nameOf(t.substituteId)}</td><td>{t.members.length}</td>
                <td className="space-x-1 whitespace-nowrap">
                  {can('equipe', 'edit') && <Button size="sm" variant="ghost" onClick={() => setTeam({ id: t.id, name: t.name, leaderId: t.leaderId ?? '', substituteId: t.substituteId ?? '', memberIds: t.members.map((x: any) => x.userId) })}>Editar</Button>}
                  {can('equipe', 'delete') && <Button size="sm" variant="ghost" onClick={() => confirm(`Excluir a equipe ${t.name}?`) && act(() => api(`/teams/${t.id}`, { method: 'DELETE' }), 'Equipe excluída')}>Excluir</Button>}
                </td></tr>
            ))}</Table>
          )}
        </Card>
      )}

      <Modal open={!!invite} onClose={() => setInvite(null)} title="Convidar pessoa" footer={<Button onClick={async () => { setErrors({}); if (await act(() => api('/members/invite', { body: { email: invite.email, roleId: invite.roleId, teamId: invite.teamId || undefined } }), 'Convite enviado por e-mail (válido por 7 dias)')) setInvite(null); }}>Enviar convite</Button>}>
        {invite && <div className="space-y-4">
          <Input label="E-mail" type="email" required value={invite.email} error={errors.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
          <Select label="Perfil" value={invite.roleId} onChange={(e) => setInvite({ ...invite, roleId: e.target.value })} options={roleOpts} />
          <Select label="Equipe" value={invite.teamId} placeholder="Nenhuma" onChange={(e) => setInvite({ ...invite, teamId: e.target.value })} options={(teams.data ?? []).map((t: any) => ({ value: t.id, label: t.name }))} />
        </div>}
      </Modal>
      <Modal open={!!team} onClose={() => setTeam(null)} title={team?.id ? 'Editar equipe' : 'Nova equipe'} footer={<Button onClick={async () => {
        setErrors({});
        const body = { name: team.name, leaderId: team.leaderId || null, substituteId: team.substituteId || null, memberIds: team.memberIds };
        if (await act(() => api(team.id ? `/teams/${team.id}` : '/teams', { method: team.id ? 'PUT' : 'POST', body }), 'Equipe salva')) setTeam(null);
      }}>Salvar</Button>}>
        {team && <div className="space-y-4">
          <Input label="Nome" required value={team.name} error={errors.name} onChange={(e) => setTeam({ ...team, name: e.target.value })} />
          <Select label="Líder" value={team.leaderId} placeholder="Nenhum" onChange={(e) => setTeam({ ...team, leaderId: e.target.value })} options={userOpts} />
          <Select label="Substituto" value={team.substituteId} placeholder="Nenhum" onChange={(e) => setTeam({ ...team, substituteId: e.target.value })} options={userOpts} />
          <fieldset><legend className="mb-2 text-sm font-medium">Membros</legend><div className="max-h-56 space-y-1 overflow-auto">
            {active.map((m: any) => <Checkbox key={m.userId} label={m.name} checked={team.memberIds.includes(m.userId)} onChange={(e) => setTeam({ ...team, memberIds: e.target.checked ? [...team.memberIds, m.userId] : team.memberIds.filter((x: string) => x !== m.userId) })} />)}
          </div></fieldset>
        </div>}
      </Modal>
      <Modal open={!!transfer} onClose={() => setTransfer(null)} title="Transferir responsabilidades" footer={<>
        <Button variant="secondary" disabled={!transfer?.fromUserId || !transfer?.toUserId} onClick={async () => { try { setPreview(await api('/members/transfer', { body: { ...transfer, dryRun: true } })); } catch (e) { toast((e as Error).message, 'erro'); } }}>Simular</Button>
        <Button disabled={!preview} onClick={async () => { try { const x = await api('/members/transfer', { body: { ...transfer, dryRun: false } }); toast(`Transferidos: ${x.counts.cases} caso(s), ${x.counts.processes} processo(s), ${x.counts.leads} lead(s)`); setTransfer(null); } catch (e) { toast((e as Error).message, 'erro'); } }}>Confirmar transferência</Button>
      </>}>
        {transfer && <div className="space-y-4">
          <Select label="De" value={transfer.fromUserId} placeholder="Selecione" onChange={(e) => { setTransfer({ ...transfer, fromUserId: e.target.value }); setPreview(null); }} options={members.map((m: any) => ({ value: m.userId, label: `${m.name}${m.status !== 'ACTIVE' ? ' (suspenso)' : ''}` }))} />
          <Select label="Para" value={transfer.toUserId} placeholder="Selecione" onChange={(e) => { setTransfer({ ...transfer, toUserId: e.target.value }); setPreview(null); }} options={userOpts} />
          <fieldset><legend className="mb-2 text-sm font-medium">Itens em aberto</legend>
            {[['cases', 'Casos'], ['processes', 'Processos ativos'], ['leads', 'Leads em aberto']].map(([k, l]) => <Checkbox key={k} label={l} checked={transfer.scope.includes(k)} onChange={(e) => { setTransfer({ ...transfer, scope: e.target.checked ? [...transfer.scope, k] : transfer.scope.filter((x: string) => x !== k) }); setPreview(null); }} />)}
          </fieldset>
          {preview && <p role="status" className="rounded bg-slate-50 p-3 text-sm">Serão transferidos {preview.counts.cases} caso(s), {preview.counts.processes} processo(s) e {preview.counts.leads} lead(s). A operação fica registrada na auditoria.</p>}
        </div>}
      </Modal>
    </>
  );
}
