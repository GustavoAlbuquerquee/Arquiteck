/**
 * Prazo máximo das leituras no Supabase. O fetch do navegador não tem limite:
 * com o servidor fora do ar, a tela ficava carregando sem fim e sem erro.
 *
 * Gravações NÃO têm prazo: cancelar no meio não garante que o banco não gravou,
 * e a pessoa tentaria de novo, duplicando o registro. Upload e download de
 * fotos também ficam de fora, porque demoram mesmo em internet lenta.
 */
export const PRAZO_LEITURA_MS = 15_000;
export const PRAZO_LOGIN_MS = 20_000;

export function prazoDaRequisicao(url: string, metodo: string): number | null {
  if (url.includes('/storage/v1/')) return null;
  const m = metodo.toUpperCase();
  if (m === 'GET' || m === 'HEAD') return PRAZO_LEITURA_MS;
  if (url.includes('/auth/v1/token?grant_type=password')) return PRAZO_LOGIN_MS;
  return null;
}

/** fetch com prazo até a resposta começar a chegar. Respeita o signal de quem chamou. */
export const fetchComPrazo: typeof fetch = async (entrada, init) => {
  const pedido = entrada instanceof Request ? entrada : null;
  const url = pedido?.url ?? String(entrada);
  const prazo = prazoDaRequisicao(url, init?.method ?? pedido?.method ?? 'GET');
  if (prazo === null) return fetch(entrada, init);

  const controle = new AbortController();
  const externo = init?.signal ?? pedido?.signal;
  const repassar = () => controle.abort(externo?.reason);
  if (externo?.aborted) repassar();
  externo?.addEventListener('abort', repassar, { once: true });
  const relogio = setTimeout(
    () => controle.abort(new DOMException('O servidor demorou demais para responder.', 'TimeoutError')),
    prazo,
  );
  try {
    return await fetch(entrada, { ...init, signal: controle.signal });
  } finally {
    clearTimeout(relogio);
    externo?.removeEventListener('abort', repassar);
  }
};
