import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { User, Session, AuthChangeEvent, isAuthRetryableFetchError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { apagarRascunhosDoUsuario, limparRascunhosVencidos } from '@/lib/rascunhoVisita/banco';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  /** O servidor não respondeu e ainda não sabemos se há sessão */
  semConexao: boolean;
  signIn: (email: string, password: string) => Promise<{ error: any }>;
  signOut: () => Promise<void>;
}

/** Espera pela sessão antes de avisar que o servidor não respondeu */
const ESPERA_SESSAO_MS = 12_000;

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Versões anteriores do service worker guardavam respostas autenticadas do
// Supabase (REST/Auth) neste cache, que podia vazar dados para o próximo usuário.
export async function clearApiCache() {
  try {
    if ('caches' in window) await caches.delete('supabase-cache');
  } catch {
    // Cache API indisponível: nada a limpar
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [semConexao, setSemConexao] = useState(false);

  // Rascunhos têm dados de clientes: os vencidos saem do aparelho mesmo que o dono
  // deles não volte a entrar
  useEffect(() => {
    limparRascunhosVencidos().catch(() => {});
  }, []);

  useEffect(() => {
    // Mantém a mesma referência de `user` enquanto for o mesmo usuário, para que as
    // páginas que dependem de [user] não refaçam as consultas a cada refresh de token
    let resolvida = false;
    let novaTentativa: number | undefined;
    const applySession = (session: Session | null, event?: AuthChangeEvent) => {
      resolvida = true;
      setSession(session);
      const next = session?.user ?? null;
      setUser((prev) =>
        prev && next && prev.id === next.id && event !== 'USER_UPDATED' ? prev : next,
      );
      setLoading(false);
      setSemConexao(false);
      window.clearTimeout(aviso);
    };

    // A biblioteca insiste por um bom tempo quando o servidor não responde. Se a
    // sessão chegar depois do aviso, applySession tira o aviso sozinho.
    const aviso = window.setTimeout(() => setSemConexao(true), ESPERA_SESSAO_MS);

    // Verifica a sessão até o servidor dar uma resposta definitiva. Com ele fora do
    // ar, a sessão continua salva no aparelho: mandar para o login daria a impressão
    // de que a senha parou de funcionar.
    const verificar = () => {
      supabase.auth
        .getSession()
        .then(({ data: { session }, error }) => {
          if (resolvida) return;
          if (error && isAuthRetryableFetchError(error)) {
            setSemConexao(true);
            novaTentativa = window.setTimeout(verificar, 10_000);
            return;
          }
          applySession(session);
        })
        .catch((err) => {
          // Em falhas longas, a biblioteca derruba a própria consulta (disputa de trava)
          console.error('Erro ao recuperar sessão:', err);
          if (!resolvida) novaTentativa = window.setTimeout(verificar, 3_000);
        });
    };
    verificar();

    // Escutar mudanças de autenticação
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      // Sem sessão no início pode ser só o servidor fora: quem decide é o verificar acima
      if (event === 'INITIAL_SESSION' && !session) return;
      applySession(session, event);
    });

    return () => {
      resolvida = true;
      window.clearTimeout(aviso);
      window.clearTimeout(novaTentativa);
      subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    return { error };
  };

  const signOut = async () => {
    const usuarioId = user?.id;
    const { error } = await supabase.auth.signOut();
    // Remove o cache de respostas da API criado por versões anteriores do service worker
    await clearApiCache();
    // Só na saída pedida pela pessoa: sessão que expira mantém o rascunho. Se a saída
    // falhou (sem internet), ela continua na conta e o rascunho fica.
    if (!error && usuarioId) {
      await apagarRascunhosDoUsuario(usuarioId).catch((err) =>
        console.error('Erro ao apagar o rascunho ao sair:', err),
      );
    }
  };

  return (
    <AuthContext.Provider value={{ user, session, loading, semConexao, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
