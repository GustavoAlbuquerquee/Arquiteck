import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChecklistFormData } from '@/schemas/checklistSchema';
import { criarGravador, ESPERA_MAXIMA_MS, ESPERA_MS, type OpcoesGravador } from './gravador';
import type { Decisao, SituacaoRascunho } from './regras';

const vazio = {
  nomeCliente: '',
  telefone: '',
  moveis: [],
  eletrodomesticos: [],
  fotosAmbiente: [],
  assinatura: '',
} as unknown as ChecklistFormData;

function montar(extra: Partial<OpcoesGravador> = {}) {
  const tela = { dados: { ...vazio }, etapa: 1 };
  const situacoes: (SituacaoRascunho | null)[] = [];
  let n = 0;
  const gravar = vi.fn<OpcoesGravador['gravar']>(async () => 'gravar');
  const concluir = vi.fn<OpcoesGravador['concluir']>(async () => {});
  const gravador = criarGravador({
    dono: 'aba-1',
    novoId: () => `id-${++n}`,
    ler: () => ({ dados: { ...tela.dados }, etapa: tela.etapa }),
    gravar,
    concluir,
    aoMudar: (s) => situacoes.push(s),
    ...extra,
  });
  const digitar = (campos: Partial<ChecklistFormData>) => {
    Object.assign(tela.dados, campos);
    gravador.mudou();
  };
  return { gravador, gravar, concluir, situacoes, digitar, tela };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('criarGravador', () => {
  it('grava uma vez depois da pausa na digitação', async () => {
    const { gravar, digitar, situacoes } = montar();
    digitar({ nomeCliente: 'A' });
    await vi.advanceTimersByTimeAsync(ESPERA_MS - 1);
    digitar({ nomeCliente: 'An' });
    await vi.advanceTimersByTimeAsync(ESPERA_MS - 1);
    expect(gravar).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(gravar).toHaveBeenCalledTimes(1);
    expect(gravar.mock.calls[0][2].campos.nomeCliente).toBe('An');
    expect(situacoes).toEqual([{ tipo: 'salvo', salvoEm: Date.now() }]);
  });

  it('digitando sem parar, grava dentro do limite', async () => {
    const { gravar, digitar } = montar();
    for (let t = 0; t <= ESPERA_MAXIMA_MS; t += 500) {
      digitar({ nomeCliente: `texto ${t}` });
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(gravar).toHaveBeenCalled();
  });

  it('não grava formulário vazio nem conteúdo que não mudou', async () => {
    const { gravador, gravar, concluir, digitar } = montar();
    digitar({ nomeCliente: ' ' });
    await vi.runAllTimersAsync();
    expect(gravar).not.toHaveBeenCalled();
    expect(concluir).not.toHaveBeenCalled();

    digitar({ nomeCliente: 'Ana' });
    await vi.runAllTimersAsync();
    gravador.mudou();
    await vi.runAllTimersAsync();
    expect(gravar).toHaveBeenCalledTimes(1);
  });

  it('apagar tudo o que foi escrito apaga o rascunho', async () => {
    const { concluir, digitar, situacoes } = montar();
    digitar({ nomeCliente: 'Ana' });
    await vi.runAllTimersAsync();
    digitar({ nomeCliente: '' });
    await vi.runAllTimersAsync();
    expect(concluir).toHaveBeenCalledTimes(1);
    expect(situacoes.slice(-1)[0]).toBeNull();
  });

  it('fechar a tela grava na hora o que estava pendente e nada depois', async () => {
    const { gravador, gravar, digitar } = montar();
    digitar({ nomeCliente: 'Ana' });
    await gravador.desligar();
    expect(gravar).toHaveBeenCalledTimes(1);
    digitar({ nomeCliente: 'Ana Maria' });
    await vi.runAllTimersAsync();
    expect(gravar).toHaveBeenCalledTimes(1);
  });

  it('página fechando grava sem ler, a não ser que outra aba possa ter assumido', async () => {
    const { gravador, gravar, digitar } = montar();
    digitar({ nomeCliente: 'Ana' });
    await gravador.gravarJa(true);
    digitar({ nomeCliente: 'Ana M' });
    await gravador.gravarJa(true);
    gravador.voltou();
    digitar({ nomeCliente: 'Ana Ma' });
    await gravador.gravarJa(true);
    digitar({ nomeCliente: 'Ana Mar' });
    await gravador.gravarJa();
    expect(gravar.mock.calls.map((c) => c[4])).toEqual([true, true, false, false]);
  });

  it('ao concluir, a gravação que estava na espera não acontece', async () => {
    const { gravador, gravar, concluir, digitar } = montar();
    digitar({ nomeCliente: 'Ana' });
    await gravador.concluir();
    digitar({ nomeCliente: 'Ana Maria' });
    await vi.runAllTimersAsync();
    expect(gravar).not.toHaveBeenCalled();
    expect(concluir).toHaveBeenCalledTimes(1);
  });

  it('ao concluir, espera a gravação em andamento antes de apagar', async () => {
    const ordem: string[] = [];
    let liberar = (_: Decisao) => {};
    const { gravador, digitar } = montar({
      gravar: () =>
        new Promise<Decisao>((resolve) => {
          ordem.push('gravando');
          liberar = (d) => {
            ordem.push('gravou');
            resolve(d);
          };
        }),
      concluir: async () => void ordem.push('apagou'),
    });
    digitar({ nomeCliente: 'Ana' });
    await vi.advanceTimersByTimeAsync(ESPERA_MS);
    const fim = gravador.concluir();
    await vi.advanceTimersByTimeAsync(10);
    expect(ordem).toEqual(['gravando']);
    liberar('gravar');
    await fim;
    expect(ordem).toEqual(['gravando', 'gravou', 'apagou']);
  });

  it('avisa a falha, tenta de novo ao esconder a tela e reenvia as fotos', async () => {
    const { gravador, gravar, digitar, situacoes } = montar();
    gravar.mockRejectedValueOnce(new Error('sem espaço'));
    digitar({ nomeCliente: 'Ana', fotosAmbiente: ['data:foto'] });
    await vi.runAllTimersAsync();
    expect(situacoes).toEqual([{ tipo: 'falha' }]);

    await gravador.gravarJa();
    expect(gravar).toHaveBeenCalledTimes(2);
    expect(gravar.mock.calls[1][2].novas).toHaveLength(1);
    expect(situacoes.slice(-1)[0]).toMatchObject({ tipo: 'salvo' });
  });

  it('avisa quando o rascunho é de outra aba e volta a guardar se ela terminar', async () => {
    const { gravar, digitar, situacoes } = montar();
    gravar.mockResolvedValueOnce('outra-aba');
    digitar({ nomeCliente: 'Ana' });
    await vi.runAllTimersAsync();
    expect(situacoes).toEqual([{ tipo: 'outra-aba' }]);
    digitar({ nomeCliente: 'Ana Maria' });
    await vi.runAllTimersAsync();
    expect(gravar.mock.calls[1][0].jaGravou).toBe(false);
    expect(situacoes.slice(-1)[0]).toMatchObject({ tipo: 'salvo' });
  });

  it('rascunho retomado mantém a visita e só grava quando algo muda', async () => {
    const { fotosAmbiente: _f, assinatura: _a, ...campos } = vazio;
    const registro = {
      usuarioId: 'ana',
      id: 'visita-1',
      dono: 'aba-1',
      salvoEm: 5,
      etapa: 1,
      campos: { ...campos, nomeCliente: 'Ana' },
      fotos: ['foto-1'],
      assinatura: '',
    };
    const { gravador, gravar, digitar, tela } = montar({
      retomado: { registro, imagens: new Map([['foto-1', 'data:foto']]) },
    });
    Object.assign(tela.dados, { nomeCliente: 'Ana', fotosAmbiente: ['data:foto'] });
    gravador.mudou();
    await vi.runAllTimersAsync();
    expect(gravar).not.toHaveBeenCalled();

    digitar({ nomeCliente: 'Ana Maria' });
    await vi.runAllTimersAsync();
    const [quem, , plano] = gravar.mock.calls[0];
    expect(quem).toMatchObject({ id: 'visita-1', jaGravou: true });
    expect(plano.novas).toEqual([]);
    expect(plano.fotos).toEqual(['foto-1']);
  });
});
