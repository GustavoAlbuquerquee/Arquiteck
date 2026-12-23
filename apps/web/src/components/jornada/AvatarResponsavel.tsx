import { UserRoundX } from 'lucide-react';
import type { PessoaEquipe } from '@/lib/jornada/responsavel';

/**
 * Iniciais de quem cuida do cliente. Redondo e claro, para não confundir com
 * o avatar quadrado (em madeira) do próprio cliente. Sem ninguém: círculo
 * tracejado. Decorativo: o nome vai em texto ao lado.
 */
export function AvatarResponsavel({ pessoa, grande = false }: { pessoa: PessoaEquipe | null; grande?: boolean }) {
  const tamanho = grande ? 'h-9 w-9 text-xs' : 'h-5 w-5 text-[0.625rem]';
  if (!pessoa) {
    return (
      <span
        aria-hidden="true"
        className={`grid shrink-0 place-items-center rounded-full border border-dashed border-primor-line-strong text-primor-muted ${tamanho}`}
      >
        {grande ? <UserRoundX className="h-4 w-4" /> : null}
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full bg-primor-paper-deep font-semibold leading-none tracking-wide text-primor-secondary ring-1 ring-inset ring-primor-line-strong/50 ${tamanho}`}
    >
      {pessoa.iniciais}
    </span>
  );
}
