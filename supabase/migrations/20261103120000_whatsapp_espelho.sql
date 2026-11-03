-- =====================================================
-- FASE 21 - WhatsApp "Espelho" (fase 2 da ARQUITETURA-WHATSAPP-IA.md)
-- =====================================================
-- Execute no Supabase Dashboard > SQL Editor (arquivo inteiro, sem seleção).
-- Idempotente e só aditiva: pode rodar mais de uma vez, não apaga nem
-- renomeia nada. Rode ANTES de publicar a nova versão da função wa-webhook.
--
-- O que entra:
-- 1. normalizar_e164(): telefone em formato internacional, só dígitos.
-- 2. clients.telefone_e164 (mantida por gatilho), opt_in_em e opt_out_em.
-- 3. whatsapp_contas: liga o phone_number_id da Meta a uma empresa.
-- 4. whatsapp_mensagens: espelho das conversas (cliente e equipe).
-- 5. wa_registrar_mensagem(): único caminho de gravação, só para o servidor.
-- 6. Realtime em projects, project_eventos e whatsapp_mensagens.
--
-- Nada aqui envia mensagem ao cliente.
--
-- REGRA DO E164 (normalizar_e164)
-- - Tira tudo que não é dígito e os zeros à esquerda ("0" de longa distância,
--   "00" internacional).
-- - Telefone digitado no app (p_internacional = false):
--     10 ou 11 dígitos  -> número nacional com DDD: recebe o DDI 55
--                          "(31) 99999-0000" -> 5531999990000
--     12 ou 13 dígitos começando com 55 -> já tem o DDI
--     começa com "+" ou "00"            -> número de outro país, fica como está
--     qualquer outra coisa (sem DDD, curto demais) -> NULL (não casa com nada)
-- - Número que vem da Meta (p_internacional = true): já vem com o DDI.
-- - Brasil: celular antigo sem o 9º dígito (55 + DDD + 8 dígitos começando
--   com 6, 7, 8 ou 9) ganha o 9. A Meta ainda entrega alguns números assim
--   (wa_id de contas antigas), e a loja também tem cadastros antigos. Fixo
--   (8 dígitos começando com 2 a 5) fica com 12 dígitos.
-- - Brasil fora dos padrões de celular (55 DD 9 + 8) ou fixo (55 DD [2-5] + 7)
--   vira NULL. Outros países: 8 a 15 dígitos.
-- - Não trata código de operadora ("0 21 31 ...").
--
-- DUPLICADOS (mesmo telefone_e164 em dois clientes da mesma empresa)
-- O índice por (tenant_id, telefone_e164) é COMUM, não único. Motivo: hoje o
-- wizard de Nova Visita (salvar_briefing) e o Novo contato (criar_lead) criam
-- um cliente novo a cada briefing, então um cliente que volta para um segundo
-- projeto já tem dois cadastros com o mesmo número. Um índice único faria
-- esses dois fluxos darem erro. Para o WhatsApp, quando há duplicado, a
-- mensagem vai para o cliente que tem o card aberto (não concluído) mais
-- recente; empatando, para o cadastro mais novo. A consulta do fim do arquivo
-- lista os duplicados para conferência. Quando o app passar a reaproveitar o
-- cliente pelo telefone, dá para trocar por um índice único.
--
-- QUAL CARD RECEBE A MENSAGEM
-- - O projeto mais recente (created_at) do cliente que não está em
--   'concluido'.
-- - Mensagem do cliente sem card aberto (cliente novo, ou todos os projetos
--   concluídos): cria um card em 'novo_contato' (e o cliente, se for número
--   novo), com origem 'whatsapp'.
-- - Mensagem da equipe (echo) nunca cria card nem cliente: sem card aberto,
--   fica gravada só no cliente (ou solta, se o número não é cliente). Quando o
--   número virar cliente, essas mensagens soltas são ligadas a ele.
-- - Reação, mensagem de sistema e tipo não suportado ficam gravadas, mas não
--   criam card, não mexem nos relógios e não entram na linha do tempo.
-- =====================================================

-- -----------------------------------------------------
-- 1. Normalização do telefone
-- -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalizar_e164(p_telefone text, p_internacional boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
DECLARE
  v_bruto text := btrim(COALESCE(p_telefone, ''));
  v_intl boolean := COALESCE(p_internacional, false) OR v_bruto LIKE '+%' OR v_bruto LIKE '00%';
  v_d text := ltrim(regexp_replace(v_bruto, '\D', '', 'g'), '0');
BEGIN
  IF v_d = '' THEN
    RETURN NULL;
  END IF;

  IF NOT v_intl THEN
    IF length(v_d) IN (10, 11) THEN
      v_d := '55' || v_d;
    ELSIF NOT (length(v_d) IN (12, 13) AND v_d LIKE '55%') THEN
      RETURN NULL;
    END IF;
  END IF;

  IF v_d LIKE '55%' THEN
    -- Celular sem o 9º dígito
    IF v_d ~ '^55[1-9]{2}[6-9][0-9]{7}$' THEN
      v_d := substr(v_d, 1, 4) || '9' || substr(v_d, 5);
    END IF;
    IF v_d ~ '^55[1-9]{2}9[0-9]{8}$' OR v_d ~ '^55[1-9]{2}[2-5][0-9]{7}$' THEN
      RETURN v_d;
    END IF;
    RETURN NULL;
  END IF;

  IF length(v_d) BETWEEN 8 AND 15 THEN
    RETURN v_d;
  END IF;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.normalizar_e164(text, boolean) IS
  'Telefone em E.164 só com dígitos (5531999990000). Regras no cabeçalho da migração 20261103120000.';

-- Telefone legível para o cadastro criado pelo WhatsApp: "(31) 99999-0000"
CREATE OR REPLACE FUNCTION public.formatar_telefone_e164(p_e164 text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_e164 ~ '^55[0-9]{2}9[0-9]{8}$'
      THEN '(' || substr(p_e164, 3, 2) || ') ' || substr(p_e164, 5, 5) || '-' || substr(p_e164, 10)
    WHEN p_e164 ~ '^55[0-9]{10}$'
      THEN '(' || substr(p_e164, 3, 2) || ') ' || substr(p_e164, 5, 4) || '-' || substr(p_e164, 9)
    WHEN p_e164 IS NOT NULL THEN '+' || p_e164
  END
$$;

-- -----------------------------------------------------
-- 2. Colunas novas em clients
-- -----------------------------------------------------
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS telefone_e164 text;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS opt_in_em timestamptz;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS opt_out_em timestamptz;

COMMENT ON COLUMN public.clients.telefone_e164 IS
  'Telefone normalizado (só dígitos, com DDI). Mantido pelo gatilho clients_telefone_e164; não edite à mão.';
COMMENT ON COLUMN public.clients.opt_in_em IS 'Quando o cliente autorizou receber follow-up pelo WhatsApp.';
COMMENT ON COLUMN public.clients.opt_out_em IS 'Quando o cliente pediu para não receber mais mensagens.';

-- Recalcula em todo INSERT/UPDATE (não só quando muda o telefone): assim
-- ninguém consegue gravar um telefone_e164 diferente do telefone pela API.
CREATE OR REPLACE FUNCTION public.clients_telefone_e164()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.telefone_e164 := public.normalizar_e164(NEW.telefone);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS clients_telefone_e164 ON public.clients;
CREATE TRIGGER clients_telefone_e164
  BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW
  EXECUTE FUNCTION public.clients_telefone_e164();

-- Preenche os cadastros existentes
UPDATE public.clients
   SET telefone_e164 = public.normalizar_e164(telefone)
 WHERE telefone_e164 IS DISTINCT FROM public.normalizar_e164(telefone);

-- Índice comum (ver DUPLICADOS no cabeçalho)
CREATE INDEX IF NOT EXISTS clients_tenant_e164_idx
  ON public.clients (tenant_id, telefone_e164)
  WHERE telefone_e164 IS NOT NULL;

-- -----------------------------------------------------
-- 3. Contas de WhatsApp de cada empresa
-- -----------------------------------------------------
-- O token do provedor NÃO fica aqui (vai para o Vault / segredos da função).
CREATE TABLE IF NOT EXISTS public.whatsapp_contas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  waba_id text,
  provedor text NOT NULL DEFAULT '360dialog',
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_contas_phone_number_id_key UNIQUE (phone_number_id),
  CONSTRAINT whatsapp_contas_provedor_check CHECK (provedor IN ('360dialog', 'meta'))
);

COMMENT ON TABLE public.whatsapp_contas IS
  'Número de WhatsApp (phone_number_id da Meta) de cada empresa. Cadastro pelo SQL Editor; o admin só liga/desliga (ativo).';

CREATE INDEX IF NOT EXISTS whatsapp_contas_tenant_idx ON public.whatsapp_contas (tenant_id);

-- RLS: o tenant lê a própria conta; só o admin altera, e só a coluna ativo
-- (desligar o espelho). Criar ou trocar o phone_number_id fica com o servidor:
-- uma empresa não pode "registrar" o número de outra e passar a receber as
-- conversas dela.
ALTER TABLE public.whatsapp_contas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "whatsapp_contas_select" ON public.whatsapp_contas;
CREATE POLICY "whatsapp_contas_select" ON public.whatsapp_contas
  FOR SELECT TO authenticated
  USING (tenant_id = public.auth_tenant_id());

DROP POLICY IF EXISTS "whatsapp_contas_update_admin" ON public.whatsapp_contas;
CREATE POLICY "whatsapp_contas_update_admin" ON public.whatsapp_contas
  FOR UPDATE TO authenticated
  USING (tenant_id = public.auth_tenant_id() AND public.auth_is_admin())
  WITH CHECK (tenant_id = public.auth_tenant_id());

REVOKE ALL ON public.whatsapp_contas FROM anon, authenticated;
GRANT SELECT ON public.whatsapp_contas TO authenticated;
GRANT UPDATE (ativo) ON public.whatsapp_contas TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_contas TO service_role;

-- -----------------------------------------------------
-- 4. Espelho das conversas
-- -----------------------------------------------------
CREATE TABLE IF NOT EXISTS public.whatsapp_mensagens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wa_message_id text NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  -- Excluir o cliente apaga as conversas dele (LGPD)
  client_id uuid REFERENCES public.clients(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  -- Número do outro lado da conversa (o cliente), normalizado
  contato_e164 text,
  direcao text NOT NULL,
  autor text NOT NULL,
  tipo text NOT NULL DEFAULT 'text',
  texto text,
  midia_id text,
  -- Caminho no Storage privado (a cópia da mídia entra numa fase seguinte)
  midia_path text,
  enviada_em timestamptz NOT NULL DEFAULT now(),
  recebida_em timestamptz NOT NULL DEFAULT now(),
  raw jsonb,
  CONSTRAINT whatsapp_mensagens_wa_message_id_key UNIQUE (wa_message_id),
  CONSTRAINT whatsapp_mensagens_direcao_check CHECK (direcao IN ('entrada', 'saida')),
  CONSTRAINT whatsapp_mensagens_autor_check CHECK (autor IN ('cliente', 'equipe_app', 'sistema'))
);

COMMENT ON TABLE public.whatsapp_mensagens IS
  'Espelho das conversas de WhatsApp. Só o servidor grava (wa_registrar_mensagem); o app só lê.';
COMMENT ON COLUMN public.whatsapp_mensagens.autor IS
  'cliente (entrada) | equipe_app (resposta pelo app do WhatsApp, echo da coexistência) | sistema (enviada pela API)';

CREATE INDEX IF NOT EXISTS whatsapp_mensagens_projeto_idx
  ON public.whatsapp_mensagens (project_id, enviada_em DESC);
CREATE INDEX IF NOT EXISTS whatsapp_mensagens_tenant_idx
  ON public.whatsapp_mensagens (tenant_id, enviada_em DESC);
CREATE INDEX IF NOT EXISTS whatsapp_mensagens_cliente_idx
  ON public.whatsapp_mensagens (client_id, enviada_em DESC);
-- Mensagens soltas (número que ainda não é cliente)
CREATE INDEX IF NOT EXISTS whatsapp_mensagens_soltas_idx
  ON public.whatsapp_mensagens (tenant_id, contato_e164)
  WHERE client_id IS NULL;

-- RLS: o tenant lê; ninguém do app grava (sem policy de escrita e sem GRANT).
ALTER TABLE public.whatsapp_mensagens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "whatsapp_mensagens_select" ON public.whatsapp_mensagens;
CREATE POLICY "whatsapp_mensagens_select" ON public.whatsapp_mensagens
  FOR SELECT TO authenticated
  USING (tenant_id = public.auth_tenant_id());

REVOKE ALL ON public.whatsapp_mensagens FROM anon, authenticated;
GRANT SELECT ON public.whatsapp_mensagens TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.whatsapp_mensagens TO service_role;

-- -----------------------------------------------------
-- 5. Gravação de uma mensagem (chamada pela função wa-webhook)
-- -----------------------------------------------------
-- Texto curto para a linha do tempo e o card quando a mensagem não é texto
CREATE OR REPLACE FUNCTION public.wa_resumo_mensagem(p_tipo text, p_texto text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN COALESCE(p_tipo, 'text') IN ('text', 'button', 'interactive') THEN NULLIF(btrim(p_texto), '')
    ELSE '[' || CASE p_tipo
        WHEN 'audio' THEN 'Áudio'
        WHEN 'voice' THEN 'Áudio'
        WHEN 'image' THEN 'Foto'
        WHEN 'video' THEN 'Vídeo'
        WHEN 'document' THEN 'Documento'
        WHEN 'sticker' THEN 'Figurinha'
        WHEN 'location' THEN 'Localização'
        WHEN 'contacts' THEN 'Contato'
        ELSE 'Mensagem'
      END || ']' || COALESCE(' ' || NULLIF(btrim(p_texto), ''), '')
  END
$$;

CREATE OR REPLACE FUNCTION public.wa_registrar_mensagem(
  p_phone_number_id text,
  p_wa_message_id text,
  p_direcao text,
  p_autor text,
  p_contato text,
  p_tipo text DEFAULT 'text',
  p_texto text DEFAULT NULL,
  p_midia_id text DEFAULT NULL,
  p_enviada_em timestamptz DEFAULT NULL,
  p_nome_contato text DEFAULT NULL,
  p_raw jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_e164 text := public.normalizar_e164(p_contato, true);
  v_quando timestamptz := LEAST(COALESCE(p_enviada_em, now()), now());
  v_tipo text := COALESCE(NULLIF(btrim(p_tipo), ''), 'text');
  -- Reação, aviso de sistema e tipo não suportado não pedem resposta
  v_conta_contato boolean := COALESCE(NULLIF(btrim(p_tipo), ''), 'text') NOT IN ('reaction', 'system', 'unsupported', 'ephemeral');
  v_origem_antes text := COALESCE(current_setting('arquiteck.origem', true), '');
  v_msg uuid;
  v_client uuid;
  v_project uuid;
  v_card_novo boolean := false;
  v_nome text;
BEGIN
  IF NULLIF(btrim(p_wa_message_id), '') IS NULL THEN
    RAISE EXCEPTION 'wa_message_id é obrigatório' USING ERRCODE = '22023';
  END IF;
  IF p_direcao IS NULL OR p_direcao NOT IN ('entrada', 'saida') THEN
    RAISE EXCEPTION 'Direção inválida: %', p_direcao USING ERRCODE = '22023';
  END IF;
  IF p_autor IS NULL OR p_autor NOT IN ('cliente', 'equipe_app', 'sistema')
     OR (p_direcao = 'entrada') <> (p_autor = 'cliente') THEN
    RAISE EXCEPTION 'Autor % não combina com a direção %', p_autor, p_direcao USING ERRCODE = '22023';
  END IF;

  -- Empresa dona do número. Número não cadastrado (ou desligado): não grava.
  SELECT c.tenant_id INTO v_tenant
    FROM public.whatsapp_contas c
   WHERE c.phone_number_id = p_phone_number_id AND c.ativo;
  IF v_tenant IS NULL THEN
    RETURN jsonb_build_object('status', 'conta_desconhecida');
  END IF;

  -- Uma mensagem por vez por contato: a Meta manda rajadas e reenvia em
  -- paralelo; sem isso, duas mensagens de um número novo criariam dois cards.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('wa:' || v_tenant::text || ':' || COALESCE(v_e164, p_wa_message_id), 0)
  );

  -- Idempotência: se a mensagem já existe, não faz mais nada
  INSERT INTO public.whatsapp_mensagens (
    wa_message_id, tenant_id, contato_e164, direcao, autor, tipo, texto,
    midia_id, enviada_em, raw
  )
  VALUES (
    p_wa_message_id, v_tenant, v_e164, p_direcao, p_autor, v_tipo, NULLIF(p_texto, ''),
    NULLIF(p_midia_id, ''), v_quando, p_raw
  )
  ON CONFLICT (wa_message_id) DO NOTHING
  RETURNING id INTO v_msg;

  IF v_msg IS NULL THEN
    RETURN jsonb_build_object('status', 'repetida');
  END IF;

  -- Cliente pelo número. Com cadastro duplicado, fica o que tem o card
  -- aberto mais recente; empatando, o cadastro mais novo.
  IF v_e164 IS NOT NULL THEN
    SELECT c.id INTO v_client
      FROM public.clients c
     WHERE c.tenant_id = v_tenant AND c.telefone_e164 = v_e164
     ORDER BY (
               SELECT max(p.created_at) FROM public.projects p
                WHERE p.client_id = c.id AND p.status <> 'concluido'
             ) DESC NULLS LAST,
             c.created_at DESC NULLS LAST,
             c.id
     LIMIT 1;
  END IF;

  -- Card: o projeto mais recente do cliente que não está concluído
  IF v_client IS NOT NULL THEN
    SELECT p.id INTO v_project
      FROM public.projects p
     WHERE p.client_id = v_client AND p.tenant_id = v_tenant AND p.status <> 'concluido'
     ORDER BY p.created_at DESC NULLS LAST, p.id
     LIMIT 1;
  END IF;

  -- Cliente escreveu e não tem card aberto: cria (cliente +) card em Novo
  -- contato, como o criar_lead, mas com origem whatsapp no histórico.
  IF p_direcao = 'entrada' AND v_conta_contato AND v_e164 IS NOT NULL AND v_project IS NULL THEN
    PERFORM set_config('arquiteck.origem', 'whatsapp', true);
    PERFORM set_config('arquiteck.motivo', 'Primeira mensagem pelo WhatsApp', true);

    IF v_client IS NULL THEN
      v_nome := left(COALESCE(NULLIF(btrim(p_nome_contato), ''), 'WhatsApp ' || public.formatar_telefone_e164(v_e164)), 120);
      INSERT INTO public.clients (tenant_id, nome, telefone)
      VALUES (v_tenant, v_nome, public.formatar_telefone_e164(v_e164))
      RETURNING id INTO v_client;
    END IF;

    INSERT INTO public.projects (tenant_id, client_id, titulo_ambiente, status, ultimo_contato_cliente_at)
    VALUES (v_tenant, v_client, NULL, 'novo_contato'::public.project_status, v_quando)
    RETURNING id INTO v_project;
    v_card_novo := true;

    PERFORM set_config('arquiteck.origem', v_origem_antes, true);
    PERFORM set_config('arquiteck.motivo', '', true);
  END IF;

  UPDATE public.whatsapp_mensagens
     SET client_id = v_client, project_id = v_project
   WHERE id = v_msg;

  -- Mensagens soltas do mesmo número (ex.: a loja chamou antes de ser cliente)
  IF v_client IS NOT NULL THEN
    UPDATE public.whatsapp_mensagens
       SET client_id = v_client, project_id = COALESCE(project_id, v_project)
     WHERE tenant_id = v_tenant AND contato_e164 = v_e164 AND client_id IS NULL;
  END IF;

  IF v_project IS NOT NULL AND v_conta_contato THEN
    -- Relógios: só andam para a frente (reenvio atrasado não volta o relógio)
    IF p_direcao = 'entrada' THEN
      UPDATE public.projects
         SET ultimo_contato_cliente_at = GREATEST(ultimo_contato_cliente_at, v_quando)
       WHERE id = v_project;
    ELSE
      UPDATE public.projects
         SET ultimo_contato_nosso_at = GREATEST(ultimo_contato_nosso_at, v_quando)
       WHERE id = v_project;
    END IF;

    -- Linha do tempo: 'mensagem' (do cliente) ou 'resposta' (da equipe), na
    -- hora em que a mensagem foi enviada
    INSERT INTO public.project_eventos (tenant_id, project_id, tipo, mensagem, origem, criado_por, created_at)
    VALUES (
      v_tenant,
      v_project,
      CASE WHEN p_direcao = 'entrada' THEN 'mensagem' ELSE 'resposta' END,
      left(public.wa_resumo_mensagem(v_tipo, p_texto), 2000),
      'whatsapp',
      NULL,
      v_quando
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'gravada',
    'mensagem_id', v_msg,
    'client_id', v_client,
    'project_id', v_project,
    'card_criado', v_card_novo
  );
END;
$$;

COMMENT ON FUNCTION public.wa_registrar_mensagem(text, text, text, text, text, text, text, text, timestamptz, text, jsonb) IS
  'Grava uma mensagem do WhatsApp (idempotente) e atualiza card, relógios e linha do tempo. Só service_role.';

REVOKE ALL ON FUNCTION public.wa_registrar_mensagem(text, text, text, text, text, text, text, text, timestamptz, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wa_registrar_mensagem(text, text, text, text, text, text, text, text, timestamptz, text, jsonb)
  TO service_role;

-- -----------------------------------------------------
-- 6. Realtime (a RLS continua valendo para quem assina)
-- -----------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'Publicação supabase_realtime não existe: Realtime não habilitado.';
    RETURN;
  END IF;
  IF (SELECT puballtables FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RETURN;
  END IF;
  FOREACH t IN ARRAY ARRAY['projects', 'project_eventos', 'whatsapp_mensagens']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END
$$;

-- -----------------------------------------------------
-- 7. Conferência
-- -----------------------------------------------------
-- a) Telefones que não viraram e164 (corrigir o cadastro para o WhatsApp achar o cliente):
--    SELECT id, nome, telefone FROM public.clients
--     WHERE telefone IS NOT NULL AND btrim(telefone) <> '' AND telefone_e164 IS NULL;
-- b) Quem está no Realtime:
--    SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime';
--
-- Resultado: cadastros com o mesmo telefone na mesma empresa (ver DUPLICADOS
-- no cabeçalho). Zero linhas = nenhum duplicado.
SELECT c.tenant_id, c.telefone_e164, count(*) AS cadastros,
       string_agg(c.nome || ' (' || COALESCE(c.telefone, '') || ')', '; ' ORDER BY c.created_at) AS clientes
  FROM public.clients c
 WHERE c.telefone_e164 IS NOT NULL
 GROUP BY c.tenant_id, c.telefone_e164
HAVING count(*) > 1
 ORDER BY cadastros DESC;
