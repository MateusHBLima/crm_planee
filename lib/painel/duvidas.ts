import 'server-only';
import { segredoN8n } from '@/lib/integracoes';
import { bancoDaEmpresa, central, ErroApi, registrarErro } from '@/lib/db';
import { pode, type Usuario } from '@/lib/sessao';
import { auditar } from './gestao';

// Aba "Dúvidas" (módulo duvidas, 03/11). A equipe pergunta sobre os sistemas da empresa e quem responde é o agente da
// própria empresa no n8n, no endereço de crm_config "duvidas".url (o painel não chama modelo de IA).
// Pedido ao agente (POST, cabeçalho x-painel-segredo = segredo do n8n da empresa, lib/integracoes.ts):
//   { empresa, usuario: { id, nome }, pode_ver_valores, pode_ver_redes, pergunta, historico: [{ pergunta, resposta }] (até 6, da conversa), id_pergunta }
// Resposta esperada: { resposta: "texto", erro: null | "indisponivel" | "sem_permissao" }. Com erro, a tela mostra a
// resposta assim mesmo (o agente manda uma frase pronta). Sem resposta em 90 s (16/12: o agente passou a ser o Claude, que pode levar uns 60 s), a tela mostra que não respondeu.
// Preço: pode_ver_valores vem da permissão m.duvidas.valores; quem trava o preço é o agente (combinado em 30/10).
// Conversas (17/12, migração duvidas/002): cada pessoa separa as perguntas em conversas, como no ChatGPT. O histórico
// mandado ao agente é só o da conversa aberta (últimas 6 trocas sem erro), nunca de outra. Cada um vê só as suas; o
// master vê as de todos (só leitura nas dos outros), com o nome de quem perguntou. Arquivar tira da lista; nada é apagado.

export type Duvida = { id: string; pergunta: string; resposta: string | null; erro: string | null; criado_em: string; respondido_em: string | null };
export type Conversa = { id: string; titulo: string; criado_em: string; atualizado_em: string; minha: boolean; usuario_nome: string | null };
export type InicioDuvidas = { conversas: Conversa[]; aberta: string | null; mensagens: Duvida[] };

const MAX_PERGUNTA = 2000;
const MAX_RESPOSTA = 8000;
const HISTORICO = 6;
const MAX_TITULO = 80;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMITE_MS = () => { const n = Number(process.env.PAINEL_DUVIDAS_LIMITE_MS); return Number.isFinite(n) && n > 0 ? n : 90_000; };
const URL_OK = /^https?:\/\/[^\s]+$/;
const ERRO_OK = /^[a-z_]{1,40}$/;

function db(u: Usuario) {
  if (!u.empresa) throw new ErroApi(403, 'Escolha uma empresa para abrir as Dúvidas.');
  if (!pode(u, 'm.duvidas.ver')) throw new ErroApi(403, 'Você não tem acesso às Dúvidas nesta empresa.');
  return bancoDaEmpresa(u.empresa);
}

const linha = (x: Record<string, unknown>): Duvida => ({
  id: String(x.id), pergunta: String(x.pergunta), resposta: x.resposta == null ? null : String(x.resposta),
  erro: x.erro == null ? null : String(x.erro),
  criado_em: new Date(x.criado_em as string).toISOString(),
  respondido_em: x.respondido_em ? new Date(x.respondido_em as string).toISOString() : null,
});

// Título automático: o começo da primeira pergunta (uns 40 caracteres).
export function tituloDe(pergunta: string) {
  const x = pergunta.replace(/\s+/g, ' ').trim() || 'Conversa';
  return x.length <= 40 ? x : `${x.slice(0, 40).trimEnd()}…`;
}

const conversa = (x: Record<string, unknown>, u: Usuario): Conversa => ({
  id: String(x.id), titulo: String(x.titulo),
  criado_em: new Date(x.criado_em as string).toISOString(), atualizado_em: new Date(x.atualizado_em as string).toISOString(),
  minha: String(x.usuario_id) === u.id, usuario_nome: x.usuario_nome == null ? null : String(x.usuario_nome),
});
const COLS_CONVERSA = 'id, usuario_id, usuario_nome, titulo, criado_em, atualizado_em';

// Conversas abertas (não arquivadas), da mais recente para a mais antiga. Master: as de todos.
export async function listarConversas(u: Usuario): Promise<Conversa[]> {
  const master = u.nivel === 'master';
  const r = await db(u).query(
    `select ${COLS_CONVERSA} from mod_duvidas_conversas
      where not arquivada ${master ? '' : 'and usuario_id = $1'} order by atualizado_em desc limit ${master ? 300 : 100}`,
    master ? [] : [u.id]);
  return r.rows.map((x) => conversa(x, u));
}

// Confere a conversa: a pessoa só mexe nas suas; o master também lê as dos outros. Fora disso, "não encontrada".
async function daConversa(u: Usuario, id: unknown, escrever: boolean): Promise<Record<string, unknown>> {
  const n = String(id ?? '');
  if (!UUID.test(n)) throw new ErroApi(404, 'Conversa não encontrada.');
  const r = await db(u).query(`select ${COLS_CONVERSA}, arquivada from mod_duvidas_conversas where id = $1`, [n]);
  const x = r.rows[0];
  const dono = x && String(x.usuario_id) === u.id;
  if (!x || x.arquivada || !(dono || (!escrever && u.nivel === 'master'))) throw new ErroApi(404, 'Conversa não encontrada.');
  return x;
}

// Perguntas e respostas de uma conversa, da mais antiga para a mais nova.
export async function mensagensDaConversa(u: Usuario, id: unknown): Promise<Duvida[]> {
  const c = await daConversa(u, id, false);
  const r = await db(u).query(
    `select id, pergunta, resposta, erro, criado_em, respondido_em from mod_duvidas
      where conversa_id = $1 order by criado_em desc limit 200`, [c.id]);
  return r.rows.reverse().map(linha);
}

// Ao abrir a aba: a lista e a última conversa usada pela própria pessoa.
export async function inicioDuvidas(u: Usuario): Promise<InicioDuvidas> {
  const conversas = await listarConversas(u);
  const aberta = conversas.find((c) => c.minha)?.id ?? null;
  return { conversas, aberta, mensagens: aberta ? await mensagensDaConversa(u, aberta) : [] };
}

export async function renomearConversa(u: Usuario, id: unknown, titulo: unknown): Promise<Conversa> {
  const c = await daConversa(u, id, true);
  const novo = String(titulo ?? '').replace(/\s+/g, ' ').trim();
  if (!novo) throw new ErroApi(400, 'Escreva o nome da conversa.');
  if (novo.length > MAX_TITULO) throw new ErroApi(400, 'O nome passou de 80 caracteres.');
  const r = await db(u).query(`update mod_duvidas_conversas set titulo = $2 where id = $1 returning ${COLS_CONVERSA}`, [c.id, novo]);
  return conversa(r.rows[0], u);
}

export async function arquivarConversa(u: Usuario, id: unknown): Promise<{ id: string }> {
  const c = await daConversa(u, id, true);
  await db(u).query(`update mod_duvidas_conversas set arquivada = true where id = $1`, [c.id]);
  return { id: String(c.id) };
}

// Sem conversa (null): cria uma nova com o título da pergunta. Com conversa: só a da própria pessoa.
export async function perguntar(u: Usuario, texto: unknown, conversaId: unknown = null): Promise<{ conversa: Conversa; duvida: Duvida }> {
  const banco = db(u);
  const pergunta = String(texto ?? '').trim();
  if (!pergunta) throw new ErroApi(400, 'Escreva a pergunta antes de enviar.');
  if (pergunta.length > MAX_PERGUNTA) throw new ErroApi(400, 'A pergunta passou de 2.000 caracteres.');

  const cfg = await banco.query(`select valor from crm_config where chave = 'duvidas'`).catch(() => ({ rows: [] as { valor?: unknown }[] }));
  const url = (cfg.rows[0]?.valor as { url?: unknown } | undefined)?.url;
  if (typeof url !== 'string' || !URL_OK.test(url)) throw new ErroApi(503, 'O agente das Dúvidas ainda não foi ligado nesta empresa. Avise a Planee.');
  const segredo = await segredoN8n(u.empresa!.id);
  if (!segredo) throw new ErroApi(503, 'As Dúvidas ainda não foram configuradas: falta o segredo do n8n da empresa (tela Empresas).');

  const cid = conversaId == null || conversaId === ''
    ? String((await banco.query(
        `insert into mod_duvidas_conversas (usuario_id, usuario_nome, titulo) values ($1, $2, $3) returning id`,
        [u.id, u.nome, tituloDe(pergunta)])).rows[0].id)
    : String((await daConversa(u, conversaId, true)).id);
  // Histórico: só as últimas trocas desta conversa, sem as que deram erro.
  const anteriores = await banco.query(
    `select pergunta, resposta from mod_duvidas
      where conversa_id = $1 and resposta is not null and erro is null order by criado_em desc limit ${HISTORICO}`, [cid]);
  const valores = pode(u, 'm.duvidas.valores');
  const ins = await banco.query(
    `insert into mod_duvidas (usuario_id, usuario_nome, pergunta, pode_ver_valores, conversa_id) values ($1, $2, $3, $4, $5) returning id`,
    [u.id, u.nome, pergunta, valores, cid]);
  const id = String(ins.rows[0].id);

  let resposta = '';
  let erro: string | null = null;
  const ctrl = new AbortController();
  const tempo = setTimeout(() => ctrl.abort(), LIMITE_MS());
  try {
    const x = await fetch(url, {
      method: 'POST', signal: ctrl.signal, cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-painel-segredo': segredo },
      body: JSON.stringify({
        empresa: u.empresa!.id, usuario: { id: u.id, nome: u.nome }, pode_ver_valores: valores,
        pode_ver_redes: pode(u, 'redes.ver') || pode(u, 'redes.conferir'), pergunta,
        historico: anteriores.rows.reverse().map((a) => ({ pergunta: String(a.pergunta), resposta: String(a.resposta) })),
        id_pergunta: id,
      }),
    });
    const j = (await x.json().catch(() => null)) as { resposta?: unknown; erro?: unknown } | null;
    resposta = typeof j?.resposta === 'string' ? j.resposta.trim().slice(0, MAX_RESPOSTA) : '';
    erro = j?.erro == null || j.erro === false ? null : (ERRO_OK.test(String(j.erro)) ? String(j.erro) : 'indisponivel');
    if (!x.ok && !erro) erro = 'indisponivel';
    if (!resposta) {
      erro = erro ?? 'indisponivel';
      resposta = 'O agente não conseguiu responder agora. Tente de novo em instantes.';
    }
  } catch (e) {
    erro = 'indisponivel';
    resposta = (e as { name?: string }).name === 'AbortError'
      ? 'O agente demorou demais para responder. Tente de novo em instantes.'
      : 'Não foi possível falar com o agente agora. Tente de novo em instantes.';
    if ((e as { name?: string }).name !== 'AbortError') registrarErro('dúvidas: agente', e);
  } finally {
    clearTimeout(tempo);
  }

  const r = await banco.query(
    `update mod_duvidas set resposta = $2, erro = $3, respondido_em = now() where id = $1
     returning id, pergunta, resposta, erro, criado_em, respondido_em`, [id, resposta, erro]);
  const c = await banco.query(
    `update mod_duvidas_conversas set atualizado_em = now() where id = $1 returning ${COLS_CONVERSA}`, [cid]);
  // Registro só com o resultado, sem o texto da pergunta.
  await auditar(central(), u, u.empresa!.id, 'duvidas_perguntar', null, { resultado: erro ?? 'respondida' }).catch(() => undefined);
  return { conversa: conversa(c.rows[0], u), duvida: linha(r.rows[0]) };
}
