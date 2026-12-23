import { CloudOff, RefreshCw } from 'lucide-react';

/** Tela de "não deu para conectar", com botão de tentar de novo. */
export function SemConexao({ aoTentar, telaCheia = false }: { aoTentar: () => void; telaCheia?: boolean }) {
  return (
    <div
      role="alert"
      className={`flex items-center justify-center px-4 ${telaCheia ? 'min-h-[100dvh]' : 'min-h-[50vh]'}`}
    >
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <CloudOff aria-hidden="true" strokeWidth={1.5} className="h-10 w-10 text-primor-line-strong" />
        <h1 className="titulo-secao">Não foi possível conectar</h1>
        <p className="text-primor-muted">
          O sistema não respondeu. Confira a internet e tente de novo. Se continuar, avise o responsável pelo
          Arquiteck.
        </p>
        <button type="button" onClick={aoTentar} className="btn btn-secondary mt-2">
          <RefreshCw aria-hidden="true" className="h-4 w-4" />
          Tentar de novo
        </button>
        {telaCheia && (
          <a href="/login" className="text-sm text-primor-muted underline underline-offset-4">
            Ir para o login
          </a>
        )}
      </div>
    </div>
  );
}
