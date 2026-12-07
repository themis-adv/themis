'use client';

import { useState } from 'react';
import { Button, Card, Empty, ErrorBox, Loading, PageHeader, useApi, useToast } from '@/components/ui';
import { api, fmtDoc } from '@/lib/api';

// Deduplicação (04.04): o usuário compara e aprova; vínculos são preservados e a mesclagem pode ser desfeita.
export default function Duplicates() {
  const r = useApi('/contacts/duplicates');
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const row = (c: any) => [['Nome', c.name], ['Documento', fmtDoc(c.document)], ['E-mail', c.email ?? '—'], ['Telefone', c.phone ?? '—'], ['Criado em', new Date(c.createdAt).toLocaleDateString('pt-BR')]];
  return (
    <>
      <PageHeader title="Possíveis duplicados" back={{ href: '/contatos', label: 'Contatos' }} subtitle="Sugestões por e-mail, telefone ou nome idênticos. Escolha qual registro permanece." />
      {!r.data.length ? <Empty title="Nenhuma duplicidade sugerida" /> : (
        <div className="space-y-4">
          {r.data.map((d: any) => (
            <Card key={d.a.id + d.b.id} title={`Coincidência por ${d.reason}`}>
              <div className="grid gap-4 sm:grid-cols-2">
                {[d.a, d.b].map((c: any, i: number) => {
                  const other = i === 0 ? d.b : d.a;
                  return (
                    <div key={c.id} className="rounded-lg border border-slate-200 p-4">
                      <dl className="space-y-1 text-sm">{row(c).map(([k, v]) => <div key={k} className="flex gap-2"><dt className="w-24 text-slate-500">{k}</dt><dd>{v}</dd></div>)}</dl>
                      <Button size="sm" className="mt-3" loading={busy === c.id} onClick={async () => {
                        if (!confirm(`Manter "${c.name}" e mesclar o outro registro nele?`)) return;
                        setBusy(c.id);
                        try { await api('/contacts/merge', { body: { targetId: c.id, sourceId: other.id } }); toast('Contatos mesclados; é possível desfazer na ficha do registro mesclado.'); r.reload(); }
                        catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(null); }
                      }}>Manter este</Button>
                    </div>
                  );
                })}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
