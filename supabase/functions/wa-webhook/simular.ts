// Simulador do webhook do WhatsApp: manda para a função wa-webhook o que a
// 360dialog/Meta mandaria numa conversa curta. NÃO é publicado com a função
// (o deploy só leva index.ts e o que ele importa).
//
//   deno run --allow-net --allow-env supabase/functions/wa-webhook/simular.ts \
//     --url http://localhost:54321/functions/v1/wa-webhook --token <WA_WEBHOOK_TOKEN> --pnid <phone_number_id>
//
// Opções:
//   --url      endereço da função (obrigatório)
//   --token    senha do webhook (ou a variável WA_WEBHOOK_TOKEN)
//   --hmac     em vez da senha, assina com o META_APP_SECRET (X-Hub-Signature-256)
//   --pnid     phone_number_id cadastrado em whatsapp_contas (padrão: SIMULADOR)
//   --cliente  número do cliente simulado, com DDI (padrão: um 55 31 9xxxx-xxxx aleatório)
//   --loja     número da loja (só aparece no payload; padrão 553199990000)
//   --remoto   obrigatório para mandar a um endereço que não é localhost
//
// Sequência:
//   1. cliente novo manda "oi"                -> card em Novo contato (se o pnid estiver cadastrado)
//   2. a equipe responde pelo app (echo)      -> "Nosso último contato" anda, relógio para
//   3. o cliente manda um áudio               -> [Áudio] na conversa e na linha do tempo
//   4. o payload 1 de novo, byte a byte       -> não duplica nada
import { assinaturaMeta } from './ler.ts'

function argumentos(lista: string[]) {
  const saida: Record<string, string | true> = {}
  for (let i = 0; i < lista.length; i++) {
    const a = lista[i]
    if (!a.startsWith('--')) continue
    const prox = lista[i + 1]
    if (prox !== undefined && !prox.startsWith('--')) {
      saida[a.slice(2)] = prox
      i++
    } else {
      saida[a.slice(2)] = true
    }
  }
  return saida
}

const args = argumentos(Deno.args)
const texto = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : undefined)

const url = texto('url')
if (!url) {
  console.error('Informe --url (ex.: http://localhost:54321/functions/v1/wa-webhook)')
  Deno.exit(2)
}
const host = new URL(url).hostname
if (!['localhost', '127.0.0.1', '[::1]'].includes(host) && args.remoto !== true) {
  console.error(`${host} não é local. Para mandar mesmo assim (ex.: preview), acrescente --remoto.`)
  Deno.exit(2)
}

const segredoHmac = texto('hmac')
const token = texto('token') ?? Deno.env.get('WA_WEBHOOK_TOKEN')
if (!segredoHmac && !token) {
  console.error('Informe --token (ou WA_WEBHOOK_TOKEN), ou --hmac com o META_APP_SECRET')
  Deno.exit(2)
}

const pnid = texto('pnid') ?? 'SIMULADOR'
const loja = texto('loja') ?? '553199990000'
const cliente = texto('cliente') ??
  `55319${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
const rodada = Date.now().toString(36)
const t0 = Math.floor(Date.now() / 1000)

const envelope = (field: string, value: Record<string, unknown>) => ({
  object: 'whatsapp_business_account',
  entry: [{
    id: 'WABA-SIMULADOR',
    changes: [{
      field,
      value: {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: loja, phone_number_id: pnid },
        ...value,
      },
    }],
  }],
})

const oi = JSON.stringify(envelope('messages', {
  contacts: [{ profile: { name: 'Cliente Simulado' }, wa_id: cliente }],
  messages: [{ from: cliente, id: `wamid.SIM.${rodada}.1`, timestamp: String(t0), type: 'text', text: { body: 'oi' } }],
}))

const resposta = JSON.stringify(envelope('smb_message_echoes', {
  message_echoes: [{
    from: loja,
    to: cliente,
    id: `wamid.SIM.${rodada}.2`,
    timestamp: String(t0 + 60),
    type: 'text',
    text: { body: 'Oi! Aqui é da loja. Me conta o que você precisa?' },
  }],
}))

const audio = JSON.stringify(envelope('messages', {
  contacts: [{ profile: { name: 'Cliente Simulado' }, wa_id: cliente }],
  messages: [{
    from: cliente,
    id: `wamid.SIM.${rodada}.3`,
    timestamp: String(t0 + 120),
    type: 'audio',
    audio: { id: `MEDIA.SIM.${rodada}`, mime_type: 'audio/ogg; codecs=opus', voice: true },
  }],
}))

const passos: [string, string][] = [
  ['1. cliente novo manda "oi"', oi],
  ['2. equipe responde pelo app (echo)', resposta],
  ['3. cliente manda um áudio', audio],
  ['4. reenvio do passo 1 (não pode duplicar)', oi],
]

console.log(`Simulando conversa com ${cliente} no número ${pnid} -> ${url}`)
let falhas = 0
for (const [rotulo, corpo] of passos) {
  const cabecalhos: Record<string, string> = { 'Content-Type': 'application/json' }
  if (segredoHmac) cabecalhos['X-Hub-Signature-256'] = await assinaturaMeta(corpo, segredoHmac)
  else cabecalhos['Authorization'] = `Bearer ${token}`
  try {
    const r = await fetch(url, { method: 'POST', headers: cabecalhos, body: corpo })
    const txt = await r.text()
    console.log(`${r.ok ? 'ok  ' : 'ERRO'} ${rotulo}: ${r.status} ${txt}`)
    if (!r.ok) falhas++
  } catch (err) {
    console.log(`ERRO ${rotulo}: ${err instanceof Error ? err.message : err}`)
    falhas++
  }
  await new Promise((ok) => setTimeout(ok, 400))
}

console.log(`
Conferir no SQL Editor:
  select direcao, autor, tipo, texto, enviada_em from whatsapp_mensagens
   where contato_e164 = public.normalizar_e164('${cliente}', true) order by enviada_em;
  -- esperado: 3 linhas (oi, resposta, áudio); o reenvio não aparece
Apagar o cliente simulado depois (apaga card, eventos e mensagens):
  delete from clients where telefone_e164 = public.normalizar_e164('${cliente}', true);`)
Deno.exit(falhas ? 1 : 0)
