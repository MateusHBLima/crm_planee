#!/usr/bin/env bash
# Roda os testes do login, do quadro de atendimento e da inbox contra um Postgres LOCAL e descartável.
# Uso (na raiz do repositório):
#   DATABASE_URL=postgres://postgres@localhost:5432/painel_teste testes/painel/rodar.sh
# O banco é apagado e recriado. Por isso o script recusa qualquer endereço que não seja localhost.
set -euo pipefail
cd "$(dirname "$0")/../.."
RAIZ=$(pwd); T="$RAIZ/testes/painel"
: "${DATABASE_URL:?Defina DATABASE_URL de um Postgres local descartável}"
case "$DATABASE_URL" in *@localhost*|*@127.0.0.1*) ;; *) echo "Recusado: DATABASE_URL precisa ser local."; exit 1;; esac
PORTA_APP=${PORTA_APP:-3100}; PORTA_AUTH=${PORTA_AUTH:-54321}
export BASE_URL="http://localhost:$PORTA_APP"

echo "1/24 Banco: recria o schema, aplica as migrações 001 a 030 e a semente fictícia; cria o banco da 2ª empresa"
psql -q "$DATABASE_URL" -c "drop schema public cascade; create schema public;"
for f in supabase/migrations/001_crm_api.sql supabase/migrations/002_semente_ficticia.sql supabase/migrations/003_painel_login.sql "$T/semente.sql" \
         supabase/migrations/004_central_empresas.sql supabase/migrations/005_dados_auditoria_sem_fk.sql \
         supabase/migrations/006_convite_primeiro_acesso.sql supabase/migrations/007_whatsapp_central.sql \
         supabase/migrations/008_whatsapp_dados.sql supabase/migrations/009_whatsapp_dono.sql supabase/migrations/010_whatsapp_nome.sql supabase/migrations/011_whatsapp_cadastro.sql supabase/migrations/012_whatsapp_dono_prazo.sql supabase/migrations/013_servicos_pagamentos.sql supabase/migrations/014_comprovante_campos.sql \
         supabase/migrations/015_avisos_central.sql supabase/migrations/016_avisos_dados.sql supabase/migrations/017_automaticas.sql supabase/migrations/018_agenda_espelho.sql supabase/migrations/019_convite_link.sql supabase/migrations/020_midia_links_empresa.sql \
         supabase/migrations/021_assunto_cor.sql supabase/migrations/022_avisos_por_assunto.sql supabase/migrations/023_funil_automatico.sql supabase/migrations/024_contato_telefones.sql supabase/migrations/025_contato_protocolo.sql supabase/migrations/026_conversa_lida_por.sql supabase/migrations/027_painel_empresa.sql supabase/migrations/028_pagamento_baixado.sql supabase/migrations/029_api_idempotencia.sql supabase/migrations/030_whatsapp_eco_url.sql supabase/migrations/032_etiquetas.sql supabase/migrations/033_integracoes_na_tela.sql supabase/migrations/034_redes_sociais.sql supabase/migrations/035_agenda_propria.sql supabase/migrations/036_empresa_demonstracao.sql supabase/migrations/037_lembrar_em.sql supabase/migrations/038_contato_origens.sql supabase/migrations/039_conferir_redes.sql; do
  psql -q -v ON_ERROR_STOP=1 "$DATABASE_URL" -f "$f" >/dev/null
done
# Banco de dados próprio de uma segunda empresa (decisão 26): mesmo modelo, dados diferentes.
export OUTRA_DATABASE_URL="${DATABASE_URL%/*}/painel_teste_outra"
psql -q "${DATABASE_URL%/*}/postgres" -c "drop database if exists painel_teste_outra" -c "create database painel_teste_outra" >/dev/null
# Base de todo banco de empresa: a mesma lista da tela "Nova empresa" (supabase/base-empresa.txt), com a semente
# fictícia logo depois da 001.
while read -r f; do
  case "$f" in ''|\#*) continue;; esac
  psql -q -v ON_ERROR_STOP=1 "$OUTRA_DATABASE_URL" -f "supabase/migrations/$f" </dev/null >/dev/null
  if [ "$f" = 001_crm_api.sql ]; then psql -q -v ON_ERROR_STOP=1 "$OUTRA_DATABASE_URL" -f supabase/migrations/002_semente_ficticia.sql </dev/null >/dev/null; fi
done < supabase/base-empresa.txt
# Cada banco diz de qual empresa é (migração 027): é o que trava o SQL de módulo no banco errado.
psql -q "$DATABASE_URL" -c "insert into painel_empresa (id) values ('teste')" >/dev/null
# A empresa de teste faz o papel da clínica: tem o acompanhamento de protocolo (recurso da empresa, 29/10).
psql -q "$DATABASE_URL" -c "update empresas set modulos = array(select distinct unnest(modulos || array['protocolos.ver'])) where id = 'teste'" >/dev/null
psql -q "$OUTRA_DATABASE_URL" -c "insert into painel_empresa (id) values ('clinica-outra')" >/dev/null
psql -q "$OUTRA_DATABASE_URL" -c "delete from notas; delete from atendimentos; insert into atendimentos (contato_id, topico_id, resumo, aberto_por) values ('00000000-0000-4000-8000-000000000001','receita','Cartão só da Clínica Outra','IA')" >/dev/null

echo "2/24 Dependências dos testes"
(cd "$T" && npm install --no-audit --no-fund --silent)
[ -n "${CHROMIUM_PATH:-}" ] || (cd "$T" && npx playwright install chromium >/dev/null)

sobe_auth() { TTL=$1 PORTA=$PORTA_AUTH node "$T/auth-falso.js" > /dev/null 2>&1 & AUTH_PID=$!; sleep 1; }
para() { for p in ${APP_PID:-} ${AUTH_PID:-}; do pkill -P "$p" 2>/dev/null || true; kill "$p" 2>/dev/null || true; done; }
trap para EXIT

echo "3/24 App: build e start com o Auth falso"
sobe_auth 3600
export SUPABASE_URL="http://localhost:$PORTA_AUTH" SUPABASE_ANON_KEY=anon-teste PAINEL_CHAVE_CIFRA="chave-de-teste-local-com-mais-de-32-caracteres"
# Webhook "painel_enviar" do n8n: um falso que o inbox.js sobe nesta porta (resposta pelo painel, fase 2.3).
export PORTA_N8N=${PORTA_N8N:-3999}
export N8N_WEBHOOK_SEGREDO="segredo-n8n-de-teste"
# Espelho da agenda: Feegow falsa (agenda.js), token só na variável, sem rodada automática durante os testes.
export FEEGOW_API_URL="http://127.0.0.1:${PORTA_FEEGOW:-3997}" FEEGOW_TOKEN_TESTE="token-feegow-falso" PAINEL_AGENDA=0
# Receptor falso (o inbox.js sobe): entrega as mídias pelo link curto que o painel cria.
export RECEPTOR_URL="http://127.0.0.1:${PORTA_RECEPTOR:-3998}"
# Envio pela Inbox (26/10): o painel chama POST /whatsapp/enviar do receptor (falso) com esta chave.
export RECEPTOR_CHAVE_INTERNA="chave-interna-de-teste"
# Módulos (docs/modulos.md): o build dos testes tem o módulo fictício "teste_notas", e sem memória (o teste marca e
# roda o SQL do módulo e confere na hora).
export NEXT_PUBLIC_PAINEL_MODULO_TESTE=1 PAINEL_MODULOS_CACHE_MS=0
# Aba Dúvidas (03/11): o agente falso do duvidas.js demora 6 s no caso da demora; aqui o limite é 3 s (produção: 90 s).
# PWA: sem memória do crm_config "app", para o teste trocar e conferir na hora.
export PAINEL_DUVIDAS_LIMITE_MS=3000 PAINEL_APP_CACHE_MS=0
# Origem do lead (22/12): lê anúncio e texto pronto a cada pedido (produção: no máximo uma vez por minuto).
export PAINEL_ORIGENS_CACHE_MS=0
# Botão "Conectar WhatsApp" (06/11): IDs fictícios do app da Meta; o integracoes.js troca o SDK por um falso.
export META_APP_ID=777000777 META_CADASTRO_CONFIG_ID=555000555 PAINEL_INTEGRACOES_CACHE_MS=0
# Nova empresa (28/10): o endereço vira <apelido>.localhost, que o Chromium resolve sem DNS.
export PAINEL_DOMINIO_EMPRESAS=localhost
if curl -s -o /dev/null "$BASE_URL"; then echo "Porta $PORTA_APP ocupada: pare o app que está nela."; exit 1; fi
npm run build >/dev/null
node node_modules/next/dist/bin/next start -p "$PORTA_APP" > /dev/null 2>&1 & APP_PID=$!
for i in $(seq 1 30); do curl -sf "$BASE_URL/entrar" >/dev/null && break; sleep 1; done

echo "4/24 Testes de ponta a ponta"
node "$T/e2e.js"

echo "5/24 CRM completo: criar e editar pela tela, Configurações, avisos, ficha e funil da IA"
node "$T/crm-completo.js"

echo "5b/24 Etiquetas nos cartões (migração 032): botão Etiqueta, mover para a coluna, tirar não move, sem etiquetas volta ao normal"
node "$T/etiquetas.js"

echo "5c/24 Lembrete no cartão (migração 037): Lembrar em com calendário e Responsável obrigatórios, selos, detalhe, API e ficha"
node "$T/lembrete.js"

echo "5d/24 Origem do lead (migração 038): anúncio lido sozinho, primeiro toque, API, ficha, Veio de e filtro no Comercial"
node "$T/origens.js"

echo "5e/24 Número de fora do Brasil (28/12): ficha, funil, envio automático, tela com + e edição"
node "$T/numero-de-fora.js"

echo "5f/24 Ficha da API em poucas idas ao banco (30/12): tudo junto, tabela que falta, valores com aspas, pedidos ao mesmo tempo"
node "$T/ficha-rapida.js"

echo "6/24 Empresas, domínios, níveis e permissões (banco central)"
node "$T/central.js"

echo "7/24 Módulos por empresa: SQL travado no banco certo, 409 sem SQL, 404 e catálogo por empresa, ficha, tela Empresas"
node "$T/modulos.js"

echo "7b/24 Aba Dúvidas (módulo duvidas): tela só com o módulo e a permissão, pergunta ao agente da empresa, valores, erro e demora, conversas (17/12); PWA por empresa"
node "$T/duvidas.js"

echo "7c/24 Relatórios na aba Dúvidas (16/12; sem gerar pela tela desde 17/12): sub-abas, lista pedida ao n8n que relê, Markdown, Copiar, PDF; ferramentas de relatório no MCP"
node "$T/relatorios.js"

echo "8/24 Link de convite: uso único, vencido, cancelado, sem acesso ao entrar, admin libera depois, outra empresa"
node "$T/convite.js"

echo "8a/24 Esqueci minha senha: link no login, pedido sem revelar e-mail, link do Auth, senha nova, link vencido, limite"
node "$T/esqueci-senha.js"

echo "9/24 Equipe no CRM: cor da coluna, avisos por assunto, Passar para, Registro, filtro de data"
node "$T/equipe-crm.js"

echo "10/24 Inbox: lista, conversa, não lidas, CPF e auditoria do master, isolamento, permissão, resposta pelo painel"
node "$T/inbox.js"

echo "11/24 Celular e tablet: barra com menu em gaveta, Inbox uma coluna com a resposta à vista, nada sai para o lado"
node "$T/celular.js"

echo "12/24 Avisos para a Planee: menu da mensagem, fila do Interno, resposta, novidades, integrações, vigia e saúde"
node "$T/avisos.js"

echo "13/24 Mensagens automáticas da IA: recusa, registro de envios, ficha, histórico, selo e filtro de follow-up"
node "$T/automaticas.js"

echo "14/24 Funil automático: follow-up e retomada movem o funil, respondeu volta, sem resposta vira perdido, cartões e conversa"
node "$T/funil-auto.js"

echo "15/24 Pessoas no mesmo número: carga em lote, separação do dependente, CPF, ficha e tela"
node "$T/pessoas.js"

echo "16/24 Velocidade: leitura comprimida, resumo cortado, clique na hora, conversa antecipada, memória da aba"
node "$T/velocidade.js"

echo "17/24 Comprovante pelo espelho do WhatsApp: foto copiada, baixando, outra empresa"
node "$T/comprovante-whatsapp.js"

echo "18/24 Resultados: números conferidos no banco, período, permissão, sem dado pessoal"
node "$T/resultados.js"

echo "19/24 Agenda: espelho da Feegow (falsa), carga do histórico, contatos, Sara sem duplicar, tela do dia"
node "$T/agenda.js"

echo "20/24 Comprovantes a conferir: contador no menu, fila, Conferido, Baixado na Feegow, cartão e permissão"
node "$T/comprovantes.js"

echo "21/24 Empresa em toda resposta, X-Empresa, chave de outra empresa na auditoria, nada de clínica fora dela, chave idempotente"
node "$T/empresa-api.js"

echo "22/24 Nova empresa em um formulário só: banco do cliente (painel_app e schema painel), CRM, agente, chave, domínio, admin, número"
node "$T/nova-empresa.js"

echo "22b/24 Cliente novo sem Portainer: token da Feegow e segredo do n8n na tela, botão Conectar WhatsApp (cadastro incorporado)"
node "$T/integracoes.js"

echo "22c/24 Redes sociais na Inbox (034): API do n8n, seletor WhatsApp ▾ Instagram, permissões, resposta pelo direct"
node "$T/redes.js"

echo "22c2/24 Direct do Instagram ligado ao contato do WhatsApp: /redes/ligar e a ficha com as mensagens do direct"
node "$T/redes-ligar.js"

echo "22c3/24 Conferir redes (039): API, permissão própria, tudo certo, precisa ajustar, conferidos, conversa, celular"
node "$T/conferir-redes.js"

echo "22d/24 Agenda própria (035) pela API: cadastro, horários livres, marcar, ocupado, fora da grade, bloqueio, remarcar, cancelar"
node "$T/agenda-propria.js"

echo "22e/24 Tela da agenda própria: semana, confirmar, marcar pelos horários livres, remarcar, cancelar, Configurar, vista Dia"
node "$T/agenda-tela.js"

echo "23/24 Segurança: cabeçalhos, Traefik, redirecionamento, CPF na API, sombra, conflito, limite de tentativas"
node "$T/seguranca.js"

echo "24/24 Renovação do token (Auth com token de 30 s)"
kill $AUTH_PID; sobe_auth 30
node "$T/renovacao.js"
