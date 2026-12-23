// CNPJ numérico e alfanumérico (novas inscrições desde julho de 2026).
//
// ATENÇÃO: este arquivo existe em dois lugares, com o mesmo conteúdo:
//   supabase/functions/register-user/cnpj.ts  (servidor, Deno)
//   apps/web/src/lib/cnpj.ts                  (tela, Vite)
// O deploy da Edge Function só leva a pasta dela, então não dá para importar
// de um lado só. Mudou um, copie para o outro: o vitest falha se diferirem.
//
// Regra do dígito verificador (Receita Federal, perguntas e respostas do CNPJ
// alfanumérico, pergunta 14, e Serpro, "Cálculo dos dígitos verificadores de
// CNPJ alfanumérico"): 12 posições de 0-9 ou A-Z e 2 dígitos. Cada caractere
// vale o código ASCII menos 48 (0-9 valem 0-9, A vale 17), pesos de 2 a 9 da
// direita para a esquerda, módulo 11; resto 0 ou 1 dá dígito 0. Para CNPJ só
// com números o resultado é o mesmo de sempre.
// https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/perguntas-e-respostas/cnpj/cnpj-alfanumerico.pdf

function digito(base: string): number {
  let soma = 0
  let peso = 2
  for (let i = base.length - 1; i >= 0; i--) {
    soma += (base.charCodeAt(i) - 48) * peso
    peso = peso === 9 ? 2 : peso + 1
  }
  const resto = soma % 11
  return resto < 2 ? 0 : 11 - resto
}

/** Tira a pontuação e passa as letras para maiúsculas: "12ABC34501DE35". */
export function limparCNPJ(valor: string): string {
  return valor.replace(/[\s.\/-]/g, '').toUpperCase()
}

/** Confere tamanho, caracteres e os dois dígitos verificadores. */
export function cnpjValido(valor: string): boolean {
  const cnpj = limparCNPJ(valor)
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj)) return false
  if (/^(.)\1{13}$/.test(cnpj)) return false // 00.000.000/0000-00 passa na conta
  const primeiro = digito(cnpj.slice(0, 12))
  const segundo = digito(cnpj.slice(0, 12) + primeiro)
  return cnpj.endsWith(`${primeiro}${segundo}`)
}

/**
 * Pontuação padrão, "12.345.678/0001-95", também com o valor pela metade
 * (enquanto a pessoa digita). É o formato em que o CNPJ é gravado em tenants.
 */
export function formatarCNPJ(valor: string): string {
  const c = valor.replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(0, 14)
  let saida = c.slice(0, 2)
  if (c.length > 2) saida += '.' + c.slice(2, 5)
  if (c.length > 5) saida += '.' + c.slice(5, 8)
  if (c.length > 8) saida += '/' + c.slice(8, 12)
  if (c.length > 12) saida += '-' + c.slice(12)
  return saida
}
