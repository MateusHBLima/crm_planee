-- 037 — Banco de DADOS de cada empresa: data de lembrete no cartão do quadro (21/12, pedido do Mateus para a coluna
-- "Retornos pendentes" da Neuro Essentia). Recurso genérico, ligado por assunto:
--   crm_topicos.exige_lembrete  true = ao abrir ou editar um cartão desse assunto pela tela, "Lembrar em" (data) e
--                               "Responsável" são obrigatórios. Liga-se pela API/conector (topicos), não por código.
--   atendimentos.lembrar_em     dia em que o responsável deve ser lembrado (o n8n da empresa lê e avisa). Nula fora
--                               dos assuntos com lembrete.
-- Idempotente; só acrescenta. O painel funciona com ou sem ela (lê as colunas com to_jsonb).

alter table crm_topicos add column if not exists exige_lembrete boolean not null default false;
alter table atendimentos add column if not exists lembrar_em date;
create index if not exists atendimentos_lembrar_em on atendimentos (lembrar_em) where lembrar_em is not null and not arquivado;
