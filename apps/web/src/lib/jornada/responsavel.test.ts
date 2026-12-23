import { describe, expect, it } from 'vitest';
import {
  filtroResponsavelEfetivo,
  iniciaisDe,
  nomeDeExibicao,
  normalizarFiltroResponsavel,
  ordenarEquipe,
  passaFiltroResponsavel,
  pedeResponsavel,
  prepararEquipe,
  primeiroNomeDe,
} from './responsavel';
import type { Situacao } from './relogios';

const ANA = '11111111-1111-4111-8111-111111111111';
const BRUNO = '22222222-2222-4222-8222-222222222222';
const desde = new Date('2026-11-11T12:00:00Z');

describe('passaFiltroResponsavel', () => {
  it('"todos" mostra qualquer card, com ou sem responsável', () => {
    expect(passaFiltroResponsavel(ANA, 'todos', BRUNO)).toBe(true);
    expect(passaFiltroResponsavel(null, 'todos', BRUNO)).toBe(true);
  });

  it('"meus" mostra só os cards de quem está logado', () => {
    expect(passaFiltroResponsavel(BRUNO, 'meus', BRUNO)).toBe(true);
    expect(passaFiltroResponsavel(ANA, 'meus', BRUNO)).toBe(false);
    expect(passaFiltroResponsavel(null, 'meus', BRUNO)).toBe(false);
  });

  it('"meus" sem usuário não mostra nada (nem os sem responsável)', () => {
    expect(passaFiltroResponsavel(null, 'meus', null)).toBe(false);
    expect(passaFiltroResponsavel(undefined, 'meus', undefined)).toBe(false);
  });

  it('"sem" mostra só os cards sem responsável', () => {
    expect(passaFiltroResponsavel(null, 'sem', BRUNO)).toBe(true);
    expect(passaFiltroResponsavel(undefined, 'sem', BRUNO)).toBe(true);
    expect(passaFiltroResponsavel(ANA, 'sem', BRUNO)).toBe(false);
  });

  it('uma pessoa mostra só os cards dela', () => {
    expect(passaFiltroResponsavel(ANA, ANA, BRUNO)).toBe(true);
    expect(passaFiltroResponsavel(BRUNO, ANA, BRUNO)).toBe(false);
    expect(passaFiltroResponsavel(null, ANA, BRUNO)).toBe(false);
  });
});

describe('normalizarFiltroResponsavel', () => {
  it('aceita os filtros fixos e ids de perfil', () => {
    expect(normalizarFiltroResponsavel('todos')).toBe('todos');
    expect(normalizarFiltroResponsavel('meus')).toBe('meus');
    expect(normalizarFiltroResponsavel('sem')).toBe('sem');
    expect(normalizarFiltroResponsavel(ANA.toUpperCase())).toBe(ANA);
  });

  it('valor estranho ou vazio do aparelho volta para "todos"', () => {
    expect(normalizarFiltroResponsavel(null)).toBe('todos');
    expect(normalizarFiltroResponsavel('')).toBe('todos');
    expect(normalizarFiltroResponsavel('Ana')).toBe('todos');
    expect(normalizarFiltroResponsavel(`${ANA}x`)).toBe('todos');
    expect(normalizarFiltroResponsavel(42)).toBe('todos');
  });
});

describe('filtroResponsavelEfetivo', () => {
  const equipe = [{ id: ANA }, { id: BRUNO }];

  it('mantém a pessoa escolhida que está na equipe', () => {
    expect(filtroResponsavelEfetivo(ANA, equipe)).toBe(ANA);
  });

  it('pessoa que não está na equipe volta para "todos"', () => {
    expect(filtroResponsavelEfetivo('33333333-3333-4333-8333-333333333333', equipe)).toBe('todos');
    expect(filtroResponsavelEfetivo(ANA, [])).toBe('todos');
  });

  it('enquanto a equipe carrega, não descarta a escolha salva', () => {
    expect(filtroResponsavelEfetivo(ANA, null)).toBe(ANA);
  });

  it('os filtros fixos não dependem da equipe', () => {
    expect(filtroResponsavelEfetivo('meus', [])).toBe('meus');
    expect(filtroResponsavelEfetivo('sem', null)).toBe('sem');
  });
});

describe('pedeResponsavel', () => {
  it('cliente esperando resposta pede dono, no prazo ou atrasado', () => {
    expect(pedeResponsavel({ tipo: 'responder', desde, minutosUteis: 3, atrasado: false })).toBe(true);
    expect(pedeResponsavel({ tipo: 'responder', desde, minutosUteis: 90, atrasado: true })).toBe(true);
  });

  it('follow-up só quando venceu', () => {
    const base: Situacao = { tipo: 'followup', marco: 'D+1', vence: desde, minutos: 60, atrasado: false };
    expect(pedeResponsavel(base)).toBe(false);
    expect(pedeResponsavel({ ...base, minutos: -30, atrasado: true })).toBe(true);
  });

  it('execução só com a instalação atrasada', () => {
    expect(pedeResponsavel({ tipo: 'etapa', desde, dias: 2, diasParaInstalacao: -1 })).toBe(true);
    expect(pedeResponsavel({ tipo: 'etapa', desde, dias: 2, diasParaInstalacao: 0 })).toBe(false);
    expect(pedeResponsavel({ tipo: 'etapa', desde, dias: 2, diasParaInstalacao: null })).toBe(false);
  });

  it('bola com o cliente ou entregue não pedem destaque', () => {
    expect(pedeResponsavel({ tipo: 'esperando', desde, proximoToque: null })).toBe(false);
    expect(pedeResponsavel({ tipo: 'concluido', desde })).toBe(false);
  });
});

describe('nomes', () => {
  it('primeiro nome e iniciais (primeiro + último sobrenome)', () => {
    expect(primeiroNomeDe('Ana Paula Souza')).toBe('Ana');
    expect(iniciaisDe('Ana Paula Souza')).toBe('AS');
    expect(iniciaisDe('Igor')).toBe('I');
  });

  it('ignora espaços extras e partículas ("da", "dos")', () => {
    expect(primeiroNomeDe('  Maria   da  Silva ')).toBe('Maria');
    expect(iniciaisDe('Maria da Silva')).toBe('MS');
    expect(iniciaisDe('João dos')).toBe('J');
  });

  it('acentos ficam em maiúscula do jeito certo', () => {
    expect(iniciaisDe('ângela élida')).toBe('ÂÉ');
    expect(primeiroNomeDe('Álvaro Ítalo')).toBe('Álvaro');
  });

  it('perfil antigo com e-mail no lugar do nome vira nome legível', () => {
    expect(nomeDeExibicao('gustavo.lima@primor.com.br')).toBe('Gustavo Lima');
    expect(primeiroNomeDe('gustavo.lima@primor.com.br')).toBe('Gustavo');
    expect(iniciaisDe('gustavo.lima@primor.com.br')).toBe('GL');
  });

  it('sem nome: "?" no avatar e "Sem nome" no texto', () => {
    expect(iniciaisDe(null)).toBe('?');
    expect(iniciaisDe('   ')).toBe('?');
    expect(iniciaisDe('(—)')).toBe('?');
    expect(primeiroNomeDe(undefined)).toBe('Sem nome');
  });
});

describe('equipe', () => {
  it('ordena por nome em português, com os sem nome no fim', () => {
    const ordem = ordenarEquipe([
      { id: '1', nome_completo: 'bruno' },
      { id: '2', nome_completo: null },
      { id: '3', nome_completo: 'Álvaro' },
      { id: '4', nome_completo: 'Ana' },
    ]).map((m) => m.id);
    expect(ordem).toEqual(['3', '4', '1', '2']);
  });

  it('nome curto ganha a inicial do sobrenome quando o primeiro nome se repete', () => {
    const equipe = prepararEquipe([
      { id: 'a', nome_completo: 'Ana Souza' },
      { id: 'b', nome_completo: 'ana lima' },
      { id: 'c', nome_completo: 'Igor Primor' },
      { id: 'd', nome_completo: 'Ana' },
    ]);
    const curto = Object.fromEntries(equipe.map((p) => [p.id, p.curto]));
    expect(curto).toEqual({ a: 'Ana S.', b: 'ana L.', c: 'Igor', d: 'Ana' });
    expect(equipe.find((p) => p.id === 'c')).toEqual({ id: 'c', nome: 'Igor Primor', curto: 'Igor', iniciais: 'IP' });
  });

  it('perfil sem nome aparece como "Sem nome"', () => {
    expect(prepararEquipe([{ id: 'x', nome_completo: '' }])[0]).toEqual({
      id: 'x',
      nome: 'Sem nome',
      curto: 'Sem nome',
      iniciais: '?',
    });
  });
});
