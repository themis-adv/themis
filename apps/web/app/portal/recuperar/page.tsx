'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { Button, Input } from '@/components/ui';
import { api } from '@/lib/api';

export default function PortalForgot() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  return (
    <AuthCard title="Redefinir senha do portal" footer={<Link href="/portal/entrar" className="text-action hover:underline">Voltar</Link>}>
      {sent ? <Notice tone="ok">Se houver uma conta do portal com este e-mail, enviamos um link válido por 30 minutos.</Notice> : (
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setLoading(true); try { await api('/portal/forgot', { body: { email } }); } finally { setSent(true); setLoading(false); } }}>
          <Input label="E-mail" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button type="submit" loading={loading} className="w-full">Enviar link</Button>
        </form>
      )}
    </AuthCard>
  );
}
