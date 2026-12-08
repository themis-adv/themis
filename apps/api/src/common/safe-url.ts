import { BadRequestException } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Endereços privados, locais e de metadados de nuvem (proteção contra SSRF em webhooks de saída). */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const x = ip.toLowerCase();
    if (x === '::1' || x === '::' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80')) return true;
    const m = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return m ? isPrivateAddress(m[1]) : false;
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/**
 * Valida a URL de destino: HTTPS obrigatório e nenhum endereço interno. WEBHOOK_ALLOW_PRIVATE=1
 * libera HTTP e rede local — só para desenvolvimento e testes.
 */
export async function assertSafeUrl(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { throw new BadRequestException('URL inválida'); }
  const dev = process.env.WEBHOOK_ALLOW_PRIVATE === '1';
  if (u.protocol !== 'https:' && !(dev && u.protocol === 'http:')) throw new BadRequestException('Use uma URL https://');
  if (u.username || u.password) throw new BadRequestException('A URL não pode conter usuário ou senha');
  if (dev) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => { throw new BadRequestException('Não foi possível resolver o endereço'); })).map((x) => x.address);
  if (!addrs.length || addrs.some(isPrivateAddress)) throw new BadRequestException('Endereço interno ou privado não é permitido');
  return u;
}
