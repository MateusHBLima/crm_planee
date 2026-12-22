import 'server-only';
import { bancoDaEmpresa, ErroApi } from '@/lib/db';
import { nomeDoTipo } from '@/lib/automaticas-nomes';
import { origensDosContatos } from '@/lib/origens';
import { mascararTexto } from './crm';
import { pode, type Usuario } from '@/lib/sessao';

// Caminho do lead (22/12): a linha do tempo da janela do cartão Comercial, montada com o que já existe. Toques de
// origem (038), etapas do funil (auditoria), follow-up e retomada, cartões abertos para a equipe e agendamentos.
export type Passo = { id: string; quando: string; tipo: 'origem' | 'funil' | 'automatica' | 'equipe' | 'servico'; texto: string; quem: string | null };

const SITUACAO: Record<string, string> = { confirmado: 'confirmado', realizado: 'compareceu', cancelado: 'cancelado', faltou: 'faltou' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function lerCaminho(u: Usuario, contatoId: string): Promise<{ passos: Passo[] }> {
  if (!u.empresa) throw new ErroApi(403, 'Escolha uma empresa para abrir o CRM.');
  if (!pode(u, 'crm.ver')) throw new ErroApi(403, 'Você não tem acesso ao CRM nesta empresa.');
  if (!UUID.test(contatoId)) throw new ErroApi(404, 'Contato não encontrado.');
  const banco = bancoDaEmpresa(u.empresa);
  // Fonte que o banco da empresa ainda não tem (migração antiga) fica de fora, sem derrubar as outras.
  const ler = (sql: string, vals: unknown[]) => banco.query(sql, vals).then((r) => r.rows as Record<string, unknown>[])
    .catch((e) => { if (['42P01', '42703'].includes((e as { code?: string }).code ?? '')) return []; throw e; });
  const [origens, funil, autos, equipe, servicos] = await Promise.all([
    origensDosContatos(banco, [contatoId]),
    ler(`select a.id, a.alvo_id, a.quando, a.detalhe ->> 'etapa_id' as etapa_id, coalesce(e.nome, a.detalhe ->> 'etapa_id') as etapa, a.detalhe ->> 'por' as por
           from painel_auditoria a left join crm_etapas e on e.id = a.detalhe ->> 'etapa_id'
          where a.recurso = 'oportunidades' and a.detalhe ? 'etapa_id'
            and a.alvo_id in (select id::text from oportunidades where contato_id = $1)
          order by a.quando, a.id limit 200`, [contatoId]),
    ler(`select id, tipo, quando from envios_automaticos
          where contato_id = $1 and situacao = 'enviado' and (tipo like 'followup%' or tipo like 'retomada%') order by quando limit 100`, [contatoId]),
    ler(`select a.id, a.aberto_em, a.aberto_por, t.nome as assunto from atendimentos a left join crm_topicos t on t.id = a.topico_id
          where a.contato_id = $1 and not a.arquivado and ($2::boolean or coalesce(a.resumo, '') !~ '^\\s*\\[SOMBRA\\]') order by a.aberto_em limit 100`, [contatoId, u.visaoPlanee]),
    pode(u, 'pagamentos.ver')
      ? ler(`select id, tipo, inicio, situacao, criado_em, criado_por from servicos where contato_id = $1 and not arquivado order by criado_em limit 100`, [contatoId])
      : Promise.resolve([]),
  ]);
  const iso = (v: unknown) => new Date(v as string).toISOString();
  const fuso = process.env.PAINEL_FUSO || 'America/Sao_Paulo';
  const o = origens.get(contatoId);
  const passos: Passo[] = (o?.caminho ?? []).map((t) => ({
    id: t.id, quando: t.quando, tipo: 'origem', quem: t.quem_registrou,
    texto: `${t.id === o?.primeira?.id ? 'Veio de' : 'Chegou por'}: ${t.nome}${t.detalhe ? ' · ' + (u.visaoPlanee ? mascararTexto(t.detalhe) : t.detalhe) : ''}`,
  }));
  // Editar o cartão sem trocar de etapa também grava etapa_id: só entra quando a etapa muda.
  const ultima = new Map<string, string>();
  for (const f of funil) {
    const op = String(f.alvo_id); const etapa = String(f.etapa_id);
    if (ultima.get(op) === etapa) continue;
    ultima.set(op, etapa);
    passos.push({ id: 'f' + f.id, quando: iso(f.quando), tipo: 'funil', texto: `Funil: ${f.etapa}`, quem: (f.por as string) ?? null });
  }
  for (const a of autos) passos.push({ id: String(a.id), quando: iso(a.quando), tipo: 'automatica', texto: `${nomeDoTipo(String(a.tipo))} enviado`, quem: null });
  for (const a of equipe) passos.push({ id: String(a.id), quando: iso(a.aberto_em), tipo: 'equipe', texto: `Passou para a equipe${a.assunto ? ': ' + a.assunto : ''}`, quem: (a.aberto_por as string) ?? null });
  for (const s of servicos) {
    const dia = s.inicio ? ' para ' + new Date(s.inicio as string).toLocaleString('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    const sit = SITUACAO[String(s.situacao)];
    passos.push({ id: String(s.id), quando: iso(s.criado_em), tipo: 'servico', texto: `${s.tipo} marcado${dia}${sit ? ` (${sit})` : ''}`, quem: (s.criado_por as string) ?? null });
  }
  return { passos: passos.sort((a, b) => a.quando.localeCompare(b.quando)) };
}
