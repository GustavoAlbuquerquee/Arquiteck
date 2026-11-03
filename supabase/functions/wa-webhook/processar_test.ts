// deno test supabase/functions/wa-webhook/
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.168.0/testing/asserts.ts"
import { type Banco, type MensagemEspelho, paraEspelho, processarWebhook, semTabela } from './processar.ts'
import { lerWebhook, type LinhaLog } from './ler.ts'

const envelope = (field: string, value: unknown, pnid = 'PNID') => ({
  object: 'whatsapp_business_account',
  entry: [{
    id: 'WABA',
    changes: [{
      field,
      value: {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: '553199990000', phone_number_id: pnid },
        ...value as object,
      },
    }],
  }],
})

const mensagemCliente = (id = 'wamid.1', pnid = 'PNID') =>
  envelope('messages', {
    contacts: [{ profile: { name: 'Carlos' }, wa_id: '5531988887777' }],
    messages: [{ from: '5531988887777', id, timestamp: '1760000000', type: 'text', text: { body: 'oi' } }],
  }, pnid)

const echo = (id = 'wamid.e1') =>
  envelope('smb_message_echoes', {
    message_echoes: [{ from: '553199990000', to: '5531988887777', id, timestamp: '1760000100', type: 'text', text: { body: 'Olá!' } }],
  })

/** Banco falso que guarda o que recebeu */
function bancoFalso(opcoes: { contas?: string[]; falhaLog?: boolean; falhaEspelho?: boolean; falhaContas?: boolean } = {}) {
  const log: LinhaLog[] = []
  const espelho: MensagemEspelho[] = []
  const consultas: string[][] = []
  const banco: Banco = {
    gravarLog(linhas) {
      if (opcoes.falhaLog) return Promise.reject(new Error('log fora do ar'))
      log.push(...linhas)
      return Promise.resolve()
    },
    contasAtivas(ids) {
      consultas.push(ids)
      if (opcoes.falhaContas) return Promise.reject(new Error('contas fora do ar'))
      return Promise.resolve(new Set(ids.filter((i) => (opcoes.contas ?? ['PNID']).includes(i))))
    },
    registrarMensagem(m) {
      if (opcoes.falhaEspelho) return Promise.reject(new Error('rpc fora do ar'))
      const repetida = espelho.some((e) => e.p_wa_message_id === m.p_wa_message_id)
      espelho.push(m)
      return Promise.resolve(repetida ? 'repetida' : 'gravada')
    },
  }
  return { banco, log, espelho, consultas }
}

Deno.test('mensagem do cliente de número cadastrado: vai para o log e para o espelho', async () => {
  const f = bancoFalso()
  const r = await processarWebhook(mensagemCliente(), f.banco)
  assertEquals(f.log.length, 1)
  assertEquals(f.log[0].campo, 'messages')
  assertEquals(f.espelho.length, 1)
  const m = f.espelho[0]
  assertEquals(m.p_direcao, 'entrada')
  assertEquals(m.p_autor, 'cliente')
  assertEquals(m.p_contato, '5531988887777')
  assertEquals(m.p_phone_number_id, 'PNID')
  assertEquals(m.p_nome_contato, 'Carlos')
  assertEquals(m.p_texto, 'oi')
  assertEquals(m.p_raw?.id, 'wamid.1')
  assertEquals(r.espelho, { gravada: 1 })
})

Deno.test('echo da equipe: saída, contato é o destinatário', async () => {
  const f = bancoFalso()
  await processarWebhook(echo(), f.banco)
  assertEquals(f.espelho.length, 1)
  assertEquals(f.espelho[0].p_direcao, 'saida')
  assertEquals(f.espelho[0].p_autor, 'equipe_app')
  assertEquals(f.espelho[0].p_contato, '5531988887777')
})

Deno.test('número não cadastrado: só o log (teste de coexistência continua)', async () => {
  const f = bancoFalso({ contas: [] })
  const r = await processarWebhook(mensagemCliente('wamid.1', 'OUTRO'), f.banco)
  assertEquals(f.log.length, 1)
  assertEquals(f.espelho.length, 0)
  assertEquals(f.consultas, [['OUTRO']])
  assertEquals(r.espelho, { nao_cadastrado: 1 })
})

Deno.test('status, histórico e contatos: só o log, sem consultar contas', async () => {
  const f = bancoFalso()
  await processarWebhook(envelope('messages', {
    statuses: [{ id: 'wamid.9', status: 'read', timestamp: '1760000400', recipient_id: '5531988887777' }],
  }), f.banco)
  await processarWebhook(envelope('history', { history: [{ metadata: { phase: 0 }, threads: [] }] }), f.banco)
  await processarWebhook(envelope('smb_app_state_sync', {
    state_sync: [{ type: 'contact', contact: { full_name: 'Ana', phone_number: '5531966665555' }, action: 'add' }],
  }), f.banco)
  assertEquals(f.log.map((l) => l.tipo), ['status:read', 'historico', 'contato:add'])
  assertEquals(f.espelho.length, 0)
  assertEquals(f.consultas.length, 0)
})

Deno.test('rajada: várias mensagens no mesmo webhook vão em ordem, com uma consulta de contas', async () => {
  const f = bancoFalso()
  await processarWebhook(envelope('messages', {
    messages: [
      { from: '5531988887777', id: 'wamid.a', timestamp: '1760000000', type: 'text', text: { body: '1' } },
      { from: '5531988887777', id: 'wamid.b', timestamp: '1760000001', type: 'audio', audio: { id: 'M' } },
    ],
  }), f.banco)
  assertEquals(f.espelho.map((m) => m.p_wa_message_id), ['wamid.a', 'wamid.b'])
  assertEquals(f.espelho[1].p_midia_id, 'M')
  assertEquals(f.consultas, [['PNID']])
})

Deno.test('mesmo payload reenviado: o banco responde repetida', async () => {
  const f = bancoFalso()
  await processarWebhook(mensagemCliente(), f.banco)
  const r = await processarWebhook(mensagemCliente(), f.banco)
  assertEquals(r.espelho, { repetida: 1 })
})

Deno.test('falha ao gravar o log: erro (a função responde 500) e nada vai para o espelho', async () => {
  const f = bancoFalso({ falhaLog: true })
  await assertRejects(() => processarWebhook(mensagemCliente(), f.banco))
  assertEquals(f.espelho.length, 0)
})

Deno.test('falha no espelho ou nas contas: erro (a função responde 500)', async () => {
  await assertRejects(() => processarWebhook(mensagemCliente(), bancoFalso({ falhaEspelho: true }).banco))
  await assertRejects(() => processarWebhook(mensagemCliente(), bancoFalso({ falhaContas: true }).banco))
})

Deno.test('payload sem acontecimentos vira uma linha vazio no log', async () => {
  const f = bancoFalso()
  await processarWebhook({ object: 'whatsapp_business_account', entry: [] }, f.banco)
  assertEquals(f.log.map((l) => l.campo), ['vazio'])
})

Deno.test('paraEspelho ignora o que não é mensagem ou não tem id/número', () => {
  const [semId] = lerWebhook(envelope('messages', { messages: [{ from: '5531988887777', type: 'text', text: { body: 'x' } }] }))
  assertEquals(paraEspelho(semId), null)
  const [semPnid] = lerWebhook({ entry: [{ changes: [{ field: 'messages', value: { messages: [{ from: '1', id: 'w', type: 'text' }] } }] }] })
  assertEquals(paraEspelho(semPnid), null)
  const [status] = lerWebhook(envelope('messages', { statuses: [{ id: 'w', status: 'sent' }] }))
  assertEquals(paraEspelho(status), null)
})

Deno.test('semTabela reconhece tabela ausente (Postgres e PostgREST)', () => {
  assert(semTabela({ code: '42P01' }))
  assert(semTabela({ code: 'PGRST205' }))
  assert(!semTabela({ code: '23505' }))
  assert(!semTabela(null))
})
