import 'server-only';
import { segredoN8n } from '@/lib/integracoes';
import type { Etiqueta } from '@/lib/etiquetas';
import { bancoDaEmpresa, central, ErroApi } from '@/lib/db';
import { limparCor, type Cor } from '@/lib/cores';
import { efetivas } from '@/lib/permissoes';
import { lerIntervalo, type Intervalo } from '@/lib/periodo';
import * as api from '@/lib/api/servico';
import { atorDe, pode, podeArquivar, type Usuario } from '@/lib/sessao';
import { chaveTelefone, normalizarTelefone, SQL_MESMO_TELEFONE, telefoneDoWhats } from '@/lib/telefone';
import { nomeDoTipo, SQL_EH_FOLLOWUP } from '@/lib/automaticas-nomes';
import { agenteDoValor } from '@/lib/agente';
import { origensDaEmpresa, origensDosContatos, type OrigemItem, type Toque } from '@/lib/origens';

// Banco de dados da empresa escolhida pela pessoa (decisão 26). Sem empresa, nada de CRM.
function db(u: Usuario) {
  if (!u.empresa) throw new ErroApi(403, 'Escolha uma empresa para abrir o CRM.');
  if (!pode(u, 'crm.ver')) throw new ErroApi(403, 'Você não tem acesso ao CRM nesta empresa.');
  return bancoDaEmpresa(u.empresa);
}

// Leitura e ações do CRM para as telas do painel. Toda escrita passa pela mesma camada da API
// (lib/api/servico.ts), com auditoria em nome da pessoa logada.

export type Etapa = 'aguardando' | 'em_atendimento' | 'pendente' | 'finalizado';
export const ETAPAS: Etapa[] = ['aguardando', 'em_atendimento', 'pendente', 'finalizado'];
const NOMES_PADRAO: Record<Etapa, string> = {
  aguardando: 'Aguardando equipe', em_atendimento: 'Em atendimento', pendente: 'Pendente interno', finalizado: 'Finalizado',
};

export type { Etiqueta };
// exige_lembrete (migração 037): cartão deste assunto pede "Lembrar em" e "Responsável" na tela. Banco sem a 037: false.
export type Topico = { id: string; nome: string; icone: string; ordem: number; cor: Cor | null; exige_lembrete: boolean };
export type Cartao = {
  id: string; topico_id: string | null; etapa: Etapa; resumo: string; sombra: boolean;
  aberto_por: string | null; aberto_em: string; atualizado_em: string; responsavel: string | null; assumido_em: string | null; finalizado_em: string | null;
  contato_id: string | null; nome: string | null; telefone: string | null; documento: string | null; notas: number; lead: boolean;
  alerta: boolean; // aberto por alerta (ex.: comprovante suspeito): vermelho desde que abre
  // Último follow-up ou retomada enviados pela IA ao contato nos últimos 31 dias (migração 017), para o cartão.
  automatica?: Automatica | null;
  // "Esperando a equipe" (14/10, pedido da Letícia): cartão aberto pela IA, ainda aguardando, sem nenhuma mensagem
  // da equipe (celular ou painel) para o contato depois que abriu. Fora disso (ou banco sem a Inbox), fica de fora.
  esperandoEquipe?: boolean;
  // "Equipe já respondeu, falta finalizar" (14/10, pedido da Letícia): cartão em aberto (não finalizado) com mensagem
  // da equipe (celular ou painel) para o contato depois que abriu. Lembra de clicar em Finalizar.
  respondidoEquipe?: boolean;
  // Etiquetas do cartão (migração 032), ids na ordem em que foram postas. Banco sem a 032: lista vazia.
  etiquetas: string[];
  // Dia para lembrar o responsável (migração 037), AAAA-MM-DD. Banco sem a 037 ou sem data: null.
  lembrar_em: string | null;
};
export type Automatica = { tipo: string; nome: string; quando: string };
// Prazos do quadro, em minutos: depois de "amarelo" o cartão fica amarelo, depois de "vermelho", vermelho.
// Aguardando conta desde que abriu; pendente interno, desde a última mudança (atualizado_em).
export type Prazo = { amarelo: number; vermelho: number };
export type Prazos = { aguardando: Prazo; pendente: Prazo };
// Aguardando: amarelo com 12 h e vermelho com 1 dia (13/10, pedido da clínica; antes 15 e 30 min).
export const PRAZOS_PADRAO: Prazos = { aguardando: { amarelo: 12 * 60, vermelho: 24 * 60 }, pendente: { amarelo: 24 * 60, vermelho: 48 * 60 } };

export type Quadro = {
  topicos: Topico[]; etapas: Record<Etapa, string>; cartoes: Cartao[]; finalizadosHoje: number; fuso: string; lidoEm: string;
  // Etiquetas da empresa (migração 032). Com pelo menos uma, o cartão troca Finalizar/Passar pelo botão "Etiqueta".
  etiquetas: Etiqueta[];
  prazos: Prazos;
  // Período escolhido no filtro de data (11/10): null = o quadro de agora (abertos e finalizados de hoje).
  periodo: Intervalo | null;
  hoje: string; // YYYY-MM-DD no fuso do painel (o filtro de data começa daqui)
  // Quem está olhando: nome (cartão passado para a pessoa avisa sempre) e de quais assuntos ela recebe aviso.
  eu: { nome: string; assuntos: string[] | null; escolhe: boolean };
};

export const fuso = () => process.env.PAINEL_FUSO || 'America/Sao_Paulo';

// CPF no meio do texto ou no campo documento: o master (Planee) vê só o final (regra 6).
const CPF_TEXTO = /\b(\d{3})\.?(\d{3})\.?(\d{3})-?(\d{2})\b/g;
export function mascararTexto(t: string) { return t.replace(CPF_TEXTO, (_m, _a, _b, _c, d: string) => '***.***.***-' + d); }
function mascararDoc(d: string | null) { return d ? '***.***.***-' + d.replace(/\D/g, '').slice(-2) : null; }

const SOMBRA = /^\s*\[SOMBRA\]\s*/;
// Cartões da Sara nova em modo sombra (pacientes reais da produção, a IA não respondeu): só a Planee (master) vê,
// e ninguém move nem finaliza (finalizar avisaria o n8n com o telefone real). Auditoria 01/10, S4.
const SQL_SEM_SOMBRA = `a.resumo !~ '^\\s*\\[SOMBRA\\]'`;
// O pg devolve Date; a tela recebe texto ISO.
const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

function limparCartao(u: Usuario, r: Record<string, unknown>): Cartao {
  const resumo = String(r.resumo ?? '');
  const c = {
    ...(r as unknown as Cartao),
    sombra: SOMBRA.test(resumo),
    resumo: resumo.replace(SOMBRA, ''),
    notas: Number(r.notas) || 0,
    lead: Boolean(r.oportunidade_id),
    automatica: limparAutomatica(r.automatica),
    alerta: r.alerta === true,
    aberto_em: iso(r.aberto_em) as string,
    atualizado_em: (iso(r.atualizado_em) ?? iso(r.aberto_em)) as string,
    assumido_em: iso(r.assumido_em),
    finalizado_em: iso(r.finalizado_em),
    etiquetas: Array.isArray(r.etiquetas) ? (r.etiquetas as unknown[]).map(String) : [],
    lembrar_em: typeof r.lembrar_em === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.lembrar_em) ? r.lembrar_em : null,
  };
  if (u.visaoPlanee) { c.resumo = mascararTexto(c.resumo); c.documento = mascararDoc(c.documento); }
  return c;
}

// Valor salvo em Configurações (crm_config "prazos_atendimento"); o que faltar ou vier errado fica no padrão.
function limparPrazos(v: unknown): Prazos {
  const r: Prazos = JSON.parse(JSON.stringify(PRAZOS_PADRAO));
  const x = (v ?? {}) as Record<string, Record<string, unknown>>;
  for (const e of ['aguardando', 'pendente'] as const) {
    const a = Number(x[e]?.amarelo), b = Number(x[e]?.vermelho);
    if (Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b > a && b <= 30 * 24 * 60) r[e] = { amarelo: a, vermelho: b };
  }
  return r;
}

async function lerPrazos(u: Usuario): Promise<Prazos> {
  const r = await db(u).query(`select valor from crm_config where chave = 'prazos_atendimento'`);
  return limparPrazos(r.rows[0]?.valor);
}

async function nomesEtapas(u: Usuario): Promise<Record<Etapa, string>> {
  const r = await db(u).query(`select valor from crm_config where chave = 'etapas_atendimento'`);
  const v = (r.rows[0]?.valor ?? {}) as Partial<Record<Etapa, string>>;
  return { ...NOMES_PADRAO, ...v };
}

const SELECT_CARTAO = `
  select a.id, a.topico_id, a.etapa, a.resumo, a.aberto_por, a.aberto_em, a.atualizado_em, a.responsavel, a.assumido_em, a.finalizado_em,
         a.oportunidade_id, a.contato_id, c.nome, c.telefone, c.documento,
         coalesce((to_jsonb(a) ->> 'alerta')::boolean, false) as alerta,
         coalesce(to_jsonb(a) -> 'etiquetas', '[]'::jsonb) as etiquetas,
         to_jsonb(a) ->> 'lembrar_em' as lembrar_em,
         (select count(*) from notas n where n.alvo_tipo = 'atendimentos' and n.alvo_id = a.id and not n.arquivado) as notas
    from atendimentos a left join contatos c on c.id = a.contato_id`;

// No quadro, o resumo vai cortado (o cartão mostra poucas linhas; o detalhe traz o texto inteiro). O banco fica em
// outra região, e o resumo inteiro de 60 cartões dobrava o tamanho da resposta (09/10).
export const RESUMO_NO_QUADRO = 600;
const SELECT_CARTAO_QUADRO = SELECT_CARTAO.replace('a.etapa, a.resumo,', `a.etapa, left(a.resumo, ${RESUMO_NO_QUADRO}) as resumo,`);

// Último follow-up ou retomada enviados ao contato (envios_automaticos, migração 017). Banco sem a 017: a consulta
// roda de novo sem esta coluna (comAutomatica abaixo).
const SQL_AUTOMATICA = (contato: string) => `
  (select json_build_object('tipo', e.tipo, 'quando', e.quando) from envios_automaticos e
    where e.contato_id = ${contato} and e.situacao = 'enviado' and ${SQL_EH_FOLLOWUP('e.tipo')} and e.quando > now() - interval '31 days'
    order by e.quando desc limit 1) as automatica`;
const SEM_AUTOMATICA = 'null::json as automatica';
// Etiquetas da empresa (migração 032) na mesma consulta do quadro. Banco sem a 032: roda de novo sem elas.
const SQL_ETIQUETAS = `(select coalesce(json_agg(e order by e.ordem, e.nome), '[]'::json)
    from (select id, nome, cor, ordem, topico_destino, mover_de, mostrar from crm_etiquetas where not arquivado) e) as etiquetas`;
async function comEtiquetas<T>(rodar: (col: string) => Promise<T>): Promise<T> {
  try { return await rodar(SQL_ETIQUETAS); }
  catch (e) { if ((e as { code?: string }).code === '42P01' && /crm_etiquetas/.test(String((e as Error).message))) return rodar(`'[]'::json as etiquetas`); throw e; }
}
async function comAutomatica<T>(rodar: (col: (contato: string) => string) => Promise<T>): Promise<T> {
  try { return await rodar(SQL_AUTOMATICA); }
  catch (e) { if ((e as { code?: string }).code === '42P01') return rodar(() => SEM_AUTOMATICA); throw e; }
}
function limparAutomatica(v: unknown): Automatica | null {
  const x = v as { tipo?: string; quando?: string } | null;
  return x?.tipo && x.quando ? { tipo: x.tipo, nome: nomeDoTipo(x.tipo), quando: new Date(x.quando).toISOString() } : null;
}

export async function lerQuadro(u: Usuario, periodoPedido?: Intervalo | null): Promise<Quadro> {
  const f = fuso();
  const periodo = periodoPedido ? lerIntervalo(periodoPedido.de, periodoPedido.ate) : null;
  // Uma consulta só (uma ida ao banco, uma conexão): assuntos, nomes das etapas, prazos, cartões e a contagem de
  // finalizados de hoje. O banco fica em outra região; cinco consultas em paralelo abriam cinco conexões.
  // Abertos primeiro e do mais antigo para o mais novo: com muito acúmulo, o limite corta os finalizados de hoje
  // e os abertos mais novos, nunca os que esperam há mais tempo.
  const banco = db(u);
  const r = await comEtiquetas((etq) => comAutomatica((auto) => banco.query(
    `with hoje as (select (date_trunc('day', now() at time zone $1) at time zone $1) as ini),
     cartoes as (
       ${SELECT_CARTAO_QUADRO.replace(' from atendimentos a', `, ${auto('a.contato_id')}
    from atendimentos a`)}
        where not a.arquivado and ($2::boolean or ${SQL_SEM_SOMBRA})
          and (case when $3::date is null then (a.etapa <> 'finalizado' or a.finalizado_em >= (select ini from hoje))
                    else a.aberto_em >= ($3::date::timestamp at time zone $1) and a.aberto_em < (($4::date + 1)::timestamp at time zone $1) end)
        order by (a.etapa = 'finalizado'), a.aberto_em limit 1000)
     select
       (select coalesce(json_agg(t order by t.ordem, t.nome), '[]'::json)
          from (select id, nome, icone, ordem, to_jsonb(x) ->> 'cor' as cor,
                       coalesce((to_jsonb(x) ->> 'exige_lembrete')::boolean, false) as exige_lembrete
                  from crm_topicos x where not arquivado) t) as topicos,
       (select valor from crm_config where chave = 'etapas_atendimento') as etapas,
       (select valor from crm_config where chave = 'prazos_atendimento') as prazos,
       (select count(*)::int from atendimentos a where not a.arquivado and a.etapa = 'finalizado'
           and ($2::boolean or ${SQL_SEM_SOMBRA}) and a.finalizado_em >= (select ini from hoje)) as fin,
       (select coalesce(json_agg(c order by (c.etapa = 'finalizado'), c.aberto_em), '[]'::json) from cartoes c) as cartoes,
       ${etq},
       to_char(now() at time zone $1, 'YYYY-MM-DD') as dia`, [f, u.visaoPlanee, periodo?.de ?? null, periodo?.ate ?? null])));
  const x = r.rows[0];
  const cartoes = (x.cartoes as Record<string, unknown>[]).map((c) => limparCartao(u, c));
  await marcarEsperandoEquipe(banco, cartoes);
  return {
    periodo, hoje: String(x.dia),
    eu: { nome: u.nome, assuntos: u.assuntosAviso, escolhe: !u.master },
    topicos: (x.topicos as Topico[]).map((t) => ({ ...t, cor: limparCor(t.cor), exige_lembrete: t.exige_lembrete === true })), etapas: { ...NOMES_PADRAO, ...((x.etapas ?? {}) as Partial<Record<Etapa, string>>) },
    fuso: f, lidoEm: new Date().toISOString(), prazos: limparPrazos(x.prazos),
    cartoes, finalizadosHoje: x.fin,
    etiquetas: ((x.etiquetas ?? []) as Etiqueta[]).map((e) => ({ ...e, ordem: Number(e.ordem) || 0, mover_de: Array.isArray(e.mover_de) ? e.mover_de.map(String) : [], mostrar: e.mostrar !== false })),
  };
}

// Marca os cartões pela resposta da equipe no WhatsApp (mensagem de origem celular ou painel para o mesmo número
// depois que o cartão abriu), numa ida só ao banco com os cartões em aberto:
// - esperandoEquipe: aberto pela IA, ainda em "aguardando" e sem resposta da equipe;
// - respondidoEquipe: em aberto (qualquer etapa menos finalizado) e a equipe já respondeu — falta finalizar.
// Banco sem as tabelas da Inbox (migração 008): nada é marcado.
async function marcarEsperandoEquipe(banco: ReturnType<typeof db>, cartoes: Cartao[]) {
  const abertos = cartoes.filter((k) => k.etapa !== 'finalizado' && !k.sombra && k.contato_id && k.telefone);
  if (!abertos.length) return;
  try {
    const r = await banco.query(
      `select a.id from atendimentos a join contatos c on c.id = a.contato_id
        where a.id = any($1::uuid[])
          and exists (select 1 from wa_conversas cv join wa_mensagens m on m.numero_id = cv.numero_id and m.wa_id = cv.wa_id
                       where substr(cv.wa_id, 3, 2) = substr(regexp_replace(c.telefone, '\\D', '', 'g'), 3, 2)
                         and right(cv.wa_id, 8) = right(regexp_replace(c.telefone, '\\D', '', 'g'), 8)
                         and m.direcao = 'saida' and m.origem in ('celular', 'painel') and m.enviada_em > a.aberto_em)`,
      [abertos.map((k) => k.id)]);
    const respondidos = new Set(r.rows.map((x) => String(x.id)));
    for (const k of abertos) {
      k.respondidoEquipe = respondidos.has(k.id);
      if (k.etapa === 'aguardando' && /^ia$/i.test(String(k.aberto_por ?? ''))) k.esperandoEquipe = !respondidos.has(k.id);
    }
  } catch (e) {
    if ((e as { code?: string }).code !== '42P01') throw e;
  }
}

export type Evento = { quando: string; texto: string; quem: string | null; tipo: 'nota' | 'acao' };
export type Detalhe = { cartao: Cartao; eventos: Evento[] };

export async function lerDetalhe(u: Usuario, id: string): Promise<Detalhe> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))) throw new ErroApi(404, 'Atendimento não encontrado. Ele pode ter sido arquivado.');
  // Uma ida só ao banco: o cartão, os nomes das etapas, as notas e o que aconteceu (auditoria).
  const r = await db(u).query(
    `select (select row_to_json(c) from (${SELECT_CARTAO} where a.id = $1::uuid) c) as cartao,
            (select valor from crm_config where chave = 'etapas_atendimento') as etapas,
            (select coalesce(json_agg(n order by n.criado_em), '[]'::json)
               from (select texto, autor, criado_em from notas where alvo_tipo = 'atendimentos' and alvo_id = $1::uuid and not arquivado) n) as notas,
            (select coalesce(json_agg(x order by x.quando), '[]'::json)
               from (select p.quando, p.acao, p.detalhe, p.usuario_id, coalesce(u.nome, k.nome) as quem
                       from painel_auditoria p left join painel_usuarios u on u.id = p.usuario_id left join api_chaves k on k.id = p.chave_id
                      where p.recurso = 'atendimentos' and p.alvo_id::text = $1::text) x) as aud`, [id]);
  const linha = r.rows[0];
  if (!linha?.cartao) throw new ErroApi(404, 'Atendimento não encontrado. Ele pode ter sido arquivado.');
  const etapas = { ...NOMES_PADRAO, ...((linha.etapas ?? {}) as Partial<Record<Etapa, string>>) };
  const cartao = limparCartao(u, linha.cartao);
  if (cartao.sombra && !u.visaoPlanee) throw new ErroApi(404, 'Atendimento não encontrado. Ele pode ter sido arquivado.');
  const notas = { rows: linha.notas as { texto: string; autor: string; criado_em: string }[] };
  const aud = { rows: linha.aud as { quando: string; acao: string; detalhe: unknown; usuario_id: string | null; quem: string | null }[] };
  // As pessoas ficam no banco central (decisão 26): o nome de quem fez sai de lá.
  const semNome = [...new Set(aud.rows.filter((r) => !r.quem && r.usuario_id).map((r) => String(r.usuario_id)))];
  if (semNome.length) {
    const nomes = await nomesDasPessoas(semNome);
    for (const r of aud.rows) if (!r.quem && r.usuario_id) r.quem = nomes.get(String(r.usuario_id))?.nome ?? null;
  }
  const eventos: Evento[] = [
    { quando: cartao.aberto_em, texto: `Aberto${cartao.aberto_por ? ' por ' + cartao.aberto_por : ''}`, quem: null, tipo: 'acao' },
  ];
  for (const r of aud.rows) {
    if (r.acao === 'criar') continue;
    const d = (r.detalhe ?? {}) as Record<string, string>;
    let t = r.acao === 'arquivar' ? 'Arquivou' : 'Editou';
    if (d.passou_para) t = `Passou para ${d.passou_para}${d.responsavel ? ` · ${d.responsavel}` : ''}`;
    else if (d.etapa === 'em_atendimento' && d.responsavel) t = 'Assumiu';
    else if (d.etapa) t = `Moveu para ${etapas[d.etapa as Etapa] ?? d.etapa}`;
    else if (d.etiqueta) t = `${d.acao === 'tirou' ? 'Tirou' : 'Pôs'} a etiqueta ${d.etiqueta_nome ?? d.etiqueta}${d.topico_nome ? ` · foi para ${d.topico_nome}` : ''}`;
    else if (d.topico_id) t = 'Mudou o assunto';
    else if (d.responsavel) t = `Responsável: ${d.responsavel}`;
    eventos.push({ quando: new Date(r.quando).toISOString(), texto: t, quem: r.quem, tipo: 'acao' });
  }
  for (const n of notas.rows) {
    const texto = String(n.texto).replace(SOMBRA, '');
    eventos.push({ quando: new Date(n.criado_em).toISOString(), texto: u.visaoPlanee ? mascararTexto(texto) : texto, quem: n.autor, tipo: 'nota' });
  }
  eventos.sort((x, y) => x.quando.localeCompare(y.quando));
  return { cartao, eventos };
}

// ---- Ações do quadro ----

const ERRO_SOMBRA = 'Cartão sombra serve só para conferir o que a Sara nova teria feito: dá para anotar e arquivar, não para mover.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAO_ACHADO = 'Atendimento não encontrado. Ele pode ter sido arquivado.';
const SQL_E_SOMBRA = `(coalesce(resumo, '') ~ '^\\s*\\[SOMBRA\\]')`;

// Ações do quadro em uma ida só ao banco (09/10). O banco da clínica fica em outra região (~0,2 s por ida); antes,
// cada clique fazia 5 a 8 idas em fila (conferir, begin, update, auditoria, commit...). Agora cada ação é um único
// comando com CTEs: trava a linha, confere, muda e grava a auditoria juntos (um comando só já é atômico).
// As regras são as mesmas de antes (e as da API, lib/api/servico.ts): sombra não se move, "aguardando" só se
// assume uma vez, quem tira do aguardando vira responsável, finalizar avisa o n8n.
function exigirEditar(u: Usuario) {
  if (!pode(u, 'crm.editar')) throw new ErroApi(403, 'Você não tem permissão para isso nesta empresa.');
  return db(u);
}

function traduzir(e: unknown): never {
  const code = (e as { code?: string }).code;
  if (code === '23503') throw new ErroApi(400, 'Referência inválida: o registro ligado não existe.');
  if (code === '22P02') throw new ErroApi(400, 'Formato de valor inválido.');
  if (code === '23514') throw new ErroApi(400, 'Valor fora do permitido.');
  throw e;
}

export async function assumir(u: Usuario, id: string) {
  const banco = exigirEditar(u);
  if (!UUID.test(String(id))) throw new ErroApi(404, NAO_ACHADO);
  const r = await banco.query(
    `with alvo as (select id, etapa, responsavel, ${SQL_E_SOMBRA} as sombra from atendimentos where id = $1 and not arquivado for update),
     upd as (update atendimentos a set etapa = 'em_atendimento', responsavel = $2, assumido_em = coalesce(a.assumido_em, now()),
                    finalizado_em = null, atualizado_em = now()
               from alvo where a.id = alvo.id and alvo.etapa = 'aguardando' and not alvo.sombra returning a.id),
     aud as (insert into painel_auditoria (usuario_id, acao, recurso, alvo_id, detalhe)
             select $3::uuid, 'atualizar', 'atendimentos', $1::text, jsonb_build_object('etapa', 'em_atendimento', 'responsavel', $2::text) from upd)
     select etapa, responsavel, sombra, exists (select 1 from upd) as feito from alvo`, [id, u.nome, u.id]).catch(traduzir);
  const x = r.rows[0];
  if (!x || (x.sombra && !u.visaoPlanee)) throw new ErroApi(404, NAO_ACHADO);
  if (x.sombra) throw new ErroApi(409, ERRO_SOMBRA);
  if (!x.feito) throw new ErroApi(409, x.responsavel ? `${x.responsavel} já assumiu este atendimento.` : 'Este atendimento já saiu de "aguardando".');
}

// "de" é a etapa que a tela mostrava. Se outra pessoa mudou o cartão nesse meio-tempo, não sobrescreve:
// avisa e a tela recarrega (auditoria 01/10, U3).
export async function mover(u: Usuario, id: string, etapa: Etapa, de?: Etapa) {
  if (!ETAPAS.includes(etapa)) throw new ErroApi(400, 'Etapa inválida.');
  const banco = exigirEditar(u);
  if (!UUID.test(String(id))) throw new ErroApi(404, NAO_ACHADO);
  const deOk = de && ETAPAS.includes(de) ? de : null;
  const r = await banco.query(
    `with alvo as (select id, etapa, responsavel, contato_id, ${SQL_E_SOMBRA} as sombra from atendimentos where id = $1 and not arquivado for update),
     upd as (update atendimentos a set etapa = $2::text,
                    responsavel = case when $2::text <> 'aguardando' and a.responsavel is null then $3::text else a.responsavel end,
                    assumido_em = case when $2::text <> 'aguardando' then coalesce(a.assumido_em, now()) else a.assumido_em end,
                    finalizado_em = case when $2::text = 'finalizado' then now() else null end,
                    atualizado_em = now()
               from alvo where a.id = alvo.id and not alvo.sombra and ($4::text is null or alvo.etapa = $4::text) and alvo.etapa <> $2::text
             returning a.id),
     aud as (insert into painel_auditoria (usuario_id, acao, recurso, alvo_id, detalhe)
             select $5::uuid, 'atualizar', 'atendimentos', $1::text,
                    jsonb_build_object('etapa', $2::text)
                      || case when $2::text <> 'aguardando' and alvo.responsavel is null then jsonb_build_object('responsavel', $3::text) else '{}'::jsonb end
               from upd, alvo)
     select alvo.etapa, alvo.sombra, exists (select 1 from upd) as feito,
            (select c.telefone from contatos c where c.id = alvo.contato_id) as telefone
       from alvo`, [id, etapa, u.nome, deOk, u.id]).catch(traduzir);
  const x = r.rows[0];
  if (!x || (x.sombra && !u.visaoPlanee)) throw new ErroApi(404, NAO_ACHADO);
  if (x.sombra) throw new ErroApi(409, ERRO_SOMBRA);
  if (!x.feito) {
    // A tela mostrava outra etapa: alguém mexeu antes (mesmo que tenha sido para a etapa pedida). Senão, já estava lá.
    if (!deOk || x.etapa === deOk) return;
    const nomes = await nomesEtapas(u);
    throw new ErroApi(409, `Outra pessoa já mudou este atendimento para "${nomes[x.etapa as Etapa] ?? x.etapa}". O quadro foi atualizado.`);
  }
  // O aviso ao n8n não segura a tela: a Sara retoma em segundo plano.
  if (etapa === 'finalizado') void avisarFinalizado(u, id, x.telefone ?? null);
}

// Finalizar em massa (15/10): os cartões escolhidos no quadro, num comando só (um por um levaria ~0,2 s cada).
// Mesma regra do finalizar de um: sombra e arquivado ficam de fora, quem não tem responsável fica com quem clicou, e
// cada cartão vai para a auditoria. Não avisa o n8n: é limpeza do quadro, e o aviso faria a Sara retomar dezenas
// de conversas de uma vez. Devolve quantos foram finalizados.
export const MAX_EM_MASSA = 500;
export async function finalizarVarios(u: Usuario, ids: unknown): Promise<number> {
  const banco = exigirEditar(u);
  const lista = Array.isArray(ids) ? [...new Set(ids.map(String).filter((x) => UUID.test(x)))] : [];
  if (!lista.length) throw new ErroApi(400, 'Selecione pelo menos um atendimento.');
  if (lista.length > MAX_EM_MASSA) throw new ErroApi(400, `No máximo ${MAX_EM_MASSA} atendimentos por vez.`);
  const r = await banco.query(
    `with upd as (update atendimentos a set etapa = 'finalizado', responsavel = coalesce(a.responsavel, $2),
                         assumido_em = coalesce(a.assumido_em, now()), finalizado_em = now(), atualizado_em = now()
                   where a.id = any($1::uuid[]) and not a.arquivado and a.etapa <> 'finalizado' and not ${SQL_E_SOMBRA}
                 returning a.id),
     aud as (insert into painel_auditoria (usuario_id, acao, recurso, alvo_id, detalhe)
             select $3::uuid, 'atualizar', 'atendimentos', upd.id::text, jsonb_build_object('etapa', 'finalizado', 'em_massa', true) from upd)
     select count(*)::int as n from upd`, [lista, u.nome, u.id]).catch(traduzir);
  return Number(r.rows[0]?.n) || 0;
}

export async function mudarAssunto(u: Usuario, id: string, topico: string) {
  const banco = exigirEditar(u);
  if (!UUID.test(String(id))) throw new ErroApi(404, `atendimentos/${id} não encontrado.`);
  const t = String(topico ?? '');
  if (!t || t.length > 60) throw new ErroApi(400, 'Assunto inválido.');
  const r = await banco.query(
    `with upd as (update atendimentos set topico_id = $2, atualizado_em = now() where id = $1 returning id),
     aud as (insert into painel_auditoria (usuario_id, acao, recurso, alvo_id, detalhe)
             select $3::uuid, 'atualizar', 'atendimentos', $1::text, jsonb_build_object('topico_id', $2::text) from upd)
     select exists (select 1 from upd) as feito`, [id, t, u.id]).catch(traduzir);
  if (!r.rows[0]?.feito) throw new ErroApi(404, `atendimentos/${id} não encontrado.`);
}

// Etiqueta (migração 032, 30/10): põe ou tira a etiqueta do cartão, num comando só. Pôr uma etiqueta com coluna de
// destino leva o cartão para lá, se ele estiver numa das colunas de "mover_de" (vazio = qualquer uma). Tirar nunca
// move. As etiquetas acumulam, como no Trello. Devolve o que aconteceu, para o aviso da tela.
export async function etiquetar(u: Usuario, id: string, etiqueta: string): Promise<{ nome: string; tirou: boolean; foiPara: string | null }> {
  const banco = exigirEditar(u);
  if (!UUID.test(String(id))) throw new ErroApi(404, NAO_ACHADO);
  const e = String(etiqueta ?? '');
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(e)) throw new ErroApi(400, 'Etiqueta inválida.');
  const r = await banco.query(
    `with alvo as (select id, topico_id, etiquetas, ${SQL_E_SOMBRA} as sombra from atendimentos where id = $1 and not arquivado for update),
     et as (select id, nome, topico_destino, mover_de from crm_etiquetas where id = $2 and not arquivado),
     calc as (select alvo.id, et.nome, $2 = any(alvo.etiquetas) as tinha,
                     case when $2 = any(alvo.etiquetas) then array_remove(alvo.etiquetas, $2::text) else alvo.etiquetas || $2::text end as novas,
                     case when not ($2 = any(alvo.etiquetas)) and et.topico_destino is not null and et.topico_destino is distinct from alvo.topico_id
                               and (cardinality(et.mover_de) = 0 or alvo.topico_id = any(et.mover_de))
                               and exists (select 1 from crm_topicos t where t.id = et.topico_destino and not t.arquivado)
                          then et.topico_destino end as vai
                from alvo, et where not alvo.sombra),
     upd as (update atendimentos a set etiquetas = calc.novas, topico_id = coalesce(calc.vai, a.topico_id), atualizado_em = now()
               from calc where a.id = calc.id returning a.id),
     aud as (insert into painel_auditoria (usuario_id, acao, recurso, alvo_id, detalhe)
             select $3::uuid, 'atualizar', 'atendimentos', $1::text,
                    jsonb_build_object('etiqueta', $2::text, 'etiqueta_nome', calc.nome, 'acao', case when calc.tinha then 'tirou' else 'pos' end)
                      || case when calc.vai is not null then jsonb_build_object('topico_id', calc.vai,
                           'topico_nome', (select t.nome from crm_topicos t where t.id = calc.vai)) else '{}'::jsonb end
               from calc join upd on upd.id = calc.id)
     select (select sombra from alvo) as sombra, (select count(*) from alvo)::int as achou, (select count(*) from et)::int as existe,
            (select nome from calc) as nome, (select tinha from calc) as tinha,
            (select t.nome from calc join crm_topicos t on t.id = calc.vai) as foi_para`, [id, e, u.id]).catch((err) => {
    if ((err as { code?: string }).code === '42P01') throw new ErroApi(400, 'Este CRM ainda não tem etiquetas.');
    return traduzir(err);
  });
  const x = r.rows[0];
  if (!x?.achou || (x.sombra && !u.visaoPlanee)) throw new ErroApi(404, NAO_ACHADO);
  if (x.sombra) throw new ErroApi(409, ERRO_SOMBRA);
  if (!x.existe) throw new ErroApi(404, 'Etiqueta não encontrada. Ela pode ter sido apagada; o quadro foi atualizado.');
  return { nome: String(x.nome), tirou: x.tinha === true, foiPara: x.foi_para ?? null };
}

// Nome e e-mail das pessoas, pelo id (banco central). Usado no histórico do cartão e na tela Registro.
export async function nomesDasPessoas(ids: string[]): Promise<Map<string, { nome: string; email: string }>> {
  const validos = ids.filter((x) => UUID.test(x));
  if (!validos.length) return new Map();
  const r = await central().query(`select id, nome, email from painel_usuarios where id = any($1::uuid[])`, [validos]);
  return new Map(r.rows.map((x) => [String(x.id), { nome: String(x.nome), email: String(x.email) }]));
}

// Assuntos do quadro (só id e nome) para a tela Equipe escolher os avisos de cada pessoa. Só quem cuida da equipe.
export async function assuntosParaAvisos(u: Usuario): Promise<{ id: string; nome: string }[]> {
  if (!u.empresa || (u.nivel !== 'admin' && u.nivel !== 'master')) return [];
  const r = await bancoDaEmpresa(u.empresa).query(`select id, nome from crm_topicos where not arquivado order by ordem, nome`);
  return r.rows.map((t) => ({ id: String(t.id), nome: String(t.nome) }));
}

// Pessoas da equipe que podem atender no CRM desta empresa (para "Passar para…"). Só nome e assuntos: nada de e-mail.
export type PessoaCrm = { id: string; nome: string; assuntos: string[] | null };
export async function pessoasDoCrm(u: Usuario): Promise<PessoaCrm[]> {
  exigirEditar(u);
  const r = await central().query(
    `select p.id, p.nome, v.nivel, v.permissoes, e.modulos, to_jsonb(v) -> 'assuntos_aviso' as assuntos
       from painel_vinculos v join painel_usuarios p on p.id = v.usuario_id join empresas e on e.id = v.empresa_id
      where v.empresa_id = $1 and v.ativo and p.ativo and not p.master
      order by p.nome`, [u.empresa!.id]);
  return r.rows
    .filter((x) => efetivas(x.nivel, x.modulos ?? [], x.permissoes ?? []).includes('crm.ver'))
    .map((x) => ({ id: String(x.id), nome: String(x.nome), assuntos: Array.isArray(x.assuntos) ? x.assuntos.map(String) : null }));
}

// "Passar para…" (11/10): o cartão chegou para a pessoa errada (ex.: o paciente falou com a Amanda sobre um assunto
// da Dra. Ariane). Muda o assunto, volta para "aguardando" (quem recebe assume) e, se escolhida, já põe a pessoa
// como responsável: o aviso chega para ela. Grava uma nota com o recado e a auditoria com quem passou.
export async function passar(u: Usuario, id: string, dados: { topico: unknown; pessoa?: unknown; recado?: unknown }) {
  const banco = exigirEditar(u);
  if (!UUID.test(String(id))) throw new ErroApi(404, NAO_ACHADO);
  const topico = String(dados.topico ?? '').trim();
  if (!topico || topico.length > 60) throw new ErroApi(400, 'Escolha para qual assunto passar.');
  const recado = String(dados.recado ?? '').trim();
  if (recado.length > 1000) throw new ErroApi(400, 'O recado passou de 1.000 caracteres.');
  let pessoa: string | null = null;
  const pessoaId = String(dados.pessoa ?? '').trim();
  if (pessoaId) {
    const achada = (await pessoasDoCrm(u)).find((p) => p.id === pessoaId);
    if (!achada) throw new ErroApi(400, 'Essa pessoa não atende no CRM desta empresa.');
    pessoa = achada.nome;
  }
  const r = await banco.query(
    `with alvo as (select a.id, a.topico_id, a.etapa, a.responsavel, ${SQL_E_SOMBRA.replace(/resumo/g, 'a.resumo')} as sombra from atendimentos a where a.id = $1 and not a.arquivado for update),
     t as (select id, nome from crm_topicos where id = $2 and not arquivado),
     upd as (update atendimentos a set topico_id = t.id, etapa = 'aguardando', responsavel = $3::text, assumido_em = null, finalizado_em = null, atualizado_em = now()
               from alvo, t where a.id = alvo.id and not alvo.sombra returning a.id),
     nota as (insert into notas (alvo_tipo, alvo_id, texto, autor)
              select 'atendimentos', upd.id, 'Passou para ' || t.nome || coalesce(' · ' || $3::text, '') || coalesce('. Recado: ' || nullif($4::text, ''), '.'), $5
                from upd, t returning id),
     aud as (insert into painel_auditoria (usuario_id, acao, recurso, alvo_id, detalhe)
             select $6::uuid, 'atualizar', 'atendimentos', $1::text,
                    jsonb_build_object('passou_para', t.nome, 'topico_id', t.id, 'etapa', 'aguardando', 'responsavel', $3::text,
                                       'de_topico', alvo.topico_id, 'de_etapa', alvo.etapa, 'de_responsavel', alvo.responsavel)
               from upd, alvo, t)
     select alvo.sombra, (select nome from t) as topico_nome, exists (select 1 from upd) as feito from alvo`,
    [id, topico, pessoa, recado, u.nome, u.id]).catch(traduzir);
  const x = r.rows[0];
  if (!x || (x.sombra && !u.visaoPlanee)) throw new ErroApi(404, NAO_ACHADO);
  if (x.sombra) throw new ErroApi(409, ERRO_SOMBRA);
  if (!x.topico_nome) throw new ErroApi(400, 'Esse assunto não existe mais. Atualize a tela.');
  return { assunto: String(x.topico_nome), pessoa };
}

export async function anotar(u: Usuario, id: string, texto: string) {
  const t = texto.trim();
  if (!t) throw new ErroApi(400, 'Escreva a nota antes de salvar.');
  if (t.length > 4000) throw new ErroApi(400, 'A nota passou de 4.000 caracteres.');
  const banco = exigirEditar(u);
  if (!UUID.test(String(id))) throw new ErroApi(404, NAO_ACHADO);
  const r = await banco.query(
    `with alvo as (select id, ${SQL_E_SOMBRA} as sombra from atendimentos where id = $1 and not arquivado),
     ins as (insert into notas (alvo_tipo, alvo_id, texto, autor)
             select 'atendimentos', alvo.id, $2, $3 from alvo where not alvo.sombra or $4::boolean returning id),
     aud as (insert into painel_auditoria (usuario_id, acao, recurso, alvo_id, detalhe)
             select $5::uuid, 'criar', 'notas', ins.id::text,
                    jsonb_build_object('alvo_tipo', 'atendimentos', 'alvo_id', $1::text, 'texto', $2::text, 'autor', $3::text) from ins)
     select alvo.sombra, exists (select 1 from ins) as feito from alvo`, [id, t, u.nome, u.visaoPlanee, u.id]).catch(traduzir);
  if (!r.rows[0]?.feito) throw new ErroApi(404, NAO_ACHADO);
}

export async function arquivarAtendimento(u: Usuario, id: string) {
  if (!podeArquivar(u)) throw new ErroApi(403, 'Só gestor ou Planee arquiva atendimentos.');
  const banco = exigirEditar(u);
  if (!UUID.test(String(id))) throw new ErroApi(404, `atendimentos/${id} não encontrado.`);
  const r = await banco.query(
    `with upd as (update atendimentos set arquivado = true, atualizado_em = now() where id = $1 returning id),
     aud as (insert into painel_auditoria (usuario_id, acao, recurso, alvo_id, detalhe)
             select $2::uuid, 'arquivar', 'atendimentos', $1::text, null from upd)
     select exists (select 1 from upd) as feito`, [id, u.id]).catch(traduzir);
  if (!r.rows[0]?.feito) throw new ErroApi(404, `atendimentos/${id} não encontrado.`);
}

// ---- Comercial e contatos (leitura) ----

export async function lerComercial(u: Usuario) {
  // Uma ida só ao banco: etapas do funil e oportunidades.
  const banco = db(u);
  const r = await comAutomatica((auto) => banco.query(
    `select (select coalesce(json_agg(e order by e.ordem, e.nome), '[]'::json)
               from (select id, nome, tipo, ordem from crm_etapas where not arquivado) e) as etapas,
            (select coalesce(json_agg(o order by o.atualizado_em desc), '[]'::json)
               from (select o.id, o.etapa_id, o.contato_id, o.interesse, o.valor, o.atualizado_em, c.nome, c.telefone, ${auto('o.contato_id')}
                       from oportunidades o left join contatos c on c.id = o.contato_id
                      where not o.arquivado order by o.atualizado_em desc limit 600) o) as ops`));
  const x = r.rows[0];
  // De onde veio (migração 038): origem do lead e caminho de cada contato do funil.
  const ops = x.ops as Record<string, unknown>[];
  const lista = await origensDaEmpresa(banco);
  const origens = await origensDosContatos(banco, [...new Set(ops.map((o) => o.contato_id as string).filter(Boolean))], lista);
  return {
    etapas: x.etapas as { id: string; nome: string; tipo: string }[],
    origens: lista as OrigemItem[],
    oportunidades: ops.map((o) => ({
      id: String(o.id), etapa_id: String(o.etapa_id), contato_id: (o.contato_id as string) ?? null, interesse: (o.interesse as string) ?? null,
      nome: (o.nome as string) ?? null, telefone: (o.telefone as string) ?? null,
      atualizado_em: new Date(o.atualizado_em as string).toISOString(), valor: o.valor === null ? null : Number(o.valor),
      automatica: limparAutomatica(o.automatica),
      origem: (origens.get(String(o.contato_id))?.primeira ?? null) as Toque | null,
    })),
  };
}

// A equipe diz de onde a pessoa veio (migração 038): grava um toque com o nome de quem clicou. Não apaga o primeiro;
// só vira a origem se for o mais antigo (ou o contato estava sem pista). Errado: "remover" arquiva o toque.
export async function registrarOrigem(u: Usuario, contatoId: string, dados: { origem?: unknown; detalhe?: unknown }) {
  exigirEditar(u);
  if (!UUID.test(String(contatoId))) throw new ErroApi(404, 'Contato não encontrado.');
  db(u);
  await api.criar(atorDe(u), 'origens', { contato_id: contatoId, origem: dados.origem, canal: null, detalhe: dados.detalhe ?? null });
}
export async function removerOrigem(u: Usuario, toqueId: string) {
  exigirEditar(u);
  if (!UUID.test(String(toqueId))) throw new ErroApi(404, 'Registro não encontrado.');
  db(u);
  await api.arquivar(atorDe(u), 'origens', toqueId);
}

export async function lerContatos(u: Usuario) {
  const r = await db(u).query(
    `select c.id, c.nome, c.telefone, c.documento, c.criado_em,
            to_jsonb(c) ->> 'protocolo' as protocolo, to_jsonb(c) ->> 'protocolo_obs' as protocolo_obs,
            to_jsonb(c) ->> 'protocolo_em' as protocolo_em, to_jsonb(c) ->> 'protocolo_por' as protocolo_por,
            (select count(*) from atendimentos a where a.contato_id = c.id and not a.arquivado and a.etapa <> 'finalizado')::int as abertos,
            (select count(*) from atendimentos a where a.contato_id = c.id and not a.arquivado)::int as total,
            (select max(a.aberto_em) from atendimentos a where a.contato_id = c.id and not a.arquivado) as ultimo
       from contatos c where not c.arquivado
      order by coalesce((select max(a.aberto_em) from atendimentos a where a.contato_id = c.id), c.criado_em) desc limit 1000`);
  return r.rows.map((c) => ({
    id: c.id as string, nome: c.nome as string | null, telefone: c.telefone as string | null,
    documento: u.visaoPlanee ? mascararDoc(c.documento) : (c.documento as string | null),
    abertos: c.abertos as number, total: c.total as number, ultimo: c.ultimo ? new Date(c.ultimo).toISOString() : null,
    // Acompanhamento de protocolo (migração 025; banco sem ela = null). to_jsonb: a lista não quebra sem a coluna.
    protocolo: c.protocolo ? {
      situacao: String(c.protocolo), obs: c.protocolo_obs ? (u.visaoPlanee ? mascararTexto(String(c.protocolo_obs)) : String(c.protocolo_obs)) : null,
      desde: c.protocolo_em ? new Date(c.protocolo_em).toISOString() : null, por: (c.protocolo_por as string | null) ?? null,
    } : null,
  }));
}

export async function lerAtendimentosDoContato(u: Usuario, contatoId: string) {
  const r = await db(u).query(`${SELECT_CARTAO} where a.contato_id = $1 and not a.arquivado order by a.aberto_em desc limit 100`, [contatoId]);
  return r.rows.map((x) => limparCartao(u, x)).filter((c) => u.visaoPlanee || !c.sombra);
}

// ---- Finalizar pela conversa da Inbox (14/10, pedido da Letícia) ----
// Atendimentos em aberto do número da conversa: o dono do número (contatos.telefone) e as pessoas ligadas a ele
// (contato_telefones, migração 024). Sem cartão sombra. Quem não vê o CRM recebe a lista vazia (o botão não aparece).
export type AbertoDaConversa = { id: string; etapa: Etapa; assunto: string | null; resumo: string; aberto_em: string; responsavel: string | null; nome: string | null };

export async function abertosDoTelefone(u: Usuario, telefone: string): Promise<AbertoDaConversa[]> {
  if (!u.empresa || !pode(u, 'crm.ver')) return [];
  const dig = String(telefone ?? '').replace(/\D/g, '');
  if (dig.length < 10) return [];
  let tel: string;
  try { tel = telefoneDoWhats(dig); } catch { return []; }
  const [ddd, fim] = chaveTelefone(tel);
  const banco = db(u);
  const sql = (comLigados: boolean) => `
    select a.id, a.etapa, left(a.resumo, 300) as resumo, a.aberto_em, a.responsavel, t.nome as assunto, c.nome
      from atendimentos a join contatos c on c.id = a.contato_id left join crm_topicos t on t.id = a.topico_id
     where not a.arquivado and a.etapa <> 'finalizado' and ${SQL_SEM_SOMBRA} and not c.arquivado
       and (${SQL_MESMO_TELEFONE('c.telefone', 1, 2)}
            ${comLigados ? `or c.id in (select contato_id from contato_telefones where not arquivado and substr(telefone, 3, 2) = $1 and right(telefone, 8) = $2)` : ''})
     order by a.aberto_em limit 20`;
  let r;
  try { r = await banco.query(sql(true), [ddd, fim]); } catch (e) {
    if ((e as { code?: string }).code !== '42P01') throw e;
    r = await banco.query(sql(false), [ddd, fim]);
  }
  return r.rows.map((x) => ({
    id: String(x.id), etapa: x.etapa as Etapa, assunto: (x.assunto as string | null) ?? null,
    resumo: u.visaoPlanee ? mascararTexto(String(x.resumo ?? '')) : String(x.resumo ?? ''), aberto_em: iso(x.aberto_em) as string,
    responsavel: (x.responsavel as string | null) ?? null, nome: (x.nome as string | null) ?? null,
  }));
}

// Finaliza os atendimentos escolhidos, só os que são mesmo deste número (mesma regra do quadro: avisa o n8n).
export async function finalizarDoTelefone(u: Usuario, telefone: string, ids: unknown): Promise<AbertoDaConversa[]> {
  exigirEditar(u);
  const pedidos = Array.isArray(ids) ? ids.map(String).filter((x) => UUID.test(x)) : [];
  if (!pedidos.length) throw new ErroApi(400, 'Escolha o atendimento para finalizar.');
  const daConversa = new Set((await abertosDoTelefone(u, telefone)).map((x) => x.id));
  const alvo = pedidos.filter((x) => daConversa.has(x));
  if (!alvo.length) throw new ErroApi(409, 'Esse atendimento já foi finalizado ou não é desta conversa. A lista foi atualizada.');
  for (const id of alvo) await mover(u, id, 'finalizado');
  return abertosDoTelefone(u, telefone);
}

// ---- Criação e edição pelo painel (CRM completo) ----

// Mesmo contato com e sem o 9: compara DDD + últimos 8 dígitos (regra tel_chave).
async function contatoPorTelefone(u: Usuario, tel: string): Promise<{ id: string; nome: string | null } | null> {
  const r = await db(u).query(
    `select id, nome from contatos where not arquivado and ${SQL_MESMO_TELEFONE('telefone', 1, 2)} order by criado_em limit 1`,
    chaveTelefone(tel),
  );
  return r.rowCount ? r.rows[0] : null;
}

function textoObrigatorio(v: unknown, campo: string, max: number): string {
  const s = String(v ?? '').trim();
  if (!s) throw new ErroApi(400, `Preencha ${campo}.`);
  if (s.length > max) throw new ErroApi(400, `${campo[0].toUpperCase() + campo.slice(1)} passou de ${max} caracteres.`);
  return s;
}

function textoOpcional(v: unknown, max: number): string | null {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
}

// Acha o contato pelo telefone (com ou sem o 9) ou cria um novo. Nome novo só preenche contato sem nome.
// completo: número da conversa do WhatsApp, já com o código do país.
export async function garantirContato(u: Usuario, telefone: unknown, nome: unknown, completo = false): Promise<string> {
  const tel = completo ? telefoneDoWhats(telefone) : normalizarTelefone(telefone);
  const n = textoOpcional(nome, 120);
  const achado = await contatoPorTelefone(u, tel);
  if (achado) {
    if (n && !achado.nome) await api.atualizar(atorDe(u), 'contatos', achado.id, { nome: n });
    return achado.id;
  }
  const novo = await api.criar(atorDe(u), 'contatos', { telefone: tel, nome: n });
  return String(novo.id);
}

export async function novoAtendimento(u: Usuario, dados: { telefone: unknown; nome: unknown; topico_id: unknown; resumo: unknown; etiquetas?: unknown; lembrar_em?: unknown; responsavel?: unknown }) {
  const resumo = textoObrigatorio(dados.resumo, 'o resumo', 2000);
  const topico = String(dados.topico_id ?? '');
  // Assunto com lembrete (migração 037): "Lembrar em" e "Responsável" obrigatórios. Confere antes de criar o contato.
  const lembrete = topico && (await exigeLembrete(u, topico)) ? await lerLembrete(u, dados) : {};
  const contato = await garantirContato(u, dados.telefone, dados.nome);
  // Etiquetas escolhidas ao abrir (migração 032, 03/11): só quando vieram; a API confere os ids.
  const etiquetas = Array.isArray(dados.etiquetas) && dados.etiquetas.length ? { etiquetas: dados.etiquetas.map(String) } : {};
  const a = await api.criar(atorDe(u), 'atendimentos', { contato_id: contato, topico_id: topico || null, resumo, aberto_por: u.nome, ...etiquetas, ...lembrete });
  return String(a.id);
}

// Lembrete do cartão (migração 037, 21/12): nos assuntos com exige_lembrete, a data vem de um calendário na tela e é
// obrigatória, assim como o responsável (o aviso vai para o WhatsApp dele). Data passada não vale.
async function exigeLembrete(u: Usuario, topico: string): Promise<boolean> {
  const r = await db(u).query(`select coalesce((to_jsonb(t) ->> 'exige_lembrete')::boolean, false) as x from crm_topicos t where id = $1`, [topico]);
  return r.rows[0]?.x === true;
}

async function lerLembrete(u: Usuario, dados: { lembrar_em?: unknown; responsavel?: unknown }): Promise<{ lembrar_em: string; responsavel: string }> {
  const dia = api.diaValido(dados.lembrar_em, 'Lembrar em');
  if (!dia) throw new ErroApi(400, 'Escolha quando lembrar.');
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: fuso() });
  if (dia < hoje) throw new ErroApi(400, 'A data do lembrete não pode ser no passado.');
  const pessoaId = String(dados.responsavel ?? '').trim();
  if (!pessoaId) throw new ErroApi(400, 'Escolha o responsável.');
  const achada = (await pessoasDoCrm(u)).find((p) => p.id === pessoaId);
  if (!achada) throw new ErroApi(400, 'Essa pessoa não atende no CRM desta empresa.');
  return { lembrar_em: dia, responsavel: achada.nome };
}

// Muda a data e o responsável do lembrete de um cartão aberto.
export async function salvarLembrete(u: Usuario, id: string, dados: { lembrar_em?: unknown; responsavel?: unknown }) {
  exigirEditar(u);
  if (!UUID.test(String(id))) throw new ErroApi(404, NAO_ACHADO);
  const r = await db(u).query(`select topico_id, etapa, ${SQL_E_SOMBRA} as sombra from atendimentos where id = $1 and not arquivado`, [id]);
  const x = r.rows[0];
  if (!x || (x.sombra && !u.visaoPlanee)) throw new ErroApi(404, NAO_ACHADO);
  if (x.sombra) throw new ErroApi(409, ERRO_SOMBRA);
  await api.atualizar(atorDe(u), 'atendimentos', id, await lerLembrete(u, dados));
}

export type Ficha = { id: string; nome: string | null; telefone: string | null; documento: string | null; tipo_documento: string | null; empresa: string | null };

export async function salvarContato(u: Usuario, id: string | null, dados: { nome: unknown; telefone: unknown; documento: unknown }) {
  const nome = textoOpcional(dados.nome, 120);
  const tel = normalizarTelefone(dados.telefone);
  const docDig = String(dados.documento ?? '').replace(/\D/g, '');
  if (docDig && docDig.length !== 11 && docDig.length !== 14) throw new ErroApi(400, 'Documento: CPF com 11 dígitos ou CNPJ com 14.');
  const campos = { nome, telefone: tel, documento: docDig || null, tipo_documento: docDig ? (docDig.length === 11 ? 'cpf' : 'cnpj') : null };
  if (u.visaoPlanee && id) delete (campos as Record<string, unknown>).documento, delete (campos as Record<string, unknown>).tipo_documento; // master vê o CPF mascarado: não sobrescreve
  const outro = await contatoPorTelefone(u, tel);
  if (outro && outro.id !== id) throw new ErroApi(409, `Esse telefone já é do contato ${outro.nome || 'sem nome'}.`);
  if (id) { await api.atualizar(atorDe(u), 'contatos', id, campos); return id; }
  return String((await api.criar(atorDe(u), 'contatos', campos)).id);
}

export async function notasDoContato(u: Usuario, contatoId: string) {
  const r = await db(u).query(
    `select id, texto, autor, criado_em from notas where alvo_tipo = 'contatos' and alvo_id = $1 and not arquivado order by criado_em desc limit 100`,
    [contatoId],
  );
  return r.rows.map((n) => ({ id: n.id as string, texto: u.visaoPlanee ? mascararTexto(String(n.texto)) : String(n.texto), autor: n.autor as string | null, criado_em: iso(n.criado_em) as string }));
}

export async function anotarContato(u: Usuario, contatoId: string, texto: string) {
  const t = textoObrigatorio(texto, 'a nota', 4000);
  await api.criar(atorDe(u), 'notas', { alvo_tipo: 'contatos', alvo_id: contatoId, texto: t, autor: u.nome });
}

// Funil comercial
// "1.234,56" e "800,00" (jeito brasileiro) ou "800.5" → número. Vazio → sem valor.
function lerValor(v: unknown): number | null {
  const s = String(v ?? '').trim().replace(/^R\$\s*/i, '');
  if (!s) return null;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  if (!Number.isFinite(n) || n < 0) throw new ErroApi(400, 'Valor inválido. Ex.: 800,00');
  return n;
}
export async function novaOportunidade(u: Usuario, dados: { telefone: unknown; nome: unknown; interesse: unknown; valor: unknown; etapa_id: unknown }) {
  const contato = await garantirContato(u, dados.telefone, dados.nome);
  const valor = lerValor(dados.valor);
  const etapa = String(dados.etapa_id ?? '') || (await db(u).query(`select id from crm_etapas where not arquivado and tipo = 'aberta' order by ordem limit 1`)).rows[0]?.id;
  if (!etapa) throw new ErroApi(400, 'Crie uma etapa do funil antes.');
  await api.criar(atorDe(u), 'oportunidades', { contato_id: contato, interesse: textoOpcional(dados.interesse, 300), valor, etapa_id: etapa });
}

export async function editarOportunidade(u: Usuario, id: string, dados: { interesse?: unknown; valor?: unknown; etapa_id?: unknown }) {
  const campos: Record<string, unknown> = {};
  if (dados.etapa_id !== undefined) campos.etapa_id = String(dados.etapa_id);
  if (dados.interesse !== undefined) campos.interesse = textoOpcional(dados.interesse, 300);
  if (dados.valor !== undefined) {
    campos.valor = lerValor(dados.valor);
  }
  await api.atualizar(atorDe(u), 'oportunidades', id, campos);
}

export async function arquivarOportunidade(u: Usuario, id: string) {
  if (!podeArquivar(u)) throw new ErroApi(403, 'Você não tem permissão para arquivar.');
  await api.arquivar(atorDe(u), 'oportunidades', id);
}

// ---- Configuração do CRM (quem tem crm.config) ----

export type ConfigCrm = {
  etapasAtendimento: Record<Etapa, string>;
  prazos: Prazos;
  topicos: { id: string; nome: string; icone: string; ordem: number; palavras: string | null; cor: Cor | null }[];
  funil: { id: string; nome: string; tipo: string; ordem: number; gatilho: string | null }[];
};

export async function lerConfigCrm(u: Usuario): Promise<ConfigCrm> {
  const [et, tp, fn, prazos] = await Promise.all([
    nomesEtapas(u),
    db(u).query(`select id, nome, icone, ordem, palavras, to_jsonb(t) ->> 'cor' as cor from crm_topicos t where not arquivado order by ordem, nome`),
    db(u).query(`select id, nome, tipo, ordem, gatilho from crm_etapas where not arquivado order by ordem, nome`),
    lerPrazos(u),
  ]);
  return { etapasAtendimento: et, prazos, topicos: tp.rows.map((t) => ({ ...t, cor: limparCor(t.cor) })), funil: fn.rows };
}

const idDe = (nome: string) => nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'item';

export async function salvarTopico(u: Usuario, id: string | null, dados: { nome: unknown; icone: unknown; ordem: unknown; palavras: unknown; cor?: unknown }) {
  const campos: Record<string, unknown> = {
    nome: textoObrigatorio(dados.nome, 'o nome do assunto', 60),
    icone: String(dados.icone || 'outros'),
    ordem: Number(dados.ordem) || 0,
    palavras: textoOpcional(dados.palavras, 1000),
  };
  // Cor da coluna (migração 021). Só vai ao banco quando a tela manda: sem a migração, o resto continua salvando.
  if (dados.cor !== undefined) campos.cor = limparCor(dados.cor);
  if (id) return api.atualizar(atorDe(u), 'topicos', id, campos);
  return api.criar(atorDe(u), 'topicos', { id: idDe(String(campos.nome)), ...campos });
}

export async function salvarEtapaFunil(u: Usuario, id: string | null, dados: { nome: unknown; tipo: unknown; ordem: unknown; gatilho: unknown }) {
  const tipo = String(dados.tipo || 'aberta');
  if (!['aberta', 'ganho', 'perdido'].includes(tipo)) throw new ErroApi(400, 'Tipo inválido.');
  const campos = {
    nome: textoObrigatorio(dados.nome, 'o nome da etapa', 60), tipo,
    ordem: Number(dados.ordem) || 0, gatilho: textoOpcional(dados.gatilho, 120) ?? 'Manual (equipe)',
  };
  if (id) return api.atualizar(atorDe(u), 'etapas', id, campos);
  return api.criar(atorDe(u), 'etapas', { id: idDe(campos.nome), ...campos });
}

export async function arquivarItemConfig(u: Usuario, recurso: 'topicos' | 'etapas', id: string) {
  if (recurso === 'topicos') {
    const abertos = await db(u).query(`select count(*)::int n from atendimentos where topico_id = $1 and not arquivado and etapa <> 'finalizado'`, [id]);
    if (abertos.rows[0].n) throw new ErroApi(409, `Esse assunto ainda tem ${abertos.rows[0].n} atendimento(s) aberto(s). Mude o assunto deles antes.`);
  }
  if (recurso === 'etapas') {
    const ops = await db(u).query(`select count(*)::int n from oportunidades where etapa_id = $1 and not arquivado`, [id]);
    if (ops.rows[0].n) throw new ErroApi(409, `Essa etapa ainda tem ${ops.rows[0].n} oportunidade(s). Mova antes de arquivar.`);
  }
  await api.arquivar(atorDe(u), recurso, id);
}

export async function salvarNomesEtapas(u: Usuario, nomes: Record<string, unknown>) {
  const valor: Partial<Record<Etapa, string>> = {};
  for (const e of ETAPAS) valor[e] = textoObrigatorio(nomes[e], `o nome de "${NOMES_PADRAO[e]}"`, 40);
  await api.definirConfig(atorDe(u), 'etapas_atendimento', valor);
}

// Prazos do quadro (Configurações). Chega em minutos; amarelo antes do vermelho, até 30 dias.
export async function salvarPrazos(u: Usuario, dados: Record<string, Record<string, unknown>>) {
  const valor = {} as Prazos;
  for (const [e, nome] of [['aguardando', 'Aguardando'], ['pendente', 'Pendente interno']] as const) {
    const a = Number(dados?.[e]?.amarelo), b = Number(dados?.[e]?.vermelho);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b > 30 * 24 * 60) throw new ErroApi(400, `${nome}: use números inteiros, de 1 minuto a 30 dias.`);
    if (b <= a) throw new ErroApi(400, `${nome}: o vermelho precisa vir depois do amarelo.`);
    valor[e] = { amarelo: a, vermelho: b };
  }
  await api.definirConfig(atorDe(u), 'prazos_atendimento', valor);
}

// Avisa a IA da empresa quando a equipe finaliza um atendimento, para ela poder retomar a conversa (fase 2, 2.4).
// O endereço é da empresa (crm_config "agente".avisos_url, 27/10), nunca um só para todas. Sem ele, nada é avisado;
// nunca atrasa nem derruba a tela.
export async function avisarFinalizado(u: Usuario, atendimentoId: string, telefoneConhecido?: string | null) {
  try {
    const cfg = await db(u).query(`select valor from crm_config where chave = 'agente'`);
    const url = agenteDoValor(cfg.rows[0]?.valor).avisosUrl;
    if (!url) return;
    let telefone = telefoneConhecido;
    if (telefone === undefined) {
      const r = await db(u).query(`select c.telefone from atendimentos a left join contatos c on c.id = a.contato_id where a.id = $1`, [atendimentoId]);
      telefone = r.rows[0]?.telefone;
    }
    if (!telefone) return;
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 3000);
    await fetch(url, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-painel-segredo': await segredoN8n(u.empresa?.id) },
      body: JSON.stringify({ evento: 'atendimento_finalizado', atendimento_id: atendimentoId, telefone, empresa: u.empresa?.id ?? null, por: u.nome }),
    }).catch(() => undefined).finally(() => clearTimeout(t));
  } catch { /* o aviso é extra: falha aqui não muda nada na tela */ }
}
