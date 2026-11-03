-- Testes do espelho do WhatsApp (migração 20261103120000).
-- SQL puro, sem comandos do psql: roda no PGlite (supabase/tests/pglite.mjs)
-- e no psql (run.sh). Cada verificação levanta erro se falhar; as linhas
-- "ok" só aparecem quando passa. Cada cenário roda em BEGIN/ROLLBACK.

-- -----------------------------------------------------------------
-- Dados: contas de WhatsApp e clientes com telefone
-- A: 'PNID-A' (ativa) e 'PNID-A-OFF' (desligada). B: 'PNID-B'.
-- O mesmo celular (31) 98888-7777 é cliente em A e em B.
-- -----------------------------------------------------------------
BEGIN;
INSERT INTO public.whatsapp_contas (tenant_id, phone_number_id, waba_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'PNID-A', 'WABA-A'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'PNID-B', 'WABA-B');
INSERT INTO public.whatsapp_contas (tenant_id, phone_number_id, ativo) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'PNID-A-OFF', false);
INSERT INTO public.clients (id, tenant_id, nome, telefone) VALUES
  ('c1000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000000', 'Carla de A', '(31) 98888-7777'),
  ('c1000000-0000-0000-0000-00000000000b', 'bbbbbbbb-0000-0000-0000-000000000000', 'Carla de B', '31 98888-7777'),
  -- celular antigo sem o 9º dígito no cadastro
  ('c2000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000000', 'Davi Antigo', '(31) 8777-6666'),
  -- só tem projeto concluído
  ('c3000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000000', 'Elisa Entregue', '+55 31 96666-5555');
INSERT INTO public.projects (id, tenant_id, client_id, titulo_ambiente, status, created_at) VALUES
  ('d1000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000000', 'c1000000-0000-0000-0000-00000000000a', 'Cozinha antiga', 'concluido', now() - interval '90 days'),
  ('d1000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000000', 'c1000000-0000-0000-0000-00000000000a', 'Closet', 'orcamento', now() - interval '20 days'),
  ('d1000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-000000000000', 'c1000000-0000-0000-0000-00000000000a', 'Banheiro', 'visita', now() - interval '5 days'),
  ('d1000000-0000-0000-0000-00000000000b', 'bbbbbbbb-0000-0000-0000-000000000000', 'c1000000-0000-0000-0000-00000000000b', 'Sala B', 'em_conversa', now() - interval '3 days'),
  ('d2000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000000', 'c2000000-0000-0000-0000-00000000000a', 'Quarto', 'producao', now() - interval '10 days'),
  ('d3000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000000', 'c3000000-0000-0000-0000-00000000000a', 'Varanda', 'concluido', now() - interval '60 days');
COMMIT;

-- -----------------------------------------------------------------
-- E1 normalização e164
-- -----------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('(31) 99999-0000', false, '5531999990000'),
      ('31999990000', false, '5531999990000'),
      ('31 9 9999-0000', false, '5531999990000'),
      ('+55 31 99999-0000', false, '5531999990000'),
      ('55 (31) 99999-0000', false, '5531999990000'),
      ('0 31 99999-0000', false, '5531999990000'),
      ('(31) 9999-0000', false, '5531999990000'),     -- celular sem o 9º dígito
      ('(31) 3333-4444', false, '553133334444'),      -- fixo fica com 12
      ('(55) 99999-0000', false, '5555999990000'),    -- DDD 55
      ('5531988887777', true, '5531988887777'),       -- wa_id da Meta
      ('553188887777', true, '5531988887777'),        -- wa_id antigo sem o 9
      ('+1 (415) 555-2671', false, '14155552671'),    -- outro país
      ('14155552671', true, '14155552671'),
      ('99999-0000', false, NULL),                    -- sem DDD
      ('(31) 1234-5678', false, NULL),                -- não é celular nem fixo
      ('abc', false, NULL),
      ('', false, NULL),
      (NULL, false, NULL)
    ) AS t(entrada, intl, esperado)
  LOOP
    IF public.normalizar_e164(r.entrada, r.intl) IS DISTINCT FROM r.esperado THEN
      RAISE EXCEPTION 'E1: normalizar_e164(%, %) = % (esperado %)',
        r.entrada, r.intl, public.normalizar_e164(r.entrada, r.intl), r.esperado;
    END IF;
  END LOOP;
  IF (SELECT telefone_e164 FROM public.clients WHERE id = 'c1000000-0000-0000-0000-00000000000b') <> '5531988887777'
     OR (SELECT telefone_e164 FROM public.clients WHERE id = 'c2000000-0000-0000-0000-00000000000a') <> '5531987776666' THEN
    RAISE EXCEPTION 'E1: gatilho não preencheu telefone_e164 no INSERT';
  END IF;
  IF public.formatar_telefone_e164('5531988887777') <> '(31) 98888-7777'
     OR public.formatar_telefone_e164('553133334444') <> '(31) 3333-4444' THEN
    RAISE EXCEPTION 'E1: formatar_telefone_e164';
  END IF;
END $$;
SELECT 'E1 normalização e164 cobre máscara, DDI, 0 de longa distância, 9º dígito, fixo e outro país' AS ok;

-- E2 o telefone_e164 acompanha o telefone e não pode ser forjado pelo app
BEGIN;
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
UPDATE public.clients SET telefone = '(31) 91234-5678' WHERE id = 'c2000000-0000-0000-0000-00000000000a';
UPDATE public.clients SET telefone_e164 = '5531988887777' WHERE id = 'c2000000-0000-0000-0000-00000000000a';
DO $$ BEGIN
  IF (SELECT telefone_e164 FROM public.clients WHERE id = 'c2000000-0000-0000-0000-00000000000a') <> '5531912345678' THEN
    RAISE EXCEPTION 'E2: telefone_e164 = % (esperado 5531912345678)',
      (SELECT telefone_e164 FROM public.clients WHERE id = 'c2000000-0000-0000-0000-00000000000a');
  END IF;
END $$;
ROLLBACK;
SELECT 'E2 telefone_e164 é recalculado no UPDATE e não aceita valor forjado' AS ok;

-- -----------------------------------------------------------------
-- W1-W3 número novo vira card; repetida não duplica; echo atualiza o nosso relógio
-- -----------------------------------------------------------------
BEGIN;
SET LOCAL role service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
CREATE TEMP TABLE r ON COMMIT DROP AS
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.novo.1', 'entrada', 'cliente', '5531985554444', 'text', 'oi',
                                    NULL, now() - interval '2 minutes', 'Fernanda Nova', '{"id":"wamid.novo.1"}'::jsonb) AS res;
RESET role;
DO $$
DECLARE
  v_res jsonb := (SELECT res FROM r);
  v_cli record;
  v_proj record;
BEGIN
  IF v_res->>'status' <> 'gravada' OR (v_res->>'card_criado')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'W1: retorno %', v_res;
  END IF;
  SELECT * INTO v_cli FROM public.clients WHERE id = (v_res->>'client_id')::uuid;
  IF v_cli.tenant_id <> 'aaaaaaaa-0000-0000-0000-000000000000' OR v_cli.nome <> 'Fernanda Nova'
     OR v_cli.telefone <> '(31) 98555-4444' OR v_cli.telefone_e164 <> '5531985554444' THEN
    RAISE EXCEPTION 'W1: cliente criado errado: %', row_to_json(v_cli);
  END IF;
  SELECT * INTO v_proj FROM public.projects WHERE id = (v_res->>'project_id')::uuid;
  IF v_proj.status <> 'novo_contato' OR v_proj.client_id <> v_cli.id OR v_proj.ultimo_contato_cliente_at IS NULL
     OR v_proj.tenant_id <> 'aaaaaaaa-0000-0000-0000-000000000000' THEN
    RAISE EXCEPTION 'W1: card criado errado: %', row_to_json(v_proj);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.project_eventos WHERE project_id = v_proj.id AND tipo = 'criado' AND origem = 'whatsapp')
     OR NOT EXISTS (SELECT 1 FROM public.project_eventos WHERE project_id = v_proj.id AND tipo = 'mensagem'
                      AND origem = 'whatsapp' AND mensagem = 'oi') THEN
    RAISE EXCEPTION 'W1: eventos do card: %',
      (SELECT json_agg(json_build_object('tipo', tipo, 'origem', origem, 'mensagem', mensagem)) FROM public.project_eventos WHERE project_id = v_proj.id);
  END IF;
  IF (SELECT count(*) FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.novo.1'
        AND project_id = v_proj.id AND client_id = v_cli.id AND direcao = 'entrada' AND autor = 'cliente'
        AND contato_e164 = '5531985554444' AND raw->>'id' = 'wamid.novo.1') <> 1 THEN
    RAISE EXCEPTION 'W1: mensagem não gravada como esperado';
  END IF;
END $$;
SELECT 'W1 número novo vira cliente + card em novo_contato, com eventos criado/mensagem origem whatsapp' AS ok;

-- W2 a mesma mensagem de novo (reenvio da Meta)
SET LOCAL role service_role;
CREATE TEMP TABLE r2 ON COMMIT DROP AS
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.novo.1', 'entrada', 'cliente', '5531985554444', 'text', 'oi',
                                    NULL, now(), 'Fernanda Nova', NULL) AS res;
RESET role;
DO $$ BEGIN
  IF (SELECT res->>'status' FROM r2) <> 'repetida' THEN RAISE EXCEPTION 'W2: retorno %', (SELECT res FROM r2); END IF;
  IF (SELECT count(*) FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.novo.1') <> 1
     OR (SELECT count(*) FROM public.clients WHERE telefone_e164 = '5531985554444') <> 1
     OR (SELECT count(*) FROM public.projects p JOIN public.clients c ON c.id = p.client_id WHERE c.telefone_e164 = '5531985554444') <> 1
     OR (SELECT count(*) FROM public.project_eventos WHERE project_id = (SELECT (res->>'project_id')::uuid FROM r) AND tipo = 'mensagem') <> 1 THEN
    RAISE EXCEPTION 'W2: reenvio duplicou algo';
  END IF;
END $$;
SELECT 'W2 mensagem repetida não duplica mensagem, cliente, card nem evento' AS ok;

-- W3 a equipe responde pelo app (echo)
SET LOCAL role service_role;
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.echo.1', 'saida', 'equipe_app', '553185554444', 'text',
                                    'Oi Fernanda! Já te ligo', NULL, now() - interval '1 minute');
RESET role;
DO $$
DECLARE
  v_proj uuid := (SELECT (res->>'project_id')::uuid FROM r);
BEGIN
  IF (SELECT ultimo_contato_nosso_at FROM public.projects WHERE id = v_proj) IS NULL
     OR (SELECT ultimo_contato_nosso_at < ultimo_contato_cliente_at FROM public.projects WHERE id = v_proj) THEN
    RAISE EXCEPTION 'W3: ultimo_contato_nosso_at não andou';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.project_eventos WHERE project_id = v_proj AND tipo = 'resposta'
                   AND origem = 'whatsapp' AND mensagem = 'Oi Fernanda! Já te ligo') THEN
    RAISE EXCEPTION 'W3: evento resposta não gravado';
  END IF;
  IF (SELECT count(*) FROM public.projects p JOIN public.clients c ON c.id = p.client_id WHERE c.telefone_e164 = '5531985554444') <> 1
     OR (SELECT project_id FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.echo.1') <> v_proj
     OR (SELECT autor FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.echo.1') <> 'equipe_app' THEN
    RAISE EXCEPTION 'W3: echo foi para o lugar errado';
  END IF;
END $$;
SELECT 'W3 echo (sem o 9º dígito no número) cai no mesmo card e atualiza ultimo_contato_nosso_at' AS ok;

-- W4 áudio do cliente
SET LOCAL role service_role;
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.audio.1', 'entrada', 'cliente', '5531985554444', 'audio', NULL, 'MEDIA-1', now());
RESET role;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.audio.1' AND tipo = 'audio'
                   AND midia_id = 'MEDIA-1' AND texto IS NULL AND midia_path IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.project_eventos WHERE project_id = (SELECT (res->>'project_id')::uuid FROM r)
                      AND tipo = 'mensagem' AND mensagem = '[Áudio]') THEN
    RAISE EXCEPTION 'W4: áudio';
  END IF;
END $$;
ROLLBACK;
SELECT 'W4 áudio grava midia_id e aparece como [Áudio] na linha do tempo' AS ok;

-- -----------------------------------------------------------------
-- W5 cliente existente: vai para o card aberto mais recente; o mesmo número em
-- outra empresa não vaza
-- -----------------------------------------------------------------
BEGIN;
SET LOCAL role service_role;
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.a.1', 'entrada', 'cliente', '5531988887777', 'text', 'Tudo certo com o banheiro?');
SELECT public.wa_registrar_mensagem('PNID-B', 'wamid.b.1', 'entrada', 'cliente', '5531988887777', 'text', 'Mensagem para B');
RESET role;
DO $$ BEGIN
  IF (SELECT project_id FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.a.1') <> 'd1000000-0000-0000-0000-0000000000a3'
     OR (SELECT tenant_id FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.a.1') <> 'aaaaaaaa-0000-0000-0000-000000000000' THEN
    RAISE EXCEPTION 'W5: mensagem de A não foi para o card aberto mais recente (Banheiro)';
  END IF;
  IF (SELECT project_id FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.b.1') <> 'd1000000-0000-0000-0000-00000000000b'
     OR (SELECT tenant_id FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.b.1') <> 'bbbbbbbb-0000-0000-0000-000000000000' THEN
    RAISE EXCEPTION 'W5: mensagem de B foi para o lugar errado';
  END IF;
  IF EXISTS (SELECT 1 FROM public.project_eventos WHERE project_id = 'd1000000-0000-0000-0000-00000000000b' AND mensagem = 'Tudo certo com o banheiro?')
     OR EXISTS (SELECT 1 FROM public.project_eventos e JOIN public.projects p ON p.id = e.project_id
                 WHERE p.tenant_id = 'aaaaaaaa-0000-0000-0000-000000000000' AND e.mensagem = 'Mensagem para B')
     OR (SELECT count(*) FROM public.clients WHERE telefone_e164 = '5531988887777') <> 2
     OR (SELECT count(*) FROM public.projects WHERE status = 'novo_contato') <> 0 THEN
    RAISE EXCEPTION 'W5: vazou entre empresas ou criou card à toa';
  END IF;
  IF (SELECT ultimo_contato_cliente_at FROM public.projects WHERE id = 'd1000000-0000-0000-0000-0000000000a2') IS NOT NULL THEN
    RAISE EXCEPTION 'W5: mexeu no card aberto mais antigo (Closet)';
  END IF;
END $$;
ROLLBACK;
SELECT 'W5 cliente existente vai para o card aberto mais recente; mesmo número em A e B não vaza' AS ok;

-- W6 cadastro antigo sem o 9º dígito é achado; cliente só com projeto concluído ganha card novo
BEGIN;
SET LOCAL role service_role;
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.davi.1', 'entrada', 'cliente', '5531987776666', 'text', 'Quando instala?');
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.elisa.1', 'entrada', 'cliente', '5531966665555', 'text', 'Quero outro móvel');
RESET role;
DO $$ BEGIN
  IF (SELECT project_id FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.davi.1') <> 'd2000000-0000-0000-0000-00000000000a' THEN
    RAISE EXCEPTION 'W6: cadastro sem o 9º dígito não foi achado';
  END IF;
  IF (SELECT count(*) FROM public.projects WHERE client_id = 'c3000000-0000-0000-0000-00000000000a') <> 2
     OR (SELECT p.status::text FROM public.whatsapp_mensagens m JOIN public.projects p ON p.id = m.project_id
          WHERE m.wa_message_id = 'wamid.elisa.1') <> 'novo_contato'
     OR (SELECT client_id FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.elisa.1') <> 'c3000000-0000-0000-0000-00000000000a'
     OR (SELECT count(*) FROM public.clients WHERE telefone_e164 = '5531966665555') <> 1 THEN
    RAISE EXCEPTION 'W6: cliente com tudo concluído não ganhou card novo (ou ganhou cadastro duplicado)';
  END IF;
END $$;
ROLLBACK;
SELECT 'W6 cadastro sem o 9º dígito casa; cliente só com projeto concluído ganha card novo, sem cadastro novo' AS ok;

-- -----------------------------------------------------------------
-- W7 echo para número que não é cliente: grava sem card; quando o número
-- escreve, vira cliente e a mensagem solta é ligada a ele
-- -----------------------------------------------------------------
BEGIN;
SET LOCAL role service_role;
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.echo.solto', 'saida', 'equipe_app', '5531944443333', 'text', 'Olá, aqui é da Primor');
RESET role;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.echo.solto' AND client_id IS NULL AND project_id IS NULL)
     OR EXISTS (SELECT 1 FROM public.clients WHERE telefone_e164 = '5531944443333') THEN
    RAISE EXCEPTION 'W7: echo de número desconhecido criou cliente/card ou não foi gravado';
  END IF;
END $$;
SET LOCAL role service_role;
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.resp.solto', 'entrada', 'cliente', '5531944443333', 'text', 'Oi! Quero orçamento');
RESET role;
DO $$ BEGIN
  IF (SELECT count(DISTINCT project_id) FROM public.whatsapp_mensagens
       WHERE wa_message_id IN ('wamid.echo.solto', 'wamid.resp.solto') AND project_id IS NOT NULL) <> 1
     OR (SELECT count(*) FROM public.whatsapp_mensagens WHERE contato_e164 = '5531944443333' AND client_id IS NULL) <> 0 THEN
    RAISE EXCEPTION 'W7: mensagem solta não foi ligada ao cliente novo';
  END IF;
  -- nome sem perfil no WhatsApp: usa o número
  IF (SELECT nome FROM public.clients WHERE telefone_e164 = '5531944443333') <> 'WhatsApp (31) 94444-3333' THEN
    RAISE EXCEPTION 'W7: nome do cliente sem perfil';
  END IF;
END $$;
ROLLBACK;
SELECT 'W7 echo para número que não é cliente grava sem card; vira do cliente quando ele escreve' AS ok;

-- -----------------------------------------------------------------
-- W8 phone_number_id desconhecido ou desligado não grava nada
-- -----------------------------------------------------------------
BEGIN;
SET LOCAL role service_role;
CREATE TEMP TABLE r8 ON COMMIT DROP AS
SELECT public.wa_registrar_mensagem('PNID-NAO-CADASTRADO', 'wamid.x.1', 'entrada', 'cliente', '5531985554444', 'text', 'oi') AS a,
       public.wa_registrar_mensagem('PNID-A-OFF', 'wamid.x.2', 'entrada', 'cliente', '5531985554444', 'text', 'oi') AS b;
RESET role;
DO $$ BEGIN
  IF (SELECT a->>'status' FROM r8) <> 'conta_desconhecida' OR (SELECT b->>'status' FROM r8) <> 'conta_desconhecida' THEN
    RAISE EXCEPTION 'W8: retorno %', (SELECT row_to_json(r8) FROM r8);
  END IF;
  IF EXISTS (SELECT 1 FROM public.whatsapp_mensagens WHERE wa_message_id IN ('wamid.x.1', 'wamid.x.2'))
     OR EXISTS (SELECT 1 FROM public.clients WHERE telefone_e164 = '5531985554444') THEN
    RAISE EXCEPTION 'W8: gravou algo para número não cadastrado/desligado';
  END IF;
END $$;
ROLLBACK;
SELECT 'W8 phone_number_id desconhecido ou desligado não grava em whatsapp_mensagens' AS ok;

-- -----------------------------------------------------------------
-- W9 reação não mexe em relógio nem linha do tempo; reenvio antigo não volta relógio
-- -----------------------------------------------------------------
BEGIN;
UPDATE public.projects SET ultimo_contato_cliente_at = now() - interval '1 hour', ultimo_contato_nosso_at = now() - interval '30 minutes'
 WHERE id = 'd1000000-0000-0000-0000-0000000000a3';
SET LOCAL role service_role;
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.reacao', 'entrada', 'cliente', '5531988887777', 'reaction', '👍');
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.velha', 'entrada', 'cliente', '5531988887777', 'text', 'mensagem de ontem',
                                    NULL, now() - interval '1 day');
RESET role;
DO $$ BEGIN
  IF (SELECT ultimo_contato_cliente_at > now() - interval '59 minutes' FROM public.projects WHERE id = 'd1000000-0000-0000-0000-0000000000a3') THEN
    RAISE EXCEPTION 'W9: reação ou mensagem antiga mexeu no relógio do cliente';
  END IF;
  IF EXISTS (SELECT 1 FROM public.project_eventos WHERE project_id = 'd1000000-0000-0000-0000-0000000000a3' AND mensagem = '👍')
     OR NOT EXISTS (SELECT 1 FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.reacao' AND project_id = 'd1000000-0000-0000-0000-0000000000a3') THEN
    RAISE EXCEPTION 'W9: reação deveria ser gravada no espelho, sem evento';
  END IF;
  IF (SELECT created_at::date FROM public.project_eventos WHERE mensagem = 'mensagem de ontem') <> (now() - interval '1 day')::date THEN
    RAISE EXCEPTION 'W9: evento deveria ficar na hora em que a mensagem foi enviada';
  END IF;
END $$;
ROLLBACK;
SELECT 'W9 reação não liga o relógio; reenvio atrasado não volta o relógio e o evento fica na hora da mensagem' AS ok;

-- W11 cadastro duplicado na mesma empresa: vai para o que tem card aberto
BEGIN;
INSERT INTO public.clients (id, tenant_id, nome, telefone, created_at) VALUES
  ('c4000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000000', 'Carla (cadastro repetido)', '31988887777', now());
SET LOCAL role service_role;
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.dup.1', 'entrada', 'cliente', '5531988887777', 'text', 'oi de novo');
RESET role;
DO $$ BEGIN
  IF (SELECT client_id FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.dup.1') <> 'c1000000-0000-0000-0000-00000000000a'
     OR (SELECT project_id FROM public.whatsapp_mensagens WHERE wa_message_id = 'wamid.dup.1') <> 'd1000000-0000-0000-0000-0000000000a3'
     OR EXISTS (SELECT 1 FROM public.projects WHERE client_id = 'c4000000-0000-0000-0000-00000000000a') THEN
    RAISE EXCEPTION 'W11: com duplicado, deveria ir para o cliente com card aberto';
  END IF;
END $$;
ROLLBACK;
SELECT 'W11 cadastro duplicado: a mensagem vai para o cliente com card aberto, sem card novo' AS ok;

-- W10 argumentos inválidos
DO $$ BEGIN
  BEGIN
    PERFORM public.wa_registrar_mensagem('PNID-A', 'wamid.inv.1', 'entrada', 'equipe_app', '5531985554444');
    RAISE EXCEPTION 'W10: aceitou entrada com autor equipe_app';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.wa_registrar_mensagem('PNID-A', '', 'entrada', 'cliente', '5531985554444');
    RAISE EXCEPTION 'W10: aceitou wa_message_id vazio';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;
SELECT 'W10 direção/autor incoerentes e id vazio são recusados' AS ok;

-- -----------------------------------------------------------------
-- S1 authenticated não escreve no espelho nem chama a função; B não lê A
-- -----------------------------------------------------------------
BEGIN;
SET LOCAL role service_role;
SELECT public.wa_registrar_mensagem('PNID-A', 'wamid.priv.a', 'entrada', 'cliente', '5531988887777', 'text', 'segredo de A');
SELECT public.wa_registrar_mensagem('PNID-B', 'wamid.priv.b', 'entrada', 'cliente', '5531988887777', 'text', 'segredo de B');
RESET role;
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.whatsapp_mensagens) <> 1
     OR (SELECT texto FROM public.whatsapp_mensagens) <> 'segredo de A' THEN
    RAISE EXCEPTION 'S1: membro de A deveria ler só a mensagem de A';
  END IF;
  BEGIN
    INSERT INTO public.whatsapp_mensagens (wa_message_id, tenant_id, direcao, autor)
    VALUES ('wamid.forjada', 'aaaaaaaa-0000-0000-0000-000000000000', 'entrada', 'cliente');
    RAISE EXCEPTION 'S1: authenticated inseriu em whatsapp_mensagens';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.whatsapp_mensagens SET texto = 'editado';
    RAISE EXCEPTION 'S1: authenticated editou whatsapp_mensagens';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.whatsapp_mensagens;
    RAISE EXCEPTION 'S1: authenticated apagou whatsapp_mensagens';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.wa_registrar_mensagem('PNID-A', 'wamid.forjada2', 'entrada', 'cliente', '5531985554444', 'text', 'oi');
    RAISE EXCEPTION 'S1: authenticated chamou wa_registrar_mensagem';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET role;
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.whatsapp_mensagens) <> 1
     OR (SELECT texto FROM public.whatsapp_mensagens) <> 'segredo de B' THEN
    RAISE EXCEPTION 'S1: admin de B deveria ler só a mensagem de B';
  END IF;
END $$;
RESET role;
SET LOCAL role anon;
DO $$ BEGIN
  PERFORM 1 FROM public.whatsapp_mensagens;
  RAISE EXCEPTION 'S1: anon leu whatsapp_mensagens';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
ROLLBACK;
SELECT 'S1 authenticated não grava/edita/apaga nem chama a função; cada empresa lê só as suas; anon não lê' AS ok;

-- S2 whatsapp_contas: lê a própria; só o admin liga/desliga; ninguém troca o número pelo app
BEGIN;
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
DO $$
DECLARE
  n int;
BEGIN
  IF (SELECT count(*) FROM public.whatsapp_contas) <> 2
     OR EXISTS (SELECT 1 FROM public.whatsapp_contas WHERE phone_number_id = 'PNID-B') THEN
    RAISE EXCEPTION 'S2: membro de A deveria ver só as 2 contas de A';
  END IF;
  UPDATE public.whatsapp_contas SET ativo = false WHERE phone_number_id = 'PNID-A';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'S2: membro (não admin) desligou a conta'; END IF;
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
DO $$
DECLARE
  n int;
BEGIN
  UPDATE public.whatsapp_contas SET ativo = false WHERE phone_number_id = 'PNID-A';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'S2: admin de A não conseguiu desligar a conta'; END IF;
  UPDATE public.whatsapp_contas SET ativo = false WHERE phone_number_id = 'PNID-B';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'S2: admin de A desligou a conta de B'; END IF;
  BEGIN
    UPDATE public.whatsapp_contas SET phone_number_id = 'PNID-B2' WHERE phone_number_id = 'PNID-A';
    RAISE EXCEPTION 'S2: admin trocou o phone_number_id pelo app';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.whatsapp_contas (tenant_id, phone_number_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'PNID-NOVO');
    RAISE EXCEPTION 'S2: admin cadastrou número pelo app';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK;
SELECT 'S2 whatsapp_contas: cada empresa lê a sua; só o admin liga/desliga; cadastro e troca de número só pelo servidor' AS ok;

-- -----------------------------------------------------------------
-- R1 Realtime e conferência de duplicados
-- -----------------------------------------------------------------
DO $$ BEGIN
  IF (SELECT count(*) FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
        AND tablename IN ('projects', 'project_eventos', 'whatsapp_mensagens')) <> 3 THEN
    RAISE EXCEPTION 'R1: tabelas fora do supabase_realtime';
  END IF;
  IF (SELECT count(*) FROM (
        SELECT 1 FROM public.clients WHERE telefone_e164 IS NOT NULL
         GROUP BY tenant_id, telefone_e164 HAVING count(*) > 1) d) <> 0 THEN
    RAISE EXCEPTION 'R1: o seed não deveria ter duplicados';
  END IF;
END $$;
SELECT 'R1 projects, project_eventos e whatsapp_mensagens no supabase_realtime (rodando a migração 2 vezes)' AS ok;

-- Limpa os dados deste arquivo (o banco de teste é descartável, mas deixa o
-- estado igual ao do seed para outros arquivos)
DELETE FROM public.whatsapp_contas;
DELETE FROM public.clients WHERE id IN ('c1000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-00000000000b',
                                        'c2000000-0000-0000-0000-00000000000a', 'c3000000-0000-0000-0000-00000000000a');
