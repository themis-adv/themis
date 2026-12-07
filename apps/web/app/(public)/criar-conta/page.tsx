'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AuthCard, Notice } from '@/components/auth-card';
import { Button, Checkbox, fieldErrors, Input } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

export default function Signup() {
  const [f, setF] = useState({ name: '', email: '', password: '', orgName: '', acceptTerms: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  if (done) return <AuthCard title="Confirme seu e-mail" subtitle={`Enviamos um link para ${f.email}. Ele expira em 24 horas.`}><p className="text-sm text-slate-600">Depois de confirmar, o escritório “{f.orgName}” é criado e você entra como administrador.</p></AuthCard>;
  return (
    <AuthCard title="Criar conta" subtitle="Cadastre-se como advogado ou administrador do escritório." footer={<>Já tem conta? <Link href="/entrar" className="text-action hover:underline">Entrar</Link></>}>
      {error && <Notice tone="erro">{error}</Notice>}
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setLoading(true); setErrors({}); setError(null);
        try { await api('/auth/signup', { body: f }); setDone(true); }
        catch (err) { setErrors(fieldErrors(err)); setError((err as ApiError).message); } finally { setLoading(false); }
      }}>
        <Input label="Seu nome" autoComplete="name" required value={f.name} error={errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Input label="E-mail" type="email" autoComplete="email" required value={f.email} error={errors.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Input label="Senha" type="password" autoComplete="new-password" required minLength={10} hint="Mínimo de 10 caracteres, com letras e números." value={f.password} error={errors.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <Input label="Nome do escritório" required value={f.orgName} error={errors.orgName} onChange={(e) => setF({ ...f, orgName: e.target.value })} />
        <Checkbox label={<>Li e aceito os termos de uso e a política de privacidade.</>} checked={f.acceptTerms} onChange={(e) => setF({ ...f, acceptTerms: e.target.checked })} />
        {errors.acceptTerms && <p className="text-xs text-critical">{errors.acceptTerms}</p>}
        <Button type="submit" loading={loading} className="w-full">Criar conta</Button>
      </form>
    </AuthCard>
  );
}
