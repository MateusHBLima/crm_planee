import 'server-only';
import type { Pool } from 'pg';
import { ErroApi } from '@/lib/db';

// De onde o lead veio (migração 038). Cada linha de contato_origens é um "toque". A origem do lead é o toque mais
// antigo; "whatsapp_direto" (sem pista) só vale quando não há outro, e "campanha" (aniversário, Natal...) é sempre
// toque seguinte, nunca origem. No empate de horário, o que o painel leu sozinho (anúncio) ganha.

export type OrigemItem = { id: string; nome: string };

// Lista da base. Cada empresa acrescenta as suas (ou renomeia estas) em crm_config "origens": [{"id", "nome"}].
export const ORIGENS_PADRAO: OrigemItem[] = [
  { id: 'anuncio_meta', nome: 'Anúncio (Meta)' },
  { id: 'instagram', nome: 'Instagram' },
  { id: 'facebook', nome: 'Facebook' },
  { id: 'tiktok', nome: 'TikTok' },
  { id: 'youtube', nome: 'YouTube' },
  { id: 'google', nome: 'Google' },
  { id: 'site', nome: 'Site' },
  { id: 'indicacao', nome: 'Indicação' },
  { id: 'indicacao_profissional', nome: 'Indicação de profissional' },
  { id: 'campanha', nome: 'Campanha' },
  { id: 'equipe', nome: 'Equipe' },
  { id: 'whatsapp_direto', nome: 'WhatsApp direto' },
  { id: 'outro', nome: 'Outro' },
];
export const SO_TOQUE = 'campanha';
export const SEM_PISTA = 'whatsapp_direto';
export const CANAIS = ['whatsapp', 'instagram', 'facebook', 'tiktok', 'youtube', 'site', 'telefone', 'presencial', 'outro'] as const;
export const QUEM_PAINEL = 'painel';

const ID = /^[a-z0-9_]{2,40}$/;
const semTabela = (e: unknown) => ['42P01', '42703'].includes((e as { code?: string }).code ?? '');

export async function origensDaEmpresa(db: Pool): Promise<OrigemItem[]> {
  const lista = ORIGENS_PADRAO.map((o) => ({ ...o }));
  const r = await db.query(`select valor from crm_config where chave = 'origens'`).catch(() => ({ rows: [] as { valor: unknown }[] }));
  const extra = r.rows[0]?.valor;
  if (Array.isArray(extra)) for (const x of extra) {
    const id = String((x as OrigemItem)?.id ?? '');
    const nome = String((x as OrigemItem)?.nome ?? '').trim().slice(0, 60);
    if (!ID.test(id) || !nome) continue;
    const ja = lista.find((o) => o.id === id);
    if (ja) ja.nome = nome; else lista.push({ id, nome });
  }
  return lista;
}

// Confere e limpa os campos de um toque (criar ou atualizar pela API). "criando": origem e contato obrigatórios.
export async function validarToque(db: Pool, d: Record<string, unknown>, criando: boolean, quem: string) {
  if (criando && !d.contato_id) throw new ErroApi(400, 'Informe contato_id (o id vem na ficha: GET /api/v1/ficha?telefone=...).');
  if (criando || 'origem' in d) {
    const lista = await origensDaEmpresa(db);
    const o = String(d.origem ?? '').trim();
    if (!lista.some((x) => x.id === o)) throw new ErroApi(400, `origem inválida. Use: ${lista.map((x) => x.id).join(', ')}. Origem nova: PUT /api/v1/config/origens.`);
    d.origem = o;
  }
  if ('canal' in d) {
    const c = d.canal === null || d.canal === undefined ? '' : String(d.canal).trim();
    if (c && !(CANAIS as readonly string[]).includes(c)) throw new ErroApi(400, `canal inválido. Use: ${CANAIS.join(', ')} (ou vazio).`);
    d.canal = c || null;
  }
  if ('detalhe' in d) d.detalhe = d.detalhe ? String(d.detalhe).trim().slice(0, 300) || null : null;
  if ('dados' in d) {
    if (d.dados === null || d.dados === undefined) d.dados = {};
    if (typeof d.dados !== 'object' || Array.isArray(d.dados)) throw new ErroApi(400, 'dados tem de ser um objeto, ex.: {"confianca": 0.8}.');
    d.dados = JSON.stringify(d.dados);
  }
  if ('quando' in d) {
    const t = d.quando ? new Date(String(d.quando)) : null;
    if (!t || Number.isNaN(t.getTime())) throw new ErroApi(400, 'quando inválido: use data e hora ISO, ex.: 2026-12-21T14:30:00-03:00.');
    if (t.getTime() > Date.now() + 5 * 60_000) throw new ErroApi(400, 'quando não pode ser no futuro.');
    d.quando = t.toISOString();
  }
  if ('quem_registrou' in d) d.quem_registrou = String(d.quem_registrou ?? '').trim().slice(0, 80) || quem;
  else if (criando) d.quem_registrou = quem;
}

// Textos prontos de links e botões conhecidos: crm_config "origens_textos" [{"texto", "origem", "detalhe"?, "canal"?}].
// Vale quando a mensagem COMEÇA com o texto (maiúsculas não importam).
export type TextoPronto = { texto: string; origem: string; detalhe: string | null; canal: string };
export function limparTextos(v: unknown): TextoPronto[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 100).flatMap((x) => {
    const t = (x ?? {}) as Record<string, unknown>;
    const texto = String(t.texto ?? '').trim().toLowerCase(); const origem = String(t.origem ?? '').trim();
    if (texto.length < 5 || !ID.test(origem)) return [];
    const canal = (CANAIS as readonly string[]).includes(String(t.canal)) ? String(t.canal) : 'whatsapp';
    return [{ texto, origem, detalhe: t.detalhe ? String(t.detalhe).trim().slice(0, 300) || null : null, canal }];
  });
}

// Contato (o mais antigo) de cada telefone, por DDD + 8 últimos dígitos: uma passada só na tabela.
const CONTATOS = `tel as (select distinct on (k) id, k from (
    select id, criado_em, substr(d, 3, 2) || right(d, 8) as k from (
      select id, criado_em, regexp_replace(telefone, '\\D', '', 'g') as d from contatos where not arquivado) a where length(d) >= 10) b order by k, criado_em)`;
const CHAVE_WA = `substr(m.wa_id, 3, 2) || right(m.wa_id, 8)`;

// O que o painel descobre sozinho, sem ninguém gravar: (1) mensagem vinda de anúncio "Clique para o WhatsApp", quando a
// Meta manda o bloco referral (o receptor guarda a mensagem inteira em wa_mensagens.bruto, sem prazo); (2) texto pronto
// conhecido (origens_textos); (3) conversa de rede social ligada ao contato. No máximo uma vez por minuto por banco.
// Leve (28/12): a rodada normal só olha as mensagens de ontem e hoje (dias inteiros, porque é um toque por dia). A completa (retroativo) roda na primeira vez, de
// hora em hora e quando origens_textos muda. Quem pede a ficha ou a tela espera no máximo ESPERA_MS: passou disso, a
// leitura termina sozinha e o que ela achar aparece no próximo pedido.
const INTERVALO = Number(process.env.PAINEL_ORIGENS_CACHE_MS ?? 60_000); // testes: 0
const COMPLETA_MS = INTERVALO && 60 * 60_000;
const ESPERA_MS = 800;
type Leitura = { em: number; completaEm: number; textos: string; rodando: Promise<void> | null };
const leituras = new WeakMap<Pool, Leitura>();

function lerOrigensAutomaticas(db: Pool): Promise<void> {
  const l = leituras.get(db) ?? { em: 0, completaEm: 0, textos: '', rodando: null };
  leituras.set(db, l);
  if (l.rodando) return l.rodando;
  if (Date.now() - l.em < INTERVALO) return Promise.resolve();
  l.em = Date.now();
  l.rodando = varrer(db, l)
    .catch((e) => console.error('origens: leitura automática falhou:', (e as Error).message))
    .finally(() => { l.rodando = null; });
  return l.rodando;
}

export async function lerSemSegurar(db: Pool): Promise<void> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([lerOrigensAutomaticas(db), new Promise<void>((ok) => { relogio = setTimeout(ok, ESPERA_MS); })]);
  clearTimeout(relogio);
}

async function varrer(db: Pool, l: Leitura) {
  const inicio = Date.now();
  try {
    await db.query(
      `with ${CONTATOS}
       insert into contato_origens (contato_id, origem, canal, detalhe, dados, quem_registrou, quando, referencia)
       select tel.id, 'anuncio_meta', 'whatsapp',
              nullif(left(coalesce(m.bruto->'referral'->>'headline', m.bruto->'referral'->>'body', ''), 300), ''),
              jsonb_strip_nulls(jsonb_build_object(
                'anuncio_id', m.bruto->'referral'->>'source_id', 'tipo', m.bruto->'referral'->>'source_type',
                'link', m.bruto->'referral'->>'source_url', 'ctwa_clid', m.bruto->'referral'->>'ctwa_clid',
                'texto', left(m.texto, 300))),
              '${QUEM_PAINEL}', m.enviada_em, 'wa:' || m.wamid
         from wa_mensagens m join tel on tel.k = ${CHAVE_WA}
        where m.bruto ? 'referral' and m.direcao = 'entrada'
          and not exists (select 1 from contato_origens o where o.referencia = 'wa:' || m.wamid)
       on conflict (referencia) do nothing`);
    const cfg = await db.query(`select valor from crm_config where chave = 'origens_textos'`);
    const textos = limparTextos(cfg.rows[0]?.valor);
    const assinatura = JSON.stringify(textos);
    const completa = assinatura !== l.textos || inicio - l.completaEm >= COMPLETA_MS;
    // Um toque por pessoa, origem e dia. Mensagem que já entrou como anúncio não entra de novo.
    if (textos.length) await db.query(
      `with ${CONTATOS},
            t as (select * from jsonb_to_recordset($1::jsonb) as x(texto text, origem text, detalhe text, canal text)),
            achadas as (select distinct on (tel.id, t.origem, m.enviada_em::date) tel.id, t.origem, t.canal, t.detalhe, m.texto, m.enviada_em, m.wamid
                          from wa_mensagens m join t on starts_with(lower(btrim(m.texto)), t.texto) join tel on tel.k = ${CHAVE_WA}
                         where m.direcao = 'entrada'${completa ? '' : ` and m.enviada_em >= current_date - 1`}
                         order by tel.id, t.origem, m.enviada_em::date, m.enviada_em, length(t.texto) desc)
       insert into contato_origens (contato_id, origem, canal, detalhe, dados, quem_registrou, quando, referencia)
       select a.id, a.origem, a.canal, a.detalhe, jsonb_build_object('texto', left(a.texto, 300)), '${QUEM_PAINEL}', a.enviada_em, 'wa:' || a.wamid
         from achadas a where not exists (select 1 from contato_origens o where o.referencia = 'wa:' || a.wamid)
       on conflict (referencia) do nothing`, [assinatura]);
    if (completa) { l.completaEm = inicio; l.textos = assinatura; }
  } catch (e) { if (!semTabela(e)) throw e; }
  try {
    await db.query(
      `insert into contato_origens (contato_id, origem, canal, detalhe, quem_registrou, quando, referencia)
       select k.contato_id, a.rede, a.rede, nullif(coalesce('@' || k.usuario, k.nome, ''), ''), '${QUEM_PAINEL}',
              coalesce((select min(m.enviada_em) from rs_mensagens m where m.conta_id = k.conta_id and m.pessoa_id = k.pessoa_id), k.ultima_em, now()),
              'rs:' || k.conta_id || ':' || k.pessoa_id
         from rs_conversas k join rs_contas a on a.id = k.conta_id
         join contatos c on c.id = k.contato_id
        where k.contato_id is not null
          and not exists (select 1 from contato_origens o where o.referencia = 'rs:' || k.conta_id || ':' || k.pessoa_id)
       on conflict (referencia) do nothing`);
  } catch (e) { if (!semTabela(e)) throw e; }
}

export type Toque = {
  id: string; origem: string; nome: string; canal: string | null; detalhe: string | null; dados: Record<string, unknown>;
  quem_registrou: string; quando: string;
};
export type OrigemDoContato = { primeira: Toque | null; ultima: Toque | null; caminho: Toque[] };

// Ordem que decide a origem do lead: com pista antes de sem pista, o mais antigo, o que o painel leu sozinho, o gravado antes.
export const ORDEM_PRIMEIRA = `(o.origem = '${SEM_PISTA}'), o.quando, (o.quem_registrou = '${QUEM_PAINEL}') desc, o.criado_em`;

// Origem e caminho de cada contato (até 20 toques, do mais antigo para o mais novo). Banco sem a migração: mapa vazio.
// "jaLido": quem chama já esperou a leitura automática (a ficha, que lê pelo lote).
export async function origensDosContatos(db: Pool, ids: string[], lista?: OrigemItem[], jaLido = false): Promise<Map<string, OrigemDoContato>> {
  const mapa = new Map<string, OrigemDoContato>();
  if (!ids.length) return mapa;
  if (!jaLido) await lerSemSegurar(db);
  const lerNomes = lista ? Promise.resolve(lista) : origensDaEmpresa(db);
  let rows: Record<string, unknown>[] = [];
  let nomes = new Map<string, string>();
  try {
    const [itens, toques] = await Promise.all([lerNomes, db.query(
      `select o.id, o.contato_id, o.origem, o.canal, o.detalhe, o.dados, o.quem_registrou, o.quando,
              row_number() over (partition by o.contato_id order by case when o.origem = '${SO_TOQUE}' then 1 else 0 end, ${ORDEM_PRIMEIRA}) as pos
         from contato_origens o where o.contato_id = any($1) and not o.arquivado
        order by o.contato_id, o.quando, o.criado_em`, [ids])]);
    nomes = new Map(itens.map((o) => [o.id, o.nome]));
    rows = toques.rows;
  } catch (e) { if (semTabela(e)) return mapa; throw e; }
  for (const r of rows) {
    const cid = String(r.contato_id);
    const t: Toque = {
      id: String(r.id), origem: String(r.origem), nome: nomes.get(String(r.origem)) ?? String(r.origem),
      canal: (r.canal as string) ?? null, detalhe: (r.detalhe as string) ?? null, dados: (r.dados as Record<string, unknown>) ?? {},
      quem_registrou: String(r.quem_registrou), quando: new Date(r.quando as string).toISOString(),
    };
    const m = mapa.get(cid) ?? { primeira: null, ultima: null, caminho: [] };
    if (Number(r.pos) === 1 && t.origem !== SO_TOQUE) m.primeira = t;
    if (m.caminho.length < 20) m.caminho.push(t);
    m.ultima = t;
    mapa.set(cid, m);
  }
  return mapa;
}
