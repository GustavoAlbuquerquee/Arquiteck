-- Testes do responsável por cliente (migração 20261111120000).
-- SQL puro, sem comandos do psql: roda no PGlite (supabase/tests/pglite.mjs)
-- e no psql (run.sh). Cada verificação levanta erro se falhar; as linhas
-- "ok" só aparecem quando passa. Cada cenário roda em BEGIN/ROLLBACK.
--
-- Equipe do seed: admin@a (a…0a), membro@a (a…0b) e legado@a (a…0c) na
-- Empresa A; admin@b (b…0a) na Empresa B. Projetos: Cozinha A (d…0a) e
-- Cozinha B (d…0b), criados antes da migração.

-- -----------------------------------------------------------------
-- R0 sem backfill: os projetos que já existiam continuam sem responsável;
-- as funções dos gatilhos não ficam expostas para anon/authenticated
-- -----------------------------------------------------------------
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.projects
              WHERE id IN ('d0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000b')
                AND responsavel_id IS NOT NULL) THEN
    RAISE EXCEPTION 'R0: projeto antigo ganhou responsável';
  END IF;
  IF has_function_privilege('authenticated', 'public.projects_validar_responsavel()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.projects_validar_responsavel()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.projects_registrar_responsavel()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.projects_registrar_responsavel()', 'EXECUTE') THEN
    RAISE EXCEPTION 'R0: função de gatilho executável por anon/authenticated';
  END IF;
END $$;
SELECT 'R0 projetos antigos ficam sem responsável e as funções dos gatilhos não são públicas' AS ok;

-- -----------------------------------------------------------------
-- R1 quem cria o card pelo app vira o responsável (Novo contato, Nova
-- Visita e INSERT direto), sem evento 'responsavel' na criação
-- -----------------------------------------------------------------
BEGIN;
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
DO $$
DECLARE
  v_membro constant uuid := 'a0000000-0000-0000-0000-00000000000b';
  v_lead uuid := public.criar_lead('Lead do membro', '(31) 99999-0000', NULL);
  v_visita uuid := public.salvar_briefing(NULL, '{"nome":"Cliente da visita"}'::jsonb,
                                          '{"titulo_ambiente":"Sala"}'::jsonb, '{}'::jsonb);
  v_direto uuid;
BEGIN
  INSERT INTO public.projects (client_id, titulo_ambiente)
  VALUES ('c0000000-0000-0000-0000-00000000000a', 'Quarto')
  RETURNING id INTO v_direto;

  IF (SELECT responsavel_id FROM public.projects WHERE id = v_lead) IS DISTINCT FROM v_membro THEN
    RAISE EXCEPTION 'R1: criar_lead não pôs quem criou como responsável';
  END IF;
  IF (SELECT responsavel_id FROM public.projects WHERE id = v_visita) IS DISTINCT FROM v_membro THEN
    RAISE EXCEPTION 'R1: salvar_briefing não pôs quem criou como responsável';
  END IF;
  IF (SELECT responsavel_id FROM public.projects WHERE id = v_direto) IS DISTINCT FROM v_membro THEN
    RAISE EXCEPTION 'R1: INSERT direto não pôs quem criou como responsável';
  END IF;
  IF EXISTS (SELECT 1 FROM public.project_eventos
              WHERE project_id IN (v_lead, v_visita, v_direto) AND tipo = 'responsavel') THEN
    RAISE EXCEPTION 'R1: a criação gerou evento responsavel';
  END IF;
  IF (SELECT count(*) FROM public.project_eventos
       WHERE project_id IN (v_lead, v_visita, v_direto) AND tipo = 'criado') <> 3 THEN
    RAISE EXCEPTION 'R1: faltou o evento criado';
  END IF;
END $$;
ROLLBACK;
SELECT 'R1 quem cria pelo app (criar_lead, salvar_briefing, INSERT) vira o responsável, sem evento extra' AS ok;

-- -----------------------------------------------------------------
-- R2 o que entra pelo servidor (service_role, sem usuário) fica sem responsável
-- -----------------------------------------------------------------
BEGIN;
SET LOCAL role service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
DO $$
DECLARE
  v uuid;
BEGIN
  INSERT INTO public.projects (tenant_id, client_id, titulo_ambiente, status)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-00000000000a', NULL, 'novo_contato')
  RETURNING id INTO v;
  IF (SELECT responsavel_id FROM public.projects WHERE id = v) IS NOT NULL THEN
    RAISE EXCEPTION 'R2: card do servidor nasceu com responsável';
  END IF;
  IF EXISTS (SELECT 1 FROM public.project_eventos WHERE project_id = v AND tipo = 'responsavel') THEN
    RAISE EXCEPTION 'R2: a criação gerou evento responsavel';
  END IF;
END $$;
ROLLBACK;
SELECT 'R2 card criado pelo servidor chega Sem responsável' AS ok;

-- -----------------------------------------------------------------
-- R3 o responsável precisa ser da mesma empresa do projeto, para qualquer
-- chamador (membro pela tela ou servidor)
-- -----------------------------------------------------------------
BEGIN;
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
DO $$
DECLARE
  v_msg text;
BEGIN
  -- UPDATE com alguém da Empresa B
  BEGIN
    UPDATE public.projects SET responsavel_id = 'b0000000-0000-0000-0000-00000000000a'
     WHERE id = 'd0000000-0000-0000-0000-00000000000a';
    RAISE EXCEPTION 'R3: aceitou responsável da Empresa B num projeto da A';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE 'O responsável precisa ser alguém da equipe%' THEN
      RAISE EXCEPTION 'R3: erro inesperado no UPDATE: %', v_msg;
    END IF;
  END;

  -- INSERT já com alguém da Empresa B
  BEGIN
    INSERT INTO public.projects (client_id, titulo_ambiente, responsavel_id)
    VALUES ('c0000000-0000-0000-0000-00000000000a', 'Closet', 'b0000000-0000-0000-0000-00000000000a');
    RAISE EXCEPTION 'R3: INSERT aceitou responsável da Empresa B';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg NOT LIKE 'O responsável precisa ser alguém da equipe%' THEN
      RAISE EXCEPTION 'R3: erro inesperado no INSERT: %', v_msg;
    END IF;
  END;

  -- id que não é de perfil nenhum
  BEGIN
    UPDATE public.projects SET responsavel_id = 'e0000000-0000-0000-0000-0000000000ff'
     WHERE id = 'd0000000-0000-0000-0000-00000000000a';
    RAISE EXCEPTION 'R3: aceitou responsável inexistente';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
ROLLBACK;

BEGIN;
SET LOCAL role service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
DO $$ BEGIN
  BEGIN
    UPDATE public.projects SET responsavel_id = 'a0000000-0000-0000-0000-00000000000b'
     WHERE id = 'd0000000-0000-0000-0000-00000000000b';
    RAISE EXCEPTION 'R3: o servidor pôs alguém da Empresa A num projeto da B';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET role;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.project_eventos WHERE tipo = 'responsavel') THEN
    RAISE EXCEPTION 'R3: tentativa recusada deixou evento na linha do tempo';
  END IF;
END $$;
ROLLBACK;
SELECT 'R3 responsável de outra empresa (ou inexistente) é recusado no INSERT e no UPDATE, até pelo servidor' AS ok;

-- -----------------------------------------------------------------
-- R4 trocar o responsável grava exatamente um evento, com o nome novo e
-- quem trocou; repetir o mesmo valor ou mexer em outra coluna não grava
-- -----------------------------------------------------------------
BEGIN;
UPDATE public.profiles SET nome_completo = 'Ana Souza' WHERE id = 'a0000000-0000-0000-0000-00000000000a';
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
UPDATE public.projects SET responsavel_id = 'a0000000-0000-0000-0000-00000000000a'
 WHERE id = 'd0000000-0000-0000-0000-00000000000a';
UPDATE public.projects SET responsavel_id = 'a0000000-0000-0000-0000-00000000000a'
 WHERE id = 'd0000000-0000-0000-0000-00000000000a';
UPDATE public.projects SET titulo_ambiente = 'Cozinha planejada', status = 'visita'
 WHERE id = 'd0000000-0000-0000-0000-00000000000a';
DO $$
DECLARE
  r record;
  n int;
BEGIN
  SELECT count(*) INTO n FROM public.project_eventos
   WHERE project_id = 'd0000000-0000-0000-0000-00000000000a' AND tipo = 'responsavel';
  IF n <> 1 THEN
    RAISE EXCEPTION 'R4: % eventos responsavel (esperado 1)', n;
  END IF;
  SELECT * INTO r FROM public.project_eventos
   WHERE project_id = 'd0000000-0000-0000-0000-00000000000a' AND tipo = 'responsavel';
  IF r.mensagem IS DISTINCT FROM 'Ana Souza'
     OR r.criado_por IS DISTINCT FROM 'a0000000-0000-0000-0000-00000000000b'::uuid
     OR r.origem <> 'manual'
     OR r.tenant_id <> 'aaaaaaaa-0000-0000-0000-000000000000' THEN
    RAISE EXCEPTION 'R4: evento errado: %', row_to_json(r);
  END IF;
  IF (SELECT responsavel_id FROM public.projects WHERE id = 'd0000000-0000-0000-0000-00000000000a')
     IS DISTINCT FROM 'a0000000-0000-0000-0000-00000000000a'::uuid THEN
    RAISE EXCEPTION 'R4: responsável não gravado';
  END IF;
END $$;
ROLLBACK;
SELECT 'R4 troca de responsável grava 1 evento com o nome novo, criado_por de quem trocou e origem manual' AS ok;

-- -----------------------------------------------------------------
-- R5 tirar o responsável registra "Sem responsável"
-- -----------------------------------------------------------------
BEGIN;
UPDATE public.profiles SET nome_completo = 'Bruno Lima' WHERE id = 'a0000000-0000-0000-0000-00000000000b';
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
UPDATE public.projects SET responsavel_id = 'a0000000-0000-0000-0000-00000000000b'
 WHERE id = 'd0000000-0000-0000-0000-00000000000a';
UPDATE public.projects SET responsavel_id = NULL
 WHERE id = 'd0000000-0000-0000-0000-00000000000a';
DO $$
DECLARE
  v_msgs text[];
BEGIN
  SELECT array_agg(mensagem ORDER BY created_at) INTO v_msgs FROM public.project_eventos
   WHERE project_id = 'd0000000-0000-0000-0000-00000000000a' AND tipo = 'responsavel';
  IF v_msgs IS DISTINCT FROM ARRAY['Bruno Lima', 'Sem responsável'] THEN
    RAISE EXCEPTION 'R5: eventos %', v_msgs;
  END IF;
  IF (SELECT responsavel_id FROM public.projects WHERE id = 'd0000000-0000-0000-0000-00000000000a') IS NOT NULL THEN
    RAISE EXCEPTION 'R5: responsável não foi tirado';
  END IF;
END $$;
ROLLBACK;
SELECT 'R5 tirar o responsável grava o evento "Sem responsável"' AS ok;

-- -----------------------------------------------------------------
-- R6 a origem segue arquiteck.origem (regra da 20261017120000)
-- -----------------------------------------------------------------
BEGIN;
SET LOCAL role service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('arquiteck.origem', 'ia', true);
UPDATE public.projects SET responsavel_id = 'a0000000-0000-0000-0000-00000000000b'
 WHERE id = 'd0000000-0000-0000-0000-00000000000a';
SELECT set_config('arquiteck.origem', 'inventada', true);
UPDATE public.projects SET responsavel_id = 'a0000000-0000-0000-0000-00000000000a'
 WHERE id = 'd0000000-0000-0000-0000-00000000000a';
RESET role;
DO $$
DECLARE
  v_origens text[];
BEGIN
  SELECT array_agg(origem ORDER BY created_at) INTO v_origens FROM public.project_eventos
   WHERE project_id = 'd0000000-0000-0000-0000-00000000000a' AND tipo = 'responsavel' AND criado_por IS NULL;
  IF v_origens IS DISTINCT FROM ARRAY['ia', 'manual'] THEN
    RAISE EXCEPTION 'R6: origens %', v_origens;
  END IF;
END $$;
ROLLBACK;
SELECT 'R6 origem vem de arquiteck.origem (ia) e valor desconhecido vira manual' AS ok;

-- -----------------------------------------------------------------
-- R7 alguém de outra empresa não lê nem altera o responsável
-- -----------------------------------------------------------------
BEGIN;
UPDATE public.projects SET responsavel_id = 'a0000000-0000-0000-0000-00000000000b'
 WHERE id = 'd0000000-0000-0000-0000-00000000000a';
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
DO $$
DECLARE
  n int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.projects WHERE id = 'd0000000-0000-0000-0000-00000000000a')
     OR EXISTS (SELECT 1 FROM public.projects WHERE responsavel_id = 'a0000000-0000-0000-0000-00000000000b')
     OR EXISTS (SELECT 1 FROM public.project_eventos WHERE project_id = 'd0000000-0000-0000-0000-00000000000a') THEN
    RAISE EXCEPTION 'R7: admin@b enxergou o projeto ou o histórico da Empresa A';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000000') THEN
    RAISE EXCEPTION 'R7: admin@b enxergou a equipe da Empresa A';
  END IF;
  UPDATE public.projects SET responsavel_id = 'b0000000-0000-0000-0000-00000000000a'
   WHERE id = 'd0000000-0000-0000-0000-00000000000a';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'R7: admin@b alterou % projeto(s) da A', n; END IF;
  UPDATE public.projects SET responsavel_id = NULL
   WHERE id = 'd0000000-0000-0000-0000-00000000000a';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'R7: admin@b tirou o responsável de % projeto(s) da A', n; END IF;
END $$;
RESET role;
DO $$ BEGIN
  IF (SELECT responsavel_id FROM public.projects WHERE id = 'd0000000-0000-0000-0000-00000000000a')
     IS DISTINCT FROM 'a0000000-0000-0000-0000-00000000000b'::uuid THEN
    RAISE EXCEPTION 'R7: o responsável do projeto da A mudou';
  END IF;
  IF (SELECT count(*) FROM public.project_eventos
       WHERE project_id = 'd0000000-0000-0000-0000-00000000000a' AND tipo = 'responsavel') <> 1 THEN
    RAISE EXCEPTION 'R7: a tentativa de admin@b deixou evento';
  END IF;
END $$;
ROLLBACK;
SELECT 'R7 membro de outra empresa não lê nem altera o responsável (nem a equipe) da Empresa A' AS ok;

-- -----------------------------------------------------------------
-- R8 remover alguém da equipe não trava: os cards dele ficam sem
-- responsável e isso aparece na linha do tempo
-- -----------------------------------------------------------------
BEGIN;
UPDATE public.projects SET responsavel_id = 'a0000000-0000-0000-0000-00000000000b'
 WHERE id = 'd0000000-0000-0000-0000-00000000000a';
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
DO $$
DECLARE
  n int;
BEGIN
  DELETE FROM public.profiles WHERE id = 'a0000000-0000-0000-0000-00000000000b';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'R8: admin@a não removeu o membro (% linhas)', n; END IF;
  IF (SELECT responsavel_id FROM public.projects WHERE id = 'd0000000-0000-0000-0000-00000000000a') IS NOT NULL THEN
    RAISE EXCEPTION 'R8: o card continuou com o responsável removido';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.project_eventos
                  WHERE project_id = 'd0000000-0000-0000-0000-00000000000a' AND tipo = 'responsavel'
                    AND mensagem = 'Sem responsável'
                    AND criado_por = 'a0000000-0000-0000-0000-00000000000a') THEN
    RAISE EXCEPTION 'R8: a saída do responsável não apareceu na linha do tempo';
  END IF;
END $$;
ROLLBACK;
SELECT 'R8 remover o membro da equipe deixa os cards dele Sem responsável e registra quem removeu' AS ok;
