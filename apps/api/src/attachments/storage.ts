import { BadRequestException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

/** Tipos aceitos e assinatura (magic bytes) exigida; null = texto/sem assinatura fixa. */
const TYPES: Record<string, { ext: string[]; magic: number[][] | null }> = {
  'application/pdf': { ext: ['pdf'], magic: [[0x25, 0x50, 0x44, 0x46]] },
  'image/png': { ext: ['png'], magic: [[0x89, 0x50, 0x4e, 0x47]] },
  'image/jpeg': { ext: ['jpg', 'jpeg'], magic: [[0xff, 0xd8, 0xff]] },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: ['docx'], magic: [[0x50, 0x4b, 0x03, 0x04]] },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { ext: ['xlsx'], magic: [[0x50, 0x4b, 0x03, 0x04]] },
  'application/vnd.oasis.opendocument.text': { ext: ['odt'], magic: [[0x50, 0x4b, 0x03, 0x04]] },
  'text/plain': { ext: ['txt'], magic: null },
};

export const ALLOWED_MIME = Object.keys(TYPES);
export const maxBytes = () => Number(process.env.ATTACHMENT_MAX_MB ?? 20) * 1024 * 1024;
const root = () => resolve(process.env.STORAGE_DIR ?? './storage');

export interface Upload { originalname: string; mimetype: string; size: number; buffer: Buffer }

export function validateUpload(f: Upload | undefined) {
  if (!f?.buffer?.length) throw new BadRequestException('Arquivo ausente ou vazio');
  if (f.size > maxBytes()) throw new BadRequestException(`Arquivo acima do limite de ${process.env.ATTACHMENT_MAX_MB ?? 20} MB`);
  const t = TYPES[f.mimetype];
  if (!t) throw new BadRequestException('Tipo de arquivo não permitido (aceitos: PDF, PNG, JPEG, DOCX, XLSX, ODT, TXT)');
  const ext = f.originalname.split('.').pop()?.toLowerCase() ?? '';
  if (!t.ext.includes(ext)) throw new BadRequestException('Extensão não corresponde ao tipo do arquivo');
  if (t.magic && !t.magic.some((m) => m.every((b, i) => f.buffer[i] === b))) throw new BadRequestException('Conteúdo não corresponde ao tipo declarado');
  if (!t.magic && f.buffer.subarray(0, 8192).includes(0)) throw new BadRequestException('Arquivo de texto inválido');
  return { mime: f.mimetype, filename: sanitizeName(f.originalname) };
}

export function sanitizeName(n: string) {
  const base = n.replace(/[\\/]/g, '_').replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').trim().slice(-180);
  return base || 'arquivo';
}

/** Grava em STORAGE_DIR/<org>/<aaaa-mm>/<uuid>; o nome original fica só no banco. */
export async function putFile(orgId: string, buf: Buffer) {
  const now = new Date();
  const key = `${orgId}/${now.toISOString().slice(0, 7)}/${randomUUID()}`;
  const path = safePath(key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, buf, { flag: 'wx', mode: 0o600 });
  return { key, sha256: createHash('sha256').update(buf).digest('hex') };
}

export function getFile(key: string) {
  return readFile(safePath(key));
}

/** Remove arquivo temporário (exportações vencidas). Ausente não é erro. */
export async function removeFile(key: string) {
  await rm(safePath(key), { force: true });
}

function safePath(key: string) {
  const r = root();
  const p = resolve(join(r, key));
  if (!p.startsWith(r + sep)) throw new BadRequestException('Caminho inválido');
  return p;
}
