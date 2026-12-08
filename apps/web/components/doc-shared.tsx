'use client';

import { useState } from 'react';
import { Button, Checkbox, Input, Modal, Select, Textarea, useToast } from './ui';
import { api } from '@/lib/api';

export const CATEGORIES = ['procuracao', 'contrato', 'peca', 'prova', 'documento_pessoal', 'comprovante', 'correspondencia', 'outro'];
export const TEMPLATE_KINDS = ['peca', 'procuracao', 'contrato', 'aditivo', 'distrato', 'declaracao', 'outro'];
export const REVIEW_TONE: Record<string, 'neutral' | 'atencao' | 'green'> = { rascunho: 'neutral', em_revisao: 'atencao', revisada: 'green' };

export function ShareModal({ open, onClose, documentIds, contactId, defaultTitle }: { open: boolean; onClose: () => void; documentIds: string[]; contactId?: string | null; defaultTitle: string }) {
  const toast = useToast();
  const [f, setF] = useState({ title: defaultTitle, recipientEmail: '', expiresInDays: 7, allowUpload: false, sendEmail: false });
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const create = async () => {
    setBusy(true);
    try {
      const r = await api('/shares', { body: { ...f, documentIds, contactId: contactId ?? null, recipientEmail: f.recipientEmail || null } });
      setUrl(r.url);
      toast(r.emailed ? 'Link criado e enviado por e-mail' : 'Link criado');
    } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={() => { setUrl(null); onClose(); }} title="Compartilhar com o cliente" footer={!url && <Button loading={busy} onClick={create}>Criar link</Button>}>
      {url ? (
        <div className="space-y-2 text-sm">
          <p>Copie o link agora: ele não será mostrado de novo.</p>
          <Textarea label="Link" readOnly value={url} rows={2} onFocus={(e) => e.currentTarget.select()} />
          <Button size="sm" variant="secondary" onClick={() => navigator.clipboard.writeText(url).then(() => toast('Copiado'))}>Copiar</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Input label="Título do link" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required />
          <Input label="E-mail do destinatário" type="email" value={f.recipientEmail} onChange={(e) => setF({ ...f, recipientEmail: e.target.value })} />
          <Select label="Validade" value={String(f.expiresInDays)} onChange={(e) => setF({ ...f, expiresInDays: Number(e.target.value) })} options={[1, 3, 7, 15, 30].map((d) => ({ value: String(d), label: `${d} dia(s)` }))} />
          <Checkbox label="Permitir que o cliente envie arquivos por este link" checked={f.allowUpload} onChange={(e) => setF({ ...f, allowUpload: e.target.checked })} />
          <Checkbox label="Enviar o link por e-mail" checked={f.sendEmail} disabled={!f.recipientEmail} onChange={(e) => setF({ ...f, sendEmail: e.target.checked })} />
          <p className="text-xs text-slate-500">Só documentos marcados como compartilháveis, não sigilosos e (no caso de minutas) já revisados podem ir no link. O link expira e pode ser revogado a qualquer momento; cada acesso fica registrado.</p>
        </div>
      )}
    </Modal>
  );
}
