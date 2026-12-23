import { getCurrentTenantId, supabase } from '@/lib/supabase';

/** Dados da empresa que aparecem nos documentos entregues ao cliente */
export interface Empresa {
  nome_fantasia: string;
  telefone: string | null;
  logo_url: string | null;
}

/** Null se não der para ler: o documento sai do mesmo jeito, com o nome do sistema */
export async function carregarEmpresa(): Promise<Empresa | null> {
  const tenantId = await getCurrentTenantId();
  if (!tenantId) return null;
  const { data, error } = await supabase
    .from('tenants')
    .select('nome_fantasia, telefone, logo_url')
    .eq('id', tenantId)
    .maybeSingle();
  if (error) console.error('Erro ao carregar a empresa:', error);
  return data;
}
