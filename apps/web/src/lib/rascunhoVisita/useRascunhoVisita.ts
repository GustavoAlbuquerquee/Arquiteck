import { useCallback, useEffect, useRef, useState } from 'react';
import type { UseFormWatch } from 'react-hook-form';
import type { ChecklistFormData } from '@/schemas/checklistSchema';
import {
  assumirRascunho,
  concluirRascunho,
  descartarRascunho,
  gravarRascunho,
  procurarRascunho,
} from './banco';
import { criarGravador, type Gravador } from './gravador';
import {
  montarFormulario,
  type Imagens,
  type Preenchimento,
  type RegistroRascunho,
  type SituacaoRascunho,
} from './regras';

/** Se o IndexedDB não responder nesse tempo, a tela segue sem ele */
const PRAZO_BANCO_MS = 3_000;
const PRAZO_ABRIR_MS = 10_000;
/** Quanto a tela espera o envio que ficou em andamento antes de seguir */
const PRAZO_ENVIO_MS = 30_000;

/**
 * - verificando: procurando rascunho, formulário ainda não aparece
 * - enviando: a visita anterior, deixada no meio do envio, ainda está sendo salva
 * - pergunta: há rascunho e a pessoa ainda não escolheu; nada é gravado
 * - pronto: formulário aberto
 */
export type FaseRascunho = 'verificando' | 'enviando' | 'pergunta' | 'pronto';

interface Opcoes {
  /** Só na visita nova: a edição de um briefing não lê nem grava rascunho */
  ativo: boolean;
  usuarioId: string | undefined;
  etapa: number;
  vazio: ChecklistFormData;
  watch: UseFormWatch<ChecklistFormData>;
  getValues: () => ChecklistFormData;
  /** Põe o rascunho na tela */
  aplicar: (preenchimento: Preenchimento) => void;
}

// Fora do React: quem sai da tela com o envio em andamento e volta precisa
// saber se a visita foi salva antes de ver o aviso de rascunho
const enviosEmCurso = new Map<string, Promise<void>>();

function comPrazo<T>(promessa: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const relogio = setTimeout(() => reject(new Error('Tempo esgotado')), ms);
    promessa.then(resolve, reject).finally(() => clearTimeout(relogio));
  });
}

// randomUUID só existe em página segura (https ou localhost)
const novoId = () =>
  crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export function useRascunhoVisita(opcoes: Opcoes) {
  const { ativo, usuarioId } = opcoes;
  const [fase, setFase] = useState<FaseRascunho>('verificando');
  const [encontrado, setEncontrado] = useState<RegistroRascunho | null>(null);
  const [situacao, setSituacao] = useState<SituacaoRascunho | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erroNaEscolha, setErroNaEscolha] = useState('');
  const [rodada, setRodada] = useState(0);

  const atual = useRef(opcoes);
  atual.current = opcoes;
  const gravadorRef = useRef<Gravador | null>(null);
  const desligarRef = useRef<() => void>(() => {});
  // Muda a cada abertura do formulário: respostas de uma abertura anterior são ignoradas
  const abertura = useRef(0);

  const ligar = useCallback(
    (usuario: string, dono: string, retomado?: { registro: RegistroRascunho; imagens: Imagens }) => {
      const gravador = criarGravador({
        dono,
        novoId,
        retomado,
        ler: () => ({ dados: atual.current.getValues(), etapa: atual.current.etapa }),
        gravar: (...gravacao) => gravarRascunho(usuario, ...gravacao),
        concluir: (quem) => concluirRascunho(usuario, quem),
        aoMudar: (nova) => {
          if (gravadorRef.current === gravador) setSituacao(nova);
        },
      });
      const inscricao = atual.current.watch(() => gravador.mudou());
      // No celular, abrir a câmera ou trocar de app esconde a página, que pode não voltar
      const aoMudarVisibilidade = () => {
        if (document.visibilityState === 'hidden') void gravador.gravarJa();
        else gravador.voltou();
      };
      const aoSair = () => void gravador.gravarJa(true);
      document.addEventListener('visibilitychange', aoMudarVisibilidade);
      window.addEventListener('pagehide', aoSair);

      gravadorRef.current = gravador;
      desligarRef.current = () => {
        inscricao.unsubscribe();
        document.removeEventListener('visibilitychange', aoMudarVisibilidade);
        window.removeEventListener('pagehide', aoSair);
        void gravador.desligar();
        gravadorRef.current = null;
        desligarRef.current = () => {};
      };
      setFase('pronto');
    },
    [],
  );

  useEffect(() => {
    if (!ativo || !usuarioId) return;
    const minha = ++abertura.current;
    const valida = () => abertura.current === minha;

    const abrir = async () => {
      const envio = enviosEmCurso.get(usuarioId);
      if (envio) {
        setFase('enviando');
        await comPrazo(envio, PRAZO_ENVIO_MS).catch(() => {});
        if (!valida()) return;
      }
      let achado: RegistroRascunho | null = null;
      try {
        achado = await comPrazo(procurarRascunho(usuarioId), PRAZO_BANCO_MS);
      } catch (erro) {
        // Sem acesso ao rascunho, o formulário funciona do mesmo jeito. O aviso
        // aparece quando houver algo para guardar e a gravação falhar.
        console.warn('Rascunho indisponível neste aparelho:', erro);
      }
      if (!valida()) return;
      if (achado) {
        setEncontrado(achado);
        setFase('pergunta');
      } else {
        ligar(usuarioId, novoId());
      }
    };
    void abrir();

    return () => {
      abertura.current++;
      desligarRef.current();
      setFase('verificando');
      setEncontrado(null);
      setSituacao(null);
      setOcupado(false);
      setErroNaEscolha('');
    };
  }, [ativo, usuarioId, rodada, ligar]);

  // Trocar de etapa também entra no rascunho
  useEffect(() => {
    gravadorRef.current?.mudou();
  }, [opcoes.etapa]);

  const escolher = async (acao: (usuario: string, registro: RegistroRascunho) => Promise<void>, erro: string) => {
    if (!usuarioId || !encontrado || ocupado) return;
    const minha = abertura.current;
    setOcupado(true);
    setErroNaEscolha('');
    try {
      await acao(usuarioId, encontrado);
    } catch (e) {
      console.error(erro, e);
      if (abertura.current === minha) setErroNaEscolha(erro);
    } finally {
      if (abertura.current === minha) setOcupado(false);
    }
  };

  const continuar = () =>
    escolher(async (usuario, registro) => {
      const minha = abertura.current;
      const dono = novoId();
      const retomado = await comPrazo(assumirRascunho(usuario, registro.id, dono), PRAZO_ABRIR_MS);
      if (abertura.current !== minha) return;
      if (!retomado) {
        ligar(usuario, dono);
        setSituacao({ tipo: 'sumiu' });
        return;
      }
      atual.current.aplicar(
        montarFormulario(retomado.registro, retomado.imagens, atual.current.vazio),
      );
      ligar(usuario, dono, retomado);
      setSituacao({ tipo: 'salvo', salvoEm: retomado.registro.salvoEm });
    }, 'Não foi possível abrir o rascunho. Tente de novo.');

  const comecarDoZero = () =>
    escolher(async (usuario, registro) => {
      const minha = abertura.current;
      await comPrazo(descartarRascunho(usuario, registro.id), PRAZO_ABRIR_MS);
      if (abertura.current === minha) ligar(usuario, novoId());
    }, 'Não foi possível apagar o rascunho. Tente de novo.');

  /**
   * Chamar ao começar a salvar no servidor. O gravador fica preso a este envio:
   * se a pessoa sair da tela no meio, o rascunho certo é apagado do mesmo jeito.
   */
  const iniciarEnvio = () => {
    const gravador = gravadorRef.current;
    if (!gravador || !usuarioId) return { concluir: async () => {}, falhar: () => {} };

    void gravador.gravarJa();
    let terminar = () => {};
    const envio = new Promise<void>((resolve) => {
      terminar = resolve;
    });
    enviosEmCurso.set(usuarioId, envio);
    const encerrar = () => {
      if (enviosEmCurso.get(usuarioId) === envio) enviosEmCurso.delete(usuarioId);
      terminar();
    };
    return {
      /** A visita foi salva: o rascunho sai do aparelho */
      concluir: async () => {
        // O prazo é para o armazenamento travado não segurar a tela de sucesso
        await comPrazo(gravador.concluir(), PRAZO_BANCO_MS).catch((erro) =>
          console.error('Erro ao apagar o rascunho da visita:', erro),
        );
        encerrar();
      },
      /** Não foi salva: o rascunho fica */
      falhar: encerrar,
    };
  };

  return {
    fase: ativo ? fase : ('pronto' as FaseRascunho),
    encontrado,
    situacao: ativo ? situacao : null,
    ocupado,
    erroNaEscolha,
    continuar,
    comecarDoZero,
    iniciarEnvio,
    /** Depois do "Novo formulário": volta a acompanhar a tela, agora vazia */
    reiniciar: () => {
      setFase('verificando');
      setRodada((n) => n + 1);
    },
  };
}
