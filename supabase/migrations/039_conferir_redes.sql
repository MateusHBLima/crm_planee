-- 039 — Banco de DADOS de cada empresa: conferir as respostas da IA nas redes sociais (23/12). Uma linha por decisão da
-- IA num direct ou comentário (respondeu, só curtiu, não respondeu, falhou...), como uma foto do que foi dito. Quem
-- grava é o n8n (POST /api/v1/redes/conferencias); quem confere marca "certo" ou "ajustar" na tela Conferir redes
-- (permissão redes.conferir), e o n8n lê as correções (GET /api/v1/redes/conferencias). Idempotente; só acrescenta.
create table if not exists rs_conferencias (
  id             bigserial primary key,
  conta_id       text not null references rs_contas (id),
  chave          text not null,                 -- id de quem gravou (comentario_id, id da execução...): não duplica
  tipo           text not null check (tipo in ('direct', 'comentario')),
  situacao       text not null check (situacao in ('enviado', 'so_curtir', 'sem_resposta', 'em_revisao', 'falhou', 'sombra')),
  pessoa_id      text,
  usuario        text,                          -- @ da pessoa, sem o @
  nome           text,
  post_id        text,
  post_url       text,
  post_titulo    text,
  mensagem       text,                          -- o que a pessoa escreveu (várias seguidas: uma por linha)
  resposta       text,                          -- direct: a resposta; comentário: a resposta pública
  direct         text,                          -- comentário: o direct mandado junto, se houve
  motivo         text,                          -- por que não respondeu, ficou em revisão ou falhou
  em             timestamptz not null default now(),   -- quando a IA decidiu
  resultado      text check (resultado in ('certo', 'ajustar')),   -- null = a conferir
  ajuste         text,                          -- o que mudar, escrito por quem conferiu
  conferido_por  text,
  conferido_em   timestamptz,
  recebido_em    timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (conta_id, chave)
);
create index if not exists rs_conferencias_fila_idx on rs_conferencias (em, id) where resultado is null;
create index if not exists rs_conferencias_feitas_idx on rs_conferencias (conferido_em desc, id desc) where resultado is not null;
alter table rs_conferencias enable row level security; -- só o servidor do painel acessa
