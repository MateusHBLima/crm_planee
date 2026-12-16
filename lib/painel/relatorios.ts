import 'server-only';
import { bancoDaEmpresa, central, ErroApi } from '@/lib/db';
import { pode, type Usuario } from '@/lib/sessao';
import { chamarRelatorios, configRelatorios, dataValida, exigirConfig, resumo, type Relatorio, type ResumoRelatorio, type TipoRelatorio } from '@/lib/relatorios';
import { auditar } from './gestao';

// Sub-aba Relatórios da aba Dúvidas (16/12). Mesma permissão das Dúvidas (m.duvidas.ver); "ver valores" não muda nada.
// O relatório mora no n8n da empresa (lib/relatorios.ts): aqui só pedimos, listamos e mostramos.

function banco(u: Usuario) {
  if (!u.empresa) throw new ErroApi(403, 'Escolha uma empresa para abrir os relatórios.');
  if (!pode(u, 'm.duvidas.ver')) throw new ErroApi(403, 'Você não tem acesso às Dúvidas nesta empresa.');
  return bancoDaEmpresa(u.empresa);
}

// Tipos da configuração; null = empresa sem relatórios (a sub-aba não aparece).
export async function tiposDeRelatorio(u: Usuario): Promise<TipoRelatorio[] | null> {
  const c = await configRelatorios(banco(u));
  return c ? c.tipos : null;
}

export async function listarRelatorios(u: Usuario): Promise<ResumoRelatorio[]> {
  const c = await exigirConfig(banco(u));
  const j = await chamarRelatorios(u.empresa!.id, c.url, { acao: 'listar' });
  const lista = Array.isArray(j.relatorios) ? (j.relatorios as Record<string, unknown>[]) : [];
  return lista.slice(0, 50).map(resumo);
}

export async function obterRelatorio(u: Usuario, id: unknown): Promise<Relatorio> {
  const c = await exigirConfig(banco(u));
  const n = String(id ?? '').trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(n)) throw new ErroApi(400, 'Relatório inválido.');
  const j = await chamarRelatorios(u.empresa!.id, c.url, { acao: 'obter', id: /^\d+$/.test(n) ? Number(n) : n });
  const r = j.relatorio as Record<string, unknown> | undefined;
  if (!r || typeof r !== 'object') throw new ErroApi(404, 'Relatório não encontrado.');
  return { ...resumo(r), markdown: typeof r.markdown === 'string' ? r.markdown.slice(0, 400_000) : null };
}

export async function gerarRelatorio(u: Usuario, d: { tipo: unknown; de?: unknown; ate?: unknown; pedido?: unknown }): Promise<ResumoRelatorio[]> {
  const c = await exigirConfig(banco(u));
  const tipo = String(d.tipo ?? '');
  if (!c.tipos.some((t) => t.id === tipo)) throw new ErroApi(400, 'Escolha um tipo de relatório.');
  const de = dataValida(d.de, 'Início');
  const ate = dataValida(d.ate, 'Fim');
  if (de && ate && de > ate) throw new ErroApi(400, 'O início do período precisa vir antes do fim.');
  const pedido = String(d.pedido ?? '').trim().slice(0, 2000);
  if (tipo === 'livre' && !pedido) throw new ErroApi(400, 'Escreva o que você quer no relatório.');
  const corpo: Record<string, unknown> = { acao: 'gerar', tipo, pedido_por: u.nome };
  if (de) corpo.de = de;
  if (ate) corpo.ate = ate;
  if (pedido) corpo.pedido = pedido;
  await chamarRelatorios(u.empresa!.id, c.url, corpo);
  await auditar(central(), u, u.empresa!.id, 'relatorio_gerar', null, { tipo, de: de ?? null, ate: ate ?? null }).catch(() => undefined);
  return listarRelatorios(u);
}
