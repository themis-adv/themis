import { BadRequestException } from '@nestjs/common';

/** Proteção antirrobô (Cloudflare Turnstile). Sem TURNSTILE_SECRET_KEY, a verificação é desligada e vale só o rate limit. */
export async function verifyTurnstile(token: string | undefined, ip: string | null) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return;
  if (!token) throw new BadRequestException('Confirme que você não é um robô');
  const body = new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) });
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const j = (await r.json()) as { success: boolean };
  if (!j.success) throw new BadRequestException('Verificação antirrobô falhou');
}
