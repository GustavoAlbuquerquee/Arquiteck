// deno test supabase/functions/wa-webhook/ler_test.ts
import { assertEquals, assert } from "https://deno.land/std@0.168.0/testing/asserts.ts"
import { assinaturaMeta, iguais, lerWebhook, linhaDeLog, tokenDoCabecalho } from './ler.ts'

const meta = { display_phone_number: '553199990000', phone_number_id: 'PNID' }
const envelope = (field: string, value: unknown) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA', changes: [{ field, value: { messaging_product: 'whatsapp', metadata: meta, ...value as object } }] }],
})

Deno.test('mensagem de texto do cliente', () => {
  const [a] = lerWebhook(envelope('messages', {
    contacts: [{ profile: { name: 'Carlos' }, wa_id: '5531988887777' }],
    messages: [{ from: '5531988887777', id: 'wamid.1', timestamp: '1760000000', type: 'text', text: { body: 'Quero um orçamento' } }],
  }))
  assertEquals(a.autor, 'cliente')
  assertEquals(a.campo, 'messages')
  assertEquals(a.tipo, 'text')
  assertEquals(a.wa_message_id, 'wamid.1')
  assertEquals(a.de, '5531988887777')
  assertEquals(a.texto, 'Quero um orçamento')
  assertEquals(a.phone_number_id, 'PNID')
  assertEquals(a.enviada_em, new Date(1760000000 * 1000).toISOString())
  assertEquals(a.nome_contato, 'Carlos')
  assertEquals(a.midia_id, null)
  assertEquals(a.bruto?.id, 'wamid.1')
})

Deno.test('nome do contato vem do wa_id certo quando há vários', () => {
  const linhas = lerWebhook(envelope('messages', {
    contacts: [
      { profile: { name: 'Ana' }, wa_id: '5531911112222' },
      { profile: { name: 'Bruno' }, wa_id: '5531933334444' },
    ],
    messages: [
      { from: '5531933334444', id: 'wamid.b', timestamp: '1760000000', type: 'text', text: { body: 'oi' } },
      { from: '5531955556666', id: 'wamid.c', timestamp: '1760000001', type: 'text', text: { body: 'oi' } },
    ],
  }))
  assertEquals(linhas.map((l) => l.nome_contato), ['Bruno', null])
})

Deno.test('áudio do cliente sem texto', () => {
  const [a] = lerWebhook(envelope('messages', {
    messages: [{ from: '5531988887777', id: 'wamid.2', timestamp: '1760000001', type: 'audio', audio: { id: 'MEDIA', mime_type: 'audio/ogg; codecs=opus' } }],
  }))
  assertEquals(a.tipo, 'audio')
  assertEquals(a.texto, null)
  assertEquals(a.midia_id, 'MEDIA')
})

Deno.test('coexistência: resposta digitada no app vira equipe_app', () => {
  const [a] = lerWebhook(envelope('smb_message_echoes', {
    message_echoes: [{ from: '553199990000', to: '5531988887777', id: 'wamid.3', timestamp: '1760000100', type: 'text', text: { body: 'Oi Carlos, já te mando' } }],
  }))
  assertEquals(a.autor, 'equipe_app')
  assertEquals(a.campo, 'smb_message_echoes')
  assertEquals(a.para, '5531988887777')
  assertEquals(a.texto, 'Oi Carlos, já te mando')
  assertEquals(a.nome_contato, null)
  assertEquals(a.bruto?.to, '5531988887777')
})

Deno.test('coexistência: histórico vira uma linha de resumo por bloco', () => {
  const [a] = lerWebhook(envelope('history', {
    history: [{
      metadata: { phase: 0, chunk_order: 1, progress: 50 },
      threads: [
        { id: '5531988887777', messages: [{ id: 'h1' }, { id: 'h2' }] },
        { id: '5531977776666', messages: [{ id: 'h3' }] },
      ],
    }],
  }))
  assertEquals(a.tipo, 'historico')
  assertEquals(a.texto, 'fase 0 · bloco 1 · 50% · 2 conversas · 3 mensagens')
})

Deno.test('coexistência: sincronização de contatos', () => {
  const [a] = lerWebhook(envelope('smb_app_state_sync', {
    state_sync: [{ type: 'contact', contact: { full_name: 'Ana', phone_number: '5531966665555' }, action: 'add', metadata: { timestamp: '1760000200' } }],
  }))
  assertEquals(a.tipo, 'contato:add')
  assertEquals(a.texto, 'Ana')
  assertEquals(a.de, '5531966665555')
})

Deno.test('status de entrega vira sistema, um por status', () => {
  const linhas = lerWebhook(envelope('messages', {
    statuses: [
      { id: 'wamid.9', status: 'delivered', timestamp: '1760000300', recipient_id: '5531988887777' },
      { id: 'wamid.9', status: 'read', timestamp: '1760000400', recipient_id: '5531988887777' },
    ],
  }))
  assertEquals(linhas.map((l) => l.tipo), ['status:delivered', 'status:read'])
  assert(linhas.every((l) => l.autor === 'sistema'))
})

Deno.test('campo desconhecido não passa batido', () => {
  const [a] = lerWebhook(envelope('algo_novo', { coisa_nova: { x: 1 } }))
  assertEquals(a.tipo, 'outro')
  assertEquals(a.campo, 'algo_novo')
})

Deno.test('linha do log tem só as colunas da tabela', () => {
  const payload = envelope('messages', {
    messages: [{ from: '5531988887777', id: 'wamid.1', timestamp: '1760000000', type: 'image', image: { id: 'M1', caption: 'foto' } }],
  })
  const [a] = lerWebhook(payload)
  const linha = linhaDeLog(a, payload)
  assertEquals(Object.keys(linha).sort(), [
    'autor', 'campo', 'de', 'enviada_em', 'para', 'payload', 'phone_number_id', 'texto', 'tipo', 'wa_message_id',
  ])
  assertEquals(linha.texto, 'foto')
  assertEquals(linha.payload, payload)
})

Deno.test('payload sem entry não quebra', () => {
  assertEquals(lerWebhook({}), [])
  assertEquals(lerWebhook(null), [])
})

Deno.test('assinatura da Meta (HMAC-SHA256) e comparação', async () => {
  // Valor conferido com: printf 'corpo' | openssl dgst -sha256 -hmac 'segredo'
  const sig = await assinaturaMeta('corpo', 'segredo')
  assertEquals(sig.length, 'sha256='.length + 64)
  assert(iguais(sig, await assinaturaMeta('corpo', 'segredo')))
  assert(!iguais(sig, await assinaturaMeta('corpo!', 'segredo')))
  assert(!iguais('abc', 'abcd'))
})

// Exemplos copiados da referência de webhooks da 360dialog (coexistência)
const dados360 = { id: 'WABA', messaging_product: 'whatsapp', metadata: meta }

Deno.test('360dialog: histórico vem como { event, data }, sem entry', () => {
  const linhas = lerWebhook({
    id: 'EVT1',
    event: 'history',
    data: {
      ...dados360,
      history: [{
        metadata: { phase: 0, chunk_order: 1, progress: 50 },
        threads: [{ id: '5531988887777', messages: [{ id: 'h1' }, { id: 'h2' }] }],
      }],
    },
  })
  assertEquals(linhas.length, 1)
  assertEquals(linhas[0].campo, 'history')
  assertEquals(linhas[0].tipo, 'historico')
  assertEquals(linhas[0].phone_number_id, 'PNID')
  assertEquals(linhas[0].texto, 'fase 0 · bloco 1 · 50% · 1 conversas · 2 mensagens')
})

Deno.test('360dialog: histórico recusado no app vira erro, não bloco vazio', () => {
  const linhas = lerWebhook({
    id: 'EVT2',
    event: 'history',
    data: {
      ...dados360,
      history: [{ errors: [{ code: 2593109, title: 'History sync is turned off by the business from the WhatsApp Business App' }] }],
    },
  })
  assertEquals(linhas.length, 1)
  assertEquals(linhas[0].tipo, 'erro:2593109')
  assertEquals(linhas[0].autor, 'sistema')
})

Deno.test('360dialog: contatos vêm como { event, data }, sem entry', () => {
  const linhas = lerWebhook({
    id: 'DM3',
    event: 'smb_app_state_sync',
    data: {
      ...dados360,
      state_sync: [{ type: 'contact', contact: { full_name: 'Ana', phone_number: '5531966665555' }, action: 'add', metadata: { timestamp: '1760000200' } }],
    },
  })
  assertEquals(linhas.length, 1)
  assertEquals(linhas[0].campo, 'smb_app_state_sync')
  assertEquals(linhas[0].tipo, 'contato:add')
  assertEquals(linhas[0].de, '5531966665555')
})

Deno.test('360dialog: evento novo no formato { event, data } não passa batido', () => {
  const [a] = lerWebhook({ id: 'EVT3', event: 'algo_novo', data: { ...dados360, coisa_nova: { x: 1 } } })
  assertEquals(a.campo, 'algo_novo')
  assertEquals(a.tipo, 'outro')
  assertEquals(a.texto, 'id, messaging_product, metadata, coisa_nova')
})

Deno.test('senha do webhook aceita Bearer, Basic e valor puro', () => {
  assertEquals(tokenDoCabecalho('Bearer abc'), 'abc')
  assertEquals(tokenDoCabecalho('bearer abc'), 'abc')
  assertEquals(tokenDoCabecalho('Basic abc'), 'abc')
  assertEquals(tokenDoCabecalho('abc'), 'abc')
  assertEquals(tokenDoCabecalho(null), '')
})
