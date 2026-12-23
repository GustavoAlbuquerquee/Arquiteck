// Regras do cadastro público, sem Supabase: validação dos dados, limite do
// corpo e identificação do IP. Testável com `deno test`.
import { cnpjValido, formatarCNPJ } from './cnpj.ts'

export const MAX_CORPO_BYTES = 8 * 1024
export const MAX_NOME = 120
export const MAX_EMAIL = 254
export const MIN_SENHA = 6
export const MAX_SENHA_BYTES = 72 // limite do bcrypt, o mesmo do Supabase Auth

/**
 * Campo-isca: fica escondido na tela, então só robô preenche. O nome não pode
 * lembrar dado pessoal (nome, site, telefone...), para o preenchimento
 * automático do navegador e os gerenciadores de senha não mexerem nele.
 */
export const CAMPO_ISCA = 'assunto'

export interface Cadastro {
  email: string
  password: string
  nome_completo: string // vazio se não veio
  nome_fantasia: string
  cnpj: string // com a pontuação padrão
}

export type Resultado = { ok: true; dados: Cadastro } | { ok: false; erro: string }

/** Lê o corpo até o limite; devolve null se passar dele, sem carregar o resto. */
export async function lerCorpo(req: Request, limite = MAX_CORPO_BYTES): Promise<string | null> {
  // Content-Length só adianta a recusa: quem ataca pode mentir ou não mandar
  if (Number(req.headers.get('content-length') ?? 0) > limite) return null
  if (!req.body) return ''

  const leitor = req.body.getReader()
  const partes: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await leitor.read()
    if (done) break
    total += value.byteLength
    if (total > limite) {
      await leitor.cancel().catch(() => {})
      return null
    }
    partes.push(value)
  }

  const bytes = new Uint8Array(total)
  let posicao = 0
  for (const parte of partes) {
    bytes.set(parte, posicao)
    posicao += parte.byteLength
  }
  return new TextDecoder().decode(bytes)
}

export function iscaPreenchida(corpo: Record<string, unknown>): boolean {
  const valor = corpo[CAMPO_ISCA]
  return valor !== undefined && valor !== null && valor !== ''
}

// Caractere de controle vira espaço (o Postgres recusa \u0000 em texto)
const limparNome = (valor: string) =>
  // deno-lint-ignore no-control-regex
  valor.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()

const emailValido = (email: string) =>
  email.length <= MAX_EMAIL &&
  // deno-lint-ignore no-control-regex
  /^[^\s@\u0000-\u001f\u007f]{1,64}@[^\s@\u0000-\u001f\u007f]+\.[^\s@.\u0000-\u001f\u007f]{2,}$/.test(email)

export function validarCadastro(corpo: Record<string, unknown>): Resultado {
  const erro = (mensagem: string): Resultado => ({ ok: false, erro: mensagem })

  const { password } = corpo
  const nomeCompletoBruto = corpo.nome_completo ?? ''
  if (
    typeof corpo.email !== 'string' ||
    typeof password !== 'string' ||
    typeof corpo.nome_fantasia !== 'string' ||
    typeof corpo.cnpj !== 'string' ||
    typeof nomeCompletoBruto !== 'string'
  ) {
    return erro('Dados obrigatórios faltando')
  }

  const email = corpo.email.trim()
  const nome_fantasia = limparNome(corpo.nome_fantasia)
  const nome_completo = limparNome(nomeCompletoBruto)
  if (!email || !password || !nome_fantasia || !corpo.cnpj.trim()) {
    return erro('Dados obrigatórios faltando')
  }

  if (nome_fantasia.length > MAX_NOME) {
    return erro(`O nome da empresa deve ter no máximo ${MAX_NOME} caracteres`)
  }
  if (nome_completo.length > MAX_NOME) {
    return erro(`O nome completo deve ter no máximo ${MAX_NOME} caracteres`)
  }
  if (!cnpjValido(corpo.cnpj)) return erro('CNPJ inválido. Confira os números e tente de novo')
  if (!emailValido(email)) return erro('E-mail inválido')
  if (password.length < MIN_SENHA) return erro(`A senha deve ter no mínimo ${MIN_SENHA} caracteres`)
  if (new TextEncoder().encode(password).length > MAX_SENHA_BYTES) {
    return erro(`A senha deve ter no máximo ${MAX_SENHA_BYTES} caracteres`)
  }

  return {
    ok: true,
    // Sempre com a pontuação que a tela já gravava: assim o UNIQUE de
    // tenants.cnpj pega a mesma empresa mandada só com números
    dados: { email, password, nome_completo, nome_fantasia, cnpj: formatarCNPJ(corpo.cnpj) },
  }
}

/**
 * Endereço usado no limite: IPv4 inteiro; IPv6 só a rede /64, porque uma única
 * conexão recebe a /64 toda e trocaria de endereço à vontade. Null se não for IP.
 */
export function redeDoIp(valor: string | null | undefined): string | null {
  const ip = valor?.trim() ?? ''
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
    return ip.split('.').every((n) => Number(n) <= 255) ? ip.split('.').map(Number).join('.') : null
  }
  if (!ip.includes(':')) return null

  let host: string
  try {
    host = new URL(`http://[${ip}]/`).hostname.slice(1, -1) // valida e normaliza
  } catch {
    return null
  }
  const [inicio, fim] = host.split('::')
  const antes = inicio ? inicio.split(':') : []
  const depois = fim ? fim.split(':') : []
  const grupos = [...antes, ...Array(8 - antes.length - depois.length).fill('0'), ...depois]

  // IPv4 dentro de IPv6 (::ffff:a.b.c.d) conta como o IPv4
  if (grupos.slice(0, 5).every((g) => g === '0') && grupos[5] === 'ffff') {
    const [a, b] = [parseInt(grupos[6], 16), parseInt(grupos[7], 16)]
    return [a >> 8, a & 255, b >> 8, b & 255].join('.')
  }
  return grupos.slice(0, 4).join(':') + '::/64'
}

/**
 * IP de quem chamou, para o limite de tentativas.
 *
 * 1. cf-connecting-ip: o Supabase hospedado fica atrás da Cloudflare, que
 *    grava nesse cabeçalho o IP da conexão real, sem lista.
 * 2. x-forwarded-for, ÚLTIMO item: a Cloudflare acrescenta o IP real no fim e
 *    mantém o que veio do cliente. O primeiro item é escolhido por quem chama
 *    (é o que os exemplos usam) e daria um limite novo a cada valor inventado.
 *
 * O Supabase não documenta garantia para nenhum dos dois; o que se sabe vem da
 * documentação da Cloudflare e de testes da comunidade
 * (github.com/orgs/supabase/discussions/34647 e 54821). Por isso existe também
 * o teto diário no banco, que não depende do IP.
 */
export function ipDoCliente(cabecalhos: Headers): string | null {
  return redeDoIp(cabecalhos.get('cf-connecting-ip')) ??
    redeDoIp(cabecalhos.get('x-forwarded-for')?.split(',').pop())
}

/** HMAC-SHA256 em hexadecimal: o banco nunca recebe o IP. */
export async function hashDoIp(ip: string, segredo: string): Promise<string> {
  const chave = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(segredo),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(`register-user:ip:${ip}`))
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** "Muitas tentativas. Aguarde cerca de 40 minutos e tente de novo." */
export function mensagemDeEspera(segundos: number): string {
  const minutos = Math.max(1, Math.ceil(segundos / 60))
  const horas = Math.ceil(minutos / 60)
  const tempo = minutos === 1
    ? '1 minuto'
    : minutos <= 60
    ? `${minutos} minutos`
    : `${horas} horas`
  return `Muitas tentativas. Aguarde cerca de ${tempo} e tente de novo.`
}
