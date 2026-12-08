'use client';

import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Button, useApi, useToast } from './ui';

/** Anexos de tarefa, prazo, publicação ou compromisso. Download sempre passa pela checagem de permissão da API. */
export function Attachments({ type, id, canUpload, onUploaded }: { type: 'task' | 'deadline' | 'publication' | 'event' | 'fin_entry'; id: string; canUpload: boolean; onUploaded?: (att: any) => void }) {
  const r = useApi<any[]>(`/attachments/${type}/${id}`);
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (f: File) => {
    const form = new FormData();
    form.append('file', f);
    setBusy(true);
    try { const att = await api(`/attachments/${type}/${id}`, { form }); toast('Arquivo anexado'); r.reload(); onUploaded?.(att); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); if (ref.current) ref.current.value = ''; }
  };
  return (
    <div className="space-y-2 text-sm">
      {!r.data?.length ? <p className="text-slate-500">Nenhum anexo.</p> : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {r.data.map((a) => <li key={a.id} className="flex justify-between py-1.5"><a className="text-action hover:underline" href={`/api/attachments/file/${a.id}`}>{a.filename}</a><span className="text-xs text-slate-500">{Math.ceil(a.size / 1024)} KB</span></li>)}
        </ul>
      )}
      {canUpload && (
        <>
          <input ref={ref} type="file" className="sr-only" id={`up-${type}-${id}`} accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.odt,.txt" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          <Button size="sm" variant="secondary" loading={busy} onClick={() => ref.current?.click()}>Anexar arquivo</Button>
          <p className="text-xs text-slate-500">PDF, imagem, DOCX, XLSX, ODT ou TXT.</p>
        </>
      )}
    </div>
  );
}
