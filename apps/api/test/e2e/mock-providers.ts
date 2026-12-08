import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';

/**
 * Servidor HTTP que imita as rotas usadas da API ZapSign (/api/v1/docs) e da API Asaas (/v3).
 * Serve só para os testes: o estado é mudado pelo próprio teste (ex.: marcar documento como
 * assinado ou cobrança como paga), como faria o provedor real.
 */
export const VALID_KEY = 'chave-de-teste-valida-0001';
export const SIGNED_PDF = Buffer.from('%PDF-1.4\n% assinado\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

export interface MockDoc { token: string; name: string; status: string; external_id: string; signed_file: string | null; signers: { token: string; name: string; email: string; status: string; sign_url: string; signed_at: string | null; auth_mode: string }[]; pdfBytes: number }
export interface MockPayment { id: string; customer: string; status: string; value: number; netValue: number; billingType: string; dueDate: string; paymentDate: string | null; invoiceUrl: string; bankSlipUrl: string | null; externalReference: string; deleted: boolean; refunds: { value: number; status: string }[] | null }

export class MockProviders {
  server!: Server;
  base = '';
  docs = new Map<string, MockDoc>();
  customers: { id: string; name: string; cpfCnpj: string; externalReference: string }[] = [];
  payments = new Map<string, MockPayment>();
  calls: { method: string; path: string }[] = [];
  failNextCreate = false;
  private n = 0;

  async start() {
    this.server = createServer((req, res) => this.handle(req).then(
      ({ status, body, raw }) => {
        if (raw) { res.writeHead(status, { 'content-type': 'application/pdf' }); res.end(raw); return; }
        res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body ?? {}));
      },
      (e) => { res.writeHead(500); res.end(String(e)); },
    ));
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    process.env.ZAPSIGN_SANDBOX_URL = this.base;
    process.env.ASAAS_SANDBOX_URL = this.base;
    return this;
  }
  stop() { return new Promise<void>((r) => this.server.close(() => r())); }

  private async body(req: IncomingMessage) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const t = Buffer.concat(chunks).toString();
    return t ? JSON.parse(t) : {};
  }

  private async handle(req: IncomingMessage): Promise<{ status: number; body?: unknown; raw?: Buffer }> {
    const url = new URL(req.url!, 'http://x');
    const path = url.pathname;
    this.calls.push({ method: req.method!, path });
    if (path === '/files/signed.pdf') return { status: 200, raw: SIGNED_PDF };

    // ---------------- ZapSign ----------------
    if (path.startsWith('/api/v1/docs')) {
      if (req.headers.authorization !== `Bearer ${VALID_KEY}`) return { status: 401, body: { detail: 'Token inválido' } };
      const tok = path.split('/')[4];
      if (req.method === 'GET' && !tok) return { status: 200, body: { count: this.docs.size, results: [] } };
      if (req.method === 'POST' && !tok) {
        const b = await this.body(req);
        if (this.failNextCreate) { this.failNextCreate = false; return { status: 400, body: { detail: 'PDF inválido' } }; }
        const pdf = Buffer.from(b.base64_pdf, 'base64');
        if (pdf.subarray(0, 5).toString() !== '%PDF-') return { status: 400, body: { detail: 'base64_pdf não é PDF' } };
        const token = `doc-${++this.n}`;
        const d: MockDoc = {
          token, name: b.name, status: 'pending', external_id: b.external_id, signed_file: null, pdfBytes: pdf.length,
          signers: b.signers.map((s: any, i: number) => ({ token: `${token}-s${i}`, name: s.name, email: s.email, status: 'new', sign_url: `https://app.zapsign.test/verificar/${token}-s${i}`, signed_at: null, auth_mode: s.auth_mode })),
        };
        this.docs.set(token, d);
        return { status: 200, body: d };
      }
      const d = this.docs.get(tok);
      if (!d) return { status: 404, body: { detail: 'Não encontrado' } };
      if (req.method === 'GET') return { status: 200, body: d };
      if (req.method === 'DELETE') { this.docs.delete(tok); return { status: 200, body: { message: 'ok' } }; }
    }

    // ---------------- Asaas ----------------
    if (path.startsWith('/v3/')) {
      if (req.headers.access_token !== VALID_KEY) return { status: 401, body: { errors: [{ code: 'invalid_access_token', description: 'Chave inválida' }] } };
      const parts = path.split('/').slice(2); // ['customers'] | ['payments', id, 'refund']
      if (parts[0] === 'customers') {
        if (req.method === 'GET') {
          const ref = url.searchParams.get('externalReference');
          const doc = url.searchParams.get('cpfCnpj');
          return { status: 200, body: { data: this.customers.filter((c) => (!ref || c.externalReference === ref) && (!doc || c.cpfCnpj === doc)).slice(0, 1) } };
        }
        const b = await this.body(req);
        const c = { id: `cus_${++this.n}`, name: b.name, cpfCnpj: b.cpfCnpj, externalReference: b.externalReference };
        this.customers.push(c);
        return { status: 200, body: c };
      }
      if (parts[0] === 'payments') {
        if (req.method === 'POST' && !parts[1]) {
          const b = await this.body(req);
          if (!this.customers.find((c) => c.id === b.customer)) return { status: 400, body: { errors: [{ description: 'Cliente inexistente' }] } };
          const p: MockPayment = { id: `pay_${++this.n}`, customer: b.customer, status: 'PENDING', value: b.value, netValue: b.value - 1.99, billingType: b.billingType, dueDate: b.dueDate, paymentDate: null, invoiceUrl: `https://sandbox.asaas.test/i/${this.n}`, bankSlipUrl: b.billingType === 'BOLETO' ? `https://sandbox.asaas.test/b/${this.n}` : null, externalReference: b.externalReference, deleted: false, refunds: null };
          this.payments.set(p.id, p);
          return { status: 200, body: p };
        }
        const p = this.payments.get(parts[1]);
        if (!p) return { status: 404, body: { errors: [{ description: 'Cobrança não encontrada' }] } };
        if (parts[2] === 'pixQrCode') return { status: 200, body: { encodedImage: 'iVBOR', payload: `00020126pix-${p.id}`, expirationDate: '2099-01-01 23:59:59' } };
        if (parts[2] === 'refund') {
          if (p.status !== 'RECEIVED' && p.status !== 'CONFIRMED') return { status: 400, body: { errors: [{ description: 'Cobrança não recebida' }] } };
          p.status = 'REFUND_REQUESTED';
          return { status: 200, body: p };
        }
        if (req.method === 'GET') return { status: 200, body: p };
        if (req.method === 'DELETE') { p.deleted = true; p.status = 'DELETED'; return { status: 200, body: { deleted: true, id: p.id } }; }
      }
    }
    return { status: 404, body: { detail: 'rota desconhecida' } };
  }

  // Ações "do lado do provedor"
  sign(token: string) {
    const d = this.docs.get(token)!;
    d.status = 'signed';
    d.signed_file = `${this.base}/files/signed.pdf`;
    d.signers.forEach((s) => { s.status = 'signed'; s.signed_at = new Date().toISOString(); });
  }
  refuse(token: string) { const d = this.docs.get(token)!; d.signers[0].status = 'refused'; }
  pay(id: string, date = new Date().toISOString().slice(0, 10)) { const p = this.payments.get(id)!; p.status = 'RECEIVED'; p.paymentDate = date; }
  refundDone(id: string) { const p = this.payments.get(id)!; p.status = 'REFUNDED'; p.refunds = [{ value: p.value, status: 'DONE' }]; }
}
