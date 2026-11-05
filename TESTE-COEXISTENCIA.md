# Teste de coexistência do WhatsApp (Fase 1)

Objetivo: em 1 semana, no **número secundário** da Primor, descobrir se a integração oficial (coexistência via 360dialog)
atende a loja **antes** de mexer no número principal. Ver `ARQUITETURA-WHATSAPP-IA.md`.

Nada disso mexe no board: a função `wa-webhook` grava o que chega na tabela `whatsapp_webhook_log` e só leva
mensagens para o board quando o número estiver cadastrado em `whatsapp_contas` (fase 2, fim deste arquivo).

## Perguntas que o teste responde

| # | Pergunta | Como conferir |
|---|---|---|
| 1 | A mensagem do cliente chega ao Arquiteck? | Consulta A: linhas `messages` / `cliente` |
| 2 | A resposta digitada **no celular** chega? | Consulta A: linhas `smb_message_echoes` / `equipe_app` |
| 3 | A resposta digitada no **WhatsApp Web** chega? | Responder só pelo Web e ver se aparece em `smb_message_echoes` |
| 4 | A **IA da Meta** continua respondendo no app depois de conectar? | Olhar o app: o agente ainda aparece em Ferramentas e responde? |
| 5 | As respostas da IA da Meta chegam ao Arquiteck? | Consulta B: respostas que ninguém da equipe digitou |
| 6 | O histórico de 6 meses e os contatos foram importados? | Histórico: painel da 360dialog (cliente direto baixa por lá). Contatos: Consulta A, linhas `contato:*` |
| 7 | O que parou de funcionar no app? | Anotar: listas de transmissão, mensagens temporárias, aparelhos conectados, catálogo, etiquetas, respostas rápidas |
| 8 | Áudio e foto chegam? | Consulta A: tipos `audio` e `image` |

## Preparação (uma vez)

**Igor**
1. Número secundário no **WhatsApp Business** atualizado, com a **IA da Meta ativada** (Ferramentas → IA, com 1 item no catálogo).
2. Se o número é pouco usado, usar normalmente por alguns dias antes (números muito novos não entram na coexistência na hora).

**Gustavo**
1. Criar a conta na **360dialog** com os dados da Primor e o Gerenciador de Negócios da Meta da Primor.
2. Perguntar ao suporte da 360dialog, por escrito: *"Temos Meta Verified pago no número principal. Em coexistência, a assinatura e o selo continuam ativos?"*

**Banco e função (Gustavo, no Git Bash, na pasta do projeto atualizada)**
1. SQL Editor do Supabase: rodar `supabase/migrations/20261018120000_whatsapp_teste.sql` inteiro. Deve listar `whatsapp_webhook_log` e `whatsapp_teste_resumo`.
2. Publicar a função e criar a senha do webhook:
   ```bash
   npx supabase link --project-ref ladmjhgjlvjraxzyvrxq
   npx supabase functions deploy wa-webhook --no-verify-jwt
   TOKEN=$(openssl rand -hex 24)
   npx supabase secrets set WA_WEBHOOK_TOKEN=$TOKEN
   echo $TOKEN
   ```
   Guarde o valor que o `echo` mostrar: ele vai no webhook da 360dialog (próximo passo) e não deve ser compartilhado.
3. Endereço da função: `https://ladmjhgjlvjraxzyvrxq.supabase.co/functions/v1/wa-webhook`

## Conexão (Gustavo + Igor, juntos)

1. Antes de conectar, ativar a **IA da Meta** no número, para o teste reproduzir o número principal. Se a conexão der erro por causa dela, isso já é um resultado: anotar.
2. Na 360dialog, conectar o número secundário escolhendo **"conectar um número que já usa o app WhatsApp Business"** (coexistência), pela rota **com Facebook** (a rota de login com WhatsApp é Beta). O Igor confirma no celular, pelo QR code/aviso do app.
3. Aceitar a **importação do histórico** (tem que começar em até 24h). A 360dialog avisa que cliente direto, sem parceiro, baixa o histórico pelo painel dela, em vez de receber pelo webhook. Portanto, a falta de linha `history` na Consulta A **não** é falha: conferir no painel.
4. Pagar pelo **cartão** (Pix e boleto não têm reembolso, segundo a 360dialog). O canal só ativa depois do pagamento.
5. Configurar o webhook do número com o endereço da função e a senha:
   ```bash
   read -s D360_KEY
   curl -X POST https://waba-v2.360dialog.io/v1/configs/webhook \
     -H "D360-API-KEY: $D360_KEY" -H "Content-Type: application/json" \
     -d "{\"url\":\"https://ladmjhgjlvjraxzyvrxq.supabase.co/functions/v1/wa-webhook\",\"headers\":{\"Authorization\":\"Bearer $(cat ~/wa-webhook-token.txt)\"}}"
   ```
   O `read -s` espera você colar a chave da 360dialog, sem mostrá-la na tela. A documentação traz o exemplo com `Basic`; a função aceita `Bearer` e `Basic` com a mesma senha.
6. Mandar um "oi" de um WhatsApp pessoal para o número secundário e rodar a Consulta A. Deve aparecer uma linha `messages / cliente`.

## Durante a semana

Mandar mensagens de **WhatsApp pessoais** (nunca de clientes de verdade sem avisar) e responder de jeitos diferentes:
- só pelo **celular**;
- só pelo **WhatsApp Web**;
- deixar uma pergunta sem resposta para a **IA da Meta** responder;
- mandar um **áudio** e uma **foto**.

Anotar o horário de cada teste (ex.: "14:05 respondi pelo Web") para comparar com as consultas.

## Consultas (SQL Editor)

**A. Resumo do que chegou**
```sql
select * from whatsapp_teste_resumo;
```

**B. Linha do tempo das últimas 50 mensagens**
```sql
select recebido_em, campo, autor, tipo, de, para, left(texto, 80) as texto
from whatsapp_webhook_log
where campo in ('messages', 'smb_message_echoes')
order by recebido_em desc
limit 50;
```

**C. Algo inesperado chegou?**
```sql
select recebido_em, campo, tipo, texto, payload
from whatsapp_webhook_log
where autor = 'desconhecido' or tipo like 'erro:%'
order by recebido_em desc;
```

## Como decidir no fim

| Resultado | Decisão |
|---|---|
| 1, 2 e 3 ok, IA da Meta continua (4) | Conectar o número principal (depois da resposta da 360dialog sobre o Meta Verified) e seguir para a Fase 2 |
| 1 e 2 ok, **Web não gera echo** (3) | Seguir, mas a equipe precisa responder pelo celular ou usar o botão "Já respondi" no board quando responder pelo Web |
| **IA da Meta para** (4) | Escolher: manter a IA da Meta sem integração, ou integrar e trocar por uma IA própria de atendimento (custo e escopo à parte) |
| 1 ou 2 falham | Revisar a configuração com a 360dialog antes de qualquer outra coisa |

## Depois do teste

Desconectar o número secundário da 360dialog se não for usado (no app: Configurações → Conta → desconectar da plataforma) e apagar os dados do teste:
```sql
drop view if exists public.whatsapp_teste_resumo;
drop table if exists public.whatsapp_webhook_log;
```
Pode apagar mesmo com o espelho (fase 2) ligado: sem a tabela, a função só deixa de registrar o log.

## Fase 2: espelho no board

A partir da migração `20261103120000_whatsapp_espelho.sql`, a mesma função `wa-webhook`, além do log acima,
leva para o board as mensagens dos números **cadastrados e ativos** em `whatsapp_contas`:

- mensagem do cliente → conversa no card, "Último contato do cliente", evento `mensagem` (origem WhatsApp);
  número novo vira card em **Novo contato**;
- resposta da equipe pelo app (celular ou Web, se o teste mostrar que gera echo) → conversa no card,
  "Nosso último contato" (o relógio "Precisa responder" para sozinho), evento `resposta`;
- status, histórico e contatos continuam só no log. **Nada é enviado ao cliente.**

Número que não está em `whatsapp_contas` continua só no log, como no teste.

Cadastrar o número (SQL Editor, quando ele for conectado; o `phone_number_id` aparece no painel da 360dialog
e no campo `phone_number_id` da Consulta B):
```sql
insert into public.whatsapp_contas (tenant_id, phone_number_id, waba_id, provedor)
values ('<id da empresa em tenants>', '<phone_number_id>', '<waba_id>', '360dialog');
```
Desligar o espelho sem desconectar o número: `update public.whatsapp_contas set ativo = false where phone_number_id = '...';`

### Simulador

`supabase/functions/wa-webhook/simular.ts` manda para a função uma conversa curta, no formato da Meta:
cliente novo manda "oi", a equipe responde pelo app (echo), o cliente manda um áudio e o primeiro webhook é
reenviado igual (não pode duplicar). Ele não é publicado com a função.

1. No banco de **teste/preview** (nunca no de produção com clientes reais), cadastre um número de mentira:
   ```sql
   insert into public.whatsapp_contas (tenant_id, phone_number_id) values ('<id da empresa de teste>', 'SIMULADOR');
   ```
2. Rode (Git Bash, na pasta do projeto):
   ```bash
   # função local: npx supabase functions serve wa-webhook --no-verify-jwt
   deno run --allow-net --allow-env supabase/functions/wa-webhook/simular.ts \
     --url http://localhost:54321/functions/v1/wa-webhook --token <WA_WEBHOOK_TOKEN> --pnid SIMULADOR
   ```
   Para um endereço que não é `localhost` (preview), acrescente `--remoto`. Opções: `--cliente 5531...`
   (padrão: um número aleatório 55 31 9xxxx-xxxx), `--hmac <META_APP_SECRET>` no lugar do token.
3. Esperado: 4 respostas `200 ok`, um card "Cliente Simulado" em **Novo contato** com a conversa (oi, resposta,
   áudio) e 3 linhas em `whatsapp_mensagens`. O script imprime a consulta de conferência e o `delete` que apaga o
   cliente simulado (o card, os eventos e as mensagens vão junto). Depois, apague o número de mentira:
   `delete from public.whatsapp_contas where phone_number_id = 'SIMULADOR';`
