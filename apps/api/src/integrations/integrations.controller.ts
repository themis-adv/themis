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
    const [last, creds] = await Promise.all([
      this.db.tenant(a, (tx) => tx.connectorRun.findFirst({ where: { connector: 'datajud', status: 'ok' }, orderBy: { startedAt: 'desc' } })),
      this.db.tenant(a, (tx) => tx.providerCredential.findMany({ where: { revokedAt: null }, select: { provider: true, environment: true, status: true, lastCheckAt: true } })),
    ]);
    const prov = (p: string) => {
      const c = creds.find((x) => x.provider === p);
      return c ? { status: c.status === 'ativo' ? 'disponivel' : 'erro', environment: c.environment, lastCheckedAt: c.lastCheckAt } : { status: 'nao_configurado' };
    };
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
        { key: 'djen', name: 'Publicações — DJEN (CNJ)', status: process.env.DJEN_ENABLED === '0' ? 'nao_configurado' : 'disponivel', scope: 'Captura por OAB/UF na API pública de comunicações processuais (comunicaapi.pje.jus.br). A API só responde a servidores no Brasil; não verificado ao vivo a partir do ambiente de desenvolvimento. O status e a última captura de cada OAB aparecem em Configurações › OABs monitoradas.' },
        { key: 'domicilio', name: 'Domicílio Judicial Eletrônico', status: 'nao_suportado', scope: 'Sem API pública para terceiros. Registre as comunicações manualmente em Publicações.' },
        { key: 'ia', name: 'IA — triagem de publicações (Claude API)', status: process.env.ANTHROPIC_API_KEY && process.env.AI_ENABLED !== '0' ? 'disponivel' : 'nao_configurado', scope: 'Resumo, providências e prazos sugeridos a partir do texto original; datas sempre pelo motor de prazos; toda sugestão exige aceite humano. Requer ANTHROPIC_API_KEY.' },
        { key: 'ics', name: 'Exportação de agenda (iCalendar)', status: 'disponivel', scope: 'Link pessoal somente-leitura para Google Agenda, Outlook ou Apple. Alterações feitas lá não voltam para o THEMIS.' },
        { key: 'calendarios', name: 'Sincronização bidirecional Google/Outlook', status: 'planejado', scope: 'Exige OAuth com Google/Microsoft; ainda não implementado.' },
        { key: 'zapsign', name: 'Assinatura eletrônica — ZapSign', ...prov('zapsign'), scope: 'Envio de contratos aprovados para assinatura simples ou avançada (token por e-mail), status pelo webhook com reconsulta na API e PDF assinado arquivado com hash. Assinatura qualificada (ICP-Brasil) não é feita pelo THEMIS: registre o PDF assinado manualmente. Conecte a conta em Configurações › Integrações. Integração testada contra servidor simulado; não verificada ao vivo neste ambiente.' },
        { key: 'asaas', name: 'Cobrança — Asaas (boleto, Pix, cartão)', ...prov('asaas'), scope: 'Emissão de cobranças a partir de lançamentos a receber; baixa só quando o Asaas confirma (webhook autenticado + reconsulta). Estorno e cancelamento passam pelo provedor. Não emite nota fiscal. Integração testada contra servidor simulado; não verificada ao vivo neste ambiente.' },
        { key: 'antivirus', name: 'Antivírus de arquivos (ClamAV)', status: process.env.CLAMAV_HOST ? 'disponivel' : 'nao_configurado', scope: 'Verificação de todo arquivo enviado (inclusive pelo cliente em link compartilhado). Sem ClamAV configurado (CLAMAV_HOST), os arquivos são aceitos e marcados como "não verificado".' },
        { key: 'google_drive', name: 'Google Drive', status: 'planejado', scope: 'Importação e vínculo de arquivos do Drive ainda não implementados (exige OAuth com Google).' },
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
