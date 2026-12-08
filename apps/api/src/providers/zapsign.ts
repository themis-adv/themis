import { providerFetch } from './http';

/**
 * Cliente da API ZapSign (v1). Endpoints e campos conferidos no pacote oficial
 * mcp-server-zapsign (publicado pela ZapSign): autenticação Bearer, POST/GET/DELETE /api/v1/docs/,
 * status do documento pending | signed | refused, signatários com token, sign_url e status.
 */
export const ZAPSIGN_URLS = {
  sandbox: () => process.env.ZAPSIGN_SANDBOX_URL ?? 'https://sandbox.api.zapsign.com.br',
  producao: () => process.env.ZAPSIGN_URL ?? 'https://api.zapsign.com.br',
};

export type ZapAuthMode = 'assinaturaTela' | 'tokenEmail' | 'assinaturaTela-tokenEmail' | 'tokenSms' | 'assinaturaTela-tokenSms' | 'tokenWhatsapp' | 'assinaturaTela-tokenWhatsapp';

export interface ZapSigner {
  token: string;
  name: string;
  email?: string;
  status: string; // new, link-opened, signed, refused…
  sign_url?: string;
  signed_at?: string | null;
  times_viewed?: number;
}
export interface ZapDoc {
  token: string;
  name: string;
  status: 'pending' | 'signed' | 'refused' | string;
  external_id?: string | null;
  original_file?: string | null;
  signed_file?: string | null;
  date_limit_to_sign?: string | null;
  signers: ZapSigner[];
}

export class ZapSignClient {
  constructor(private base: string, private apiKey: string) {}
  private h() { return { Authorization: `Bearer ${this.apiKey}` }; }

  /** Teste de credencial: lista a primeira página de documentos. */
  ping() { return providerFetch('ZapSign', `${this.base}/api/v1/docs/?page=1`, { headers: this.h() }); }

  create(b: {
    name: string; base64_pdf: string; external_id: string; date_limit_to_sign?: string; lang?: string;
    signers: { name: string; email?: string; phone_country?: string; phone_number?: string; auth_mode: ZapAuthMode; send_automatic_email: boolean; lock_name?: boolean; lock_email?: boolean; external_id?: string; qualification?: string; custom_message?: string }[];
  }) {
    return providerFetch('ZapSign', `${this.base}/api/v1/docs/`, { method: 'POST', headers: this.h(), body: { lang: 'pt-br', ...b }, timeoutMs: 60_000 }) as Promise<ZapDoc>;
  }

  get(token: string) { return providerFetch('ZapSign', `${this.base}/api/v1/docs/${encodeURIComponent(token)}/`, { headers: this.h() }) as Promise<ZapDoc>; }

  remove(token: string) { return providerFetch('ZapSign', `${this.base}/api/v1/docs/${encodeURIComponent(token)}/`, { method: 'DELETE', headers: this.h() }); }

  /** Baixa o PDF assinado (URL temporária devolvida pela API). Só aceita https (ou o servidor de testes). */
  async download(url: string) {
    const u = new URL(url);
    if (u.protocol !== 'https:' && !(process.env.NODE_ENV === 'test' && u.hostname === '127.0.0.1')) throw new Error('URL de arquivo inválida');
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`download do PDF assinado falhou (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error('o arquivo assinado não é um PDF');
    return buf;
  }
}
