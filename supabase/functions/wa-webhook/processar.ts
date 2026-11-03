// Decide o que fazer com cada acontecimento do webhook. O banco entra por
// parâmetro (interface Banco) para dar para testar sem Supabase.
//
// 1. Tudo vai para whatsapp_webhook_log (teste de coexistência), como antes.
// 2. Mensagem do cliente (messages) e resposta da equipe pelo app
//    (smb_message_echoes) de um número cadastrado e ativo em whatsapp_contas
//    vão para o espelho (wa_registrar_mensagem).
// 3. Status, histórico, contatos e erros: só o registro do item 1.
// Qualquer falha de gravação sobe como erro: a função responde 500 e a Meta
// reenvia. As duas gravações são idempotentes, então o reenvio não duplica.
import { type Acontecimento, type LinhaLog, lerWebhook, linhaDeLog } from './ler.ts'

/** Argumentos de public.wa_registrar_mensagem */
export interface MensagemEspelho {
  p_phone_number_id: string
  p_wa_message_id: string
  p_direcao: 'entrada' | 'saida'
  p_autor: 'cliente' | 'equipe_app'
  p_contato: string
  p_tipo: string
  p_texto: string | null
  p_midia_id: string | null
  p_enviada_em: string | null
  p_nome_contato: string | null
  // deno-lint-ignore no-explicit-any
  p_raw: any
}

export interface Banco {
  gravarLog(linhas: LinhaLog[]): Promise<void>
  /** phone_number_ids (entre os pedidos) cadastrados e ativos */
  contasAtivas(ids: string[]): Promise<Set<string>>
  /** Devolve o status da função do banco (gravada, repetida, conta_desconhecida) */
  registrarMensagem(m: MensagemEspelho): Promise<string>
}

export interface Resultado {
  registradas: number
  espelho: Record<string, number>
}

/** Acontecimento que entra no espelho, ou null */
export function paraEspelho(a: Acontecimento): MensagemEspelho | null {
  let direcao: MensagemEspelho['p_direcao']
  let autor: MensagemEspelho['p_autor']
  let contato: string | null
  if (a.campo === 'messages' && a.autor === 'cliente') {
    direcao = 'entrada'
    autor = 'cliente'
    contato = a.de
  } else if (a.campo === 'smb_message_echoes' && a.autor === 'equipe_app') {
    direcao = 'saida'
    autor = 'equipe_app'
    contato = a.para
  } else {
    return null
  }
  if (!a.wa_message_id || !a.phone_number_id || !contato) return null
  return {
    p_phone_number_id: a.phone_number_id,
    p_wa_message_id: a.wa_message_id,
    p_direcao: direcao,
    p_autor: autor,
    p_contato: contato,
    p_tipo: a.tipo,
    p_texto: a.texto,
    p_midia_id: a.midia_id,
    p_enviada_em: a.enviada_em,
    p_nome_contato: a.nome_contato,
    p_raw: a.bruto,
  }
}

/** Erro do PostgREST/Postgres de tabela que não existe (migração ainda não rodou ou log já apagado) */
export function semTabela(erro: { code?: string } | null | undefined): boolean {
  return erro?.code === '42P01' || erro?.code === 'PGRST205'
}

// deno-lint-ignore no-explicit-any
export async function processarWebhook(payload: any, banco: Banco): Promise<Resultado> {
  const acontecimentos = lerWebhook(payload)

  const linhas = acontecimentos.map((a) => linhaDeLog(a, payload))
  // Webhook que não gerou nenhuma linha também fica registrado, para o teste
  if (linhas.length === 0) {
    linhas.push({
      campo: 'vazio',
      tipo: 'outro',
      autor: 'desconhecido',
      wa_message_id: null,
      de: null,
      para: null,
      texto: null,
      enviada_em: null,
      phone_number_id: null,
      payload,
    })
  }
  await banco.gravarLog(linhas)

  const resultado: Resultado = { registradas: linhas.length, espelho: {} }
  const candidatas = acontecimentos.map(paraEspelho).filter((m): m is MensagemEspelho => m !== null)
  if (candidatas.length === 0) return resultado

  const ativas = await banco.contasAtivas([...new Set(candidatas.map((m) => m.p_phone_number_id))])
  // Em ordem: numa rajada, a primeira mensagem cria o card e as outras caem nele
  for (const m of candidatas) {
    const status = ativas.has(m.p_phone_number_id) ? await banco.registrarMensagem(m) : 'nao_cadastrado'
    resultado.espelho[status] = (resultado.espelho[status] ?? 0) + 1
  }
  return resultado
}
