'use client';

import { useEffect, useState } from 'react';
import { useSession } from '@/components/session';
import { Button, Card, ErrorBox, Input, Loading, PageHeader, useApi, useToast } from '@/components/ui';
import { api } from '@/lib/api';

const AUTO = ['Prazos', 'Tarefas', 'Honorários e valores a receber', 'Documentos em revisão', 'Comunicação ao cliente', 'Processos do caso (para casos)'];

// 19.01 Itens manuais do checklist de encerramento.
export default function ClosureSettings() {
  const { can } = useSession();
  const toast = useToast();
  const r = useApi('/closure/settings');
  const [items, setItems] = useState<{ key: string; label: string }[]>([]);
  useEffect(() => { if (r.data) setItems(r.data.items); }, [r.data]);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const edit = can('configuracoes', 'edit');
  const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
  return (
    <>
      <PageHeader title="Checklist de encerramento" />
      <Card title="Verificados automaticamente">
        <ul className="list-disc pl-5 text-sm text-slate-700">{AUTO.map((a) => <li key={a}>{a}</li>)}</ul>
      </Card>
      <Card title="Confirmações manuais">
        <p className="mb-3 text-xs text-slate-500">Quem encerra precisa marcar cada item ou justificar a exceção. {r.data.isDefault && 'Usando a lista padrão.'}</p>
        <ul className="space-y-2">{items.map((it, i) => (
          <li key={i} className="flex items-end gap-2">
            <div className="flex-1"><Input label={`Item ${i + 1}`} disabled={!edit} value={it.label} onChange={(e) => setItems(items.map((x, j) => (j === i ? { key: x.key || slug(e.target.value), label: e.target.value } : x)))} /></div>
            {edit && <Button variant="ghost" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remover</Button>}
          </li>
        ))}</ul>
        {edit && <div className="mt-4 flex gap-2">
          <Button variant="secondary" onClick={() => setItems([...items, { key: '', label: '' }])}>Adicionar item</Button>
          <Button onClick={async () => {
            try { await api('/closure/settings', { method: 'PUT', body: { items: items.filter((x) => x.label.trim()).map((x) => ({ key: x.key || slug(x.label), label: x.label.trim() })) } }); toast('Checklist salvo'); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); }
          }}>Salvar</Button>
        </div>}
      </Card>
    </>
  );
}
