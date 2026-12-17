-- Módulo "duvidas", migração 002 (17/12): as perguntas de cada pessoa passam a ficar em conversas separadas (como no
-- ChatGPT). Cada linha de mod_duvidas (pergunta + resposta) ganha a conversa dela; o histórico mandado ao agente é só o
-- da conversa aberta. As perguntas que já existiam viram uma conversa por pessoa e por dia, com o título da primeira.
-- Só acrescenta (o código antigo continua funcionando) e pode rodar de novo: pega o que ainda estiver sem conversa.
begin;
select painel_exigir_empresa('TROQUE_PELO_ID_DA_EMPRESA');

create table if not exists mod_duvidas_conversas (
  id             uuid primary key default gen_random_uuid(),
  usuario_id     uuid not null,                                -- dono da conversa (pessoa do banco central)
  usuario_nome   text,
  titulo         text not null check (length(titulo) between 1 and 80),
  arquivada      boolean not null default false,               -- some da lista; nada é apagado
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now()             -- última pergunta: ordena a lista
);
create index if not exists mod_duvidas_conversas_usuario on mod_duvidas_conversas (usuario_id, atualizado_em desc);
alter table mod_duvidas_conversas enable row level security;

alter table mod_duvidas add column if not exists conversa_id uuid references mod_duvidas_conversas (id);
create index if not exists mod_duvidas_conversa on mod_duvidas (conversa_id, criado_em);

-- Perguntas antigas: uma conversa por pessoa e por dia (horário de Brasília), título = começo da primeira pergunta.
do $$
declare g record; c uuid; t text; nome text;
begin
  for g in
    select usuario_id, (criado_em at time zone 'America/Sao_Paulo')::date as dia, min(criado_em) as ini, max(criado_em) as fim
      from mod_duvidas where conversa_id is null group by 1, 2
  loop
    select btrim(regexp_replace(pergunta, '\s+', ' ', 'g')), usuario_nome into t, nome
      from mod_duvidas
     where usuario_id = g.usuario_id and conversa_id is null and (criado_em at time zone 'America/Sao_Paulo')::date = g.dia
     order by criado_em limit 1;
    if t is null or t = '' then t := 'Conversa'; end if;
    if length(t) > 40 then t := rtrim(left(t, 40)) || '…'; end if;
    insert into mod_duvidas_conversas (usuario_id, usuario_nome, titulo, criado_em, atualizado_em)
    values (g.usuario_id, nome, t, g.ini, g.fim) returning id into c;
    update mod_duvidas set conversa_id = c
     where usuario_id = g.usuario_id and conversa_id is null and (criado_em at time zone 'America/Sao_Paulo')::date = g.dia;
  end loop;
end $$;

select painel_registrar_migracao('duvidas/002');
commit;
