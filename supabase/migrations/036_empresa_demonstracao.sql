-- 036 — Banco CENTRAL: empresa de demonstração (14/12). Numa empresa marcada como demonstração (dados fictícios,
-- ex.: Clínica Exemplo), a Planee (master) usa o painel como um usuário da empresa: CPF e textos sem máscara,
-- abrir conversa marca como lida (registrada como leitura de usuário) e sem os cartões de sombra. Nas outras, nada muda.
-- Idempotente; só acrescenta. Só o master marca, na tela Empresas.
alter table empresas add column if not exists demonstracao boolean not null default false;
