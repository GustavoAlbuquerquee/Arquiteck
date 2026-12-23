import type { ChecklistFormData } from '@/schemas/checklistSchema';

/* ------------------------------------------------------------------
   Regras do rascunho da visita (sem navegador, sem React).

   Há um rascunho por usuário em cada aparelho. As fotos e a assinatura ficam
   guardadas à parte e o registro só aponta para elas, para digitar um campo
   não regravar megabytes de imagem.
   ------------------------------------------------------------------ */

export const VALIDADE_MS = 7 * 24 * 60 * 60 * 1000;

export type CamposDoRascunho = Omit<ChecklistFormData, 'fotosAmbiente' | 'assinatura'>;

/** O que a tela tem agora */
export interface Preenchimento {
  dados: ChecklistFormData;
  etapa: number;
}

/** O que fica no aparelho */
export interface RegistroRascunho {
  usuarioId: string;
  /** A visita: continua o mesmo quando o rascunho é retomado */
  id: string;
  /** O formulário aberto que pode gravar. Quem retoma o rascunho passa a ser o dono. */
  dono: string;
  salvoEm: number;
  etapa: number;
  campos: CamposDoRascunho;
  /** Ids das imagens guardadas à parte, na ordem da tela */
  fotos: string[];
  assinatura: string;
}

export type Imagens = Map<string, string>;

export function venceu(salvoEm: number, agora: number): boolean {
  return agora - salvoEm >= VALIDADE_MS;
}

/* ------------------------------------------------------------------
   Formulário vazio
   ------------------------------------------------------------------ */

function preenchido(valor: unknown): boolean {
  if (typeof valor === 'string') return valor.trim() !== '';
  if (typeof valor === 'boolean') return valor;
  if (Array.isArray(valor)) return valor.some(preenchido);
  if (valor && typeof valor === 'object') return Object.values(valor).some(preenchido);
  return false;
}

/**
 * Se há algo que valha guardar. Só abrir a tela, adicionar um móvel em branco ou
 * tocar no telefone (a máscara escreve "(__) _____-____") não conta.
 */
export function temConteudo(dados: ChecklistFormData): boolean {
  const { telefone, ...resto } = dados;
  return /\d/.test(telefone ?? '') || preenchido(resto);
}

/* ------------------------------------------------------------------
   Ida e volta entre a tela e o aparelho
   ------------------------------------------------------------------ */

export interface PlanoDeGravacao {
  campos: CamposDoRascunho;
  fotos: string[];
  assinatura: string;
  /** Imagens que ainda não estão no aparelho */
  novas: [id: string, imagem: string][];
  /** Ids que saíram do formulário e podem ser apagados */
  removidas: string[];
  /** Imagem -> id, depois que o plano for gravado */
  guardadas: Map<string, string>;
  conteudo: string;
}

/** Identidade do conteúdo: igual quer dizer que não há o que gravar de novo */
export function conteudoDe(
  etapa: number,
  campos: CamposDoRascunho,
  fotos: string[],
  assinatura: string,
): string {
  return JSON.stringify([etapa, campos, fotos, assinatura]);
}

export function planejarGravacao(
  { dados, etapa }: Preenchimento,
  jaGuardadas: ReadonlyMap<string, string>,
  novoId: () => string,
): PlanoDeGravacao {
  const { fotosAmbiente, assinatura, ...campos } = dados;
  const guardadas = new Map<string, string>();
  const novas: [string, string][] = [];
  const idDe = (imagem: string) => {
    let id = guardadas.get(imagem);
    if (id === undefined) {
      id = jaGuardadas.get(imagem);
      if (id === undefined) {
        id = novoId();
        novas.push([id, imagem]);
      }
      guardadas.set(imagem, id);
    }
    return id;
  };

  const fotos = (fotosAmbiente ?? []).map(idDe);
  const idAssinatura = assinatura ? idDe(assinatura) : '';
  const removidas = [...jaGuardadas].filter(([imagem]) => !guardadas.has(imagem)).map(([, id]) => id);
  return {
    // Cópia: o formulário continua mudando enquanto a gravação está na fila
    campos: JSON.parse(JSON.stringify(campos)),
    fotos,
    assinatura: idAssinatura,
    novas,
    removidas,
    guardadas,
    conteudo: conteudoDe(etapa, campos, fotos, idAssinatura),
  };
}

/** Volta o rascunho para a tela. Campo que não existia quando ele foi salvo fica com o valor de `vazio`. */
export function montarFormulario(
  registro: RegistroRascunho,
  imagens: Imagens,
  vazio: ChecklistFormData,
): Preenchimento {
  return {
    dados: {
      ...vazio,
      ...registro.campos,
      especificacoesAmbiente: {
        ...vazio.especificacoesAmbiente!,
        ...registro.campos.especificacoesAmbiente,
      },
      fotosAmbiente: registro.fotos
        .map((id) => imagens.get(id))
        .filter((imagem): imagem is string => !!imagem),
      assinatura: imagens.get(registro.assinatura) ?? '',
    },
    etapa: Math.min(3, Math.max(1, Math.trunc(registro.etapa) || 1)),
  };
}

/* ------------------------------------------------------------------
   Duas abas, saída da conta e gravação atrasada
   ------------------------------------------------------------------ */

export interface QuemGrava {
  id: string;
  dono: string;
  abertoEm: number;
  /** Este formulário já tem um rascunho no aparelho (gravado ou retomado por ele) */
  jaGravou: boolean;
}

export type Decisao = 'gravar' | 'outra-aba' | 'saiu';

/**
 * Decide, dentro da mesma transação que grava, se este formulário pode escrever.
 * - A pessoa saiu da conta depois de abrir o formulário: nunca regrava.
 * - O rascunho é de outro formulário: não mexe nele.
 * - O rascunho que era deste formulário sumiu: a visita foi salva ou apagada em
 *   outra aba, e regravar traria de volta o que já acabou.
 */
export function decidirGravacao(
  atual: RegistroRascunho | undefined,
  saiuEm: number | undefined,
  quem: QuemGrava,
  agora: number,
): Decisao {
  if (saiuEm !== undefined && saiuEm >= quem.abertoEm) return 'saiu';
  if (!atual) return quem.jaGravou ? 'outra-aba' : 'gravar';
  if (atual.dono === quem.dono) return 'gravar';
  return venceu(atual.salvoEm, agora) ? 'gravar' : 'outra-aba';
}

/**
 * Depois de salvar a visita no servidor, o rascunho dela some, mesmo que outra
 * aba já o tenha aberto. Só fica se essa aba escreveu algo que não foi enviado.
 */
export function podeApagarAoConcluir(
  atual: RegistroRascunho | undefined,
  quem: { id: string; dono: string; salvoEm: number },
): boolean {
  if (!atual || atual.id !== quem.id) return false;
  return atual.dono === quem.dono || atual.salvoEm <= quem.salvoEm;
}

/* ------------------------------------------------------------------
   Textos
   ------------------------------------------------------------------ */

function partes(instante: number, fuso?: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('pt-BR', {
      timeZone: fuso,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(instante))
      .map(({ type, value }) => [type, value]),
  );
  return {
    dia: Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)),
    diaMes: `${p.day}/${p.month}`,
    hora: `${p.hour}:${p.minute}`,
  };
}

/** "hoje às 14:32", "ontem às 09:05" ou "em 12/10 às 14:32", no fuso do aparelho */
export function descreverQuandoSalvou(salvoEm: number, agora: number, fuso?: string): string {
  const a = partes(salvoEm, fuso);
  const h = partes(agora, fuso);
  const dias = Math.round((h.dia - a.dia) / (24 * 60 * 60 * 1000));
  if (dias === 0) return `hoje às ${a.hora}`;
  if (dias === 1) return `ontem às ${a.hora}`;
  return `em ${a.diaMes} às ${a.hora}`;
}

export function rotuloSalvo(salvoEm: number, agora: number, fuso?: string): string {
  const quando = descreverQuandoSalvou(salvoEm, agora, fuso).replace(/^hoje /, '');
  return `Rascunho salvo neste aparelho ${quando}`;
}

export function nomeDaVisita(campos: Pick<CamposDoRascunho, 'nomeCliente'>): string {
  return campos.nomeCliente?.trim() || 'Cliente sem nome';
}

export type SituacaoRascunho =
  | { tipo: 'salvo'; salvoEm: number }
  | { tipo: 'falha' }
  | { tipo: 'outra-aba' }
  | { tipo: 'sumiu' };

export const AVISOS: Record<Exclude<SituacaoRascunho['tipo'], 'salvo'>, string> = {
  falha:
    'Não foi possível guardar o rascunho neste aparelho. Se você fechar esta tela antes de salvar, o que foi preenchido se perde.',
  'outra-aba':
    'O rascunho de visita está em uso ou foi encerrado em outra aba. O que você preencher aqui não está sendo guardado. Salve antes de fechar esta tela.',
  sumiu:
    'Esse rascunho não está mais neste aparelho: a visita pode ter sido salva ou apagada em outra aba.',
};
