'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { Button, Input } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

function Mfa() {
  const router = useRouter();
  const sp = useSearchParams();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  return (
    <AuthCard title="Verificação em duas etapas" subtitle="Digite o código de 6 dígitos do seu aplicativo autenticador.">
      {error && <Notice tone="erro">{error}</Notice>}
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setLoading(true); setError(null);
        try { await api('/auth/mfa/verify', { body: { code } }); router.push(sp.get('voltar') ?? '/painel'); }
        catch (err) { setError((err as ApiError).message); } finally { setLoading(false); }
      }}>
        <Input label="Código" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,8}" required value={code} onChange={(e) => setCode(e.target.value)} />
        <Button type="submit" loading={loading} className="w-full">Confirmar</Button>
      </form>
    </AuthCard>
  );
}
export default function Page() { return <Suspense><Mfa /></Suspense>; }
