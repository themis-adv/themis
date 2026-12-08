import { connect } from 'node:net';

/**
 * Antivírus (13.01) via ClamAV (clamd, protocolo INSTREAM).
 * Sem CLAMAV_HOST o arquivo é aceito e marcado "nao_verificado" — nunca "limpo".
 */
export const antivirusConfigured = () => !!process.env.CLAMAV_HOST;

export type ScanResult = { status: 'limpo' } | { status: 'infectado'; signature: string } | { status: 'nao_verificado'; reason: string };

export function scan(buf: Buffer, timeoutMs = 15_000): Promise<ScanResult> {
  if (!antivirusConfigured()) return Promise.resolve({ status: 'nao_verificado', reason: 'Antivírus não configurado (CLAMAV_HOST)' });
  return new Promise((resolve, reject) => {
    const sock = connect({ host: process.env.CLAMAV_HOST!, port: Number(process.env.CLAMAV_PORT ?? 3310) });
    let out = '';
    sock.setTimeout(timeoutMs, () => { sock.destroy(); reject(new Error('Antivírus não respondeu a tempo')); });
    sock.on('error', (e) => reject(new Error(`Antivírus indisponível: ${e.message}`)));
    sock.on('data', (d) => { out += d.toString('utf8'); });
    sock.on('end', () => {
      const msg = out.replace(/\0/g, '').trim();
      if (/:\s*OK$/.test(msg)) resolve({ status: 'limpo' });
      else if (/FOUND$/.test(msg)) resolve({ status: 'infectado', signature: msg.replace(/^stream:\s*/, '').replace(/\s*FOUND$/, '') });
      else reject(new Error(`Resposta inesperada do antivírus: ${msg.slice(0, 120)}`));
    });
    sock.on('connect', () => {
      sock.write('zINSTREAM\0');
      for (let i = 0; i < buf.length; i += 64 * 1024) {
        const chunk = buf.subarray(i, i + 64 * 1024);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(chunk.length);
        sock.write(len);
        sock.write(chunk);
      }
      sock.write(Buffer.alloc(4));
    });
  });
}
