'use client';

import { useState } from 'react';
import { useSession } from '@/components/session';
import { Badge, Button, Card, ErrorBox, Input, Loading, PageHeader, useApi, useToast } from '@/components/ui';
import { api } from '@/lib/api';

// 03.02 Perfis e matriz de permissões (negado por padrão)
export default function Roles() {
  const { can, reload } = useSession();
  const toast = useToast();
  const cat = useApi('/roles/catalog');
  const roles = useApi('/roles');
  const [sel, setSel] = useState<string | null>(null);
  const [draft, setDraft] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  if (cat.loading || roles.loading) return <Loading />;
  if (cat.error || roles.error) return <ErrorBox error={cat.error ?? roles.error} />;
  const modules = Object.entries(cat.data.modules) as [string, string][];
  const actions = Object.entries(cat.data.actions) as [string, string][];
  const role = roles.data.find((x: any) => x.id === sel) ?? null;
  const locked = role?.key === 'admin';
  const editing = draft && (draft.id === sel || (!draft.id && sel === null));
  const perms: Record<string, string[]> = editing ? draft.permissions : role?.permissions ?? {};
  const canEdit = draft ? (draft.id ? can('papeis', 'edit') : can('papeis', 'create')) && !locked : false;
  const toggle = (m: string, a: string) => {
    const cur = new Set(perms[m] ?? []);
    if (cur.has(a)) { cur.delete(a); if (a === 'view') cur.clear(); } else { cur.add(a); cur.add('view'); }
    setDraft({ ...draft, permissions: { ...perms, [m]: [...cur] } });
  };
  async function save() {
    setBusy(true);
    try {
      const body = { name: draft.name, permissions: Object.fromEntries(Object.entries(draft.permissions).filter(([, v]) => (v as string[]).length)) };
      const x = draft.id ? await api(`/roles/${draft.id}`, { method: 'PATCH', body }) : await api('/roles', { body });
      toast('Perfil salvo. As permissões valem imediatamente para quem usa este perfil.'); setDraft(null); setSel(x.id); roles.reload(); reload();
    } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  }
  return (
    <>
      <PageHeader title="Perfis de acesso" subtitle="Defina o que cada perfil pode ver e fazer em cada módulo. Sem permissão explícita, o acesso é negado."
        actions={can('papeis', 'create') && <Button onClick={() => { setSel(null); setDraft({ id: null, name: '', permissions: { dashboard: ['view'] } }); }}>Novo perfil</Button>} />
      <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
        <Card title="Perfis"><ul className="space-y-1">{roles.data.map((x: any) => (
          <li key={x.id}><button onClick={() => { setSel(x.id); setDraft(null); }} aria-current={sel === x.id} className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm ${sel === x.id ? 'bg-blue-50 font-medium text-navy' : 'hover:bg-slate-50'}`}>
            <span>{x.name}{x.system && <span className="ml-1 text-xs text-slate-500">(padrão)</span>}</span><span className="text-xs text-slate-500">{x._count.memberships}</span>
          </button></li>
        ))}</ul></Card>
        {!role && !editing ? <p className="text-sm text-slate-500">Selecione um perfil para ver a matriz de permissões.</p> : (
          <Card title={editing ? (draft.id ? `Editando: ${draft.name}` : 'Novo perfil') : role.name}
            actions={!editing && role && !locked && can('papeis', 'edit') ? <Button size="sm" variant="secondary" onClick={() => setDraft({ id: role.id, name: role.name, permissions: role.permissions ?? {} })}>Editar</Button>
              : !editing && role && !locked && can('papeis', 'delete') && !role.system ? null : null}>
            {locked && <p className="mb-3 text-sm"><Badge tone="blue">Protegido</Badge> O perfil Administrador tem acesso total e não pode ser alterado; o escritório precisa manter ao menos um administrador ativo.</p>}
            {editing && <div className="mb-4 max-w-sm"><Input label="Nome do perfil" required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Matriz de permissões</caption>
                <thead><tr><th scope="col" className="py-2 text-left">Módulo</th>{actions.map(([k, l]) => <th key={k} scope="col" className="px-2 py-2 text-center font-medium">{l}</th>)}</tr></thead>
                <tbody>{modules.map(([m, ml]) => (
                  <tr key={m} className="border-t border-slate-100">
                    <th scope="row" className="py-2 text-left font-normal">{ml}</th>
                    {actions.map(([a, al]) => {
                      const on = locked || (perms[m] ?? []).includes(a);
                      return <td key={a} className="px-2 text-center"><input type="checkbox" aria-label={`${ml}: ${al}`} checked={on} disabled={!editing || !canEdit} onChange={() => toggle(m, a)} className="h-4 w-4 accent-action" /></td>;
                    })}
                  </tr>
                ))}</tbody>
              </table>
            </div>
            {editing && <div className="mt-4 flex flex-wrap gap-2">
              <Button loading={busy} disabled={!draft.name.trim()} onClick={save}>Salvar</Button>
              <Button variant="secondary" onClick={() => setDraft(null)}>Cancelar</Button>
            </div>}
            {!editing && role && !role.system && can('papeis', 'delete') && (
              <Button className="mt-4" variant="ghost" onClick={async () => {
                if (!confirm(`Excluir o perfil ${role.name}?`)) return;
                try { await api(`/roles/${role.id}`, { method: 'DELETE' }); toast('Perfil excluído'); setSel(null); roles.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
              }}>Excluir perfil</Button>
            )}
            <p className="mt-4 text-xs text-slate-500">Marcar uma ação inclui “Visualizar”. Restrições por registro (privado, equipe, segredo de justiça) se aplicam além do perfil.</p>
          </Card>
        )}
      </div>
    </>
  );
}
