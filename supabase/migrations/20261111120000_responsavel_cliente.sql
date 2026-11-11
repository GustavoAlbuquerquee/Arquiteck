-- =====================================================
-- FASE 21 - Responsável por cliente
-- =====================================================
-- Execute no Supabase Dashboard > SQL Editor (arquivo inteiro, sem seleção).
-- Idempotente e só aditiva: pode rodar mais de uma vez e não apaga nada.
-- Pode rodar antes ou depois do frontend: sem esta migração o board
-- continua funcionando, só sem o responsável.
--
-- Pedido do Igor: todo card da jornada tem uma pessoa responsável, para
-- saber quem ficou com cada cliente e se deu andamento.
--
-- O que muda:
-- 1. projects.responsavel_id (perfil da equipe, pode ficar vazio). O padrão
--    é auth.uid(): quem cria o card pelo app (Novo contato, Nova Visita)
--    vira o responsável. O que entra pelo servidor ou por integração (sem
--    usuário logado) chega "Sem responsável".
--    Os projetos que já existem NÃO recebem responsável: ficam sem, para o
--    dono distribuir.
-- 2. Gatilho de proteção: o responsável precisa ser alguém da equipe da
--    mesma empresa do projeto.
-- 3. Histórico: cada troca de responsável vira um evento 'responsavel' na
--    linha do tempo do card (mensagem = nome do novo responsável, ou
--    'Sem responsável'), com a mesma regra de origem da 20261017120000.
--    A criação do card não gera este evento (o 'criado' já existe).
--
-- Quem altera: qualquer membro do tenant, pela policy projects_update que
-- já existe (20261013120000). Nada muda nas policies.
-- =====================================================

-- -----------------------------------------------------
-- 1. Coluna
-- -----------------------------------------------------
-- Adicionada sem DEFAULT para as linhas existentes ficarem vazias; o padrão
-- vem logo abaixo e só vale para os próximos INSERTs.
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS responsavel_id uuid
  CONSTRAINT projects_responsavel_id_fkey REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.projects ALTER COLUMN responsavel_id SET DEFAULT auth.uid();

COMMENT ON COLUMN public.projects.responsavel_id IS
  'Pessoa da equipe responsável pelo cliente. Padrão: quem criou o card pelo app. Nulo = sem responsável.';

-- Filtro do board por responsável dentro do tenant
CREATE INDEX IF NOT EXISTS projects_responsavel_idx
  ON public.projects (tenant_id, responsavel_id);

-- -----------------------------------------------------
-- 2. O responsável é da mesma empresa do projeto
-- -----------------------------------------------------
-- SECURITY DEFINER para enxergar o perfil mesmo quando a RLS o esconderia
-- (perfil de outro tenant) e dar a mesma resposta para qualquer chamador,
-- inclusive service_role. Também roda se o projeto mudar de tenant.
CREATE OR REPLACE FUNCTION public.projects_validar_responsavel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.responsavel_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id = NEW.responsavel_id AND tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'O responsável precisa ser alguém da equipe desta empresa.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.projects_validar_responsavel() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS projects_validar_responsavel ON public.projects;
CREATE TRIGGER projects_validar_responsavel
  BEFORE INSERT OR UPDATE OF responsavel_id, tenant_id ON public.projects
  FOR EACH ROW
  EXECUTE FUNCTION public.projects_validar_responsavel();

-- -----------------------------------------------------
-- 3. Troca de responsável na linha do tempo
-- -----------------------------------------------------
-- Mesma regra de origem do projects_registrar_etapa (20261017120000): vem de
-- arquiteck.origem na transação; sem ela (ou com valor estranho), 'manual'.
-- Também registra quando o responsável sai da equipe (ON DELETE SET NULL).
CREATE OR REPLACE FUNCTION public.projects_registrar_responsavel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_origem text := COALESCE(NULLIF(current_setting('arquiteck.origem', true), ''), 'manual');
  v_nome text := 'Sem responsável';
BEGIN
  IF v_origem NOT IN ('manual', 'whatsapp', 'ia') THEN
    v_origem := 'manual';
  END IF;

  IF NEW.responsavel_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(nome_completo), ''), 'Pessoa sem nome')
      INTO v_nome
      FROM public.profiles
     WHERE id = NEW.responsavel_id;
  END IF;

  INSERT INTO public.project_eventos (tenant_id, project_id, tipo, mensagem, origem, criado_por)
  VALUES (NEW.tenant_id, NEW.id, 'responsavel', v_nome, v_origem, auth.uid());
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.projects_registrar_responsavel() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS projects_registrar_responsavel ON public.projects;
CREATE TRIGGER projects_registrar_responsavel
  AFTER UPDATE OF responsavel_id ON public.projects
  FOR EACH ROW
  WHEN (OLD.responsavel_id IS DISTINCT FROM NEW.responsavel_id)
  EXECUTE FUNCTION public.projects_registrar_responsavel();

COMMENT ON COLUMN public.project_eventos.tipo IS
  'criado | etapa | mensagem (texto do cliente) | contato_cliente | resposta | followup | retomada | nota | responsavel (mensagem = nome do novo responsável ou "Sem responsável")';

-- -----------------------------------------------------
-- 4. Conferência
-- -----------------------------------------------------
-- Deve retornar 1 linha: responsavel_id, uuid, default auth.uid(), aceita nulo
SELECT column_name, data_type, column_default, is_nullable
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'responsavel_id';
