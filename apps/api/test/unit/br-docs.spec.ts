import { cnjCheckDigits, formatCNJ, isValidCNJ, isValidCNPJ, isValidCPF } from '../../src/common/br-docs';

describe('Documentos brasileiros', () => {
  it('CPF', () => {
    expect(isValidCPF('529.982.247-25')).toBe(true);
    expect(isValidCPF('52998224724')).toBe(false);
    expect(isValidCPF('111.111.111-11')).toBe(false);
    expect(isValidCPF('123')).toBe(false);
  });
  it('CNPJ', () => {
    expect(isValidCNPJ('11.222.333/0001-81')).toBe(true);
    expect(isValidCNPJ('11.222.333/0001-80')).toBe(false);
    expect(isValidCNPJ('00000000000000')).toBe(false);
  });
  it('CNJ: dígito verificador módulo 97', () => {
    const dd = cnjCheckDigits('0001234', '2024', '8', '26', '0100');
    const cnj = `0001234${dd}202482601 00`.replace(' ', '');
    expect(isValidCNJ(cnj)).toBe(true);
    expect(formatCNJ(cnj)).toBe(`0001234-${dd}.2024.8.26.0100`);
    const wrong = cnj.slice(0, 7) + String((Number(dd) + 1) % 100).padStart(2, '0') + cnj.slice(9);
    expect(isValidCNJ(wrong)).toBe(false);
    expect(isValidCNJ('123')).toBe(false);
  });
  it('CNJ: confere com implementação independente (98 - N·10² mod 97)', () => {
    // Valor calculado à parte: int('0000001200882601' + '00') % 97 → DD = 98
    expect(cnjCheckDigits('0000001', '2008', '8', '26', '0100')).toBe('98');
    expect(isValidCNJ('0000001-98.2008.8.26.0100')).toBe(true);
  });
});
