/**
 * Espelho das conversas do WhatsApp no board (fase 2). Só funções puras:
 * a leitura do banco fica em dados.ts. Quem grava as mensagens é o servidor
 * (função wa-webhook); o app só lê e nunca envia nada ao cliente.
 */
import { EXPEDIENTE } from './relogios';

export type DirecaoMensagem = 'entrada' | 'saida';
export type AutorMensagem = 'cliente' | 'equipe_app' | 'sistema';

export interface MensagemWhatsApp {
  id: string;
  project_id: string | null;
  direcao: DirecaoMensagem;
  autor: AutorMensagem;
  tipo: string;
  texto: string | null;
  enviada_em: string;
}

/** Tipos que não pedem resposta: não contam como "última mensagem do cliente" */
export const TIPOS_SEM_CONTATO = ['reaction', 'system', 'unsupported', 'ephemeral'] as const;

const ROTULO_TIPO: Record<string, string> = {
  audio: 'Áudio',
  voice: 'Áudio',
  image: 'Foto',
  video: 'Vídeo',
  document: 'Documento',
  sticker: 'Figurinha',
  location: 'Localização',
  contacts: 'Contato',
};

/** Nome do tipo de mídia ("Áudio", "Foto"...); null para texto */
export function rotuloTipo(tipo: string): string | null {
  if (tipo === 'text' || tipo === 'button' || tipo === 'interactive') return null;
  return ROTULO_TIPO[tipo] ?? 'Mensagem';
}

/** Texto curto da mensagem para o card. Mesmo formato do wa_resumo_mensagem do banco. */
export function resumoMensagem(m: Pick<MensagemWhatsApp, 'tipo' | 'texto'>): string | null {
  const texto = m.texto?.trim() || null;
  const rotulo = rotuloTipo(m.tipo);
  if (!rotulo) return texto;
  return texto ? `[${rotulo}] ${texto}` : `[${rotulo}]`;
}

interface EventoMensagem {
  project_id: string;
  tipo: string;
  mensagem: string | null;
  origem: string;
  created_at: string;
}

/**
 * Última mensagem do cliente em cada card. Vem do espelho do WhatsApp quando
 * existe; a registrada à mão no board ("Mensagem do cliente") continua valendo
 * e ganha se for mais nova. Eventos com origem whatsapp são cópia do espelho e
 * ficam de fora (o espelho já os cobre).
 */
export function ultimasMensagensDoCliente(
  eventos: readonly EventoMensagem[],
  mensagens: readonly MensagemWhatsApp[],
): Map<string, { texto: string; viaWhatsApp: boolean }> {
  const melhor = new Map<string, { texto: string; viaWhatsApp: boolean; quando: number }>();
  const considerar = (projeto: string, texto: string, quando: number, viaWhatsApp: boolean) => {
    const atual = melhor.get(projeto);
    // Empate: o WhatsApp ganha (é o registro original)
    if (!atual || quando > atual.quando || (quando === atual.quando && viaWhatsApp)) {
      melhor.set(projeto, { texto, viaWhatsApp, quando });
    }
  };

  for (const m of mensagens) {
    if (!m.project_id || m.direcao !== 'entrada') continue;
    if ((TIPOS_SEM_CONTATO as readonly string[]).includes(m.tipo)) continue;
    const texto = resumoMensagem(m);
    if (texto) considerar(m.project_id, texto, new Date(m.enviada_em).getTime(), true);
  }
  for (const e of eventos) {
    if (e.tipo !== 'mensagem' || !e.mensagem || e.origem === 'whatsapp') continue;
    considerar(e.project_id, e.mensagem, new Date(e.created_at).getTime(), false);
  }

  const saida = new Map<string, { texto: string; viaWhatsApp: boolean }>();
  for (const [id, { texto, viaWhatsApp }] of melhor) saida.set(id, { texto, viaWhatsApp });
  return saida;
}

/** Junta páginas da conversa (mais antigas + novas), sem repetir e em ordem de envio */
export function juntarConversa(
  ...listas: readonly (readonly MensagemWhatsApp[])[]
): MensagemWhatsApp[] {
  const porId = new Map<string, MensagemWhatsApp>();
  for (const lista of listas) for (const m of lista) porId.set(m.id, m);
  return [...porId.values()].sort(
    (a, b) => a.enviada_em.localeCompare(b.enviada_em) || a.id.localeCompare(b.id),
  );
}

const chaveDia = (d: Date, fuso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** "Hoje", "Ontem" ou "12/10/2026", no fuso da loja */
export function rotuloDia(iso: string, agora: Date, fuso = EXPEDIENTE.fuso): string {
  const d = new Date(iso);
  const dia = chaveDia(d, fuso);
  if (dia === chaveDia(agora, fuso)) return 'Hoje';
  if (dia === chaveDia(new Date(agora.getTime() - 86_400_000), fuso)) return 'Ontem';
  return new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

/** "14:05" no fuso da loja */
export function horaMensagem(iso: string, fuso = EXPEDIENTE.fuso): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

/** Conversa separada por dia, para os divisores do chat */
export function agruparPorDia(
  mensagens: readonly MensagemWhatsApp[],
  agora: Date,
  fuso = EXPEDIENTE.fuso,
): { dia: string; mensagens: MensagemWhatsApp[] }[] {
  const grupos: { dia: string; chave: string; mensagens: MensagemWhatsApp[] }[] = [];
  for (const m of mensagens) {
    const chave = chaveDia(new Date(m.enviada_em), fuso);
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.chave === chave) ultimo.mensagens.push(m);
    else grupos.push({ dia: rotuloDia(m.enviada_em, agora, fuso), chave, mensagens: [m] });
  }
  return grupos.map(({ dia, mensagens: lista }) => ({ dia, mensagens: lista }));
}
