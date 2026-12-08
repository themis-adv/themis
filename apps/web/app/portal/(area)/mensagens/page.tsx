'use client';

import { useState } from 'react';
import { Button, Card, Empty, ErrorBox, Loading, Textarea, useApi, useToast } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { usePortalMe } from '@/components/portal-me';

export default function PortalMessages() {
  const me = usePortalMe();
  const r = useApi('/portal/messages');
  const toast = useToast();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  return (
    <>
      <h1 className="text-xl font-semibold text-navy">Mensagens</h1>
      <Card>
        {!r.data.length ? <Empty title="Nenhuma mensagem ainda" /> : (
          <ol className="space-y-3">{r.data.map((m: any) => (
            <li key={m.id} className={`max-w-[85%] rounded-xl p-3 text-sm ${m.direction === 'entrada' ? 'ml-auto bg-blue-50' : 'bg-slate-100'}`}>
              <p className="text-xs text-slate-500">{m.direction === 'entrada' ? 'Você' : me.organization} · {fmtDate(m.createdAt, true)}</p>
              {m.subject && <p className="font-medium">{m.subject}</p>}
              <p className="whitespace-pre-line">{m.body}</p>
            </li>
          ))}</ol>
        )}
      </Card>
      <Card title="Nova mensagem">
        <Textarea label="Mensagem" rows={4} value={body} onChange={(e) => setBody(e.target.value)} hint="Não envie senhas ou dados de cartão por aqui." />
        <div className="mt-3 flex justify-end"><Button loading={busy} disabled={!body.trim()} onClick={async () => {
          setBusy(true);
          try { await api('/portal/messages', { body: { body } }); setBody(''); r.reload(); } catch (e) { toast((e as Error).message, 'erro'); } finally { setBusy(false); }
        }}>Enviar</Button></div>
      </Card>
    </>
  );
}
