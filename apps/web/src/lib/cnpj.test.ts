import { describe, expect, it } from 'vitest';
import tela from './cnpj.ts?raw';
import servidor from '../../../../supabase/functions/register-user/cnpj.ts?raw';
import { cnpjValido, formatarCNPJ } from './cnpj';

describe('CNPJ', () => {
  it('a cópia da tela é igual à do servidor', () => {
    const semCR = (s: string) => s.replace(/\r\n/g, '\n');
    expect(semCR(tela)).toBe(semCR(servidor));
  });

  it('confere os dígitos, numérico e alfanumérico', () => {
    expect(cnpjValido('12.345.678/0001-95')).toBe(true);
    expect(cnpjValido('12.ABC.345/01DE-35')).toBe(true); // exemplo oficial da Receita
    expect(cnpjValido('12.345.678/0001-90')).toBe(false);
    expect(cnpjValido('12.ABC.345/01DE-36')).toBe(false);
  });

  it('recusa repetido, vazio e incompleto', () => {
    for (const ruim of ['00.000.000/0000-00', '11.111.111/1111-11', '', '12.345.678/0001-9']) {
      expect(cnpjValido(ruim), ruim).toBe(false);
    }
  });

  it('pontua enquanto a pessoa digita, cola ou apaga', () => {
    const digitado = [...'12abc34501de35'].reduce((valor, tecla) => formatarCNPJ(valor + tecla), '');
    expect(digitado).toBe('12.ABC.345/01DE-35');
    expect(formatarCNPJ(' 12.345.678/0001-95 ')).toBe('12.345.678/0001-95');
    expect(formatarCNPJ('12.345.678/')).toBe('12.345.678');
  });
});
