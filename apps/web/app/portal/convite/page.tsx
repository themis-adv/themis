'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { Button, fieldErrors, Input } from '@/components/ui';
import { api } from '@/lib/api';

// Convite e redefinição usam o mesmo link de uso único.
function Accept() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const [pw, setPw] = useState({ password: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  return (
    <AuthCard title="Criar senha do portal" subtitle="Use no mínimo 10 caracteres, misturando letras e números.">
      {error && <Notice tone="erro">{error}</Notice>}
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setError(null); setErrors({});
        if (pw.password !== pw.confirm) { setErrors({ confirm: 'As senhas não conferem' }); return; }
        setLoading(true);
        try { await api('/portal/accept-invite', { body: { token, password: pw.password } }); router.push('/portal'); }
        catch (err) { setErrors(fieldErrors(err)); setError((err as Error).message); } finally { setLoading(false); }
      }}>
        <Input label="Nova senha" type="password" autoComplete="new-password" required value={pw.password} error={errors.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} />
        <Input label="Confirme a senha" type="password" autoComplete="new-password" required value={pw.confirm} error={errors.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
        <Button type="submit" loading={loading} className="w-full" disabled={!token}>Salvar e entrar</Button>
      </form>
    </AuthCard>
  );
}
export default function Page() { return <Suspense><Accept /></Suspense>; }
