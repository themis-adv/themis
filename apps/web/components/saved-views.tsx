'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Button, Checkbox, Input, Modal, useApi, useToast } from './ui';

/** Vistas salvas (02.04): guarda só filtros; compartilhar não concede acesso adicional. */
export function SavedViews({ entity, filters, onApply }: { entity: string; filters: Record<string, string>; onApply: (f: Record<string, string>) => void }) {
  const views = useApi(`/views/${entity}`);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {views.data?.map((v: any) => (
        <span key={v.id} className="inline-flex items-center rounded-full border border-slate-200 bg-white text-xs dark:border-slate-700 dark:bg-slate-900">
          <button className="px-3 py-1 hover:text-action" onClick={() => onApply(v.filters)}>{v.name}{v.shared ? ' ·  compartilhada' : ''}</button>
          <button aria-label={`Excluir vista ${v.name}`} className="pr-2 text-slate-400 hover:text-critical" onClick={async () => { try { await api(`/views/item/${v.id}`, { method: 'DELETE' }); views.reload(); } catch (e) { toast((e as Error).message, 'erro'); } }}>×</button>
        </span>
      ))}
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>Salvar vista</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Salvar vista"
        footer={<Button onClick={async () => { await api(`/views/${entity}`, { body: { name, filters, shared } }); setOpen(false); setName(''); views.reload(); toast('Vista salva'); }}>Salvar</Button>}>
        <div className="space-y-3">
          <Input label="Nome da vista" value={name} onChange={(e) => setName(e.target.value)} />
          <Checkbox label="Compartilhar com o escritório (cada pessoa continua vendo só o que pode acessar)" checked={shared} onChange={(e) => setShared(e.target.checked)} />
          <pre className="rounded bg-slate-50 p-2 text-xs dark:bg-slate-800">{JSON.stringify(filters, null, 2)}</pre>
        </div>
      </Modal>
    </div>
  );
}
