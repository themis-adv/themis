import { BadRequestException } from '@nestjs/common';
import { z, ZodTypeAny } from 'zod';

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new BadRequestException({
      message: 'Dados inválidos',
      issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return r.data;
}

export const emailSchema = z.string().trim().toLowerCase().email('E-mail inválido').max(254);
export const passwordSchema = z
  .string()
  .min(10, 'A senha deve ter pelo menos 10 caracteres')
  .max(200)
  .refine((s) => /[A-Za-z]/.test(s) && /\d/.test(s), 'Use letras e números');
export const uuid = z.string().uuid();
export const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(200).optional(),
});

export const normalizeEmail = (e: string) => e.trim().toLowerCase();
/** Booleano vindo de query string ("true"/"false"/"1"/"0"). */
export const qbool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');
