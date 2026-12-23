/**
 * Responsável por cliente: filtro do board e como cada pessoa da equipe
 * aparece no card. Funções puras, testadas em responsavel.test.ts.
 */
import type { Situacao } from './relogios';

/** Perfil da equipe como vem do banco (profiles do tenant) */
export interface MembroEquipe {
  id: string;
  nome_completo: string | null;
}

/** Pessoa pronta para a tela */
export interface PessoaEquipe {
  id: string;
  /** Nome inteiro para leitura (listas, leitor de tela) */
  nome: string;
  /** Nome curto do card: primeiro nome, com a inicial do sobrenome se repetir na equipe */
  curto: string;
  iniciais: string;
}

/** 'todos', 'meus', 'sem' (sem responsável) ou o id de alguém da equipe */
export type FiltroResponsavel = 'todos' | 'meus' | 'sem' | (string & {});

export const CHAVE_FILTRO_RESPONSAVEL = 'arquiteck-filtro-responsavel';

/** Texto gravado no histórico quando o card fica sem responsável */
export const TEXTO_SEM_RESPONSAVEL = 'Sem responsável';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PARTICULAS = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);

/* ------------------------------------------------------------------
   Filtro
   ------------------------------------------------------------------ */

export function ehFiltroDePessoa(filtro: FiltroResponsavel): boolean {
  return UUID.test(filtro);
}

/** Valor salvo no aparelho para um filtro válido. Qualquer outra coisa vira 'todos'. */
export function normalizarFiltroResponsavel(valor: unknown): FiltroResponsavel {
  if (valor === 'todos' || valor === 'meus' || valor === 'sem') return valor;
  if (typeof valor === 'string' && UUID.test(valor)) return valor.toLowerCase();
  return 'todos';
}

/**
 * O filtro que vale de fato. Se a pessoa escolhida não está na equipe (saiu,
 * ou o aparelho guardou a escolha de outra conta), volta para 'todos'.
 * @param equipe null enquanto a equipe ainda não carregou
 */
export function filtroResponsavelEfetivo(
  filtro: FiltroResponsavel,
  equipe: readonly { id: string }[] | null,
): FiltroResponsavel {
  if (!ehFiltroDePessoa(filtro) || equipe === null) return filtro;
  return equipe.some((m) => m.id === filtro) ? filtro : 'todos';
}

/** O card entra no filtro de responsável? */
export function passaFiltroResponsavel(
  responsavelId: string | null | undefined,
  filtro: FiltroResponsavel,
  meuId: string | null | undefined,
): boolean {
  const id = responsavelId ?? null;
  switch (filtro) {
    case 'todos':
      return true;
    case 'meus':
      return Boolean(meuId) && id === meuId;
    case 'sem':
      return id === null;
    default:
      return id === filtro;
  }
}

/**
 * Card que não pode ficar sem dono: cliente esperando resposta, follow-up
 * vencido ou instalação atrasada. Nesses o "Sem responsável" aparece em destaque.
 */
export function pedeResponsavel(s: Situacao): boolean {
  return (
    s.tipo === 'responder' ||
    (s.tipo === 'followup' && s.atrasado) ||
    (s.tipo === 'etapa' && s.diasParaInstalacao !== null && s.diasParaInstalacao < 0)
  );
}

/* ------------------------------------------------------------------
   Nomes
   ------------------------------------------------------------------ */

const minusculo = (p: string) => p.toLocaleLowerCase('pt-BR');
const capitalizar = (p: string) => p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1);
const primeiraLetra = (p: string) => p.match(/[\p{L}\p{N}]/u)?.[0] ?? '';

/**
 * Nome para mostrar. Perfis antigos guardam o e-mail no lugar do nome
 * (o cadastro usava o e-mail quando o nome vinha vazio): vira "Gustavo Lima".
 */
export function nomeDeExibicao(nome: string | null | undefined): string {
  const limpo = (nome ?? '').trim().replace(/\s+/g, ' ');
  if (!limpo.includes(' ') && limpo.includes('@')) {
    return limpo
      .split('@')[0]
      .split(/[._+-]+/)
      .filter(Boolean)
      .map(capitalizar)
      .join(' ');
  }
  return limpo;
}

/** Partes do nome que contam para iniciais e sobrenome (sem "da", "de", "dos"...) */
function partesDoNome(nome: string | null | undefined) {
  return nomeDeExibicao(nome)
    .split(' ')
    .filter((p) => p && primeiraLetra(p) && !PARTICULAS.has(minusculo(p)));
}

export function primeiroNomeDe(nome: string | null | undefined): string {
  return nomeDeExibicao(nome).split(' ')[0] || 'Sem nome';
}

/** Até duas letras: primeiro nome e último sobrenome ("Ana Paula Souza" → "AS") */
export function iniciaisDe(nome: string | null | undefined): string {
  const partes = partesDoNome(nome);
  if (!partes.length) return '?';
  const ultima = partes.length > 1 ? primeiraLetra(partes[partes.length - 1]) : '';
  return (primeiraLetra(partes[0]) + ultima).toLocaleUpperCase('pt-BR');
}

/** Equipe em ordem alfabética (com acento no lugar certo); sem nome vai para o fim */
export function ordenarEquipe<T extends MembroEquipe>(equipe: readonly T[]): T[] {
  return [...equipe].sort((a, b) => {
    const na = nomeDeExibicao(a.nome_completo);
    const nb = nomeDeExibicao(b.nome_completo);
    if (!na || !nb) return na ? -1 : nb ? 1 : 0;
    return na.localeCompare(nb, 'pt-BR', { sensitivity: 'base' });
  });
}

/**
 * Prepara a equipe para a tela. O nome curto é o primeiro nome; quando dois
 * têm o mesmo, ganha a inicial do sobrenome ("Ana S." e "Ana L.").
 */
export function prepararEquipe(equipe: readonly MembroEquipe[]): PessoaEquipe[] {
  const repeticoes = new Map<string, number>();
  for (const m of equipe) {
    const chave = minusculo(primeiroNomeDe(m.nome_completo));
    repeticoes.set(chave, (repeticoes.get(chave) ?? 0) + 1);
  }
  return ordenarEquipe(equipe).map((m) => {
    const primeiro = primeiroNomeDe(m.nome_completo);
    const partes = partesDoNome(m.nome_completo);
    const sobrenome = partes.length > 1 ? partes[partes.length - 1] : null;
    const repetido = (repeticoes.get(minusculo(primeiro)) ?? 0) > 1;
    return {
      id: m.id,
      nome: nomeDeExibicao(m.nome_completo) || 'Sem nome',
      curto: repetido && sobrenome ? `${primeiro} ${primeiraLetra(sobrenome).toLocaleUpperCase('pt-BR')}.` : primeiro,
      iniciais: iniciaisDe(m.nome_completo),
    };
  });
}

/** Responsável que não está na lista carregada (ex.: a equipe não carregou) */
export function pessoaDesconhecida(id: string): PessoaEquipe {
  return { id, nome: 'Alguém da equipe', curto: 'Equipe', iniciais: '?' };
}
