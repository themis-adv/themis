import { providerFetch } from './http';

/**
 * Cliente da API Asaas v3. Hosts, cabeçalho access_token e rotas conferidos no pacote oficial
 * @asaasbr/n8n-nodes-asaas: /v3/customers, /v3/payments, /v3/payments/{id}/pixQrCode,
 * /v3/payments/{id}/refund, DELETE /v3/payments/{id}. O webhook envia o authToken configurado
 * no cabeçalho asaas-access-token.
 */
export const ASAAS_URLS = {
  sandbox: () => process.env.ASAAS_SANDBOX_URL ?? 'https://api-sandbox.asaas.com',
  producao: () => process.env.ASAAS_URL ?? 'https://api.asaas.com',
};

export type AsaasBilling = 'BOLETO' | 'PIX' | 'CREDIT_CARD' | 'UNDEFINED';
export interface AsaasPayment {
  id: string;
  customer: string;
  status: string; // PENDING, RECEIVED, CONFIRMED, OVERDUE, REFUNDED, RECEIVED_IN_CASH, DELETED…
  value: number;
  netValue?: number;
  billingType: AsaasBilling;
  dueDate: string;
  paymentDate?: string | null;
  clientPaymentDate?: string | null;
  confirmedDate?: string | null;
  invoiceUrl?: string | null;
  bankSlipUrl?: string | null;
  externalReference?: string | null;
  deleted?: boolean;
  refunds?: { value: number; status: string; dateCreated?: string }[] | null;
}

export class AsaasClient {
  constructor(private base: string, private apiKey: string) {}
  private h() { return { access_token: this.apiKey }; }
  private url(p: string) { return `${this.base}/v3${p}`; }

  ping() { return providerFetch('Asaas', this.url('/customers?limit=1'), { headers: this.h() }); }

  async findCustomer(externalReference: string, cpfCnpj?: string | null) {
    const q = new URLSearchParams({ externalReference, limit: '1' });
    const r = (await providerFetch('Asaas', this.url(`/customers?${q}`), { headers: this.h() })) as { data?: { id: string }[] };
    if (r.data?.[0]) return r.data[0].id;
    if (cpfCnpj) {
      const r2 = (await providerFetch('Asaas', this.url(`/customers?${new URLSearchParams({ cpfCnpj, limit: '1' })}`), { headers: this.h() })) as { data?: { id: string }[] };
      if (r2.data?.[0]) return r2.data[0].id;
    }
    return null;
  }

  async createCustomer(b: { name: string; cpfCnpj: string; email?: string | null; mobilePhone?: string | null; externalReference: string }) {
    const r = (await providerFetch('Asaas', this.url('/customers'), { method: 'POST', headers: this.h(), body: { ...b, notificationDisabled: true } })) as { id: string };
    return r.id;
  }

  createPayment(b: { customer: string; billingType: AsaasBilling; value: number; dueDate: string; description: string; externalReference: string }) {
    return providerFetch('Asaas', this.url('/payments'), { method: 'POST', headers: this.h(), body: b }) as Promise<AsaasPayment>;
  }

  getPayment(id: string) { return providerFetch('Asaas', this.url(`/payments/${encodeURIComponent(id)}`), { headers: this.h() }) as Promise<AsaasPayment>; }

  pixQrCode(id: string) { return providerFetch('Asaas', this.url(`/payments/${encodeURIComponent(id)}/pixQrCode`), { headers: this.h() }) as Promise<{ encodedImage?: string; payload?: string; expirationDate?: string }>; }

  deletePayment(id: string) { return providerFetch('Asaas', this.url(`/payments/${encodeURIComponent(id)}`), { method: 'DELETE', headers: this.h() }); }

  refund(id: string, value?: number, description?: string) {
    return providerFetch('Asaas', this.url(`/payments/${encodeURIComponent(id)}/refund`), { method: 'POST', headers: this.h(), body: { ...(value ? { value } : {}), ...(description ? { description } : {}) } }) as Promise<AsaasPayment>;
  }
}

/** Situação da cobrança no THEMIS a partir do status do Asaas. */
export function chargeStatus(p: AsaasPayment): 'pendente' | 'vencida' | 'recebida' | 'estornada' | 'cancelada' {
  if (p.deleted || p.status === 'DELETED') return 'cancelada';
  // Estorno/chargeback só conta quando concluído (REFUNDED); pedidos em andamento seguem como recebida,
  // com o status do provedor visível na cobrança.
  if (p.status === 'REFUNDED') return 'estornada';
  if (['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'].includes(p.status)) return 'recebida';
  if (p.status === 'OVERDUE') return 'vencida';
  return 'pendente';
}
