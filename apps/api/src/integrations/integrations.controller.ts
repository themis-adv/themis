import { Controller, Get } from '@nestjs/common';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { DbService } from '../common/db.service';
import { datajudCatalog } from './datajud';
import { MonitoringWorker } from './monitoring.worker';
import { ProcessesService } from '../processes/processes.service';

/** Catálogo de integrações e cobertura (08.01) e histórico de execuções (08.06). */
@Controller('integrations')
export class IntegrationsController {
  constructor(private db: DbService, private processes: ProcessesService, private worker: MonitoringWorker) {}

  @Get() @Perm('integracoes', 'view')
  async catalog(@Auth() a: OrgContext) {
    const configured = this.processes.datajud.configured;
    const last = await this.db.tenant(a, (tx) => tx.connectorRun.findFirst({ where: { connector: 'datajud', status: 'ok' }, orderBy: { startedAt: 'desc' } }));
    return {
      connectors: [
        {
          key: 'datajud',
          name: 'DataJud — API Pública do CNJ',
          status: configured ? 'disponivel' : 'nao_configurado',
          method: 'API REST pública (Elasticsearch), chave pública do CNJ',
          scope: 'Metadados e movimentações de processos públicos. Não traz partes, publicações nem processos em segredo de justiça.',
          features: { consultaCnj: true, monitoramento: true, buscaOab: false, publicacoes: false },
          lastSuccessAt: last?.startedAt ?? null,
          liveVerified: !!last,
          note: last ? null : 'Cobertura derivada da tabela de tribunais do número CNJ; ainda sem consulta real bem-sucedida neste ambiente.',
          courts: datajudCatalog(),
        },
        { key: 'busca_oab', name: 'Busca de processos por OAB', status: 'nao_suportado', scope: 'Nenhum provedor autorizado integrado. A API pública do DataJud não permite busca por OAB.' },
        { key: 'publicacoes', name: 'Publicações (DJEN / Domicílio Judicial Eletrônico)', status: 'planejado', scope: 'Fase 3.' },
        { key: 'email', name: 'E-mail (SMTP)', status: process.env.SMTP_HOST ? 'disponivel' : 'nao_configurado', scope: 'Confirmação de conta, convites, recuperação de senha.' },
      ],
    };
  }

  @Get('runs') @Perm('integracoes', 'view')
  async runs(@Auth() a: OrgContext) {
    const [runs, worker] = await Promise.all([
      this.db.tenant(a, (tx) => tx.connectorRun.findMany({ orderBy: { startedAt: 'desc' }, take: 100 })),
      this.worker.stats(),
    ]);
    return { runs, worker };
  }
}
