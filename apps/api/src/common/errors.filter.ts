import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';

@Catch()
export class ErrorsFilter implements ExceptionFilter {
  private readonly log = new Logger('Erro');

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request>();
    if (err instanceof HttpException) {
      const body = err.getResponse();
      res.status(err.getStatus()).json(typeof body === 'string' ? { message: body } : body);
      return;
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') return void res.status(409).json({ message: 'Registro duplicado', fields: err.meta?.target });
      if (err.code === 'P2025') return void res.status(404).json({ message: 'Registro não encontrado' });
    }
    const id = res.getHeader('x-request-id');
    // Log sanitizado: mensagem e pilha, sem corpo da requisição.
    this.log.error(`${id} ${req.method} ${req.path}: ${(err as Error)?.message}`, (err as Error)?.stack);
    res.status(500).json({ message: 'Erro interno. Informe o código ao suporte.', requestId: id });
  }
}
