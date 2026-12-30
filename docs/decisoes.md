# Decisões — Painel Planee

Decisões fechadas pelo Mateus. Não reabrir sem ele. Onde a especificação divergir, estas valem.

## 17/09/2026

1. **App próprio sobre Supabase.** Não Chatwoot, não Twenty, não ClickUp para atendimento.
2. **A secretária atende só pelo painel.** Lido, não lido e finalizado viram campos nossos. A coexistência com o app WhatsApp Business continua ligada como reserva.
3. **Multi-cliente desde o início.** Um app, um Supabase por cliente, o subdomínio decide o banco.
4. **Dois funis de CRM, ligados por telefone e CPF.**
   - Comercial: cartão = oportunidade. Só a IA move.
   - Atendimento: cartão = solicitação. Etapas do sistema: aguardando equipe → em atendimento → pendente interno → finalizado. A IA abre; a secretária muda a etapa.
   - Telefone liga o cartão à conversa (obrigatório). CPF liga à pessoa: `pacientes` + `pacientes_telefone` (N:N; mãe agenda para filho).
   - Solicitação comercial (desconto, Pix) aponta para a oportunidade.
5. **A conversa volta para a IA quando o cartão sai de "em atendimento"** (para pendente interno ou finalizado). No assunto pendente a IA segue calada (regra 14 do prompt).
6. **No quadro de atendimento as colunas são assuntos, não etapas.** A etapa vira etiqueta no cartão.
7. **O cartão mostra aberto por, visto por (cada pessoa), responsável e finalizado, com data e hora.** Tabela `atendimento_vistas`.

## 24/09/2026

8. **O painel é a tela da secretária; o ClickUp sai do plano de atendimento.** O painel usa as tabelas que já existem no schema `teste` (`conversa_estado`, `crm_eventos`, `crm_fatos`, `pacientes`, `pacientes_telefone`) e o robô do CRM. Esses nomes substituem os propostos na especificação onde coincidem.
9. **O CRM é configurável por projeto.** Tabelas por cliente: `crm_etapas` (ordem, nome, tipo aberta/ganho/perdido, gatilho), `crm_topicos` (ordem, nome, ícone, palavras), `crm_config` (nomes das 4 etapas de atendimento, campos do cartão, modelo). Modelos de partida: Clínica, Assistência técnica, Contabilidade. O robô do CRM e o `notificar_equipe` leem gatilhos e palavras dessas tabelas.
10. **Protótipo definitivo primeiro, código depois.** Next.js sobre Supabase, schema `teste`.
11. **Sistema visual:** cor só para estado, assuntos e etapas sem cor. Detalhe em `design/sistema-visual.md`. *Atualizada pela 35 em 11/10: a coluna do assunto pode ter um fundo leve.*

## 24/09/2026 — cadastro da SSA

12. **O endereço decide o cliente.** Um app só na Vercel (plano Pro, uso comercial). O domínio acessado escolhe o Supabase do cliente; as chaves de cada cliente ficam em variáveis de ambiente. Padrão: subdomínio da Planee, `painel.<cliente>.planeelabia.com`, cadastrado um a um (sem curinga). Cliente que quiser domínio próprio aponta um CNAME para a Vercel. Cada endereço entra nas URLs de redirecionamento do Auth do Supabase daquele cliente. SSA: `painel.ssa.planeelabia.com`. O esqueleto do app (tarefa 0.2) já nasce lendo o domínio. *Substituída pela 21 em 26/09 (vale só a parte dos endereços e do CNAME).*
13. **Contato pode ser empresa.** A ligação entre os funis aceita CPF ou CNPJ, e o nome do contato é configurável ("paciente" ou "cliente"). Resolver no mapeamento (tarefa 0.3).
14. **Solicitação aberta recebe a mensagem.** Mensagem do mesmo contato (ou da mesma empresa já identificada) e do mesmo assunto entra na solicitação aberta, que volta como não lida; não abre cartão novo. Assunto diferente abre cartão novo. Não existe assunto "Acompanhamento".
15. **Cliente com contrato não vira oportunidade.** Pedido de quem já tem contrato (na SSA, locação) é atendimento e não entra no funil comercial.
16. **Gatilho automático só com sinal explícito.** Etapa cujo evento a automação não registra de forma estruturada fica "Manual (equipe)". Na SSA: orçamento enviado; aprovado, até existir o sinal de pedido confirmado (entra na tarefa 3.2, registrado pelo painel, não pelo card do Trello); follow up e recusado, até o follow-up ser ligado.
17. **O painel reaproveita o que o banco do cliente já tem.** Banco da SSA, conferido em 24/09: *Completada pela 22 em 26/09: o reaproveitamento é feito por views no banco do cliente.*
    - Logs que existem: `n8n_workflow_logs`, `notificacoes`, `followup_log`, `gemini_custos_config`. Faltam: `log_requisicoes`, `log_agendamentos`, `precos_modelo`, `cotacao_usd`. A tela Interno Planee da SSA depende disso; ver se `gemini_custos_config` cobre `precos_modelo` antes de criar tabela.
    - `crm_estado` (estado por conversa) equivale a `conversa_estado`. `clientes_conhecidos` (ficha por telefone, com empresa e CNPJ) e `clientes_legado` são reaproveitadas.
    - `profiles` + `user_roles` (papéis `admin` e `staff`, vazias) ficam como estão. O painel usa `painel_usuarios`.
    - `pacientes_telefone` existe vazia (sobra do modelo da clínica).
    - RLS ligado nas tabelas com dado de cliente. O n8n entra pelo pooler como `postgres`, que ignora o RLS; ligar RLS não afeta a automação.
18. **Com a SSA no painel, o Trello sai.** O quadro de atendimento do painel substitui o Trello. Até lá, o Trello segue sozinho; nada roda nos dois ao mesmo tempo.

## 25/09/2026

19. **A Planee entra por um endereço só: `adm.planeelabia.com`.** Mesmo app, modo Planee: lista de clientes, painel interno com todos os clientes e acesso à inbox, ao CRM e às configurações de qualquer um. Um Supabase pequeno da Planee guarda a lista de clientes e o login da equipe Planee; as chaves de cada cliente ficam só no servidor. O papel `planee` sai dos painéis dos clientes, que ficam com `secretaria` e `gestor`. No `adm`, segundo fator (MFA) obrigatório; cada conversa aberta fica registrada e o CPF aparece mascarado por padrão, com registro quando alguém vê inteiro (LGPD). *Substituída pela 24 em 26/09.*
20. **Hospedagem: Vercel por enquanto, no endereço grátis `.vercel.app`.** Sem domínio próprio e sem cliente real até a entrada em produção. Antes disso, rever a hospedagem: Vercel Pro (US$ 20/mês, cobre todos os clientes), Netlify ou Cloudflare (exige passar o DNS do `planeelabia.com` para o Cloudflare). Os endereços `adm` e `painel.<cliente>` viram registros CNAME na GoDaddy só nessa hora. *Substituída pela 27 em 30/09.*

## 26/09/2026 — revisão da arquitetura

21. **Um deploy por cliente.** Cada cliente tem o seu projeto na Vercel, todos saindo do mesmo repositório e da mesma `main`, cada um com as próprias variáveis (Supabase dele, `PAINEL_MODO`, nome) e o próprio endereço (`painel.<cliente>.planeelabia.com`). O app não escolhe banco pelo endereço: um erro de roteamento não pode mostrar pacientes de outra clínica. Volta de versão é por cliente, na Vercel. Cliente novo é projeto novo na Vercel, variáveis, CNAME e semente, sem commit. **Nada específico de cliente no código:** diferença entre clientes é configuração no banco dele. Com o plano Pro, os vários projetos não mudam o custo. *Substituída pela 26 em 30/09.*
22. **Mesmo formato de tabelas em todo cliente.** O painel lê e grava um conjunto padrão de tabelas, definido em `supabase/modelo.md`. Onde o banco do cliente já tem uma tabela equivalente (ex.: `crm_estado` na SSA, `conversa_estado` no Dr. Amilton), a adaptação é uma view no banco dele com o nome padrão. O código enxerga sempre os mesmos nomes.
23. **Supabase só para teste.** O painel é desenvolvido num projeto Supabase separado, com dados fictícios. Migrações rodam ali primeiro, e o teste de carga também. O schema `teste` do banco de produção do Dr. Amilton continua sendo o ambiente de teste da Sara, não do painel. Na fase 2, os workflows de teste da Sara passam a gravar no Supabase de teste.
24. **Central Planee em `adm.planeelabia.com`.** Projeto próprio na Vercel (`PAINEL_MODO=adm`) com um Supabase da Planee: lista de clientes, custo, falhas e alertas de todos, e o link para o painel de cada cliente. A equipe Planee entra no painel de cada cliente com o papel `planee` (usuário criado no cadastro), segundo fator (MFA) obrigatório e cada conversa aberta registrada; CPF mascarado por padrão, com registro quando alguém vê inteiro (LGPD). *Substituída pela 26 em 30/09.*

25. **API do CRM primeiro.** Tudo que dá para criar e editar no CRM (etapas, assuntos, configuração, contatos, oportunidades, atendimentos, notas) passa por uma API (`/api/v1`) e por um conector MCP (`/api/mcp`), para os chats do Claude e o n8n mexerem no CRM de qualquer projeto sem commit. As telas usam as mesmas operações. Chave por integração, com escopos (`leitura`, `crm`, `config`); só o hash fica no banco; toda escrita em `painel_auditoria`. Nada é apagado de vez (arquivar), WhatsApp não sai pela API e estrutura do banco continua sendo migração. As tabelas da migração `001_crm_api.sql` entram no modelo padrão da tarefa 0.3. Detalhe em `docs/api.md`.

## 30/09/2026 — um painel para todos e produção na Hetzner

26. **Um painel só para todos os clientes, com quatro níveis de acesso.** Substitui a 21 e a 24.
    - **Master (Planee):** vê e faz tudo em todas as empresas; cadastra empresas e admins e escolhe o que cada empresa pode usar. Segundo fator (MFA) obrigatório e cada conversa aberta registrada.
    - **Empresa:** cada cliente, com os próprios domínios, módulos e banco.
    - **Admin da empresa:** vê e faz só o que o master liberou para a empresa; cadastra os membros e distribui as permissões.
    - **Membro:** vê e faz só o que o admin deu, sempre dentro do que a empresa tem.
    - **Permissões** são uma lista de chaves (`inbox.ver`, `crm.editar`, `crm.config`, `resultados.ver`, `agente.config`, `usuarios.gerir`...). "Secretária" e "gestor" viram modelos prontos que o admin aplica com um clique.
    - **Banco central da Planee:** empresas, domínios, usuários, permissões e auditoria. O login é um só, nesse banco.
    - **Dados de cada empresa** (conversas, CRM, pacientes) ficam no banco da própria empresa, no modelo padrão (decisão 22). O endereço desse banco fica cifrado no banco central; a chave de cifra existe só no servidor.
    - **Domínio próprio por empresa:** o painel descobre a empresa pelo endereço acessado e, a cada pedido, confere no servidor que o usuário pertence àquela empresa. Domínio errado nunca mostra dados de outra clínica.
    - **Empresa nova não é commit:** cadastro na tela do master e registro de DNS. O Traefik consulta o painel de tempos em tempos (provedor HTTP, `/api/traefik`) e cria sozinho a rota com HTTPS de cada domínio cadastrado; a stack não é editada. *Ajustado em 30/09.*
    - **Primeiro acesso:** o admin cadastra o e-mail; a pessoa cria a própria senha em "Primeiro acesso" (só e-mail cadastrado que nunca entrou). A confirmação de e-mail do Supabase Auth fica ligada.
27. **Produção no Hetzner da Planee; sem Vercel.** Substitui a 20.
    - O painel roda no Docker Swarm do projeto PLANEE, no `worker-01` (rótulo `planee.papel=painel`), com duas réplicas. O Traefik do `Manager-01` faz o HTTPS; o firewall `planee-cluster` protege os dois servidores.
    - Cada merge na `main` gera a imagem Docker no GitHub (`ghcr.io/mateushblima/crm_planee`). O serviço `atualizador` (Shepherd) confere a imagem a cada 5 minutos e atualiza o painel, uma réplica por vez; o webhook de serviço do Portainer é pago. Voltar versão é trocar a versão da imagem no Portainer. *Ajustado em 30/09.*
    - Endereço da Planee: `adm.planeelabia.com`.
    - Sem Vercel (retirada em 30/09): o painel, a API e o conector ficam só em `adm.planeelabia.com` (e nos domínios das empresas). Antes do PR, cada branch passa pelos testes locais (`testes/painel/rodar.sh`). Passo a passo em `docs/producao.md`.

## 01/10/2026 — receptor próprio do WhatsApp

28. **O WhatsApp chega por um receptor em código próprio, não pelo n8n.** Pedido do Mateus: código puro, sob controle total, que nunca pare.
    - **Fonte:** só a API oficial (Cloud API com coexistência). Gateway não oficial (Baileys, WA-AKG etc.) está fora: arrisca o número da clínica.
    - **Receptor** (`servicos/receptor`): serviço próprio no Swarm, separado do painel, com 2 réplicas. É o endereço de webhook da Meta para os números cadastrados em `whatsapp_numeros`, trocado número a número (override da Meta).
    - **O que ele faz:** confere a assinatura da Meta, guarda o evento bruto antes de tudo (`wa_eventos`, banco central) e repassa o corpo idêntico para o n8n da Sara. Depois espelha no banco da empresa: contatos, conversas, mensagens, reações, edições, apagadas, status, histórico da conexão e agenda do celular.
    - **Disponibilidade:**
      - banco central fora: o receptor guarda num arquivo local (spool) e a Sara continua recebendo;
      - n8n fora: o receptor refaz o repasse por até 1 hora;
      - painel fora: nada muda (regra 8).
    - **Repasse para a Sara:** só os campos que ela já recebia (`messages` e `smb_message_echoes`, em `REPASSAR_CAMPOS`). Histórico da conexão e agenda do celular ficam só no painel, para milhares de mensagens antigas não virarem atendimento.
    - **A Sara continua no n8n.** O que ela manda pela API é registrado no receptor (`POST /whatsapp/envio`), porque a Meta só devolve o status.
    - **Mídias:** o receptor baixa pela Meta e guarda no Supabase Storage, numa pasta privada.
    - **Ainda não decidido:** o envio pelo painel (fase 1.3) vai pelo receptor ou pelo n8n.

29. **Avisos para a Planee, saúde dos clientes e novidades (08/10).**
    - **Avisar a Planee:** cada mensagem da Inbox tem o menu ⋯ com "Avisar a Planee" (tipo + comentário). A tela Planee da empresa também tem "Novo aviso", sem mensagem. Sem 👍/👎: retorno sem contexto não ajuda.
    - **Uma fila só** no Interno Planee, com os avisos de todas as empresas: aberto, em análise ou resolvido, quem está cuidando e a resposta. A equipe vê a resposta na tela Planee.
    - **LGPD:** no banco central fica só o índice (`avisos`: empresa, tipo, estado, título curto, 4 últimos dígitos). Comentário, conversa e trecho da mensagem ficam no banco da empresa (`avisos_detalhe`).
    - **Automáticos** (vigia de 15 em 15 min, `PAINEL_VIGIA=0` desliga):
      - comprovante suspeito: um por pagamento;
      - número sem mensagens em horário comercial: sinal de número desconectado;
      - envios falhando na última hora;
      - token de integração vencendo: a partir de 30 dias antes, lembra a cada 3 dias até a data mudar em Integrações.
      Volume (paciente sem resposta etc.) fica para depois.
    - **Saúde:** uma linha por cliente com o detalhe por empresa (números, falhas, integrações, avisos).
    - **Novidades e manutenção:** para todas as empresas ou só uma; manutenção vira faixa no topo das telas até o fim.

30. **Mensagens automáticas da IA no CRM (08/10).**
    - **O relógio fica no n8n da Sara.** A tabela de toques e o workflow de 5 em 5 minutos são dela; o painel não envia mensagem (regra 7).
    - **A recusa ("não quero mais receber") fica no contato do CRM.** Vale para todos os cadastros do mesmo telefone, e a IA confere a ficha antes de cada envio.
    - **Cada envio é registrado** (enviado, falhou ou cancelado) com uma chave única. Aparece no histórico do contato.
    - **O follow-up aparece como selo calculado** na conversa e no histórico, mais o filtro "Em follow-up" na Inbox. Não vira etapa do funil nem cartão do quadro.

31. **CRM rápido e fluido (09/10).**
    - **Tela sem esperar o banco.** A página abre na hora com um esqueleto e busca os dados depois. O banco da clínica está em São Paulo e o painel na Alemanha (~225 ms por ida); cada ida evitada conta.
    - **Clique na hora.** Assumir, mover, mudar assunto, anotar e arquivar mudam a tela antes da resposta e cada um é **uma ida só ao banco** (uma instrução com a conferência, a mudança e a auditoria). Se outra pessoa mexeu antes, a tela avisa e volta.
    - **Leituras comprimidas, guardadas e antecipadas.** As leituras vão com gzip, a última de cada tela fica na memória do navegador e a conversa é lida ao passar o mouse (prévia, sem zerar não lidas).
    - **O maior ganho que falta não é código:** hospedar o painel em São Paulo, perto do banco da clínica e das pessoas. Decisão do Mateus.

32. **Resultados, fila parada e comprovante pelo WhatsApp (09/10).**
    - **Resultados (fase 1.3)** para quem tem `crm.ver`: conversas por dia, espera pela equipe, quadro, agendamentos, funil, automáticas e comprovantes, em 7, 30 ou 90 dias ou no mês.
    - **Fila parada** vira aviso automático no Interno: 5 ou mais pedidos aguardando além do prazo vermelho, em horário comercial. Some sozinho quando a fila anda.
    - **Comprovante sem arquivo:** quando a Sara registra o pagamento sem o arquivo, o painel copia a foto ou o PDF que o paciente mandou (pelo `wamid`, ou do mesmo telefone entre 2 h antes e 5 min depois). A mesma foto não vira comprovante de dois pagamentos.

33. **Espelho da agenda da Feegow (09/10).**
    - **Só leitura, pela API da Feegow.** O painel não marca nem desmarca nada na Feegow.
    - **Os agendamentos vão para `servicos`**, o mesmo lugar dos que a Sara registra, com `sistema = 'feegow'` e o id do agendamento. Sara e espelho caem no mesmo registro; quem registrou primeiro pela Sara continua dela, e se o espelho gravou antes a Sara assume quando registrar.
    - ~~**Token só na stack** (`FEEGOW_TOKENS`, "empresa=token"), nunca no banco nem no repositório.~~ Substituída pela 47 (06/11): o token é colado na tela Empresas e fica cifrado no banco central; a stack vale só de reserva.
    - **A cada 10 minutos** relê de 3 dias atrás a 60 dias à frente. O histórico entra aos poucos (até 80 chamadas por rodada), do mais novo ao mais antigo, até um ano inteiro vazio.
    - **Paciente vira contato pelo telefone.** Sem telefone, vira contato só com o nome. Sem CPF.
    - **Status da clínica** (ids acima de 100) vai pelo nome que a clínica deu; os padrão da Feegow, pelo id.
    - **Tela Agenda** (módulo `pagamentos.ver`): o dia por profissional, com etiqueta de quem marcou pela Sara, 1ª consulta, encaixe e situação.

34. **Link de convite de uso único (09/10).** Pedido do Mateus: mandar um link e a pessoa se cadastrar sozinha, sem burocracia.
    - **Quem gera:** o admin da empresa ou a Planee, na tela Equipe ("Convidar por link"). Só o hash do link fica no banco (`convites_link`, migração 019); o link aparece uma vez.
    - **Uso único, 7 dias, cancelável.** Dois cadastros ao mesmo tempo com o mesmo link: só um entra.
    - **Entra como membro com acesso mínimo.** Padrão "Nenhum": a pessoa só vê a tela Planee, com o aviso de que o admin vai liberar. O admin pode escolher um modelo (Secretária, Gestor) já no link, cortado ao que a empresa tem. Admin nunca entra por link.
    - **Quem já tem senha no painel** (outra empresa) usa a mesma senha; e-mail da Planee (master) e pessoa desativada não entram; quem já está na equipe é mandado para o login, sem gastar o link.
    - **O link é do domínio da empresa** quando ela tem um; aberto no domínio de outra empresa, é recusado.
    - O cadastro pelo e-mail com código de primeiro acesso continua valendo.

35. **Equipe no CRM: assuntos por pessoa, "Passar para…", avisos por assunto, Registro, cores e filtro de data (11/10).** Pedido do Mateus.
    - **Assuntos "Dra. Ariane" e "Dr. Amilton"** criados pela API, separados dos da Amanda.
    - **"Passar para…"** no cartão e no detalhe: escolhe o assunto e, se quiser, a pessoa (só quem atende no CRM da empresa) e um recado. O cartão volta para "aguardando", a pessoa escolhida fica como responsável e o recado vira nota. Fica na auditoria quem passou, de onde e para onde.
    - **Avisos por assunto:** cada pessoa recebe aviso só dos assuntos dela (`painel_vinculos.assuntos_aviso`, migração 022; vazio = todos). Ela escolhe no CRM ("Avisar: …") e o admin escolhe na Equipe. Cartão passado para a pessoa avisa sempre; cartão sem assunto avisa todo mundo.
    - **Registro** (tela nova, só admin e Planee): tudo o que cada login fez no painel — respostas e conversas da Inbox, assumir, mover, passar, notas, assunto, arquivar, contatos, funil, configuração e equipe. Só leitura das duas auditorias (`painel_auditoria` no banco da empresa e `central_auditoria` no central). A Sara e as integrações aparecem só se pedido.
    - **Cor de fundo da coluna** (`crm_topicos.cor`, migração 021): uma chave da paleta (cinza, azul, ciano, verde, amarelo, laranja, vermelho, rosa, roxo), escolhida em Configurações ou pela API. Muda a decisão 11 só para a coluna: o estado do cartão continua com as cores das etapas.
    - **Filtro de data em português** no CRM, Registro, Resultados e Agenda: atalhos (Hoje, Ontem, Últimos 7 e 30 dias, Este mês, Mês passado, Este ano) e calendário para dia, mês, ano ou intervalo "de… até…", semana começando no domingo. No CRM, com um período escolhido, o quadro mostra os atendimentos abertos nele, em todas as etapas.
36. **Funil comercial só a Planee configura (11/10).** Pedido do Mateus: o funil é onde a IA move os cartões, então as etapas e os gatilhos são da Planee. Em Configurações, a seção "Etapas do funil comercial" só aparece para o master; o servidor recusa criar, editar ou arquivar etapa pela tela para admin e membro. A clínica continua com assuntos (nome, ícone, cor, palavras), nomes e prazos das etapas do atendimento. A API e o conector seguem como estão (escopo `config`).
37. **Funil automático e follow-ups à vista (12/10).** Pedido do chat da Sara (`PARA_CHAT_PAINEL_funil_followup_11-10.md`). Follow-up ou retomada enviados pela IA (`/automaticas/envios`) levam a oportunidade para a etapa de follow-up; resposta do paciente volta para a etapa anterior; dias sem resposta levam a "perdido". As etapas vêm da configuração `funil_automatico` de cada empresa (regra 9: nada de etapa fixa no código); sem ela, nada se move. `/funil` ganhou `so_avancar` para a IA marcar "horários enviados" sem puxar ninguém para trás. O último follow-up aparece no cartão do quadro, no cartão do funil e na conversa da Inbox. Migração 023 (banco da empresa).
    - **Ajustes aprovados (12/10, `PARA_CHAT_PAINEL_funil_ajustes_12-10.md`):** retomada tem etapa própria (`retomada` na configuração), separada do follow-up quente das 24 h; perdido pelo funil volta se a pessoa responder em até 30 dias e é reaberto pelo `/funil` em vez de virar outra oportunidade; `de` da clínica inclui `contato`.
38. **Várias pessoas no mesmo número (12/10).** Pedido do chat da Sara (`cruzamento_pessoas_crm_12-10.md`); contrato em `PARA_CHAT_SARA_cruzamento_12-10.md`.
    - **Regras gerais:** uma pessoa é um contato, e `contatos.telefone` continua único: é o dono do número, onde ficam a conversa e o funil.
    - **Dependentes e familiares:** são contatos sem telefone, ligados ao número em `contato_telefones` com o papel (migração 024).
    - **Carga:** `POST /api/v1/pessoas/lote` recebe a carga do "Quem é quem" e separa o paciente que o espelho tinha juntado no dono do número, junto com os agendamentos dele.
    - **CPF:** é gravado só em contato sem CPF e nunca é trocado.

39. **Quadro sem "Assumir", fases e telas da Planee (13/10).** Pedido do Mateus para a clínica.
    - **Finalizar no lugar de Assumir:** o cartão aguardando tem Finalizar e Passar. Quem finaliza fica como responsável. Cartões em atendimento seguem com pendente e finalizar.
    - **Prazos padrão do aguardando:** amarelo com 12 h e vermelho com 1 dia (antes, 15 e 30 min). A Planee muda por empresa em Configurações.
    - **Filtro por fase** no topo do quadro: Todas, Aguardando, Em atendimento, Pendente e Finalizado, com a contagem de cada uma.
    - **Configurações e Registro só para a Planee (master):** somem do menu da clínica, e o servidor recusa a leitura do Registro e as ações de configuração para quem não é master. A IA continua configurando pela API.

40. **Dias sem IA e "Esperando a equipe" (14/10).** Pedidos do chat da Sara e da Letícia (`PARA_CHAT_PAINEL_pendencias_14-10.md`).
    - **Dias sem marcação pela IA:** botão no CRM para quem edita o quadro (crm.editar), não em Configurações (que é só da Planee). Grava `agenda_fechada` pela API, com auditoria; os profissionais vêm de `agenda_profissionais` (nada de nome de cliente no código).
    - **Esperando a equipe:** filtro no quadro e selo no cartão. É o cartão aberto pela IA, ainda aguardando, sem nenhuma mensagem da equipe (celular ou painel) para o número depois que abriu. Os assuntos do quadro fazem o papel do motivo; o detalhe ganhou "Abrir na Inbox".

41. **Pedidos da Letícia de 14/10 (`PARA_CHAT_PAINEL_pedidos_leticia_14-10.md`).**
    - **Acompanhamento de protocolo:** situação manual no contato (migração 025), não um funil novo: em análise, em protocolo, em acompanhamento, encerrado, com observação, desde quando e quem marcou. Tela **Protocolos** no menu (15/10; antes era uma aba dentro do CRM), com filtro por situação ("Ativos" = tudo menos encerrado), e bloco na ficha do contato. Também dá para marcar direto no cartão do CRM e na conversa da Inbox (botão "Protocolo" no cabeçalho; número sem contato ganha o contato no primeiro clique). Quem edita o quadro marca; a IA pode marcar pela API.
    - **Assumir / Devolver pra Sara** já existiam na Inbox (decisão do item 11 de `docs/whatsapp.md`): a IA pergunta ao receptor (`GET /whatsapp/atendimento`) antes de responder. Não foi para a ficha do CRM: a fonte é a conversa, e o receptor já responde com e sem o 9.
    - **Marcar como não lida:** botão "Não lida" no cabeçalho da conversa; a conversa fecha (aberta, seria lida de novo) e volta a contar. Filtro "Não lidas" na lista. O master não mexe nas não lidas da clínica.
    - **Finalizar pela conversa:** quem edita o quadro vê "Finalizar" no cabeçalho da Inbox quando o número tem atendimento em aberto no CRM (o dono do número e as pessoas ligadas a ele). Com mais de um, escolhe qual ou "Finalizar todos". Mesma regra do quadro (avisa o n8n).
    - **Equipe já respondeu, falta finalizar:** filtro e selo no quadro para o cartão em aberto (qualquer etapa) com mensagem da equipe para o número depois que abriu.

42. **Finalizar em massa (15/10, pedido do Mateus).** Botão "Selecionar" no quadro (quem edita): cada cartão em aberto ganha a caixa de marcar, e a barra tem "Selecionar todos da tela", "Limpar" e "Finalizar selecionados" (com confirmação). "Todos da tela" respeita busca, origem, fase, coluna e o Período (para finalizar por dia, escolher o dia no Período). Um comando só no banco, até 500 por vez, auditoria em cada cartão (`em_massa: true`). **Não avisa o n8n**: é limpeza do quadro, e o aviso faria a Sara retomar dezenas de conversas de uma vez.

43. **Limpeza do front (15/10, revisão geral pedida pelo Mateus).**
    - **Contraste:** o reset de botão das telas passa a não ter peso (`:where`) na Inbox: o "Finalizar" e o "Ouvir áudio" da equipe ficavam com o texto da cor do fundo.
    - **Cartão do quadro:** atraso vira faixa na lateral (o cartão inteiro vermelho deixava o quadro todo vermelho); a etapa só aparece quando não é "aguardando"; telefone e CPF ficam só no detalhe; nomes em CAIXA ALTA aparecem com iniciais maiúsculas.
    - **Barra do quadro:** fases; seletor "Ver" (esperando a equipe / equipe já respondeu); coluna; período; Selecionar; menu "Mais" (finalizados de hoje, avisos, Dias sem IA); o resumo da fila foi para baixo do título.
    - **Inbox:** sem o selo "24h" na lista e sem "Janela aberta" no cabeçalho (só aparece "fechada"); etiqueta de linha só para conversas que não são do número principal; Protocolo, Não lida e Abrir no WhatsApp no menu "⋯ Mais"; o prefixo "[AUTOMÁTICA · …]" sai do texto da bolha.

44. **Master marca como não lida (15/10, pedido do Mateus).** O "Marcar como não lida" da Inbox vale também para o master: só soma não lida, nunca esconde nada da clínica, e cada marcação fica na auditoria central (`marcar_nao_lida`, número da empresa + 4 últimos dígitos). Abrir uma conversa pelo master continua sem marcar como lida.

45. **Quem leu a conversa (16/10, pedido do Mateus).** Quando alguém da equipe abre uma conversa com algo novo, o painel grava o nome em `wa_conversas.lida_por` (migração 026) e o cabeçalho mostra "Lida por <nome> · hh:mm". Na tela Registro entram "Abriu a conversa" (`ler_conversa`, uma linha por pessoa e conversa a cada 30 min) e "Marcou a conversa como não lida" (`marcar_nao_lida`), da equipe e do master. O master continua sem marcar como lida. Sem a 026 o painel funciona igual, só sem o nome.

46. **Módulos por empresa (16/10, pedido do Mateus).** Cada cliente tem servidor, n8n e banco próprios, e nada de um cliente vai para o banco de outro (a área de legados da SSA nunca entra no banco da clínica). O que só alguns clientes usam vira **módulo**: marcado na tela Empresas (`empresas.modulos`, permissões `m.<módulo>.*`) **e** com o SQL dele rodado no banco daquela empresa (`supabase/modulos/<módulo>/`, registrado em `painel_migracoes`, migração 027). O SQL de módulo começa por `painel_exigir_empresa('<id>')` e aborta sem gravar nada em banco de outra empresa. Desligado: a API responde 404, o catálogo e a ficha não mostram; marcado sem o SQL: 409. O master passa a ter só os módulos que a empresa tem. As tabelas `painel_empresa` e `painel_migracoes` vão para todos os bancos de empresa (clínica e teste incluídos). Como funciona: `docs/modulos.md`.

47. **Cliente novo sem Portainer (06/11, pedido do Mateus).** Tudo o que é de um cliente entra pela tela Empresas; a stack só tem o que é da plataforma inteira (uma vez para todos).
    - **Token da Feegow na tela** (bloco Integrações): testado na Feegow antes de guardar, cifrado no banco central (`empresa_integracoes.token_cifrado`, migração 033), liga a integração `feegow` e o espelho da agenda sozinho. Token recusado não é guardado. `FEEGOW_TOKENS` fica de reserva até cada empresa migrar.
    - **Segredo do n8n por empresa**: gerado na tela, mostrado uma vez, cifrado (`empresas.n8n_segredo_cifrado`). É o `x-painel-segredo` dos avisos e da aba Dúvidas daquela empresa. Sem ele, vale `N8N_WEBHOOK_SEGREDO` (as empresas antigas continuam funcionando).
    - **"Conectar WhatsApp" com um clique** (cadastro incorporado da Meta, coexistência): o cliente escaneia o QR no WhatsApp Business; o painel recebe a conta (WABA), o número e um código de uso único, guarda o código cifrado e pede a conexão. O receptor troca o código pelo token (com a chave secreta do app, que só ele tem), guarda o token cifrado e segue a conexão de sempre (inscreve o app, aponta o número, puxa o histórico). O painel continua sem falar com a Meta (regra 7).
    - **Da plataforma, uma vez:** `META_APP_ID` e `META_CADASTRO_CONFIG_ID` na stack do painel; a chave secreta do app da Planee já está em `META_APP_SECRET` do receptor.
    - **Regra de entrega:** nada é "pronto" se a próxima empresa precisar de um passo fora da tela.

48. **Redes sociais na Inbox (23/11, pedido do Mateus).** A secretária fica só no WhatsApp. As redes sociais entram por um **seletor de canal** ao lado do título da Inbox (WhatsApp ▾ Instagram · @conta (não lidas)), que só aparece para quem tem `redes.ver` e quando a empresa tem conta conectada. `redes.responder` responde no direct. Quem tem só `redes.ver` abre a Inbox direto na rede.
    - **Banco de cada empresa (migração 034):** `rs_contas` (conta conectada; `responder_url` = webhook do n8n que envia a resposta), `rs_conversas`, `rs_mensagens` (mesmo `mid` não duplica) e `rs_comentarios` (para a tela Comentários). Está na base de toda empresa (`supabase/base-empresa.txt`).
    - **Quem grava é o n8n da empresa,** pela API (`/api/v1/redes/contas`, `/mensagens`, `/comentarios`, escopo `crm`). O painel não fala com a Meta, o Google nem o TikTok (regra 7).
    - **Resposta pelo painel:** vai ao `responder_url` da conta com o `x-painel-segredo` da empresa; o n8n envia e devolve `{mid}`; o painel grava a mensagem na hora (o eco com o mesmo `mid` não duplica). Só dentro da janela de 24 h. Toda tentativa vai para o Registro, sem o texto.
    - YouTube e TikTok não têm conversa, só comentário: ficam fora do seletor e vão para a tela Comentários (próxima entrega).

49. **Agenda própria (23/11, pedido do Mateus).** O painel tem agenda própria, para qualquer negócio (não só médico): profissionais, salas, tipos de atendimento (duração, valor, modalidade), grade semanal, bloqueios e agendamentos (migração 035, na base de toda empresa). A ideia de futuro é substituir a Feegow; por enquanto a clínica continua na Feegow e a agenda própria serve a quem não tem sistema (primeiro uso: a demo "Ana, da Clínica Exemplo").
    - **Ligada por padrão** em toda empresa nova (`agenda.ver`, `agenda.editar`, `agenda.config`); desligada na SSA e na clínica. Ligar = marcar na tela Empresas.
    - **A IA marca pela API** (`/api/v1/agenda/...`): horários livres pela grade, vaga conferida com trava do profissional (dois pedidos não pegam a mesma vaga), idempotência pela `chave`.
    - **Cada agendamento é também um serviço** (`servicos`, `sistema = 'agenda'`), para a ficha, a Inbox e os comprovantes funcionarem igual aos da Feegow.
    - **Tela** (tela Agenda): com `agenda.ver` na empresa, a tela é a agenda própria; sem, continua o espelho da Feegow. Semana (colunas = dias) ou Dia (colunas = profissionais), clicar no vazio marca, clicar no agendamento confirma, marca atendido ou falta, remarca ou cancela. "Configurar" (`agenda.config`) cadastra quem atende, tipos, horários de cada um, bloqueios e regras (antecedência, limite de dias, intervalo). A equipe pode marcar encaixe fora da grade; a IA não.
    - Próximas entregas: link público de agendamento e sincronização com o Google Agenda.

50. **Conferir redes (23/12, pedido da clínica).** Antes de confiar na IA nas redes, quem cuida lê todas as respostas dela, uma a uma, numa tela só do menu, e tira da lista ("Tudo certo" ou "Precisa ajustar", com o que mudar).
    - **Permissão própria** (`redes.conferir`): não vem junto com "Ver as redes sociais". O admin da empresa tem tudo o que a empresa tem, então também vê.
    - **Uma linha por decisão da IA** (`rs_conferencias`, migração 039), gravada pelo n8n, com a foto do que foi dito; entram também os casos em que ela não respondeu. Depois de conferida, a linha não muda.
    - **As correções voltam para o n8n** pela API (`GET /api/v1/redes/conferencias`).

51. **Número de fora do Brasil (28/12).** Contato de outro país fica guardado com o código do país, só dígitos, sem 55 na frente. Na API, 12 dígitos ou mais sem 55 já é de fora; na tela é preciso digitar o `+`, porque ali dígito sobrando costuma ser erro. Regras em `lib/telefone.ts`.
52. **Ficha da API em poucas idas ao banco (30/12).** O banco da empresa pode ficar em outra região (~0,2 s por ida) e cada réplica tem 3 conexões por banco. A ficha fazia ~14 idas em fila: 3,3 s sozinha e quase 7 s com cinco pedidos juntos, e o n8n desiste em 5 s. Agora as leituras saem juntas (`lib/lote.ts`): ~1 s sozinha e ~2 s com cinco. O lote é só para leitura; se uma consulta falhar, ele é refeito uma a uma.

## Em aberto

- RLS e PostgREST no Supabase do cliente (só o console responde).
- Visto azul: enviar quando a IA responde, ou só quando um humano abre?
- A Meta exige abrir o app WhatsApp Business de tempos em tempos na coexistência? (a confirmar)
- Lista final de assuntos do quadro de atendimento com a clínica.
