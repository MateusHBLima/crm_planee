import 'server-only';
import { bancoDaEmpresa, ErroApi } from '@/lib/db';
import { pode, type Usuario } from '@/lib/sessao';
import { fuso, mascararTexto } from './crm';

// Tela "Conferir redes" (migração 039, 23/12): quem tem redes.conferir lê, uma a uma, as respostas da IA em directs e
// comentários de todas as redes da empresa e tira da lista ("Tudo certo" ou "Precisa ajustar", com o texto do que
// mudar). Permissão própria: não vem junto com redes.ver. A conversa do direct abre aqui mesmo, sem depender da Inbox.

export type ItemConferencia = {
  id: string; rede: string; tipo: 'direct' | 'comentario'; situacao: 'enviado' | 'so_curtir' | 'sem_resposta' | 'em_revisao' | 'falhou' | 'sombra';
  usuario: string | null; nome: string | null; post_url: string | null; post_titulo: string | null;
  mensagem: string | null; resposta: string | null; direct: string | null; motivo: string | null; em: string; tem_conversa: boolean;
  resultado: 'certo' | 'ajustar' | null; ajuste: string | null; conferido_por: string | null; conferido_em: string | null;
};
export type FilaConferencias = {
  itens: ItemConferencia[]; total: number; directs: number; comentarios: number; mais: boolean; fuso: string; agente: string; instalado: boolean;
};
export type FalaConferencia = { id: string; de: 'pessoa' | 'ia' | 'equipe'; texto: string; em: string };

const POR_VEZ = 50;
const MAX_AJUSTE = 2000;
const semTabela = (e: unknown) => ['42P01', '42703'].includes((e as { code?: string }).code ?? '');
const iso = (v: unknown) => new Date(v as string).toISOString();
const MIDIA: Record<string, string> = { imagem: '[foto]', video: '[vídeo]', audio: '[áudio]', arquivo: '[arquivo]', story: '[resposta ao story]', outro: '[mensagem]' };

function db(u: Usuario) {
  if (!u.empresa) throw new ErroApi(403, 'Escolha uma empresa.');
  if (!pode(u, 'redes.conferir')) throw new ErroApi(403, 'Você não tem acesso à conferência das redes nesta empresa.');
  return bancoDaEmpresa(u.empresa);
}
const validarId = (id: string) => { if (!/^\d{1,18}$/.test(String(id))) throw new ErroApi(404, 'Item não encontrado.'); };

// ver: "pendentes" (do mais antigo ao mais novo), "conferidos" ou "ajustar" (do mais novo ao mais antigo).
export async function filaConferencias(u: Usuario, f: { ver?: string | null; tipo?: string | null; contar?: boolean } = {}): Promise<FilaConferencias> {
  const banco = db(u);
  const vazio = { itens: [], total: 0, directs: 0, comentarios: 0, mais: false, fuso: fuso(), agente: 'IA', instalado: false };
  try {
    const t = (await banco.query(
      `select count(*)::int as total, count(*) filter (where tipo = 'direct')::int as directs from rs_conferencias where resultado is null`)).rows[0];
    const contagem = { total: Number(t.total), directs: Number(t.directs), comentarios: Number(t.total) - Number(t.directs) };
    if (f.contar) return { ...vazio, ...contagem, instalado: true };
    const ver = f.ver === 'conferidos' || f.ver === 'ajustar' ? f.ver : 'pendentes';
    const tipo = f.tipo === 'direct' || f.tipo === 'comentario' ? f.tipo : null;
    const [r, ag] = await Promise.all([
      banco.query(
        `select x.*, c.rede, x.tipo = 'direct' and exists (select 1 from rs_mensagens m where m.conta_id = x.conta_id and m.pessoa_id = x.pessoa_id) as tem_conversa
           from rs_conferencias x join rs_contas c on c.id = x.conta_id
          where ${ver === 'pendentes' ? 'x.resultado is null' : ver === 'ajustar' ? `x.resultado = 'ajustar'` : 'x.resultado is not null'} and ($1::text is null or x.tipo = $1)
          order by ${ver === 'pendentes' ? 'x.em, x.id' : 'x.conferido_em desc, x.id desc'} limit ${POR_VEZ + 1}`, [tipo]),
      banco.query(`select valor from crm_config where chave = 'agente'`).catch(() => ({ rows: [] as { valor?: { nome?: string } }[] })),
    ]);
    const masc = (v: unknown) => (v == null ? null : u.visaoPlanee ? mascararTexto(String(v)) : String(v));
    return {
      ...contagem, mais: r.rows.length > POR_VEZ, fuso: fuso(), agente: String(ag.rows[0]?.valor?.nome ?? 'IA'), instalado: true,
      itens: r.rows.slice(0, POR_VEZ).map((x) => ({
        id: String(x.id), rede: String(x.rede), tipo: x.tipo, situacao: x.situacao, usuario: x.usuario ?? null, nome: x.nome ?? null,
        post_url: x.post_url ?? null, post_titulo: x.post_titulo ?? null, mensagem: masc(x.mensagem), resposta: masc(x.resposta), direct: masc(x.direct),
        motivo: masc(x.motivo), em: iso(x.em), tem_conversa: Boolean(x.tem_conversa), resultado: x.resultado ?? null, ajuste: masc(x.ajuste),
        conferido_por: x.conferido_por ?? null, conferido_em: x.conferido_em ? iso(x.conferido_em) : null,
      })),
    };
  } catch (e) { if (semTabela(e)) return vazio; throw e; }
}

// As últimas 30 mensagens do direct até o momento do item (com folga de 10 min, para a resposta entrar).
export async function conversaDaConferencia(u: Usuario, id: string): Promise<{ falas: FalaConferencia[] }> {
  validarId(id);
  const r = await db(u).query(
    `select m.id, m.direcao, m.origem, m.tipo, m.texto, m.enviada_em from rs_conferencias x
       join rs_mensagens m on m.conta_id = x.conta_id and m.pessoa_id = x.pessoa_id and m.enviada_em <= x.em + interval '10 minutes'
      where x.id = $1 and x.tipo = 'direct' order by m.enviada_em desc, m.id desc limit 30`, [id]);
  return {
    falas: r.rows.reverse().map((m) => {
      const t = String(m.texto ?? '').trim() || MIDIA[String(m.tipo)] || '[mensagem]';
      return { id: String(m.id), de: m.direcao === 'entrada' ? 'pessoa' : m.origem === 'ia' ? 'ia' : 'equipe', texto: u.visaoPlanee ? mascararTexto(t) : t, em: iso(m.enviada_em) };
    }),
  };
}

// Marca (certo | ajustar) ou devolve para a lista (null). Outra pessoa já conferiu: avisa, sem trocar a marca dela.
export async function conferirResposta(u: Usuario, id: string, resultado: 'certo' | 'ajustar' | null, ajuste?: string | null): Promise<{ total: number }> {
  validarId(id);
  const banco = db(u);
  if (resultado !== null && resultado !== 'certo' && resultado !== 'ajustar') throw new ErroApi(400, 'Marcação inválida.');
  const texto = resultado === 'ajustar' ? String(ajuste ?? '').trim() : '';
  if (resultado === 'ajustar' && !texto) throw new ErroApi(400, 'Escreva o que precisa mudar.');
  if (texto.length > MAX_AJUSTE) throw new ErroApi(400, `Texto longo demais (até ${MAX_AJUSTE} letras).`);
  const r = await banco.query(
    `with upd as (
       update rs_conferencias set resultado = $2, ajuste = $3, conferido_por = case when $2::text is null then null else $4 end,
              conferido_em = case when $2::text is null then null else now() end, atualizado_em = now()
        where id = $1 and (resultado is null) <> ($2::text is null) returning id),
     aud as (insert into painel_auditoria (usuario_id, acao, recurso, alvo_id, detalhe)
             select $5::uuid, 'conferir', 'redes_conferencias', $1::text, jsonb_build_object('resultado', $2::text) from upd)
     select exists (select 1 from upd) as feito, (select conferido_por from rs_conferencias where id = $1) as quem,
            exists (select 1 from rs_conferencias where id = $1) as existe`, [id, resultado, texto || null, u.nome, u.id]);
  const x = r.rows[0];
  if (!x.existe) throw new ErroApi(404, 'Item não encontrado.');
  if (!x.feito) throw new ErroApi(409, resultado ? `${x.quem ?? 'Outra pessoa'} já conferiu esta resposta.` : 'Esta resposta já voltou para a lista.');
  const t = await banco.query('select count(*)::int as n from rs_conferencias where resultado is null');
  return { total: Number(t.rows[0].n) };
}
