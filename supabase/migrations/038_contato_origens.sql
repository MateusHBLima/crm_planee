-- 038 — Banco de DADOS de cada empresa: de onde o lead veio (22/12). Uma linha por "toque": cada vez que a pessoa
-- chegou por algum caminho (anúncio, Instagram, indicação, site...). A origem do lead é o toque mais antigo
-- (lib/origens.ts); toque novo nunca apaga o primeiro. Quem grava: o painel (anúncio "Clique para o WhatsApp" lido de
-- wa_mensagens.bruto->'referral', texto pronto de link conhecido e conversa do Instagram ligada ao contato), a IA da empresa e a equipe, pela API
-- (recurso "origens"). Idempotente.

create table if not exists contato_origens (
  id              uuid primary key default gen_random_uuid(),
  contato_id      uuid not null references contatos (id),
  origem          text not null,                         -- id da lista de origens (lib/origens.ts + crm_config "origens")
  canal           text,                                  -- por onde chegou: whatsapp, instagram, facebook, tiktok, youtube, site, telefone, presencial, outro
  detalhe         text,                                  -- ex.: título do anúncio, quem indicou, nome do médico
  dados           jsonb not null default '{}'::jsonb,    -- livre: id do anúncio, link, ctwa_clid, texto pronto, confianca...
  quem_registrou  text not null,                         -- painel, nome da chave da API (IA) ou da pessoa da equipe
  quando          timestamptz not null default now(),    -- quando o toque aconteceu (não quando foi gravado)
  referencia      text unique,                           -- o que o painel já leu sozinho (wa:<wamid>, rs:<conta>:<pessoa>): não grava duas vezes
  arquivado       boolean not null default false,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);
create index if not exists contato_origens_contato_idx on contato_origens (contato_id, quando) where not arquivado;
create index if not exists contato_origens_origem_idx on contato_origens (origem) where not arquivado;
alter table contato_origens enable row level security; -- só o servidor do painel acessa

-- Mensagens que vieram de anúncio "Clique para o WhatsApp" (a Meta manda o bloco referral na primeira delas).
create index if not exists wa_mensagens_referral_idx on wa_mensagens (enviada_em) where bruto ? 'referral';

-- Código curto da conversa da rede (ex.: IG-4F2K), que vai no texto pronto do link do WhatsApp e liga as duas conversas.
alter table rs_conversas add column if not exists codigo text;
create unique index if not exists rs_conversas_codigo_idx on rs_conversas (codigo) where codigo is not null;
