export const djenItem = (over: Record<string, unknown> = {}) => ({
  id: 987654, data_disponibilizacao: '2026-03-02', siglaTribunal: 'tjsp', tipoComunicacao: 'Intimação', nomeOrgao: '1ª Vara Cível',
  texto: 'Fica a parte autora intimada para apresentar réplica no prazo legal.', numeroprocessocommascara: '1234567-13.2024.8.26.0100',
  link: 'https://comunica.pje.jus.br/x', tipoDocumento: 'Despacho', nomeClasse: 'Procedimento Comum Cível',
  destinatarios: [{ nome: 'FULANO DE TAL', polo: 'A' }], destinatarioadvogados: [{ advogado: { nome: 'ADV TESTE', numero_oab: '123456', uf_oab: 'SP' } }],
  ...over,
});
