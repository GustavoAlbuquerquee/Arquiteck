// deno test --allow-net --node-modules-dir=none supabase/functions/register-user/
// O supabase-js é o de verdade; só a rede é falsa (nada sai da máquina). Assim
// o teste cobre também os códigos de erro que o PostgREST e o Auth devolvem.
import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { criarManipulador } from './manipulador.ts'

type Resposta = { status?: number; body?: unknown }
type Rotas = Record<string, Resposta | (() => Resposta | Promise<Resposta>)>

const USUARIO = '11111111-1111-4111-8111-111111111111' // o supabase-js exige UUID no deleteUser
const LIBERADO = { permitido: true, motivo: null, aguardar_segundos: 0 }
const padrao: Rotas = {
  'POST /rest/v1/rpc/registrar_tentativa_cadastro': { body: LIBERADO },
  'POST /rest/v1/tenants': { status: 201, body: { id: 'tenant-1' } },
  'DELETE /rest/v1/tenants': { status: 204 },
  'POST /auth/v1/admin/users': { body: { id: USUARIO, email: 'dona@marcenaria.com.br' } },
  [`DELETE /auth/v1/admin/users/${USUARIO}`]: { body: {} },
  'POST /rest/v1/profiles': { status: 201 },
}

function montar(rotas: Rotas = {}) {
  const chamadas: { rota: string; body: unknown; busca: string }[] = []
  let clientes = 0
  const fetchFalso = async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(entrada instanceof Request ? entrada.url : entrada)
    const rota = `${init?.method ?? 'GET'} ${url.pathname}`
    chamadas.push({ rota, body: init?.body ? JSON.parse(String(init.body)) : null, busca: url.search })
    const achada = { ...padrao, ...rotas }[rota]
    if (!achada) throw new Error(`rota inesperada: ${rota}`)
    const { status = 200, body } = typeof achada === 'function' ? await achada() : achada
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const manipulador = criarManipulador({
    segredo: 'chave-de-teste',
    criarCliente: () => {
      clientes++
      return createClient('http://supabase.test', 'chave-de-teste', {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: fetchFalso as typeof fetch },
      })
    },
  })
  return { manipulador, chamadas, rotasChamadas: () => chamadas.map((c) => c.rota), clientes: () => clientes }
}

const valido = {
  email: 'dona@marcenaria.com.br',
  password: 'segredo1',
  nome_completo: 'Dona',
  nome_fantasia: 'Marcenaria Boa',
  cnpj: '12.345.678/0001-95',
}
const pedido = (corpo: unknown, cabecalhos: Record<string, string> = { 'cf-connecting-ip': '203.0.113.7' }) =>
  new Request('http://funcao.test/register-user', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...cabecalhos },
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  })

const RPC = 'POST /rest/v1/rpc/registrar_tentativa_cadastro'
const CRIACAO = [RPC, 'POST /rest/v1/tenants', 'POST /auth/v1/admin/users', 'POST /rest/v1/profiles']

Deno.test('liberado: cria empresa, admin e perfil, com a mesma resposta de antes', async () => {
  const t = montar()
  const r = await t.manipulador(pedido({ ...valido, cnpj: '12345678000195', assunto: '' }))
  assertEquals(r.status, 200)
  assertEquals(r.headers.get('access-control-allow-origin'), '*')
  assertEquals(await r.json(), {
    user: { id: USUARIO, email: 'dona@marcenaria.com.br' },
    tenant_id: 'tenant-1',
    message: 'Conta criada com sucesso!',
  })
  assertEquals(t.rotasChamadas(), CRIACAO)
  assertEquals(t.chamadas[1].body, { nome_fantasia: 'Marcenaria Boa', cnpj: '12.345.678/0001-95' })
  assertEquals(t.chamadas[2].body, {
    email: 'dona@marcenaria.com.br',
    password: 'segredo1',
    email_confirm: true,
    user_metadata: { tenant_id: 'tenant-1', nome_completo: 'Dona' },
    app_metadata: { tenant_id: 'tenant-1', role: 'admin' },
  })
  assertEquals(t.chamadas[3].body, { id: USUARIO, tenant_id: 'tenant-1', nome_completo: 'Dona', role: 'admin' })
})

Deno.test('o banco recebe só o HMAC do IP; x-forwarded-for inventado não muda nada', async () => {
  const hashDe = async (cabecalhos: Record<string, string>) => {
    const t = montar()
    assertEquals((await t.manipulador(pedido(valido, cabecalhos))).status, 200)
    return (t.chamadas[0].body as { p_ip_hash: string | null }).p_ip_hash
  }
  const base = await hashDe({ 'cf-connecting-ip': '203.0.113.7' })
  assert(/^[0-9a-f]{64}$/.test(base ?? ''))
  assertEquals(await hashDe({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '9.9.9.9' }), base)
  assertEquals(await hashDe({ 'x-forwarded-for': '9.9.9.9, 203.0.113.7' }), base)
  assert(await hashDe({ 'cf-connecting-ip': '203.0.113.8' }) !== base)
  assertEquals(await hashDe({}), null) // sem IP: só o teto diário
})

Deno.test('limite atingido: 429 com o tempo de espera, sem criar nada', async () => {
  const t = montar({ [RPC]: { body: { permitido: false, motivo: 'ip', aguardar_segundos: 1500 } } })
  const r = await t.manipulador(pedido(valido))
  assertEquals(r.status, 429)
  assertEquals(r.headers.get('retry-after'), '1500')
  assertEquals((await r.json()).error, 'Muitas tentativas. Aguarde cerca de 25 minutos e tente de novo.')
  assertEquals(t.rotasChamadas(), [RPC])
})

Deno.test('conferências baratas recusam sem abrir conexão com o banco', async () => {
  const casos: [string, Request, number, string][] = [
    ['isca', pedido({ ...valido, assunto: 'Compre já' }), 400, 'Não foi possível criar a conta'],
    ['CNPJ inválido', pedido({ ...valido, cnpj: '12.345.678/0001-90' }), 400, 'CNPJ inválido'],
    ['faltando', pedido({ email: 'a@b.com' }), 400, 'Dados obrigatórios'],
    ['corpo grande', pedido({ ...valido, nome_fantasia: 'a'.repeat(9000) }), 413, 'grandes demais'],
    ['não é JSON', pedido('{"email":'), 400, 'Dados inválidos'],
    ['lista', pedido('[]'), 400, 'Dados inválidos'],
    ['nulo', pedido('null'), 400, 'Dados inválidos'],
    ['vazio', pedido(''), 400, 'Dados inválidos'],
    ['GET', new Request('http://funcao.test/register-user'), 405, 'Método'],
  ]
  for (const [nome, req, status, trecho] of casos) {
    const t = montar()
    const r = await t.manipulador(req)
    assertEquals(r.status, status, nome)
    assertEquals(r.headers.get('access-control-allow-origin'), '*', nome)
    const { error } = await r.json()
    assert(error.includes(trecho), `${nome}: ${error}`)
    assertEquals(t.clientes(), 0, nome)
  }
})

Deno.test('OPTIONS responde o CORS', async () => {
  const r = await montar().manipulador(new Request('http://funcao.test/', { method: 'OPTIONS' }))
  assertEquals(r.status, 200)
  assert(r.headers.get('access-control-allow-headers')?.includes('apikey'))
  await r.body?.cancel()
})

Deno.test('SQL ainda não rodou (PGRST202): registra no log e cria como antes', async () => {
  const t = montar({
    [RPC]: {
      status: 404,
      body: {
        code: 'PGRST202',
        message: 'Could not find the function public.registrar_tentativa_cadastro(p_ip_hash) in the schema cache',
        details: null,
        hint: null,
      },
    },
  })
  const r = await t.manipulador(pedido(valido))
  assertEquals(r.status, 200)
  assertEquals((await r.json()).tenant_id, 'tenant-1')
  assertEquals(t.rotasChamadas(), CRIACAO)
})

Deno.test('qualquer outro problema no limite: 503, sem criar nada', async () => {
  const casos: Rotas = {
    'sem permissão': { status: 403, body: { code: '42501', message: 'permission denied for function' } },
    'trava ocupada': { status: 500, body: { code: '55P03', message: 'canceling statement due to lock timeout' } },
    'função quebrada por dentro': { status: 404, body: { code: '42883', message: 'function x() does not exist' } },
    'tabela apagada': { status: 404, body: { code: '42P01', message: 'relation does not exist' } },
    'banco fora': { status: 503, body: { message: 'upstream' } },
    'rede caiu': () => Promise.reject(new TypeError('fetch failed')),
    'resposta estranha': { body: { ok: 1 } },
    'resposta nula': { body: null },
  }
  for (const [nome, resposta] of Object.entries(casos)) {
    const t = montar({ [RPC]: resposta })
    const r = await t.manipulador(pedido(valido))
    assertEquals(r.status, 503, nome)
    assert((await r.json()).error.startsWith('Cadastro indisponível'), nome)
    assert(t.rotasChamadas().every((rota) => rota === RPC), nome)
  }
})

Deno.test('CNPJ repetido: 409, sem criar usuário', async () => {
  const t = montar({ 'POST /rest/v1/tenants': { status: 409, body: { code: '23505', message: 'duplicate key' } } })
  const r = await t.manipulador(pedido(valido))
  assertEquals(r.status, 409)
  assertEquals((await r.json()).error, 'Este CNPJ já está cadastrado')
  assertEquals(t.rotasChamadas(), CRIACAO.slice(0, 2))
})

Deno.test('e-mail repetido: 409 e a empresa recém-criada é apagada', async () => {
  const t = montar({
    'POST /auth/v1/admin/users': {
      status: 422,
      body: { code: 422, error_code: 'email_exists', msg: 'A user with this email address has already been registered' },
    },
  })
  const r = await t.manipulador(pedido(valido))
  assertEquals(r.status, 409)
  assertEquals((await r.json()).error, 'Este e-mail já está cadastrado')
  assertEquals(t.rotasChamadas(), [...CRIACAO.slice(0, 3), 'DELETE /rest/v1/tenants'])
  assertEquals(t.chamadas[3].busca, '?id=eq.tenant-1')
})

Deno.test('falha ao criar o usuário ou o perfil desfaz o que foi criado', async () => {
  const semUsuario = montar({ 'POST /auth/v1/admin/users': { status: 500, body: { msg: 'Database error' } } })
  let r = await semUsuario.manipulador(pedido(valido))
  assertEquals(r.status, 500)
  assertEquals((await r.json()).error, 'Erro ao criar usuário')
  assertEquals(semUsuario.rotasChamadas().at(-1), 'DELETE /rest/v1/tenants')

  const semPerfil = montar({ 'POST /rest/v1/profiles': { status: 500, body: { code: 'XX000', message: 'x' } } })
  r = await semPerfil.manipulador(pedido(valido))
  assertEquals(r.status, 500)
  assertEquals((await r.json()).error, 'Erro ao criar perfil')
  assertEquals(semPerfil.rotasChamadas().slice(-2), [`DELETE /auth/v1/admin/users/${USUARIO}`, 'DELETE /rest/v1/tenants'])
})
