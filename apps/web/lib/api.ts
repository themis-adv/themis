'use client';

export class ApiError extends Error {
  constructor(public status: number, public body: any) {
    super(body?.message ?? `Erro ${status}`);
  }
  get issues(): { path: string; message: string }[] {
    return this.body?.issues ?? [];
  }
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const method = init.method ?? (init.body !== undefined || init.form ? 'POST' : 'GET');
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['x-themis-csrf'] = '1';
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
    credentials: 'same-origin',
  });
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) {
    const pn = typeof window !== 'undefined' ? location.pathname : '';
    const inPortal = pn === '/portal' || pn.startsWith('/portal/');
    if (res.status === 401 && inPortal && !/^\/portal\/(entrar|convite|recuperar)/.test(pn)) {
      location.href = '/portal/entrar';
    } else if (res.status === 401 && typeof window !== 'undefined' && !inPortal && !pn.startsWith('/entrar') && !pn.startsWith('/acompanhamento')) {
      const reason = data?.message === 'Segundo fator pendente' ? '/entrar/verificacao' : `/entrar?voltar=${encodeURIComponent(location.pathname + location.search)}`;
      location.href = reason;
    }
    throw new ApiError(res.status, data);
  }
  return data as T;
}

export const brl = (cents?: number | string | null) =>
  cents == null ? '—' : (Number(cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const fmtDate = (d?: string | Date | null, withTime = false) => {
  if (!d) return '—';
  const date = new Date(d);
  return withTime ? date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
};

export const fmtCnj = (d?: string | null) => (d && d.length === 20 ? d.replace(/(\d{7})(\d{2})(\d{4})(\d)(\d{2})(\d{4})/, '$1-$2.$3.$4.$5.$6') : d ?? '');
export const procNumber = (p: { cnj?: string | null; nonCnjNumber?: string | null }) => (p.cnj ? fmtCnj(p.cnj) : p.nonCnjNumber ?? '—');

export const fmtDoc = (d?: string | null) => {
  if (!d) return '—';
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return d;
};

export const LABELS: Record<string, string> = {
  aberto: 'Aberto', em_andamento: 'Em andamento', suspenso: 'Suspenso', concluido: 'Concluído', arquivado: 'Arquivado',
  ativo: 'Ativo', encerrado: 'Encerrado',
  novo: 'Novo', triagem: 'Triagem', consulta: 'Consulta', proposta: 'Proposta', contratado: 'Contratado', perdido: 'Perdido',
  indicacao: 'Indicação', organico: 'Pesquisa orgânica', espontaneo: 'Contato espontâneo', redes_sociais: 'Redes sociais', evento: 'Evento', outro: 'Outro',
  pendente: 'Pendente', falha: 'Falha', pausado: 'Pausado', nao_suportado: 'Não suportado', nao_monitorado: 'Não monitorado',
  PUBLIC: 'Público interno', PRIVATE: 'Privado', TEAM: 'Equipe',
  cliente: 'Cliente', parte_contraria: 'Parte contrária', testemunha: 'Testemunha', perito: 'Perito', representante: 'Representante', correspondente: 'Correspondente', advogado: 'Advogado', terceiro: 'Terceiro',
  presencial: 'Presencial', video: 'Vídeo', telefone: 'Telefone', agendado: 'Agendado', realizado: 'Realizado', cancelado: 'Cancelado',
  rascunho: 'Rascunho', enviada: 'Enviada', aceita: 'Aceita', recusada: 'Recusada', substituida: 'Substituída',
  desativado: 'Desativado', baixa: 'Baixa', normal: 'Normal', alta: 'Alta', urgente: 'Urgente',
  procedente: 'Procedente', parcialmente_procedente: 'Parcialmente procedente', improcedente: 'Improcedente', acordo: 'Acordo', extinto_sem_merito: 'Extinto sem mérito', desistencia: 'Desistência',
  exito: 'Êxito', parcial: 'Êxito parcial', sem_exito: 'Sem êxito', nao_aplicavel: 'Não se aplica', ok: 'OK', erro: 'Erro', ignorado: 'Ignorado', disponivel: 'Disponível', nao_configurado: 'Não configurado', planejado: 'Planejado',
  em_minuta: 'Em minuta', em_revisao: 'Em revisão', aprovado: 'Aprovado', protocolado: 'Protocolado', cumprido: 'Cumprido',
  recebida: 'Recebida', em_analise: 'Em análise', em_tratamento: 'Em tratamento', tratada: 'Tratada',
  djen: 'DJEN', domicilio: 'Domicílio Eletrônico', manual: 'Manual',
  nova: 'Nova', duplicada: 'Duplicada', retificacao: 'Retificação', republicacao: 'Republicação',
  nao_vinculada: 'Sem vínculo', sugerida: 'Vínculo sugerido', ambigua: 'Vínculo ambíguo', vinculada: 'Vinculada',
  a_fazer: 'A fazer', concluida: 'Concluída', cancelada: 'Cancelada',
  vencido: 'Vencido', critico: 'Crítico', atencao: 'Atenção', baixo: 'Baixo', alto: 'Alto',
  cpc: 'CPC (dias úteis)', clt: 'CLT (dias úteis)', jec: 'Juizados (dias úteis)', cpp: 'CPP (dias corridos)', corridos: 'Dias corridos',
  disponibilizacao_dje: 'Disponibilização no DJe', publicacao: 'Publicação', intimacao: 'Intimação', data_inicio: 'Data de início',
  audiencia: 'Audiência', pericia: 'Perícia', reuniao: 'Reunião', compromisso: 'Compromisso', redesignado: 'Redesignado',
  provisorio: 'Provisório', definitivo: 'Definitivo', aprovado_cal: 'Aprovado', revogado: 'Revogado',
  feriado: 'Feriado', suspensao_prazos: 'Suspensão de prazos', expediente_encerrado: 'Expediente encerrado', calendario_conferido: 'Calendário conferido',
  tribunal: 'Tribunal', comarca: 'Comarca', nacional_extra: 'Nacional (extra)',
  // fase 4
  arquivo: 'Arquivo', minuta: 'Minuta', revisada: 'Revisada', procuracao: 'Procuração', contrato: 'Contrato', peca: 'Peça', prova: 'Prova', documento_pessoal: 'Documento pessoal', comprovante: 'Comprovante', correspondencia: 'Correspondência',
  aditivo: 'Aditivo', distrato: 'Distrato', declaracao: 'Declaração', original: 'Original', nao_verificado: 'Não verificado', limpo: 'Sem ameaças', infectado: 'Infectado',
  honorarios: 'Honorários', prestacao_servicos: 'Prestação de serviços', enviado: 'Enviado', assinado: 'Assinado', simples: 'Simples', avancada: 'Avançada', qualificada: 'Qualificada (ICP-Brasil)',
  aguardando: 'Aguardando', enviando: 'Enviando', recusado: 'Recusado', expirado: 'Expirado',
  receita: 'Receita', despesa: 'Despesa', previsto: 'Em aberto', operacional: 'Operacional', honorario: 'Honorário', custa: 'Custa', adiantamento_cliente: 'Adiantamento de cliente', reembolso: 'Reembolso',
  custo_proprio: 'Custo do escritório', reembolsavel: 'Reembolsável pelo cliente', adiantado_cliente: 'Pago com adiantamento do cliente', faturado: 'Faturado',
  pagamento: 'Pagamento', estorno: 'Estorno', credito: 'Crédito do cliente', pix: 'Pix', boleto: 'Boleto', cartao: 'Cartão', transferencia: 'Transferência', dinheiro: 'Dinheiro',
  fixo: 'Fixo', parcelado: 'Parcelado', hora: 'Por hora', misto: 'Misto', emitida: 'Emitida', paga: 'Paga', vencida: 'Vencida', estornada: 'Estornada', criando: 'Criando',
  rejeitado: 'Rejeitado', conciliado: 'Conciliado', banco: 'Banco', caixa: 'Caixa', provedor: 'Provedor', sandbox: 'Sandbox (testes)', producao: 'Produção', enviado_email: 'Enviado',
  recurso: 'Recurso', incidente: 'Incidente', apenso: 'Apenso', dependente: 'Dependente', conexo: 'Conexo',
};
export const label = (k?: string | null) => (k ? LABELS[k] ?? k : '—');

export const MONITOR_TONE: Record<string, 'neutral' | 'green' | 'critico' | 'atencao'> = { ativo: 'green', falha: 'critico', pausado: 'atencao', nao_monitorado: 'neutral', pendente: 'atencao', nao_suportado: 'neutral' };

export const URGENCY_TONE: Record<string, 'critico' | 'urgente' | 'atencao' | 'neutral'> = { vencido: 'critico', critico: 'critico', urgente: 'urgente', atencao: 'atencao', normal: 'neutral' };
/** AAAA-MM-DD -> DD/MM/AAAA sem conversão de fuso. */
export const fmtIso = (s?: string | null) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '—');
export const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
/** datetime-local (horário de Brasília) -> ISO com offset. */
export const localToIso = (v: string) => (v ? `${v}:00-03:00` : null);
export const isoToLocal = (v?: string | null) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 16).replace(' ', 'T') : '');

/** Valor decimal da API ("1234.5") -> R$ 1.234,50. */
export const money = (v?: string | number | null) => (v == null || v === '' ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
/** Entrada do usuário ("1.234,56" ou "1234.56") -> "1234.56" (ou null). */
export const parseMoney = (v: string) => {
  let s = v.trim().replace(/[R$\s]/g, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  return /^\d{1,12}(\.\d{1,2})?$/.test(s) ? s : null;
};
export const kb = (n?: number | null) => (n == null ? '—' : n < 1024 * 1024 ? `${Math.max(1, Math.ceil(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
/** Situação de lançamento financeiro (rótulos próprios: "realizado" aqui é "pago"). */
export const FIN_STATUS: Record<string, string> = { previsto: 'Em aberto', parcial: 'Pago em parte', realizado: 'Pago', cancelado: 'Cancelado' };
