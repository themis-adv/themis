import { INestApplication, Logger } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { ErrorsFilter } from './common/errors.filter';
import { record } from './common/metrics';
import type { NextFunction, Request, Response } from 'express';

/** Configuração comum (usada por main.ts e pelos testes e2e). */
export function configureApp(app: INestApplication) {
  const http = app.getHttpAdapter().getInstance();
  http.set('trust proxy', 1);
  http.disable('x-powered-by');
  app.use(cookieParser());
  const log = new Logger('HTTP');
  app.use((req: Request, res: Response, next: NextFunction) => {
    const id = (req.headers['x-request-id'] as string) || randomUUID();
    res.setHeader('x-request-id', id);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'"); // a API só devolve JSON/arquivos
    const start = Date.now();
    res.on('finish', () => {
      // Modelo da rota (/api/contacts/:id), nunca a URL real: não vaza IDs nem tokens nas métricas.
      record(req.method, (req.route?.path as string | undefined) ?? 'nao_roteada', res.statusCode, Date.now() - start);
      if (process.env.NODE_ENV !== 'test') log.log(`${id} ${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`);
    });
    next();
  });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ErrorsFilter());
  // BigInt → string em JSON
  (BigInt.prototype as any).toJSON = function () { return this.toString(); };
}
