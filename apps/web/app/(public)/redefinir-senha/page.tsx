'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { Button, fieldErrors, Input } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

function Reset() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  return (
    <AuthCard title="Nova senha" subtitle="Todas as sessões abertas serão encerradas.">
      {error && <Notice tone="erro">{error}</Notice>}
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setError(null);
        if (password !== confirm) { setErrors({ confirm: 'As senhas não conferem' }); return; }
        setLoading(true);
        try { await api('/auth/reset-password', { body: { token, password } }); router.push('/entrar?redefinida=1'); }
        catch (err) { setErrors(fieldErrors(err)); setError((err as ApiError).message); } finally { setLoading(false); }
      }}>
        <Input label="Nova senha" type="password" autoComplete="new-password" required hint="Mínimo de 10 caracteres, com letras e números." value={password} error={errors.password} onChange={(e) => setPassword(e.target.value)} />
        <Input label="Confirmar senha" type="password" autoComplete="new-password" required value={confirm} error={errors.confirm} onChange={(e) => setConfirm(e.target.value)} />
        <Button type="submit" loading={loading} className="w-full">Salvar senha</Button>
      </form>
    </AuthCard>
  );
}
export default function Page() { return <Suspense><Reset /></Suspense>; }
