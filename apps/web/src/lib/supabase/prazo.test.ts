import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchComPrazo, prazoDaRequisicao, PRAZO_LEITURA_MS, PRAZO_LOGIN_MS } from './prazo';

const API = 'https://x.supabase.co';

describe('prazoDaRequisicao', () => {
  it('limita leituras e o login', () => {
    expect(prazoDaRequisicao(`${API}/rest/v1/projects?select=*`, 'GET')).toBe(PRAZO_LEITURA_MS);
    expect(prazoDaRequisicao(`${API}/rest/v1/projects`, 'head')).toBe(PRAZO_LEITURA_MS);
    expect(prazoDaRequisicao(`${API}/auth/v1/token?grant_type=password`, 'POST')).toBe(PRAZO_LOGIN_MS);
  });

  it('não limita gravações: cancelar poderia duplicar o registro', () => {
    expect(prazoDaRequisicao(`${API}/rest/v1/rpc/salvar_briefing`, 'POST')).toBeNull();
    expect(prazoDaRequisicao(`${API}/rest/v1/projects?id=eq.1`, 'PATCH')).toBeNull();
    expect(prazoDaRequisicao(`${API}/rest/v1/clients?id=eq.1`, 'DELETE')).toBeNull();
    expect(prazoDaRequisicao(`${API}/auth/v1/token?grant_type=refresh_token`, 'POST')).toBeNull();
  });

  it('não limita fotos', () => {
    expect(prazoDaRequisicao(`${API}/storage/v1/object/vistorias/a.jpg`, 'GET')).toBeNull();
    expect(prazoDaRequisicao(`${API}/storage/v1/object/vistorias/a.jpg`, 'POST')).toBeNull();
  });
});

describe('fetchComPrazo', () => {
  const pendurado = (_: unknown, init?: RequestInit) =>
    new Promise<Response>((_ok, falha) => {
      init?.signal?.addEventListener('abort', () => falha(init.signal!.reason));
    });

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('desiste quando o servidor não responde', async () => {
    vi.stubGlobal('fetch', vi.fn(pendurado));
    const erro = fetchComPrazo(`${API}/rest/v1/projects`).catch((e) => e);
    await vi.advanceTimersByTimeAsync(PRAZO_LEITURA_MS);
    expect((await erro).name).toBe('TimeoutError');
  });

  it('devolve a resposta e não cancela depois', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
    const r = await fetchComPrazo(`${API}/rest/v1/projects`);
    expect(await r.text()).toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('respeita o cancelamento de quem chamou', async () => {
    vi.stubGlobal('fetch', vi.fn(pendurado));
    const c = new AbortController();
    const erro = fetchComPrazo(`${API}/rest/v1/projects`, { signal: c.signal }).catch((e) => e);
    c.abort(new Error('troquei de tela'));
    expect((await erro).message).toBe('troquei de tela');
  });

  it('gravação passa direto, sem signal nosso', async () => {
    const f = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('ok'));
    vi.stubGlobal('fetch', f);
    await fetchComPrazo(`${API}/rest/v1/projects`, { method: 'PATCH' });
    expect(f.mock.calls[0][1]?.signal).toBeUndefined();
  });
});
