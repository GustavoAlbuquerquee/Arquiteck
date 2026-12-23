import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { criarManipulador } from './manipulador.ts'

const chave = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

serve(criarManipulador({
  criarCliente: () => createClient(Deno.env.get('SUPABASE_URL') ?? '', chave),
  // A própria chave de serviço é a chave do HMAC do IP: já é secreta, já existe
  // em toda função e evita criar mais um segredo. Se for trocada, a contagem
  // por IP só recomeça.
  segredo: chave,
}))
