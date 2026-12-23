import { describe, expect, it } from 'vitest';
import type { ChecklistFormData } from '@/schemas/checklistSchema';
import {
  conteudoDe,
  decidirGravacao,
  descreverQuandoSalvou,
  montarFormulario,
  nomeDaVisita,
  planejarGravacao,
  podeApagarAoConcluir,
  rotuloSalvo,
  temConteudo,
  venceu,
  VALIDADE_MS,
  type QuemGrava,
  type RegistroRascunho,
} from './regras';

const FUSO = 'America/Sao_Paulo';
const sp = (iso: string) => new Date(`${iso}-03:00`).getTime();

const vazio: ChecklistFormData = {
  nomeCliente: '',
  telefone: '',
  endereco: '',
  tituloAmbiente: '',
  dataAtendimento: '',
  horarioVisita: '',
  moveis: [],
  eletrodomesticos: [],
  especificacoesAmbiente: { rodape: '', tubulacoesParede: false, temElevador: false },
  pontosCriticos: '',
  fotosAmbiente: [],
  observacoes: '',
  assinatura: '',
};

const movelEmBranco: ChecklistFormData['moveis'][number] = {
  nome: '',
  largura: '',
  altura: '',
  profundidade: '',
  corMdfInterna: '',
  corMdfExterna: '',
  temPuxador: false,
  temCorredicas: false,
  temBascula: false,
  tipoBascula: '',
  temPortaVidro: false,
  temFitaLed: false,
};

const { fotosAmbiente: _f, assinatura: _a, ...camposVazios } = vazio;
const registro: RegistroRascunho = {
  usuarioId: 'ana',
  id: 'visita-1',
  dono: 'aba-1',
  salvoEm: sp('2026-10-12T14:32'),
  etapa: 2,
  campos: { ...camposVazios, nomeCliente: 'Cliente Simulado' },
  fotos: [],
  assinatura: '',
};

const ids = () => {
  let n = 0;
  return () => `img-${++n}`;
};

describe('temConteudo', () => {
  it('formulário recém-aberto não é guardado', () => {
    expect(temConteudo(vazio)).toBe(false);
    expect(temConteudo({ ...vazio, nomeCliente: '   ' })).toBe(false);
  });

  it('a máscara vazia do telefone não conta, um dígito conta', () => {
    expect(temConteudo({ ...vazio, telefone: '(__) _____-____' })).toBe(false);
    expect(temConteudo({ ...vazio, telefone: '(3_) _____-____' })).toBe(true);
  });

  it('móvel adicionado em branco não conta; preenchido ou com opção marcada, conta', () => {
    expect(temConteudo({ ...vazio, moveis: [movelEmBranco] })).toBe(false);
    expect(temConteudo({ ...vazio, moveis: [{ ...movelEmBranco, largura: '600' }] })).toBe(true);
    expect(temConteudo({ ...vazio, moveis: [{ ...movelEmBranco, temFitaLed: true }] })).toBe(true);
  });

  it('foto, assinatura, eletrodoméstico ou especificação já bastam', () => {
    expect(temConteudo({ ...vazio, fotosAmbiente: ['data:a'] })).toBe(true);
    expect(temConteudo({ ...vazio, assinatura: 'data:b' })).toBe(true);
    expect(temConteudo({ ...vazio, eletrodomesticos: [{ nome: 'TV', modelo: '' }] })).toBe(true);
    expect(temConteudo({ ...vazio, especificacoesAmbiente: { temElevador: true } })).toBe(true);
  });
});

describe('planejarGravacao e montarFormulario', () => {
  const dados: ChecklistFormData = {
    ...vazio,
    nomeCliente: 'Cliente Simulado',
    moveis: [{ ...movelEmBranco, nome: 'Armário' }],
    fotosAmbiente: ['data:foto-a', 'data:foto-b'],
    assinatura: 'data:assinatura',
  };

  it('separa as imagens dos campos e volta tudo igual, na mesma ordem', () => {
    const plano = planejarGravacao({ dados, etapa: 3 }, new Map(), ids());
    expect(JSON.stringify(plano.campos)).not.toContain('data:');
    expect(plano.novas).toEqual([
      ['img-1', 'data:foto-a'],
      ['img-2', 'data:foto-b'],
      ['img-3', 'data:assinatura'],
    ]);

    const guardado: RegistroRascunho = {
      ...registro,
      etapa: 3,
      campos: plano.campos,
      fotos: plano.fotos,
      assinatura: plano.assinatura,
    };
    expect(montarFormulario(guardado, new Map(plano.novas), vazio)).toEqual({ dados, etapa: 3 });
  });

  it('digitar um campo não regrava as fotos', () => {
    const antes = planejarGravacao({ dados, etapa: 2 }, new Map(), ids());
    const depois = planejarGravacao(
      { dados: { ...dados, observacoes: 'mais um detalhe' }, etapa: 2 },
      antes.guardadas,
      ids(),
    );
    expect(depois.novas).toEqual([]);
    expect(depois.removidas).toEqual([]);
    expect(depois.fotos).toEqual(antes.fotos);
    expect(depois.conteudo).not.toBe(antes.conteudo);
  });

  it('foto removida e assinatura trocada saem do aparelho', () => {
    const antes = planejarGravacao({ dados, etapa: 2 }, new Map(), ids());
    const depois = planejarGravacao(
      { dados: { ...dados, fotosAmbiente: ['data:foto-b'], assinatura: 'data:nova' }, etapa: 2 },
      antes.guardadas,
      () => 'img-9',
    );
    expect(depois.fotos).toEqual(['img-2']);
    expect(depois.removidas.sort()).toEqual(['img-1', 'img-3']);
    expect(depois.novas).toEqual([['img-9', 'data:nova']]);
  });

  it('o plano é uma cópia: mudar a tela depois não muda o que vai ser gravado', () => {
    const tela = { ...dados, moveis: [{ ...movelEmBranco, nome: 'Armário' }] };
    const plano = planejarGravacao({ dados: tela, etapa: 2 }, new Map(), ids());
    tela.moveis[0].nome = 'Outro';
    expect(plano.campos.moveis[0].nome).toBe('Armário');
  });

  it('conteúdo igual tem a mesma identidade; a etapa também conta', () => {
    const c = conteudoDe(1, registro.campos, [], '');
    expect(conteudoDe(1, { ...registro.campos }, [], '')).toBe(c);
    expect(conteudoDe(2, registro.campos, [], '')).not.toBe(c);
  });

  it('completa campos que não existiam quando o rascunho foi salvo e corrige a etapa', () => {
    const antigo = {
      ...registro,
      etapa: 9,
      campos: { nomeCliente: 'Cliente Simulado', especificacoesAmbiente: { temElevador: true } },
    } as unknown as RegistroRascunho;
    const { dados: volta, etapa } = montarFormulario(antigo, new Map(), vazio);
    expect(etapa).toBe(3);
    expect(volta.moveis).toEqual([]);
    expect(volta.especificacoesAmbiente).toEqual({
      ...vazio.especificacoesAmbiente,
      temElevador: true,
    });
  });
});

describe('validade', () => {
  it('vale por 7 dias desde a última gravação', () => {
    expect(venceu(registro.salvoEm, registro.salvoEm + VALIDADE_MS - 1)).toBe(false);
    expect(venceu(registro.salvoEm, registro.salvoEm + VALIDADE_MS)).toBe(true);
  });
});

describe('decidirGravacao', () => {
  const agora = registro.salvoEm + 60_000;
  const eu: QuemGrava = { id: 'visita-1', dono: 'aba-1', abertoEm: 1_000, jaGravou: true };

  it('grava no próprio rascunho e quando ainda não há nenhum', () => {
    expect(decidirGravacao(registro, undefined, eu, agora)).toBe('gravar');
    expect(decidirGravacao(undefined, undefined, { ...eu, jaGravou: false }, agora)).toBe('gravar');
  });

  it('não mexe no rascunho de outra aba, a não ser que esteja vencido', () => {
    const outra = { ...eu, dono: 'aba-2', jaGravou: false };
    expect(decidirGravacao(registro, undefined, outra, agora)).toBe('outra-aba');
    expect(decidirGravacao(registro, undefined, outra, registro.salvoEm + VALIDADE_MS)).toBe('gravar');
  });

  it('não recria um rascunho que já foi salvo ou apagado', () => {
    expect(decidirGravacao(undefined, undefined, eu, agora)).toBe('outra-aba');
  });

  it('não grava depois da saída da conta, mas grava em formulário aberto depois dela', () => {
    expect(decidirGravacao(undefined, 2_000, { ...eu, jaGravou: false }, agora)).toBe('saiu');
    expect(
      decidirGravacao(undefined, 2_000, { ...eu, jaGravou: false, abertoEm: 3_000 }, agora),
    ).toBe('gravar');
  });
});

describe('podeApagarAoConcluir', () => {
  const eu = { id: 'visita-1', dono: 'aba-1', salvoEm: registro.salvoEm };

  it('apaga o próprio rascunho, e também se outra aba só o abriu', () => {
    expect(podeApagarAoConcluir(registro, eu)).toBe(true);
    expect(podeApagarAoConcluir({ ...registro, dono: 'aba-2' }, eu)).toBe(true);
  });

  it('mantém o que outra aba escreveu depois, e rascunho de outra visita', () => {
    const maisNovo = { ...registro, dono: 'aba-2', salvoEm: registro.salvoEm + 1 };
    expect(podeApagarAoConcluir(maisNovo, eu)).toBe(false);
    expect(podeApagarAoConcluir({ ...registro, id: 'visita-2' }, eu)).toBe(false);
    expect(podeApagarAoConcluir(undefined, eu)).toBe(false);
  });
});

describe('textos', () => {
  it('diz quando foi salvo no fuso informado', () => {
    const salvo = sp('2026-10-12T14:32');
    expect(descreverQuandoSalvou(salvo, sp('2026-10-12T23:59'), FUSO)).toBe('hoje às 14:32');
    expect(descreverQuandoSalvou(salvo, sp('2026-10-13T00:01'), FUSO)).toBe('ontem às 14:32');
    expect(descreverQuandoSalvou(salvo, sp('2026-10-15T08:00'), FUSO)).toBe('em 12/10 às 14:32');
    expect(descreverQuandoSalvou(sp('2026-10-12T00:05'), salvo, FUSO)).toBe('hoje às 00:05');
  });

  it('monta a linha do rodapé', () => {
    const salvo = sp('2026-10-12T14:32');
    expect(rotuloSalvo(salvo, sp('2026-10-12T14:33'), FUSO)).toBe(
      'Rascunho salvo neste aparelho às 14:32',
    );
    expect(rotuloSalvo(salvo, sp('2026-10-13T09:00'), FUSO)).toBe(
      'Rascunho salvo neste aparelho ontem às 14:32',
    );
  });

  it('visita sem nome de cliente continua identificável', () => {
    expect(nomeDaVisita({ nomeCliente: ' Cliente Simulado ' })).toBe('Cliente Simulado');
    expect(nomeDaVisita({ nomeCliente: '  ' })).toBe('Cliente sem nome');
  });
});
