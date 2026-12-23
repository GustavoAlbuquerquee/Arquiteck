// deno test --allow-net --node-modules-dir=none supabase/functions/register-user/
import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts"
import {
  hashDoIp,
  ipDoCliente,
  iscaPreenchida,
  lerCorpo,
  mensagemDeEspera,
  redeDoIp,
  validarCadastro,
} from './cadastro.ts'
import { cnpjValido, formatarCNPJ, limparCNPJ } from './cnpj.ts'

const valido = {
  email: 'dona@marcenaria.com.br',
  password: 'segredo1',
  nome_completo: 'Dona da Marcenaria',
  nome_fantasia: 'Marcenaria Boa',
  cnpj: '12.345.678/0001-95',
}
const erroDe = (troca: Record<string, unknown>) => {
  const r = validarCadastro({ ...valido, ...troca })
  return r.ok ? null : r.erro
}

Deno.test('CNPJ: dígitos verificadores, numérico e alfanumérico', () => {
  assert(cnpjValido('12.345.678/0001-95'))
  assert(cnpjValido('12345678000195'))
  assert(cnpjValido('00.000.000/0001-91')) // Banco do Brasil: quase tudo zero, mas existe
  assert(cnpjValido('33.000.167/0001-01')) // Petrobras: primeiro dígito 0
  assert(cnpjValido('12.ABC.345/01DE-35')) // exemplo oficial da Receita e do Serpro
  assert(cnpjValido('12abc34501de35'))
  assert(!cnpjValido('12.345.678/0001-90'))
  assert(!cnpjValido('12.345.678/0001-59')) // dígitos trocados
  assert(!cnpjValido('12.ABC.345/01DE-36'))
  assert(!cnpjValido('12.ABD.345/01DE-35'))
})

Deno.test('CNPJ: recusa repetidos, tamanho errado, letra no dígito e lixo', () => {
  for (let d = 0; d <= 9; d++) assert(!cnpjValido(String(d).repeat(14)), `repetido ${d}`)
  for (const ruim of ['', '1234567800019', '123456780001955', '12ABC34501DE3A', '1234567800019５', 'x12345678000195', '12_345_678_0001_95']) {
    assert(!cnpjValido(ruim), ruim)
  }
})

Deno.test('CNPJ: limpar e formatar, inclusive pela metade', () => {
  assertEquals(limparCNPJ(' 12.abc.345/01de-35 '), '12ABC34501DE35')
  assertEquals(formatarCNPJ('12345678000195'), '12.345.678/0001-95')
  assertEquals(formatarCNPJ('12abc34501de35999'), '12.ABC.345/01DE-35')
  assertEquals(['', '12', '123', '123456', '123456780', '1234567800019'].map(formatarCNPJ),
    ['', '12', '12.3', '12.345.6', '12.345.678/0', '12.345.678/0001-9'])
})

Deno.test('validação: arruma espaços e grava o CNPJ sempre com a mesma pontuação', () => {
  const r = validarCadastro({
    ...valido,
    email: '  dona@marcenaria.com.br ',
    nome_completo: '  Dona \u0000 da\n Marcenaria ',
    nome_fantasia: '  Marcenaria   Boa ',
    cnpj: '12345678000195',
    password: ' com espaço ',
  })
  assert(r.ok)
  assertEquals(r.dados, {
    email: 'dona@marcenaria.com.br',
    password: ' com espaço ', // senha não é mexida
    nome_completo: 'Dona da Marcenaria',
    nome_fantasia: 'Marcenaria Boa',
    cnpj: '12.345.678/0001-95',
  })
})

Deno.test('validação: nome completo continua opcional', () => {
  const { nome_completo: _, ...sem } = valido
  const r = validarCadastro(sem)
  assert(r.ok)
  assertEquals(r.dados.nome_completo, '')
})

Deno.test('validação: campos faltando ou de outro tipo', () => {
  for (const campo of ['email', 'password', 'nome_fantasia', 'cnpj']) {
    for (const ruim of [undefined, null, '', 12345678000195, {}, ['a']]) {
      assertEquals(erroDe({ [campo]: ruim }), 'Dados obrigatórios faltando', `${campo}=${ruim}`)
    }
  }
  assertEquals(erroDe({ nome_fantasia: '   ' }), 'Dados obrigatórios faltando')
  assertEquals(erroDe({ nome_completo: { a: 1 } }), 'Dados obrigatórios faltando')
})

Deno.test('validação: limites de tamanho e formato', () => {
  assertEquals(erroDe({ nome_fantasia: 'a'.repeat(120) }), null)
  assert(erroDe({ nome_fantasia: 'a'.repeat(121) })?.includes('nome da empresa'))
  assert(erroDe({ nome_completo: 'a'.repeat(121) })?.includes('nome completo'))
  assert(erroDe({ cnpj: '11.111.111/1111-11' })?.startsWith('CNPJ inválido'))
  assert(erroDe({ password: '12345' })?.includes('no mínimo 6'))
  assertEquals(erroDe({ password: 'a'.repeat(72) }), null)
  assert(erroDe({ password: 'a'.repeat(73) })?.includes('no máximo 72'))
  assert(erroDe({ password: 'ã'.repeat(37) })?.includes('no máximo 72')) // 74 bytes
  for (const email of ['sem-arroba', '@x.com', 'a@b', 'a@b.c', 'a@@b.com', 'a b@c.com', 'a@b.com\u0000', `${'a'.repeat(65)}@b.com`, `a@${'b'.repeat(250)}.com`]) {
    assertEquals(erroDe({ email }), 'E-mail inválido', email)
  }
  assertEquals(erroDe({ email: 'nome.sobrenome+obra@sub.dominio.com.br' }), null)
})

Deno.test('isca: só conta se veio preenchida', () => {
  assert(!iscaPreenchida({}))
  assert(!iscaPreenchida({ assunto: '' }))
  assert(!iscaPreenchida({ assunto: null }))
  assert(iscaPreenchida({ assunto: 'oi' }))
  assert(iscaPreenchida({ assunto: ' ' }))
  assert(iscaPreenchida({ assunto: true }))
})

Deno.test('corpo: lê até o limite e para de ler depois dele', async () => {
  const post = (body: BodyInit) => new Request('http://x', { method: 'POST', body })
  assertEquals(await lerCorpo(post('açaí'), 6), 'açaí') // 6 bytes
  assertEquals(await lerCorpo(post('açaí!'), 6), null)
  assertEquals(await lerCorpo(new Request('http://x', { method: 'POST' }), 6), '')

  // Sem Content-Length e sem fim: precisa desistir sozinho
  let pedacos = 0
  const infinito = new ReadableStream<Uint8Array>({
    pull(c) {
      pedacos++
      c.enqueue(new Uint8Array(1024))
    },
  })
  assertEquals(await lerCorpo(post(infinito), 4096), null)
  assert(pedacos < 10, `leu ${pedacos} KB`)
})

Deno.test('IP: IPv4 inteiro, IPv6 pela rede /64, lixo é nulo', () => {
  assertEquals(redeDoIp(' 203.0.113.7 '), '203.0.113.7')
  assertEquals(redeDoIp('2804:14d:1:2:aaaa::1'), '2804:14d:1:2::/64')
  assertEquals(redeDoIp('2804:014D:0001:0002:ffff:ffff:ffff:ffff'), '2804:14d:1:2::/64')
  assertEquals(redeDoIp('2804::1'), '2804:0:0:0::/64')
  assertEquals(redeDoIp('::1'), '0:0:0:0::/64')
  assertEquals(redeDoIp('::ffff:203.0.113.7'), '203.0.113.7')
  for (const ruim of [null, undefined, '', 'unknown', '999.1.1.1', '1.2.3', '1.2.3.4, 5.6.7.8', '2804:::1', 'g::1', '1.2.3.4]/x']) {
    assertEquals(redeDoIp(ruim), null, String(ruim))
  }
})

Deno.test('IP: x-forwarded-for inventado não muda a contagem', () => {
  const ip = (h: Record<string, string>) => ipDoCliente(new Headers(h))
  assertEquals(ip({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1, 203.0.113.7' }), '203.0.113.7')
  assertEquals(ip({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '2.2.2.2, 203.0.113.7' }), '203.0.113.7')
  // Sem o cabeçalho da Cloudflare vale o último, que não é escolhido por quem chama
  assertEquals(ip({ 'x-forwarded-for': '1.1.1.1, 203.0.113.7' }), '203.0.113.7')
  // Cabeçalho duplicado vira lista: não confia nela
  assertEquals(ip({ 'cf-connecting-ip': '1.1.1.1, 203.0.113.7', 'x-forwarded-for': '1.1.1.1, 203.0.113.7' }), '203.0.113.7')
  assertEquals(ip({}), null)
})

Deno.test('hash do IP: 64 hexadecimais, muda com o IP e com a chave', async () => {
  const a = await hashDoIp('203.0.113.7', 'chave')
  assert(/^[0-9a-f]{64}$/.test(a))
  assertEquals(a, await hashDoIp('203.0.113.7', 'chave'))
  assert(a !== await hashDoIp('203.0.113.8', 'chave'))
  assert(a !== await hashDoIp('203.0.113.7', 'outra'))
})

Deno.test('mensagem de espera em minutos ou horas', () => {
  assertEquals(mensagemDeEspera(20), 'Muitas tentativas. Aguarde cerca de 1 minuto e tente de novo.')
  assertEquals(mensagemDeEspera(2400), 'Muitas tentativas. Aguarde cerca de 40 minutos e tente de novo.')
  assertEquals(mensagemDeEspera(3600), 'Muitas tentativas. Aguarde cerca de 60 minutos e tente de novo.')
  assertEquals(mensagemDeEspera(86000), 'Muitas tentativas. Aguarde cerca de 24 horas e tente de novo.')
})
