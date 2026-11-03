import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronUp,
  Contact,
  FileText,
  Image,
  Loader2,
  MapPin,
  MessageSquare,
  Mic,
  SmilePlus,
  Sticker,
  Video,
} from 'lucide-react';
import { carregarConversa } from '@/lib/jornada/dados';
import {
  agruparPorDia,
  horaMensagem,
  juntarConversa,
  rotuloTipo,
  type MensagemWhatsApp,
} from '@/lib/jornada/whatsapp';
import { useMenosMovimento } from './ganchos';

/**
 * Realce da mensagem que chegou ao vivo. Com "reduzir movimento", o realce
 * fica parado (contorno), sem animação.
 */
const CSS_CONVERSA = `
.msg-nova { box-shadow: 0 0 0 2px rgb(var(--primor-primary) / 0.45); }
@media (prefers-reduced-motion: no-preference) {
  .msg-nova { animation: msg-nova-entra 1.6s cubic-bezier(0.2, 0.7, 0.2, 1) both; box-shadow: none; }
  @keyframes msg-nova-entra {
    0% { opacity: 0; transform: translateY(6px); box-shadow: 0 0 0 2px rgb(var(--primor-primary) / 0.6); }
    20% { opacity: 1; transform: none; }
    100% { box-shadow: 0 0 0 2px rgb(var(--primor-primary) / 0); }
  }
}`;

const ICONE_TIPO: Record<string, typeof Mic> = {
  audio: Mic,
  voice: Mic,
  image: Image,
  video: Video,
  document: FileText,
  sticker: Sticker,
  location: MapPin,
  contacts: Contact,
};

const quemEscreveu = (m: MensagemWhatsApp) =>
  m.autor === 'cliente' ? 'Cliente' : m.autor === 'sistema' ? 'Enviada pelo sistema' : 'Equipe';

/** Perto do fim da rolagem: mensagem nova pode descer a conversa sem tirar a pessoa do lugar */
const pertoDoFim = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 80;

/**
 * Conversa do WhatsApp do card, no estilo de chat: cliente à esquerda, equipe
 * à direita. Só mostra o que a função wa-webhook espelhou; nada sai daqui.
 * @param versao muda quando o board recebe uma mudança ao vivo
 */
export function ConversaWhatsApp({
  projetoId,
  versao,
  agora,
  tituloId,
}: {
  projetoId: string;
  versao: number;
  agora: Date;
  tituloId: string;
}) {
  const menosMovimento = useMenosMovimento();
  const rolagemRef = useRef<HTMLDivElement>(null);
  const [mensagens, setMensagens] = useState<MensagemWhatsApp[] | null>(null);
  const [temMais, setTemMais] = useState(false);
  const [carregandoAnteriores, setCarregandoAnteriores] = useState(false);
  const [erro, setErro] = useState(false);
  const [novas, setNovas] = useState<ReadonlySet<string>>(new Set());
  // O que fazer com a rolagem depois de renderizar
  const ajusteRef = useRef<{ tipo: 'fim'; suave: boolean } | { tipo: 'manter'; altura: number } | null>(null);
  const mensagensRef = useRef<MensagemWhatsApp[] | null>(null);
  mensagensRef.current = mensagens;
  const projetoRef = useRef(projetoId);
  projetoRef.current = projetoId;

  // Abriu outro card: primeira página
  useEffect(() => {
    let ativo = true;
    setMensagens(null);
    setTemMais(false);
    setErro(false);
    setNovas(new Set());
    carregarConversa(projetoId)
      .then(({ mensagens: lista, temMais: mais }) => {
        if (!ativo) return;
        ajusteRef.current = { tipo: 'fim', suave: false };
        setMensagens(lista);
        setTemMais(mais);
      })
      .catch((err) => {
        console.error('Erro ao carregar a conversa do WhatsApp:', err);
        if (ativo) setErro(true);
      });
    return () => {
      ativo = false;
    };
  }, [projetoId]);

  // Mudança ao vivo: busca a página mais nova e junta com o que já está na tela
  const primeiraVersao = useRef(versao);
  useEffect(() => {
    if (versao === primeiraVersao.current) return;
    let ativo = true;
    const id = projetoRef.current;
    carregarConversa(id)
      .then(({ mensagens: recentes }) => {
        const atuais = mensagensRef.current;
        // Card trocado ou primeira página ainda carregando: ela já traz tudo
        if (!ativo || !atuais || id !== projetoRef.current) return;
        const conhecidas = new Set(atuais.map((m) => m.id));
        const chegaram = recentes.filter((m) => !conhecidas.has(m.id)).map((m) => m.id);
        if (!chegaram.length) return;
        const el = rolagemRef.current;
        if (!el || pertoDoFim(el)) ajusteRef.current = { tipo: 'fim', suave: true };
        setNovas((n) => new Set([...n, ...chegaram]));
        setMensagens(juntarConversa(atuais, recentes));
      })
      .catch((err) => console.warn('Conversa do WhatsApp não atualizou:', err));
    return () => {
      ativo = false;
    };
  }, [versao]);

  useLayoutEffect(() => {
    const el = rolagemRef.current;
    const ajuste = ajusteRef.current;
    if (!el || !ajuste) return;
    ajusteRef.current = null;
    if (ajuste.tipo === 'manter') {
      el.scrollTop = el.scrollHeight - ajuste.altura;
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: ajuste.suave && !menosMovimento ? 'smooth' : 'auto' });
    }
  }, [mensagens, menosMovimento]);

  const verAnteriores = async () => {
    const atuais = mensagensRef.current;
    if (!atuais?.length || carregandoAnteriores) return;
    setCarregandoAnteriores(true);
    try {
      const { mensagens: antigas, temMais: mais } = await carregarConversa(projetoId, atuais[0].enviada_em);
      const el = rolagemRef.current;
      // Mantém na tela a mensagem que a pessoa estava lendo
      if (el) ajusteRef.current = { tipo: 'manter', altura: el.scrollHeight - el.scrollTop };
      setMensagens(juntarConversa(antigas, mensagensRef.current ?? []));
      setTemMais(mais);
    } catch (err) {
      console.error('Erro ao carregar mensagens anteriores:', err);
      setErro(true);
    } finally {
      setCarregandoAnteriores(false);
    }
  };

  const grupos = useMemo(() => (mensagens ? agruparPorDia(mensagens, agora) : []), [mensagens, agora]);

  return (
    <section aria-labelledby={`${tituloId}-conversa`}>
      <style>{CSS_CONVERSA}</style>
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={`${tituloId}-conversa`} className="etiqueta">
          Conversa no WhatsApp
        </h3>
        {mensagens && mensagens.length > 0 && (
          <span className="font-mono text-xs text-primor-muted tabular">
            {mensagens.length}
            {temMais ? '+' : ''} {mensagens.length === 1 ? 'mensagem' : 'mensagens'}
          </span>
        )}
      </div>

      {erro && mensagens === null ? (
        <p role="alert" className="alerta alerta-erro mt-2">
          Não foi possível carregar a conversa.
        </p>
      ) : mensagens === null ? (
        <div role="status" aria-label="Carregando conversa" className="mt-2 space-y-2 rounded-lg border border-primor-line bg-primor-paper-deep p-3">
          <div className="esqueleto h-9 w-3/5" />
          <div className="esqueleto ml-auto h-9 w-1/2" />
          <div className="esqueleto h-9 w-2/5" />
        </div>
      ) : mensagens.length === 0 ? (
        <p className="mt-2 flex items-center gap-2 rounded-lg border border-dashed border-primor-line-strong px-3 py-3 text-sm text-primor-muted">
          <MessageSquare aria-hidden="true" className="h-4 w-4 shrink-0" />
          Sem conversa pelo WhatsApp ainda.
        </p>
      ) : (
        <div
          ref={rolagemRef}
          className="mt-2 max-h-[26rem] overflow-y-auto overscroll-contain rounded-lg border border-primor-line bg-primor-paper-deep px-2.5 pb-3 pt-2 sm:px-3"
        >
          {temMais && (
            <div className="flex justify-center pb-2">
              <button
                type="button"
                onClick={verAnteriores}
                disabled={carregandoAnteriores}
                className="btn btn-quiet btn-sm text-primor-primary-ink"
              >
                {carregandoAnteriores ? (
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                ) : (
                  <ChevronUp aria-hidden="true" className="h-4 w-4" />
                )}
                Ver anteriores
              </button>
            </div>
          )}
          {erro && (
            <p role="alert" className="pb-2 text-center text-xs text-primor-erro-ink">
              Não foi possível carregar as anteriores.
            </p>
          )}
          <div role="log" aria-label="Mensagens do WhatsApp" className="space-y-3">
            {grupos.map((g, i) => (
              <div key={`${g.dia}-${i}`}>
                <p className="mb-2 flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-primor-muted before:h-px before:flex-1 before:bg-primor-line after:h-px after:flex-1 after:bg-primor-line">
                  {g.dia}
                </p>
                <ol className="space-y-1.5">
                  {g.mensagens.map((m) => (
                    <Balao key={m.id} mensagem={m} nova={novas.has(m.id)} />
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </div>
      )}
      <p className="mt-1.5 text-xs text-primor-muted">
        Cópia das conversas do WhatsApp da loja. Para responder, use o WhatsApp; nada é enviado daqui.
      </p>
    </section>
  );
}

function Balao({ mensagem: m, nova }: { mensagem: MensagemWhatsApp; nova: boolean }) {
  const doCliente = m.direcao === 'entrada';
  const hora = horaMensagem(m.enviada_em);
  const texto = m.texto?.trim() || null;

  if (m.tipo === 'reaction') {
    return (
      <li className={`flex ${doCliente ? 'justify-start' : 'justify-end'}`}>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs text-primor-muted ${nova ? 'msg-nova' : ''}`}>
          <SmilePlus aria-hidden="true" className="h-3.5 w-3.5" />
          {quemEscreveu(m)} reagiu {texto ?? ''}
          <span className="font-mono tabular">· {hora}</span>
        </span>
      </li>
    );
  }

  const rotulo = rotuloTipo(m.tipo);
  const Icone = ICONE_TIPO[m.tipo] ?? MessageSquare;
  return (
    <li className={`flex ${doCliente ? 'justify-start pr-8' : 'justify-end pl-8'}`}>
      <div
        className={`min-w-[5.5rem] max-w-full rounded-xl px-3 pb-1 pt-1.5 text-sm text-primor-secondary shadow-chapa ${
          doCliente
            ? 'rounded-tl-sm border border-primor-line bg-primor-surface'
            : 'rounded-tr-sm border border-primor-primary/35 bg-primor-realce'
        } ${nova ? 'msg-nova' : ''}`}
      >
        <span className="sr-only">
          {quemEscreveu(m)}, às {hora}
          {nova ? ', nova' : ''}:{' '}
        </span>
        {!doCliente && m.autor === 'sistema' && (
          <span aria-hidden="true" className="block text-[11px] font-medium text-primor-muted">
            Sistema
          </span>
        )}
        {rotulo && (
          <span className="flex items-center gap-1.5 text-[0.8125rem] font-medium text-primor-muted">
            <Icone aria-hidden="true" className="h-4 w-4 shrink-0" />
            {rotulo}
            {!texto && <span className="font-normal">· abra no WhatsApp</span>}
          </span>
        )}
        {texto && <p className="whitespace-pre-line break-words [overflow-wrap:anywhere]">{texto}</p>}
        <p aria-hidden="true" className="mt-0.5 text-right font-mono text-[11px] leading-none text-primor-muted tabular">
          {hora}
        </p>
      </div>
    </li>
  );
}
