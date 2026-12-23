import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  hashDoIp,
  ipDoCliente,
  iscaPreenchida,
  lerCorpo,
  mensagemDeEspera,
  validarCadastro,
} from './cadastro.ts'

// Cadastro público de empresa: cria o tenant e o primeiro admin. Qualquer um
// pode chamar, então a ordem importa, do mais barato para o mais caro:
//   1. tamanho do corpo, JSON, campo-isca e validação (sem tocar no banco)
//   2. limite de tentativas, no banco (20261223120000_protecao_cadastro.sql)
//   3. criação
//
// Se ainda assim houver abuso, o próximo passo é o Cloudflare Turnstile (exige
// conta na Cloudflare): o widget na tela gera um token, ele vem no corpo, e
// entre os passos 1 e 2 a função o confere com o segredo em
// https://challenges.cloudflare.com/turnstile/v0/siteverify.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extra },
  })

export interface Dependencias {
  /** Cliente com service_role; só é criado se o pedido passar das conferências baratas. */
  // deno-lint-ignore no-explicit-any
  criarCliente: () => SupabaseClient<any, any, any>
  /** Chave do HMAC do IP. */
  segredo: string
}

type Limite = { situacao: 'liberado' | 'indisponivel' } | { situacao: 'limitado'; segundos: number }

async function conferirLimite(
  supabase: ReturnType<Dependencias['criarCliente']>,
  cabecalhos: Headers,
  segredo: string,
): Promise<Limite> {
  const ip = ipDoCliente(cabecalhos)
  // Sem IP vale só o teto diário: um limite comum a todos barraria gente de verdade
  if (!ip) console.warn('register-user: IP do cliente não identificado')

  const { data, error } = await supabase.rpc('registrar_tentativa_cadastro', {
    p_ip_hash: ip ? await hashDoIp(ip, segredo) : null,
  })

  if (error) {
    // PGRST202 = a função não existe no banco: o SQL ainda não rodou. Segue sem
    // limite, como era antes. Qualquer outro erro recusa, para uma falha do
    // banco não virar porta aberta.
    if (error.code === 'PGRST202') {
      console.error('register-user: SEM LIMITE DE TENTATIVAS, rode 20261223120000_protecao_cadastro.sql')
      return { situacao: 'liberado' }
    }
    console.error('register-user: falha ao conferir o limite', error.code, error.message)
    return { situacao: 'indisponivel' }
  }

  if (data?.permitido === true) return { situacao: 'liberado' }
  if (data?.permitido === false) {
    console.warn('register-user: limite atingido', data.motivo)
    return { situacao: 'limitado', segundos: Number(data.aguardar_segundos) || 60 }
  }
  console.error('register-user: resposta inesperada do limite')
  return { situacao: 'indisponivel' }
}

export function criarManipulador({ criarCliente, segredo }: Dependencias) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
    if (req.method !== 'POST') return json({ error: 'Método não permitido' }, 405)

    try {
      // 1. Conferências baratas
      const texto = await lerCorpo(req)
      if (texto === null) return json({ error: 'Dados grandes demais' }, 413)

      let corpo: unknown
      try {
        corpo = JSON.parse(texto)
      } catch {
        corpo = null
      }
      if (typeof corpo !== 'object' || corpo === null || Array.isArray(corpo)) {
        return json({ error: 'Dados inválidos' }, 400)
      }

      if (iscaPreenchida(corpo as Record<string, unknown>)) {
        console.warn('register-user: campo-isca preenchido')
        return json({ error: 'Não foi possível criar a conta. Recarregue a página e tente de novo.' }, 400)
      }

      const validacao = validarCadastro(corpo as Record<string, unknown>)
      if (!validacao.ok) return json({ error: validacao.erro }, 400)
      const { email, password, nome_completo, nome_fantasia, cnpj } = validacao.dados

      // 2. Limite de tentativas
      const supabaseAdmin = criarCliente()
      const limite = await conferirLimite(supabaseAdmin, req.headers, segredo)
      if (limite.situacao === 'limitado') {
        return json({ error: mensagemDeEspera(limite.segundos) }, 429, {
          'Retry-After': String(limite.segundos),
        })
      }
      if (limite.situacao === 'indisponivel') {
        return json({ error: 'Cadastro indisponível no momento. Tente de novo em alguns minutos.' }, 503)
      }

      // 3. Criar tenant
      const { data: tenant, error: tenantError } = await supabaseAdmin
        .from('tenants')
        .insert({ nome_fantasia, cnpj })
        .select('id')
        .single()

      if (tenantError) {
        const duplicado = tenantError.code === '23505'
        return json(
          { error: duplicado ? 'Este CNPJ já está cadastrado' : 'Erro ao criar empresa' },
          duplicado ? 409 : 500,
        )
      }

      // 4. Criar usuário via Admin API
      // tenant/role em app_metadata: só o service_role grava, e é o que o trigger usa
      const { data: user, error: userError } = await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          tenant_id: tenant.id,
          nome_completo,
        },
        app_metadata: {
          tenant_id: tenant.id,
          role: 'admin',
        },
      })

      if (userError || !user.user) {
        await supabaseAdmin.from('tenants').delete().eq('id', tenant.id)
        const jaExiste = userError?.message?.toLowerCase().includes('already')
        return json(
          { error: jaExiste ? 'Este e-mail já está cadastrado' : 'Erro ao criar usuário' },
          jaExiste ? 409 : 500,
        )
      }

      // 5. Garantir o perfil de admin (o trigger normalmente já criou)
      const { error: profileError } = await supabaseAdmin.from('profiles').upsert({
        id: user.user.id,
        tenant_id: tenant.id,
        nome_completo: nome_completo || email,
        role: 'admin',
      })

      if (profileError) {
        await supabaseAdmin.auth.admin.deleteUser(user.user.id)
        await supabaseAdmin.from('tenants').delete().eq('id', tenant.id)
        return json({ error: 'Erro ao criar perfil' }, 500)
      }

      return json({
        user: user.user,
        tenant_id: tenant.id,
        message: 'Conta criada com sucesso!',
      })
    } catch (erro) {
      console.error('register-user: erro inesperado', erro instanceof Error ? erro.message : erro)
      return json({ error: 'Erro inesperado ao criar conta' }, 500)
    }
  }
}
