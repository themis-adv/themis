import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';

/** Envio real por SMTP. Em desenvolvimento, use o Mailpit do docker-compose. */
@Injectable()
export class MailService {
  private readonly log = new Logger('Mail');
  private transporter: Transporter | null = null;

  private get t() {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      });
    }
    return this.transporter;
  }

  async send(to: string, subject: string, text: string, html?: string) {
    if (!process.env.SMTP_HOST) {
      this.log.warn(`SMTP não configurado; e-mail "${subject}" não enviado.`);
      return { sent: false };
    }
    await this.t.sendMail({ from: process.env.MAIL_FROM, to, subject, text, html: html ?? wrap(text) });
    return { sent: true };
  }
}

function wrap(text: string) {
  const esc = text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const linked = esc.replace(/(https?:\/\/[^\s]+)/g, '<a href="$1" style="color:#2563EB">$1</a>');
  return `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:auto;color:#0B1F3A">
  <div style="background:#0B1F3A;color:#fff;padding:16px 20px;font-weight:600;letter-spacing:.08em">THEMIS</div>
  <div style="padding:20px;white-space:pre-line;line-height:1.5">${linked}</div></div>`;
}
