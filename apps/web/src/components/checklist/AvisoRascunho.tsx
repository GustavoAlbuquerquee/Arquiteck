import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Loader2 } from 'lucide-react';
import {
  AVISOS,
  descreverQuandoSalvou,
  nomeDaVisita,
  rotuloSalvo,
  type RegistroRascunho,
  type SituacaoRascunho,
} from '@/lib/rascunhoVisita/regras';

interface AvisoRascunhoProps {
  registro: RegistroRascunho;
  ocupado: boolean;
  erro: string;
  onContinuar: () => void;
  onComecarDoZero: () => void;
}

/** Aparece no lugar do formulário: nada é preenchido nem gravado até a pessoa escolher */
export function AvisoRascunho({ registro, ocupado, erro, onContinuar, onComecarDoZero }: AvisoRascunhoProps) {
  const [confirmando, setConfirmando] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  const primeiraVez = useRef(true);
  const cliente = nomeDaVisita(registro.campos);
  const temImagens = registro.fotos.length > 0 || registro.assinatura !== '';

  // Os botões trocam no mesmo lugar: leva o foco para a pergunta nova
  useEffect(() => {
    if (primeiraVez.current) {
      primeiraVez.current = false;
      return;
    }
    titulo.current?.focus();
  }, [confirmando]);

  return (
    <section
      aria-labelledby="titulo-rascunho"
      className="panel fita mb-6 animate-fade-in py-6 pl-6 pr-5 md:py-7 md:pl-9 md:pr-8"
    >
      <div role="status">
        <p className="etiqueta">Rascunho · etapa {registro.etapa} de 3</p>
        <h2
          id="titulo-rascunho"
          ref={titulo}
          tabIndex={-1}
          className="titulo-secao mt-1 focus:outline-none"
        >
          {confirmando ? 'Apagar o rascunho e começar do zero?' : 'Você tem uma visita não terminada'}
        </h2>
        {confirmando ? (
          <p className="mt-2 max-w-prose text-primor-muted [overflow-wrap:anywhere]">
            Tudo o que foi preenchido para{' '}
            <strong className="text-primor-secondary">{cliente}</strong>
            {temImagens && ', com fotos e assinatura,'} será apagado deste aparelho. Esta ação não pode
            ser desfeita.
          </p>
        ) : (
          <p className="mt-2 max-w-prose text-primor-muted [overflow-wrap:anywhere]">
            <strong className="text-primor-secondary">{cliente}</strong>, salva{' '}
            {descreverQuandoSalvou(registro.salvoEm, Date.now())}.
          </p>
        )}
      </div>

      {erro && (
        <p role="alert" className="alerta alerta-erro mt-4">
          {erro}
        </p>
      )}

      <div className="mt-5 flex flex-col gap-3 sm:flex-row">
        {confirmando ? (
          <>
            <button
              type="button"
              onClick={() => setConfirmando(false)}
              disabled={ocupado}
              className="btn btn-outline w-full sm:w-auto"
            >
              Voltar
            </button>
            <button
              type="button"
              onClick={onComecarDoZero}
              disabled={ocupado}
              className="btn btn-danger w-full sm:w-auto"
            >
              Apagar e começar do zero
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onContinuar}
              disabled={ocupado}
              className="btn btn-primary w-full sm:w-auto"
            >
              Continuar
            </button>
            <button
              type="button"
              onClick={() => setConfirmando(true)}
              disabled={ocupado}
              className="btn btn-outline w-full sm:w-auto"
            >
              Começar do zero
            </button>
          </>
        )}
      </div>

      {!confirmando && (
        <p className="field-hint mt-4">
          Fica guardada só neste aparelho, por até 7 dias ou até você sair da conta.
        </p>
      )}
    </section>
  );
}

/** Enquanto procura o rascunho (instantes) ou espera o envio que ficou em andamento */
export function EsperaRascunho({ enviando }: { enviando: boolean }) {
  return (
    <div role="status" className="alerta alerta-info mb-6 px-5 py-5">
      <Loader2 aria-hidden="true" className="h-6 w-6 flex-shrink-0 animate-spin text-primor-primary-ink" />
      <p>{enviando ? 'A visita anterior ainda está sendo salva. Aguarde um instante.' : 'Abrindo o formulário...'}</p>
    </div>
  );
}

/** Linha discreta no rodapé do formulário */
export function SituacaoDoRascunho({ situacao }: { situacao: SituacaoRascunho | null }) {
  return (
    <div className="-mb-3 mt-6 min-h-[1.25rem]">
      <p role="status" className="flex items-center gap-2 text-sm text-primor-muted">
        {situacao?.tipo === 'salvo' && (
          <>
            <Check aria-hidden="true" strokeWidth={1.75} className="h-4 w-4 flex-shrink-0" />
            <span className="tabular">{rotuloSalvo(situacao.salvoEm, Date.now())}</span>
          </>
        )}
      </p>
      {situacao && situacao.tipo !== 'salvo' && (
        <p role="alert" className={`alerta ${situacao.tipo === 'sumiu' ? 'alerta-info' : 'alerta-erro'}`}>
          <AlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 flex-shrink-0" />
          {AVISOS[situacao.tipo]}
        </p>
      )}
    </div>
  );
}
