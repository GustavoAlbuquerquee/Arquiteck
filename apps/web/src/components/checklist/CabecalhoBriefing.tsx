import type { Empresa } from '@/lib/empresa';

/** Topo do PDF do briefing, igual no Histórico e depois de salvar a visita */
export function CabecalhoBriefing({ empresa }: { empresa: Empresa | null }) {
  return (
    <div
      className="flex items-center justify-between border-b-2 border-gray-300 pb-4"
      style={{ pageBreakInside: 'avoid' }}
    >
      <div className="flex items-center gap-4">
        {empresa?.logo_url && (
          <img
            src={empresa.logo_url}
            crossOrigin="anonymous"
            alt="Logo"
            style={{ maxHeight: '60px', maxWidth: '120px', objectFit: 'contain' }}
          />
        )}
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{empresa?.nome_fantasia || 'Arquiteck'}</h1>
          {empresa?.telefone && <p className="text-sm text-gray-500">{empresa.telefone}</p>}
        </div>
      </div>
      <p className="text-base font-medium text-gray-600">Briefing de Primeira Visita</p>
    </div>
  );
}
