'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { Button, Input } from '@/components/ui';
import { api } from '@/lib/api';

export default function Forgot() {
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  return (
    <AuthCard title="Recuperar acesso" subtitle="Enviaremos um link de uso único, válido por 30 minutos." footer={<Link href="/entrar" className="text-action hover:underline">Voltar ao login</Link>}>
      {msg && <Notice tone="ok">{msg}</Notice>}
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setLoading(true);
        try { const r = await api('/auth/forgot-password', { body: { email } }); setMsg(r.message); } finally { setLoading(false); }
      }}>
        <Input label="E-mail" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button type="submit" loading={loading} className="w-full">Enviar link</Button>
      </form>
    </AuthCard>
  );
}
