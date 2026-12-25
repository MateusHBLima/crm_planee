import 'server-only';
import type { Pool } from 'pg';
import { segredoN8n } from '@/lib/integracoes';
import { ErroApi, registrarErro } from '@/lib/db';

// Relatórios feitos pela IA da empresa no n8n (16/12, pedido da Neuro Essentia). O painel não guarda nada: o relatório
// mora no n8n da empresa; o painel só pede, lista e mostra. Configuração crm_config "relatorios":
//   { "url": "https://...", "tipos": [{ "id": "semanal", "nome": "Relatório da semana" }, ...] }
// Pedido: POST {url}, cabeçalho x-painel-segredo (o mesmo das Dúvidas), corpo JSON com "acao":
//   gerar   { tipo, de, ate, pedido?, pedido_por }  → { id, situacao: "gerando", ... } (pronto em 1 a 4 min)
//   listar  {}                                     → { relatorios: [...] } (50 mais recentes)
//   obter   { id }                                 → { relatorio: { ..., markdown } }
//   consultar { sql } / dicionario {} / salvar { titulo, tipo, de, ate, markdown, pedido_por }  (só pelo conector MCP)

// redes: true (23/12) = relatório com dados das redes sociais: só para quem vê ou confere as redes (lib/painel/relatorios.ts).
export type TipoRelatorio = { id: string; nome: string; redes?: boolean };
export type ConfigRelatorios = { url: string; tipos: TipoRelatorio[] };
export type ResumoRelatorio = {
  id: string; tipo: string; titulo: string | null; de: string | null; ate: string | null; situacao: 'gerando' | 'pronto' | 'erro';
  pedido: string | null; pedido_por: string | null; criado_em: string | null; pronto_em: string | null; erro: string | null;
};
export type Relatorio = ResumoRelatorio & { markdown: string | null };

const URL_OK = /^https?:\/\/[^\s]+$/;
const ID_TIPO = /^[a-z0-9_]{1,40}$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

export async function configRelatorios(banco: Pool): Promise<ConfigRelatorios | null> {
  const r = await banco.query(`select valor from crm_config where chave = 'relatorios'`).catch(() => ({ rows: [] as { valor?: unknown }[] }));
  const v = r.rows[0]?.valor as { url?: unknown; tipos?: unknown } | undefined;
  if (!v || typeof v.url !== 'string' || !URL_OK.test(v.url)) return null;
  const tipos = Array.isArray(v.tipos)
    ? v.tipos.filter((t): t is { id: string; nome?: unknown; redes?: unknown } => Boolean(t) && typeof (t as { id?: unknown }).id === 'string' && ID_TIPO.test((t as { id: string }).id))
      .map((t) => ({ id: t.id, nome: typeof t.nome === 'string' && t.nome.trim() ? t.nome.trim().slice(0, 80) : t.id, ...(t.redes === true ? { redes: true } : {}) }))
    : [];
  // "Relatório da semana" sempre primeiro (pedido de 16/12).
  tipos.sort((a, b) => (a.id === 'semanal' ? -1 : b.id === 'semanal' ? 1 : 0));
  return { url: v.url, tipos };
}

export async function exigirConfig(banco: Pool): Promise<ConfigRelatorios> {
  const c = await configRelatorios(banco);
  if (!c) throw new ErroApi(503, 'Os relatórios ainda não foram ligados nesta empresa. Avise a Planee.');
  return c;
}

// Uma chamada ao n8n da empresa. Erro de rede ou resposta sem JSON vira ErroApi com frase para a tela.
export async function chamarRelatorios(empresaId: string | null, url: string, corpo: Record<string, unknown>, limiteMs = 30_000): Promise<Record<string, unknown>> {
  const segredo = await segredoN8n(empresaId);
  if (!segredo) throw new ErroApi(503, 'Os relatórios ainda não foram configurados: falta o segredo do n8n da empresa (tela Empresas).');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), limiteMs);
  try {
    const x = await fetch(url, {
      method: 'POST', signal: ctrl.signal, cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-painel-segredo': segredo },
      body: JSON.stringify(corpo),
    });
    const j = (await x.json().catch(() => null)) as Record<string, unknown> | null;
    if (!x.ok || !j || typeof j !== 'object') {
      const motivo = j && typeof j.erro === 'string' ? `: ${j.erro.slice(0, 200)}` : '';
      throw new ErroApi(502, `O n8n da empresa não respondeu como esperado (HTTP ${x.status})${motivo}.`);
    }
    return j;
  } catch (e) {
    if (e instanceof ErroApi) throw e;
    if ((e as { name?: string }).name === 'AbortError') throw new ErroApi(504, 'O n8n da empresa demorou demais para responder. Tente de novo em instantes.');
    registrarErro('relatórios: n8n', e);
    throw new ErroApi(502, 'Não foi possível falar com o n8n da empresa agora. Tente de novo em instantes.');
  } finally {
    clearTimeout(t);
  }
}

const texto = (v: unknown, max = 500) => (v == null || v === '' ? null : String(v).slice(0, max));

export function resumo(x: Record<string, unknown>): ResumoRelatorio {
  const s = String(x.situacao ?? '');
  return {
    id: String(x.id ?? ''), tipo: String(x.tipo ?? ''), titulo: texto(x.titulo, 200), de: texto(x.de, 30), ate: texto(x.ate, 30),
    situacao: s === 'pronto' || s === 'erro' ? s : 'gerando',
    pedido: texto(x.pedido, 2000), pedido_por: texto(x.pedido_por, 120), criado_em: texto(x.criado_em, 40), pronto_em: texto(x.pronto_em, 40),
    erro: texto(x.erro, 500),
  };
}

export function dataValida(v: unknown, campo: string): string | undefined {
  if (v == null || v === '') return undefined;
  const s = String(v);
  if (!DATA.test(s) || Number.isNaN(Date.parse(s + 'T12:00:00Z'))) throw new ErroApi(400, `${campo}: use a data no formato AAAA-MM-DD.`);
  return s;
}
