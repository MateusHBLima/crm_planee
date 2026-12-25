import 'server-only';
import { ErroApi, transacao } from '@/lib/db';
import { bancoDe, type Chave } from './auth';
import { exigirEscopo, quando, texto } from './servico';
import { externo, garantirConta, objeto, rede, urlDe, usuarioDe } from './redes';

// Conferir as respostas da IA nas redes (migração 039, 23/12). Uma chamada por decisão da IA:
//   POST /api/v1/redes/conferencias {rede, conta_id, chave, tipo: direct|comentario, situacao, pessoa?:{id, usuario, nome},
//        post?:{id, url, titulo}, mensagem?, resposta?, direct?, motivo?, em?}
//   GET  /api/v1/redes/conferencias?resultado=ajustar|certo|pendente&desde=<ISO>&limite=   o que foi marcado
// Mesma chave atualiza enquanto ninguém conferiu. Depois de conferido, o texto não muda mais (409 ja_conferida): quem
// conferiu leu aquele texto; resposta nova é chave nova.

export const SITUACOES_CONFERENCIA = ['enviado', 'so_curtir', 'sem_resposta', 'em_revisao', 'falhou', 'sombra'] as const;
const RESULTADOS = ['pendente', 'certo', 'ajustar'];
const semTabela = (e: unknown) => ['42P01', '42703'].includes((e as { code?: string }).code ?? '');
const falta039 = () => new ErroApi(503, 'A conferência das redes ainda não foi instalada no banco desta empresa (migração 039).');
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const CAMPOS = ['tipo', 'situacao', 'pessoa_id', 'usuario', 'nome', 'post_id', 'post_url', 'post_titulo', 'mensagem', 'resposta', 'direct', 'motivo'] as const;

export async function gravarConferencia(chave: Chave, corpo: unknown) {
  exigirEscopo(chave, 'crm');
  const d = objeto(corpo);
  const r = rede(d.rede);
  const contaExterna = externo(d.conta_id, 'conta_id');
  const id = externo(d.chave, 'chave');
  const tipo = String(d.tipo ?? '');
  if (tipo !== 'direct' && tipo !== 'comentario') throw new ErroApi(400, 'tipo: use direct ou comentario.');
  const situacao = String(d.situacao ?? '');
  if (!(SITUACOES_CONFERENCIA as readonly string[]).includes(situacao)) throw new ErroApi(400, `situacao: use ${SITUACOES_CONFERENCIA.join(', ')}.`);
  const p = d.pessoa && typeof d.pessoa === 'object' ? d.pessoa as Record<string, unknown> : {};
  const post = d.post && typeof d.post === 'object' ? d.post as Record<string, unknown> : {};
  const v: Record<(typeof CAMPOS)[number], string | null> = {
    tipo, situacao, pessoa_id: p.id ? externo(p.id, 'pessoa.id') : null, usuario: usuarioDe(p.usuario), nome: texto(p.nome, 120),
    post_id: texto(post.id, 120), post_url: urlDe(post.url, 'post.url'), post_titulo: texto(post.titulo, 300),
    mensagem: texto(d.mensagem, 4000), resposta: texto(d.resposta, 4000), direct: texto(d.direct, 4000), motivo: texto(d.motivo, 500),
  };
  if (['enviado', 'sombra'].includes(situacao) && !v.resposta && !v.direct) throw new ErroApi(400, `situacao "${situacao}" pede "resposta" (ou "direct").`);
  const em = quando(d.em, 'em');
  try {
    return await transacao(async (c) => {
      const contaId = await garantirConta(c, r, contaExterna);
      const ins = await c.query(
        `insert into rs_conferencias (conta_id, chave, ${CAMPOS.join(', ')}, em)
         values ($1, $2, ${CAMPOS.map((_, i) => `$${i + 3}`).join(', ')}, coalesce($${CAMPOS.length + 3}::timestamptz, now()))
         on conflict (conta_id, chave) do nothing returning id`, [contaId, id, ...CAMPOS.map((k) => v[k]), em]);
      if (ins.rowCount) return { id: String(ins.rows[0].id), repetido: false, situacao, resultado: null };
      const atual = (await c.query('select * from rs_conferencias where conta_id = $1 and chave = $2 for update', [contaId, id])).rows[0];
      // Só o que veio preenchido muda; o que não veio fica como estava.
      // Mudou a situação: o motivo antigo (ex.: "reprovou na revisão") não vale mais.
      const trocou = v.situacao !== atual.situacao;
      const mudou = CAMPOS.filter((k) => (v[k] !== null || (k === 'motivo' && trocou)) && v[k] !== atual[k]);
      if (mudou.length && atual.resultado) {
        throw new ErroApi(409, 'Esta resposta já foi conferida e não muda mais. Resposta nova: mande com outra chave.', { codigo: 'ja_conferida', id: String(atual.id), resultado: atual.resultado });
      }
      if (mudou.length) {
        await c.query(`update rs_conferencias set ${mudou.map((k, i) => `${k} = $${i + 2}`).join(', ')}, atualizado_em = now() where id = $1`, [atual.id, ...mudou.map((k) => v[k])]);
      }
      return { id: String(atual.id), repetido: true, situacao: v.situacao, resultado: atual.resultado ?? null };
    }, bancoDe(chave));
  } catch (e) { if (semTabela(e)) throw falta039(); throw e; }
}

export async function listarConferencias(chave: Chave, q: URLSearchParams) {
  exigirEscopo(chave, 'leitura');
  const resultado = q.get('resultado') || 'ajustar';
  if (!RESULTADOS.includes(resultado)) throw new ErroApi(400, `resultado: use ${RESULTADOS.join(', ')}.`);
  const desde = quando(q.get('desde'), 'desde');
  const limite = Math.min(Math.max(Number(q.get('limite')) || 100, 1), 200);
  const data = resultado === 'pendente' ? 'x.recebido_em' : 'x.conferido_em';
  try {
    const r = await bancoDe(chave).query(
      `select x.*, c.rede, c.conta_externa from rs_conferencias x join rs_contas c on c.id = x.conta_id
        where ${resultado === 'pendente' ? 'x.resultado is null and $1::text is not null' : 'x.resultado = $1'} and ($2::timestamptz is null or ${data} >= $2)
        order by ${data}, x.id limit $3`, [resultado, desde, limite + 1]);
    return {
      itens: r.rows.slice(0, limite).map((x) => ({
        id: String(x.id), rede: x.rede, conta_id: x.conta_externa, chave: x.chave, tipo: x.tipo, situacao: x.situacao,
        pessoa: { id: x.pessoa_id, usuario: x.usuario, nome: x.nome }, post: { id: x.post_id, url: x.post_url, titulo: x.post_titulo },
        mensagem: x.mensagem, resposta: x.resposta, direct: x.direct, motivo: x.motivo, em: iso(x.em), recebido_em: iso(x.recebido_em),
        resultado: x.resultado ?? null, ajuste: x.ajuste, conferido_por: x.conferido_por, conferido_em: iso(x.conferido_em),
      })),
      mais: r.rows.length > limite,
    };
  } catch (e) { if (semTabela(e)) throw falta039(); throw e; }
}
