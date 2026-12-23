-- Testes da proteção do cadastro (migração 20261223120000).
-- SQL puro, sem comandos do psql: roda no PGlite (supabase/tests/pglite.mjs)
-- e no psql (run.sh). Cada verificação levanta erro se falhar; as linhas
-- "ok" só aparecem quando passa. Cada cenário roda em BEGIN/ROLLBACK.
--
-- repeat('a', 64) faz o papel do HMAC de um IP.

-- -----------------------------------------------------------------
-- P0 a tabela e a função só existem para o servidor
-- -----------------------------------------------------------------
DO $$
DECLARE
  v_papel text;
  v_acao text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.cadastro_tentativas'::regclass) THEN
    RAISE EXCEPTION 'P0: tabela sem RLS';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cadastro_tentativas') THEN
    RAISE EXCEPTION 'P0: a tabela não deveria ter policies';
  END IF;
  FOREACH v_papel IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_acao IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF has_table_privilege(v_papel, 'public.cadastro_tentativas', v_acao) THEN
        RAISE EXCEPTION 'P0: % tem % na tabela', v_papel, v_acao;
      END IF;
    END LOOP;
    IF has_function_privilege(v_papel, 'public.registrar_tentativa_cadastro(text)', 'EXECUTE') THEN
      RAISE EXCEPTION 'P0: % executa a função', v_papel;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('service_role', 'public.registrar_tentativa_cadastro(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P0: service_role não executa a função';
  END IF;
END $$;

-- E na prática, não só na lista de permissões
DO $$
DECLARE
  v_papel text;
BEGIN
  FOREACH v_papel IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    EXECUTE format('SET LOCAL ROLE %I', v_papel);
    BEGIN
      PERFORM public.registrar_tentativa_cadastro(repeat('a', 64));
      RAISE EXCEPTION 'P0: % chamou a função', v_papel;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      PERFORM 1 FROM public.cadastro_tentativas;
      RAISE EXCEPTION 'P0: % leu a tabela', v_papel;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RESET ROLE;
  END LOOP;
END $$;
SELECT 'P0 anon e authenticated não leem a tabela nem chamam a função; service_role chama' AS ok;

-- -----------------------------------------------------------------
-- P1 5 por hora por IP; a 6ª é recusada, não é gravada e diz quanto esperar;
-- outro IP não é afetado
-- -----------------------------------------------------------------
BEGIN;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  r jsonb;
BEGIN
  FOR i IN 1..5 LOOP
    r := public.registrar_tentativa_cadastro(repeat('a', 64));
    IF r <> '{"permitido": true, "motivo": null, "aguardar_segundos": 0}'::jsonb THEN
      RAISE EXCEPTION 'P1: tentativa % devolveu %', i, r;
    END IF;
  END LOOP;
  FOR i IN 1..3 LOOP
    r := public.registrar_tentativa_cadastro(repeat('a', 64));
    IF (r->>'permitido')::boolean OR r->>'motivo' <> 'ip'
       OR (r->>'aguardar_segundos')::int NOT BETWEEN 3590 AND 3600 THEN
      RAISE EXCEPTION 'P1: a tentativa extra % devolveu %', i, r;
    END IF;
  END LOOP;
  r := public.registrar_tentativa_cadastro(repeat('b', 64));
  IF NOT (r->>'permitido')::boolean THEN
    RAISE EXCEPTION 'P1: outro IP foi barrado: %', r;
  END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.cadastro_tentativas) <> 6 THEN
    RAISE EXCEPTION 'P1: % linhas (esperado 6: recusadas não gravam)', (SELECT count(*) FROM public.cadastro_tentativas);
  END IF;
END $$;
ROLLBACK;
SELECT 'P1 5 tentativas por hora por IP, recusadas não gravam, outro IP passa' AS ok;

-- -----------------------------------------------------------------
-- P2 a janela anda: libera quando a mais antiga completa 1 hora
-- -----------------------------------------------------------------
BEGIN;
DO $$
DECLARE
  r jsonb;
BEGIN
  INSERT INTO public.cadastro_tentativas (ip_hash, criado_em)
  SELECT repeat('a', 64), clock_timestamp() - m * interval '1 minute' FROM unnest(ARRAY[59, 40, 30, 20, 10]) m;
  r := public.registrar_tentativa_cadastro(repeat('a', 64));
  IF (r->>'permitido')::boolean OR (r->>'aguardar_segundos')::int NOT BETWEEN 50 AND 60 THEN
    RAISE EXCEPTION 'P2: com 5 na última hora devolveu %', r;
  END IF;

  UPDATE public.cadastro_tentativas SET criado_em = criado_em - interval '2 minutes';
  r := public.registrar_tentativa_cadastro(repeat('a', 64));
  IF NOT (r->>'permitido')::boolean THEN
    RAISE EXCEPTION 'P2: a mais antiga saiu da janela e não liberou: %', r;
  END IF;
  r := public.registrar_tentativa_cadastro(repeat('a', 64));
  IF (r->>'permitido')::boolean THEN
    RAISE EXCEPTION 'P2: liberou mais de uma vaga: %', r;
  END IF;
END $$;
ROLLBACK;
SELECT 'P2 a janela de 1 hora anda e libera uma vaga por vez' AS ok;

-- -----------------------------------------------------------------
-- P3 teto de 30 por dia somando todos os IPs (e quem não tem IP)
-- -----------------------------------------------------------------
BEGIN;
DO $$
DECLARE
  r jsonb;
BEGIN
  FOR i IN 1..30 LOOP
    r := public.registrar_tentativa_cadastro(CASE WHEN i % 3 = 0 THEN NULL ELSE md5(i::text) || md5(i::text) END);
    IF NOT (r->>'permitido')::boolean THEN
      RAISE EXCEPTION 'P3: a tentativa % foi barrada: %', i, r;
    END IF;
  END LOOP;
  r := public.registrar_tentativa_cadastro(repeat('c', 64));
  IF (r->>'permitido')::boolean OR r->>'motivo' <> 'dia'
     OR (r->>'aguardar_segundos')::int NOT BETWEEN 86390 AND 86400 THEN
    RAISE EXCEPTION 'P3: a 31ª (IP novo) devolveu %', r;
  END IF;
  r := public.registrar_tentativa_cadastro(NULL);
  IF (r->>'permitido')::boolean THEN
    RAISE EXCEPTION 'P3: a 31ª (sem IP) passou: %', r;
  END IF;
  -- A saída documentada no cabeçalho da migração
  DELETE FROM public.cadastro_tentativas;
  IF NOT (public.registrar_tentativa_cadastro(repeat('c', 64))->>'permitido')::boolean THEN
    RAISE EXCEPTION 'P3: apagar as tentativas não liberou';
  END IF;
END $$;
ROLLBACK;
SELECT 'P3 teto de 30 por dia vale para qualquer IP e para quem não tem IP; DELETE zera' AS ok;

-- -----------------------------------------------------------------
-- P4 as velhas são apagadas sozinhas, inclusive numa chamada recusada
-- -----------------------------------------------------------------
BEGIN;
DO $$
DECLARE
  r jsonb;
BEGIN
  INSERT INTO public.cadastro_tentativas (ip_hash, criado_em)
  SELECT repeat('d', 64), clock_timestamp() - interval '25 hours' FROM generate_series(1, 40);
  INSERT INTO public.cadastro_tentativas (ip_hash, criado_em)
  SELECT repeat('a', 64), clock_timestamp() - interval '23 hours' FROM generate_series(1, 2);
  r := public.registrar_tentativa_cadastro(repeat('a', 64));
  IF NOT (r->>'permitido')::boolean THEN
    RAISE EXCEPTION 'P4: linhas velhas contaram no teto: %', r;
  END IF;
  IF (SELECT count(*) FROM public.cadastro_tentativas) <> 3 THEN
    RAISE EXCEPTION 'P4: sobraram % linhas (esperado 3)', (SELECT count(*) FROM public.cadastro_tentativas);
  END IF;

  INSERT INTO public.cadastro_tentativas (ip_hash) SELECT repeat('a', 64) FROM generate_series(1, 5);
  INSERT INTO public.cadastro_tentativas (ip_hash, criado_em) VALUES (repeat('d', 64), clock_timestamp() - interval '2 days');
  r := public.registrar_tentativa_cadastro(repeat('a', 64));
  IF (r->>'permitido')::boolean OR EXISTS (SELECT 1 FROM public.cadastro_tentativas WHERE ip_hash = repeat('d', 64)) THEN
    RAISE EXCEPTION 'P4: a chamada recusada não limpou (%)', r;
  END IF;
END $$;
ROLLBACK;
SELECT 'P4 tentativas com mais de 24 h são apagadas a cada chamada' AS ok;

-- -----------------------------------------------------------------
-- P5 um IP em texto não entra na tabela
-- -----------------------------------------------------------------
BEGIN;
DO $$ BEGIN
  BEGIN
    PERFORM public.registrar_tentativa_cadastro('203.0.113.7');
    RAISE EXCEPTION 'P5: aceitou um IP em texto';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
ROLLBACK;
SELECT 'P5 a tabela recusa IP em texto, só aceita o HMAC' AS ok;

-- -----------------------------------------------------------------
-- P6 uma decisão por vez: a função segura a trava até o fim da transação
-- (chamadas simultâneas de verdade não cabem no PGlite, que tem 1 conexão)
-- -----------------------------------------------------------------
BEGIN;
SELECT public.registrar_tentativa_cadastro(repeat('a', 64));
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_locks
                  WHERE locktype = 'advisory' AND classid = 20261223 AND objid = 1
                    AND mode = 'ExclusiveLock' AND granted AND pid = pg_backend_pid()) THEN
    RAISE EXCEPTION 'P6: a trava não ficou presa';
  END IF;
END $$;
ROLLBACK;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND classid = 20261223 AND pid = pg_backend_pid()) THEN
    RAISE EXCEPTION 'P6: a trava sobrou depois da transação';
  END IF;
END $$;
SELECT 'P6 a trava vale durante a transação e some no fim' AS ok;

-- -----------------------------------------------------------------
-- P7 a mesma empresa não entra com outra pontuação; CNPJ de tamanho errado
-- (empresas de teste) não é afetado
-- -----------------------------------------------------------------
BEGIN;
DO $$
DECLARE
  v_cnpj text;
BEGIN
  INSERT INTO public.tenants (nome_fantasia, cnpj) VALUES ('Um', '12.345.678/0001-95'), ('Dois', '12.ABC.345/01DE-35');
  FOREACH v_cnpj IN ARRAY ARRAY['12.345.678/0001-95', '12345678000195', '12 345 678 0001 95', '12abc34501de35'] LOOP
    BEGIN
      INSERT INTO public.tenants (nome_fantasia, cnpj) VALUES ('Repetida', v_cnpj);
      RAISE EXCEPTION 'P7: aceitou repetido: %', v_cnpj;
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
  END LOOP;
  INSERT INTO public.tenants (nome_fantasia, cnpj) VALUES ('Teste 1', '3-3'), ('Teste 2', '33');
END $$;
ROLLBACK;
SELECT 'P7 o mesmo CNPJ com outra pontuação é recusado (23505)' AS ok;
