-- =====================================================
-- FASE 22 - Proteção do cadastro público de empresa
-- =====================================================
-- Execute no Supabase Dashboard > SQL Editor (arquivo inteiro, sem seleção).
-- Idempotente e só aditiva: pode rodar mais de uma vez e não apaga nada.
-- Pode rodar antes ou depois da função register-user: a versão antiga dela
-- ignora o que é criado aqui, e a nova funciona sem limite até este SQL rodar.
--
-- Problema: a register-user é pública e cria empresa + admin. Sem limite, um
-- robô cria empresas sem parar.
--
-- O que muda:
-- 1. cadastro_tentativas: uma linha por tentativa liberada nas últimas 24 h.
--    Não guarda o IP, só um HMAC dele, que não dá para reverter sem a chave.
-- 2. registrar_tentativa_cadastro(): registra a tentativa e diz se pode.
--    Limites: 5 por hora por IP e 30 por dia no total. Para mudar, edite as
--    constantes no começo da função e rode este arquivo de novo.
-- 3. tenants: o mesmo CNPJ com pontuação diferente passa a contar como
--    repetido (12.345.678/0001-95 e 12345678000195).
--
-- Bloqueou gente de verdade? Isto zera a contagem na hora:
--   DELETE FROM public.cadastro_tentativas;
-- =====================================================

-- -----------------------------------------------------
-- 1. Tentativas
-- -----------------------------------------------------
-- Só as liberadas entram e as velhas saem a cada chamada: a tabela nunca passa
-- do teto diário, nem durante um ataque. Por isso não tem índice.
CREATE TABLE IF NOT EXISTS public.cadastro_tentativas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- HMAC-SHA256 em hexadecimal; a conferência impede gravar um IP por engano.
  -- Nulo = IP não identificado (conta só no teto diário).
  ip_hash text CONSTRAINT cadastro_tentativas_ip_hash_check CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
  criado_em timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.cadastro_tentativas IS
  'Tentativas de cadastro de empresa liberadas nas últimas 24 h, para o limite da register-user. Sem IP, só o HMAC.';

-- RLS ligada e SEM policies: ninguém lê nem grava pela API. A única porta é a
-- função abaixo.
ALTER TABLE public.cadastro_tentativas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cadastro_tentativas FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------
-- 2. Registrar e decidir
-- -----------------------------------------------------
-- Devolve {"permitido": bool, "motivo": null|"ip"|"dia", "aguardar_segundos": int}.
-- Tentativa recusada não é gravada: insistir não aumenta a espera.
CREATE OR REPLACE FUNCTION public.registrar_tentativa_cadastro(p_ip_hash text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '3s'
AS $$
DECLARE
  c_max_por_ip  constant int := 5;
  c_janela_ip   constant interval := '1 hour';
  c_max_por_dia constant int := 30;
  c_janela_dia  constant interval := '24 hours';
  v_agora timestamptz;
  v_limite timestamptz; -- a tentativa que precisa sair da janela para liberar
  v_libera timestamptz;
  v_motivo text;
BEGIN
  -- Uma decisão por vez: sem isto, chamadas simultâneas contariam o mesmo
  -- total e passariam todas. Solta sozinho no fim da transação.
  PERFORM pg_advisory_xact_lock(20261223, 1);
  v_agora := clock_timestamp(); -- depois da espera; now() seria o do começo

  DELETE FROM public.cadastro_tentativas WHERE criado_em <= v_agora - c_janela_dia;

  IF p_ip_hash IS NOT NULL THEN
    SELECT criado_em INTO v_limite
      FROM public.cadastro_tentativas
     WHERE ip_hash = p_ip_hash AND criado_em > v_agora - c_janela_ip
     ORDER BY criado_em DESC
    OFFSET c_max_por_ip - 1 LIMIT 1;
    IF FOUND THEN
      v_motivo := 'ip';
      v_libera := v_limite + c_janela_ip;
    END IF;
  END IF;

  IF v_motivo IS NULL THEN
    SELECT criado_em INTO v_limite
      FROM public.cadastro_tentativas
     ORDER BY criado_em DESC
    OFFSET c_max_por_dia - 1 LIMIT 1;
    IF FOUND THEN
      v_motivo := 'dia';
      v_libera := v_limite + c_janela_dia;
    END IF;
  END IF;

  IF v_motivo IS NOT NULL THEN
    RETURN jsonb_build_object(
      'permitido', false,
      'motivo', v_motivo,
      'aguardar_segundos', GREATEST(1, ceil(extract(epoch FROM v_libera - v_agora)))::int
    );
  END IF;

  INSERT INTO public.cadastro_tentativas (ip_hash, criado_em) VALUES (p_ip_hash, v_agora);
  RETURN jsonb_build_object('permitido', true, 'motivo', NULL, 'aguardar_segundos', 0);
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_tentativa_cadastro(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_tentativa_cadastro(text) TO service_role;

-- -----------------------------------------------------
-- 3. O mesmo CNPJ não entra duas vezes com pontuação diferente
-- -----------------------------------------------------
-- O UNIQUE de tenants.cnpj compara o texto exato. Este índice compara só
-- letras e números, sem alterar nenhuma linha. Valores que não têm 14
-- caracteres (empresas de teste) ficam de fora. Se já houver CNPJ repetido, o
-- índice não é criado e a conferência abaixo mostra quantos são: resolva e
-- rode de novo.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.tenants
     WHERE length(regexp_replace(cnpj, '[^0-9A-Za-z]', '', 'g')) = 14
     GROUP BY upper(regexp_replace(cnpj, '[^0-9A-Za-z]', '', 'g'))
    HAVING count(*) > 1
  ) THEN
    RAISE WARNING 'Há CNPJ repetido com pontuação diferente em tenants: índice não criado.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS tenants_cnpj_sem_pontuacao_key
      ON public.tenants (upper(regexp_replace(cnpj, '[^0-9A-Za-z]', '', 'g')))
      WHERE length(regexp_replace(cnpj, '[^0-9A-Za-z]', '', 'g')) = 14;
  END IF;
END
$$;

-- A API enxerga a função nova na hora, sem esperar o cache
NOTIFY pgrst, 'reload schema';

-- -----------------------------------------------------
-- 4. Conferência
-- -----------------------------------------------------
-- Deve retornar 1 linha: true, true, true, 0
SELECT
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.cadastro_tentativas'::regclass) AS tabela_com_rls,
  has_function_privilege('service_role', 'public.registrar_tentativa_cadastro(text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.registrar_tentativa_cadastro(text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.registrar_tentativa_cadastro(text)', 'EXECUTE') AS funcao_so_do_servidor,
  to_regclass('public.tenants_cnpj_sem_pontuacao_key') IS NOT NULL AS indice_do_cnpj,
  (SELECT count(*) FROM (
     SELECT 1 FROM public.tenants
      WHERE length(regexp_replace(cnpj, '[^0-9A-Za-z]', '', 'g')) = 14
      GROUP BY upper(regexp_replace(cnpj, '[^0-9A-Za-z]', '', 'g'))
     HAVING count(*) > 1
   ) r) AS cnpjs_repetidos;
