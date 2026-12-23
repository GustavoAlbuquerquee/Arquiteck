import {
  conteudoDe,
  planejarGravacao,
  temConteudo,
  type Decisao,
  type Imagens,
  type PlanoDeGravacao,
  type Preenchimento,
  type QuemGrava,
  type RegistroRascunho,
  type SituacaoRascunho,
} from './regras';

/** Pausa na digitação até gravar */
export const ESPERA_MS = 1_000;
/** Digitando sem parar, grava pelo menos a cada tanto */
export const ESPERA_MAXIMA_MS = 5_000;

export interface OpcoesGravador {
  /** Novo a cada formulário aberto */
  dono: string;
  novoId: () => string;
  /** Rascunho que este formulário retomou */
  retomado?: { registro: RegistroRascunho; imagens: Imagens };
  /** Lê a tela na hora; não pode ser assíncrono, porque a página pode estar fechando */
  ler: () => Preenchimento;
  gravar: (
    quem: QuemGrava,
    etapa: number,
    plano: PlanoDeGravacao,
    salvoEm: number,
    semLer: boolean,
  ) => Promise<Decisao>;
  concluir: (quem: { id: string; dono: string; salvoEm: number }) => Promise<void>;
  aoMudar: (situacao: SituacaoRascunho | null) => void;
}

export type Gravador = ReturnType<typeof criarGravador>;

/**
 * Guarda o rascunho de um formulário aberto. As operações entram numa fila, uma
 * por vez: concluir() espera a gravação em andamento e só então apaga, e nada
 * mais é gravado depois disso.
 */
export function criarGravador(opcoes: OpcoesGravador) {
  const { retomado, dono } = opcoes;
  const id = retomado?.registro.id ?? opcoes.novoId();
  const abertoEm = Date.now();
  let salvoEm = retomado?.registro.salvoEm ?? 0;
  let jaGravou = !!retomado;
  /** Outra aba não pode ter assumido o rascunho desde a última gravação */
  let donoCerto = !!retomado;
  let guardadas = new Map<string, string>();
  retomado?.imagens.forEach((imagem, imagemId) => guardadas.set(imagem, imagemId));
  // O que acabou de ser retomado já está no aparelho: não regrava sem mudança
  let conteudo = retomado
    ? conteudoDe(
        retomado.registro.etapa,
        retomado.registro.campos,
        retomado.registro.fotos,
        retomado.registro.assinatura,
      )
    : '';

  let parado = false;
  let concluido = false;
  let pendenteDesde: number | null = null;
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  let fila: Promise<void> = Promise.resolve();

  const persistir = async (tela: Preenchimento, fechando: boolean) => {
    if (concluido) return;
    try {
      if (!temConteudo(tela.dados)) {
        // A pessoa apagou tudo o que tinha escrito
        if (jaGravou) await opcoes.concluir({ id, dono, salvoEm });
        jaGravou = false;
        guardadas = new Map();
        conteudo = '';
        if (!concluido) opcoes.aoMudar(null);
        return;
      }

      const plano = planejarGravacao(tela, guardadas, opcoes.novoId);
      if (plano.conteudo !== conteudo) {
        const agora = Date.now();
        const decisao = await opcoes.gravar(
          { id, dono, abertoEm, jaGravou },
          tela.etapa,
          plano,
          agora,
          fechando && (donoCerto || !jaGravou),
        );
        donoCerto = decisao === 'gravar';
        if (decisao !== 'gravar') {
          if (!concluido) opcoes.aoMudar(decisao === 'outra-aba' ? { tipo: 'outra-aba' } : null);
          return;
        }
        salvoEm = agora;
        jaGravou = true;
        guardadas = plano.guardadas;
        conteudo = plano.conteudo;
      }
      if (!concluido) opcoes.aoMudar({ tipo: 'salvo', salvoEm });
    } catch (erro) {
      console.error('Erro ao guardar o rascunho da visita:', erro);
      // Continua pendente: a próxima mudança, ou esconder a tela, tenta de novo
      pendenteDesde ??= Date.now();
      if (!concluido) opcoes.aoMudar({ tipo: 'falha' });
    }
  };

  const gravarJa = (fechando = false): Promise<void> => {
    clearTimeout(temporizador);
    if (parado || pendenteDesde === null) return fila;
    pendenteDesde = null;
    const tela = opcoes.ler();
    fila = fila.then(() => persistir(tela, fechando));
    return fila;
  };

  return {
    /** Algo mudou na tela */
    mudou() {
      if (parado) return;
      const agora = Date.now();
      pendenteDesde ??= agora;
      clearTimeout(temporizador);
      temporizador = setTimeout(
        () => void gravarJa(),
        Math.max(0, Math.min(ESPERA_MS, pendenteDesde + ESPERA_MAXIMA_MS - agora)),
      );
    },
    /** `fechando`: a página está sendo descarregada e não vai receber respostas do banco */
    gravarJa,
    /** A pessoa voltou para esta aba: outra pode ter assumido o rascunho nesse tempo */
    voltou() {
      donoCerto = false;
    },
    /** A tela vai fechar: grava o que falta e para de acompanhar */
    desligar(): Promise<void> {
      const fim = gravarJa();
      parado = true;
      return fim;
    },
    /** A visita foi salva no servidor: apaga o rascunho e não grava mais nada */
    async concluir(): Promise<void> {
      parado = true;
      concluido = true;
      clearTimeout(temporizador);
      await fila;
      await opcoes.concluir({ id, dono, salvoEm });
    },
  };
}
