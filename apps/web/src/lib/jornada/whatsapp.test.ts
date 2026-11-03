import { describe, expect, it } from 'vitest';
import {
  agruparPorDia,
  horaMensagem,
  juntarConversa,
  resumoMensagem,
  rotuloDia,
  ultimasMensagensDoCliente,
  type MensagemWhatsApp,
} from './whatsapp';

const sp = (iso: string) => `${iso}-03:00`;

let seq = 0;
const msg = (p: Partial<MensagemWhatsApp>): MensagemWhatsApp => ({
  id: `m${++seq}`,
  project_id: 'p1',
  direcao: 'entrada',
  autor: 'cliente',
  tipo: 'text',
  texto: 'oi',
  enviada_em: new Date(sp('2026-10-12T10:00:00')).toISOString(),
  ...p,
});

const evento = (p: { project_id?: string; tipo?: string; mensagem?: string | null; origem?: string; created_at: string }) => ({
  project_id: 'p1',
  tipo: 'mensagem',
  mensagem: 'manual',
  origem: 'manual',
  ...p,
});

describe('resumoMensagem', () => {
  it('texto fica como está; mídia ganha rótulo, com legenda se houver', () => {
    expect(resumoMensagem({ tipo: 'text', texto: ' oi ' })).toBe('oi');
    expect(resumoMensagem({ tipo: 'audio', texto: null })).toBe('[Áudio]');
    expect(resumoMensagem({ tipo: 'image', texto: 'cozinha' })).toBe('[Foto] cozinha');
    expect(resumoMensagem({ tipo: 'algo_novo', texto: null })).toBe('[Mensagem]');
    expect(resumoMensagem({ tipo: 'text', texto: '' })).toBeNull();
  });
});

describe('ultimasMensagensDoCliente', () => {
  it('usa o WhatsApp quando existe e é mais novo que o registro manual', () => {
    const r = ultimasMensagensDoCliente(
      [evento({ created_at: sp('2026-10-12T09:00:00') })],
      [msg({ texto: 'do whats', enviada_em: new Date(sp('2026-10-12T10:00:00')).toISOString() })],
    );
    expect(r.get('p1')).toEqual({ texto: 'do whats', viaWhatsApp: true });
  });

  it('o registro manual mais novo continua ganhando (fallback)', () => {
    const r = ultimasMensagensDoCliente(
      [evento({ mensagem: 'colado à mão', created_at: sp('2026-10-12T11:00:00') })],
      [msg({ enviada_em: new Date(sp('2026-10-12T10:00:00')).toISOString() })],
    );
    expect(r.get('p1')).toEqual({ texto: 'colado à mão', viaWhatsApp: false });
  });

  it('sem WhatsApp, mantém o comportamento antigo', () => {
    const r = ultimasMensagensDoCliente([evento({ mensagem: 'antiga', created_at: sp('2026-10-12T08:00:00') })], []);
    expect(r.get('p1')?.texto).toBe('antiga');
  });

  it('ignora resposta da equipe, reação, mensagem sem card e eventos que são cópia do espelho', () => {
    const r = ultimasMensagensDoCliente(
      [evento({ origem: 'whatsapp', mensagem: 'cópia', created_at: sp('2026-10-12T12:00:00') })],
      [
        msg({ texto: 'cliente', enviada_em: new Date(sp('2026-10-12T10:00:00')).toISOString() }),
        msg({ direcao: 'saida', autor: 'equipe_app', texto: 'equipe', enviada_em: new Date(sp('2026-10-12T11:00:00')).toISOString() }),
        msg({ tipo: 'reaction', texto: '👍', enviada_em: new Date(sp('2026-10-12T11:30:00')).toISOString() }),
        msg({ project_id: null, texto: 'solta', enviada_em: new Date(sp('2026-10-12T12:30:00')).toISOString() }),
      ],
    );
    expect(r.get('p1')).toEqual({ texto: 'cliente', viaWhatsApp: true });
    expect(r.size).toBe(1);
  });

  it('áudio aparece como [Áudio]', () => {
    const r = ultimasMensagensDoCliente([], [msg({ tipo: 'audio', texto: null })]);
    expect(r.get('p1')?.texto).toBe('[Áudio]');
  });
});

describe('conversa', () => {
  it('juntarConversa remove repetidas e ordena por envio', () => {
    const a = msg({ id: 'a', enviada_em: '2026-10-12T13:00:00.000Z' });
    const b = msg({ id: 'b', enviada_em: '2026-10-12T12:00:00.000Z' });
    const c = msg({ id: 'c', enviada_em: '2026-10-12T14:00:00.000Z' });
    expect(juntarConversa([a, b], [a, c]).map((m) => m.id)).toEqual(['b', 'a', 'c']);
  });

  it('rótulos de dia e hora no fuso de São Paulo', () => {
    const agora = new Date(sp('2026-10-14T09:00:00'));
    expect(rotuloDia(sp('2026-10-14T00:30:00'), agora)).toBe('Hoje');
    // 23:30 de ontem em SP já é hoje em UTC: continua "Ontem"
    expect(rotuloDia(sp('2026-10-13T23:30:00'), agora)).toBe('Ontem');
    expect(rotuloDia(sp('2026-10-10T10:00:00'), agora)).toBe('10/10/2026');
    expect(horaMensagem(sp('2026-10-13T23:30:00'))).toBe('23:30');
  });

  it('agruparPorDia separa os dias na ordem da conversa', () => {
    const agora = new Date(sp('2026-10-14T09:00:00'));
    const grupos = agruparPorDia(
      [
        msg({ enviada_em: new Date(sp('2026-10-13T10:00:00')).toISOString() }),
        msg({ enviada_em: new Date(sp('2026-10-13T23:59:00')).toISOString() }),
        msg({ enviada_em: new Date(sp('2026-10-14T08:00:00')).toISOString() }),
      ],
      agora,
    );
    expect(grupos.map((g) => [g.dia, g.mensagens.length])).toEqual([
      ['Ontem', 2],
      ['Hoje', 1],
    ]);
  });
});
