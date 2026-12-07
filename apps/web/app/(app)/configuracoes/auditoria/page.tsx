'use client';

import { useState } from 'react';
import { useMembers } from '@/components/members';
import { ACTION_LABELS, Badge, Button, Card, ErrorBox, Loading, PageHeader, Pagination, Select, Table, useApi } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';

const ENTITIES = [['organization', 'Escritório'], ['membership', 'Membros'], ['role', 'Perfis'], ['team', 'Equipes'], ['user', 'Usuários'], ['contact', 'Contatos'], ['lead', 'Leads'], ['attendance', 'Atendimentos'], ['proposal', 'Propostas'], ['case', 'Casos'], ['process', 'Processos']];

// 03.05 Trilha de auditoria imutável com verificação de integridade
export default function Audit() {
  const { options } = useMembers();
  const [f, setF] = useState({ entityType: '', actorId: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v).map(([k, v]) => [k, String(v)]));
  const r = useApi(`/audit?${qs}`, [qs.toString()]);
  const [check, setCheck] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <PageHeader title="Auditoria" subtitle="Registros encadeados por hash: não podem ser alterados nem excluídos pela aplicação. Dados sensíveis aparecem mascarados."
        actions={<Button variant="secondary" loading={busy} onClick={async () => { setBusy(true); try { setCheck(await api('/audit/verify')); } catch (e) { setCheck({ error: (e as Error).message }); } finally { setBusy(false); } }}>Verificar integridade</Button>} />
      {check && (
        <div role="status" className={`mb-4 rounded-lg border p-3 text-sm ${check.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
          {check.error ? `Não foi possível verificar: ${check.error}` : check.ok ? `Cadeia íntegra: ${check.checked} registro(s) verificados.` : `Inconsistência encontrada no registro ${check.brokenAt} (após ${check.checked} verificados). Acione o responsável técnico.`}
        </div>
      )}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Select label="Tipo de registro" value={f.entityType} placeholder="Todos" onChange={(e) => setF({ ...f, entityType: e.target.value, page: 1 })} options={ENTITIES.map(([value, label]) => ({ value, label }))} />
        <Select label="Autor" value={f.actorId} placeholder="Todos" onChange={(e) => setF({ ...f, actorId: e.target.value, page: 1 })} options={options} />
      </div>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : (
        <Card>
          <Table head={['Nº', 'Data', 'Autor', 'Ação', 'Registro', 'IP', 'Detalhes']}>{r.data.rows.map((x: any) => (
            <tr key={x.id}>
              <td className="tabular-nums">{x.seq}</td><td className="whitespace-nowrap">{fmtDate(x.createdAt, true)}</td><td>{x.actorName ?? <Badge>Sistema</Badge>}</td>
              <td>{ACTION_LABELS[x.action] ?? x.action}</td><td className="text-xs">{x.entityType}{x.entityId ? ` · ${x.entityId.slice(0, 8)}` : ''}</td><td className="text-xs">{x.ip ?? '—'}</td>
              <td>{x.changes && Object.keys(x.changes).length > 0 ? <details className="text-xs"><summary className="cursor-pointer">ver</summary><pre className="max-w-md overflow-x-auto whitespace-pre-wrap">{JSON.stringify(x.changes, null, 2)}</pre></details> : '—'}</td>
            </tr>
          ))}</Table>
          <Pagination page={f.page} pageSize={25} total={r.data.total} onPage={(p) => setF({ ...f, page: p })} />
        </Card>
      )}
    </>
  );
}
