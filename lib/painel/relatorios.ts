import 'server-only';
import { bancoDaEmpresa, ErroApi } from '@/lib/db';
import { pode, type Usuario } from '@/lib/sessao';
import { chamarRelatorios, configRelatorios, exigirConfig, resumo, type Relatorio, type ResumoRelatorio, type TipoRelatorio } from '@/lib/relatorios';

// Sub-aba Relatórios da aba Dúvidas (16/12). Mesma permissão das Dúvidas (m.duvidas.ver); "ver valores" não muda nada.
// O relatório mora no n8n da empresa (lib/relatorios.ts): aqui só listamos e mostramos. Desde 17/12 a tela não pede
// relatório: a Planee gera à mão e salva pela ferramenta salvar_relatorio do MCP.

function banco(u: Usuario) {
  if (!u.empresa) throw new ErroApi(403, 'Escolha uma empresa para abrir os relatórios.');
  if (!pode(u, 'm.duvidas.ver')) throw new ErroApi(403, 'Você não tem acesso às Dúvidas nesta empresa.');
  return bancoDaEmpresa(u.empresa);
}

// Relatório das redes (tipo com "redes": true na configuração): só para quem tem redes.ver ou redes.conferir (23/12).
export const veRedes = (u: Usuario) => pode(u, 'redes.ver') || pode(u, 'redes.conferir');
const escondido = (u: Usuario, tipos: TipoRelatorio[], tipo: string) => !veRedes(u) && tipos.some((t) => t.redes && t.id === tipo);

// Tipos da configuração; null = empresa sem relatórios (a sub-aba não aparece).
export async function tiposDeRelatorio(u: Usuario): Promise<TipoRelatorio[] | null> {
  const c = await configRelatorios(banco(u));
  return c ? c.tipos.filter((t) => !escondido(u, c.tipos, t.id)) : null;
}

export async function listarRelatorios(u: Usuario): Promise<ResumoRelatorio[]> {
  const c = await exigirConfig(banco(u));
  const j = await chamarRelatorios(u.empresa!.id, c.url, { acao: 'listar' });
  const lista = Array.isArray(j.relatorios) ? (j.relatorios as Record<string, unknown>[]) : [];
  return lista.slice(0, 50).map(resumo).filter((x) => !escondido(u, c.tipos, x.tipo));
}

export async function obterRelatorio(u: Usuario, id: unknown): Promise<Relatorio> {
  const c = await exigirConfig(banco(u));
  const n = String(id ?? '').trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(n)) throw new ErroApi(400, 'Relatório inválido.');
  const j = await chamarRelatorios(u.empresa!.id, c.url, { acao: 'obter', id: /^\d+$/.test(n) ? Number(n) : n });
  const r = j.relatorio as Record<string, unknown> | undefined;
  if (!r || typeof r !== 'object' || escondido(u, c.tipos, String(r.tipo ?? ''))) throw new ErroApi(404, 'Relatório não encontrado.');
  return { ...resumo(r), markdown: typeof r.markdown === 'string' ? r.markdown.slice(0, 400_000) : null };
}
