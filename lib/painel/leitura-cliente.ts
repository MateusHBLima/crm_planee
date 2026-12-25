// Leituras chamadas pelas telas no navegador: GET /api/painel/ler/<recurso> (ver lib/painel/leituras.ts).
// Mesmos nomes e o mesmo envelope das antigas ações do servidor, para as telas não mudarem.
import type { Resposta } from './resposta';
import type * as crm from './crm';
import type * as sv from './servicos';
import type * as inbox from './inbox';
import type * as redes from './redes';
import type * as conf from './conferencias';
import type * as ap from './agenda-propria';
import type * as av from './avisos';
import type * as pl from './planee';
import type * as rs from './resultados';
import type * as ag from './agenda';
import type * as rg from './registro';
import type * as prot from './protocolo';
import type * as cam from './caminho';
import type { Intervalo } from '@/lib/periodo';

type R<F extends (...a: never[]) => Promise<unknown>> = Promise<Resposta<Awaited<ReturnType<F>>>>;

async function ler<T>(recurso: string, params: Record<string, string | null | undefined> = {}): Promise<Resposta<T>> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') q.set(k, v);
  try {
    const r = await fetch(`/api/painel/ler/${recurso}${q.size ? `?${q}` : ''}`, { cache: 'no-store', credentials: 'same-origin' });
    // Sem sessão, o middleware manda para /entrar: a tela trata como "sessão terminou".
    if (r.redirected && new URL(r.url).pathname.startsWith('/entrar')) return { ok: false, erro: 'Sua sessão terminou. Entre de novo.', sair: true };
    const j = (await r.json().catch(() => null)) as Resposta<T> | null;
    if (j && typeof j === 'object' && 'ok' in j) return j;
    return { ok: false, erro: 'Não foi possível carregar agora. Tente de novo em instantes.' };
  } catch {
    return { ok: false, erro: 'Sem conexão com o painel agora. Tentando de novo.' };
  }
}

export const carregarQuadro = (periodo?: Intervalo | null): R<typeof crm.lerQuadro> => ler('quadro', { de: periodo?.de, ate: periodo?.ate });
export const carregarPessoasDoCrm = (): R<typeof crm.pessoasDoCrm> => ler('equipe_crm');
export const carregarRegistro = (f: { de: string; ate: string; pessoa?: string; area?: string; sistema?: boolean; antes?: string | null }): R<typeof rg.lerRegistro> =>
  ler('registro', { de: f.de, ate: f.ate, pessoa: f.pessoa, area: f.area, sistema: f.sistema ? '1' : null, antes: f.antes });
export const carregarDetalhe = (id: string): R<typeof crm.lerDetalhe> => ler('detalhe', { id });
export const carregarComercial = (): R<typeof crm.lerComercial> => ler('comercial');
export const carregarCaminho = (id: string): R<typeof cam.lerCaminho> => ler('caminho_lead', { id });
export const carregarContatos = (): R<typeof crm.lerContatos> => ler('contatos');
export const carregarProtocolos = (): R<typeof prot.lerProtocolos> => ler('protocolos');
export const carregarProtocoloDoContato = (alvo: { id?: string | null; telefone?: string | null; nome?: string | null }): R<typeof prot.protocoloDoContato> =>
  ler('protocolo_contato', { id: alvo.id, tel: alvo.telefone, nome: alvo.nome });
export const carregarAtendimentosDoContato = (id: string): R<typeof crm.lerAtendimentosDoContato> => ler('atendimentos_contato', { id });
export const carregarNotasDoContato = (id: string): R<typeof crm.notasDoContato> => ler('notas_contato', { id });
export const carregarHistorico = (id: string): R<typeof sv.historicoContato> => ler('historico', { id });
export const carregarServico = (id: string): R<typeof sv.detalheServico> => ler('servico', { id });
export const carregarAbertosDaConversa = (waId: string): R<typeof crm.abertosDoTelefone> => ler('abertos_conversa', { wa: waId });
export const carregarAgendaPropria = (de: string, ate: string): R<typeof ap.lerAgendaPropria> => ler('agenda_propria', { de, ate });
export const carregarConferencias = (f: { ver?: string; tipo?: string; contar?: boolean } = {}): R<typeof conf.filaConferencias> => ler('conferencias', { ver: f.ver, tipo: f.tipo, contar: f.contar ? '1' : null });
export const carregarConversaConferencia = (id: string): R<typeof conf.conversaDaConferencia> => ler('conferencia_conversa', { id });
export const carregarContasRede = (): R<typeof redes.contasDaInbox> => ler('redes');
export const carregarConversasRede = (conta: string, busca?: string): R<typeof redes.listarConversasRede> => ler('rede_conversas', { conta, busca });
export const abrirConversaRede = (conta: string, pessoa: string, antes?: string | null): R<typeof redes.lerConversaRede> => ler('rede_conversa', { conta, pessoa, antes: antes ?? null });
export const carregarConversas = (busca?: string, filtro?: string | null): R<typeof inbox.listarConversas> => ler('conversas', { busca, filtro });
// previa: leitura antecipada (o mouse parou em cima da conversa na lista): não marca como lida.
export const abrirConversa = (numeroId: string, waId: string, antesDeId?: string | null, previa = false): R<typeof inbox.lerConversa> =>
  ler('conversa', { numero: numeroId, wa: waId, antes: antesDeId ?? null, previa: previa ? '1' : null });

export const carregarPlaneeDaEmpresa = (): Promise<Resposta<{ avisos: av.MeuAviso[]; novidades: pl.Novidade[] }>> => ler('planee_empresa');
export const carregarFaixa = (): R<typeof pl.faixaDaEmpresa> => ler('faixa');
export const carregarAvisos = (estado?: string | null, empresa?: string | null): R<typeof av.listarAvisos> => ler('avisos', { estado, empresa });
export const carregarAviso = (id: string): R<typeof av.abrirAviso> => ler('aviso', { id });
export const carregarSaude = (): R<typeof pl.saudeClientes> => ler('saude');
export const carregarSaudeEmpresa = (id: string): R<typeof pl.saudeEmpresa> => ler('saude_empresa', { id });
export const carregarNovidades = (): R<typeof pl.listarNovidades> => ler('novidades');
export const carregarIntegracoes = (): R<typeof pl.listarIntegracoes> => ler('integracoes');
export const carregarResultados = (periodo: Intervalo): R<typeof rs.lerResultados> => ler('resultados', { de: periodo.de, ate: periodo.ate });
export const carregarAgenda = (dia: string): R<typeof ag.lerAgenda> => ler('agenda', { dia });
export const carregarComprovantes = (contar = false): R<typeof sv.filaComprovantes> => ler('comprovantes', { contar: contar ? '1' : null });
