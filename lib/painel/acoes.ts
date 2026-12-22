'use server';

import { ErroApi } from '@/lib/db';
import { comUsuario } from './resposta';
import * as crm from './crm';
import * as sv from './servicos';
import * as diasIa from './dias-sem-ia';
import * as prot from './protocolo';
import { definirAssuntosAviso } from './gestao';
import { esquecerSessoes } from '@/lib/sessao';

// Ações chamadas pelas telas. Cada uma confere a sessão de novo (nunca confia no navegador)
// e devolve o quadro atualizado, para a tela não precisar de outra ida ao servidor.

export type { Resposta } from './resposta';

export async function carregarQuadro() {
  return comUsuario((u) => crm.lerQuadro(u));
}

export async function carregarDetalhe(id: string) {
  return comUsuario((u) => crm.lerDetalhe(u, id));
}

export async function assumirAtendimento(id: string) {
  return comUsuario(async (u) => { await crm.assumir(u, id); return crm.lerQuadro(u); });
}

export async function moverAtendimento(id: string, etapa: crm.Etapa, de?: crm.Etapa) {
  return comUsuario(async (u) => { await crm.mover(u, id, etapa, de); return crm.lerQuadro(u); });
}

// Finalizar em massa (15/10): devolve quantos foram e o quadro atualizado.
export async function finalizarAtendimentos(ids: string[]) {
  return comUsuario(async (u) => { const n = await crm.finalizarVarios(u, ids); return { n, quadro: await crm.lerQuadro(u) }; });
}

export async function mudarAssunto(id: string, topico: string) {
  return comUsuario(async (u) => { await crm.mudarAssunto(u, id, topico); return crm.lerQuadro(u); });
}

// Etiqueta (migração 032, 30/10): põe ou tira e, se a etiqueta tiver coluna de destino, move. Devolve o que
// aconteceu (para o aviso) e o quadro atualizado.
export async function etiquetarAtendimento(id: string, etiqueta: string) {
  return comUsuario(async (u) => { const feito = await crm.etiquetar(u, id, etiqueta); return { ...feito, quadro: await crm.lerQuadro(u) }; });
}

// "Passar para…" (11/10): outro assunto e, se escolhida, outra pessoa. Devolve o quadro atualizado.
export async function passarAtendimento(id: string, dados: { topico: string; pessoa?: string | null; recado?: string }) {
  return comUsuario(async (u) => { const feito = await crm.passar(u, id, dados); return { ...feito, quadro: await crm.lerQuadro(u) }; });
}

// De quais assuntos a própria pessoa recebe aviso no CRM (null = todos). A sessão em memória é refeita.
export async function salvarMeusAvisos(assuntos: string[] | null) {
  return comUsuario(async (u) => { try { return await definirAssuntosAviso(u, u.id, assuntos); } finally { esquecerSessoes(); } });
}

export async function anotarAtendimento(id: string, texto: string) {
  return comUsuario(async (u) => { await crm.anotar(u, id, texto); return crm.lerDetalhe(u, id); });
}

export async function arquivarAtendimento(id: string) {
  return comUsuario(async (u) => { await crm.arquivarAtendimento(u, id); return crm.lerQuadro(u); });
}

export async function carregarComercial() {
  return comUsuario((u) => crm.lerComercial(u));
}

export async function carregarContatos() {
  return comUsuario((u) => crm.lerContatos(u));
}

export async function carregarAtendimentosDoContato(id: string) {
  return comUsuario((u) => crm.lerAtendimentosDoContato(u, id));
}

// ---- Criar e editar pelo painel ----

export async function criarAtendimento(dados: { telefone: string; nome: string; topico_id: string; resumo: string; etiquetas?: string[]; lembrar_em?: string; responsavel?: string }) {
  return comUsuario(async (u) => { await crm.novoAtendimento(u, dados); return crm.lerQuadro(u); });
}

// Lembrete do cartão (migração 037): data e responsável, obrigatórios nos assuntos com exige_lembrete.
export async function salvarLembrete(id: string, dados: { lembrar_em: string; responsavel: string }) {
  return comUsuario(async (u) => { await crm.salvarLembrete(u, id, dados); return crm.lerQuadro(u); });
}

// Origem do lead (migração 038), pela aba Comercial.
export async function registrarOrigem(contatoId: string, dados: { origem: string; detalhe: string }) {
  return comUsuario(async (u) => { await crm.registrarOrigem(u, contatoId, dados); return crm.lerComercial(u); });
}
export async function removerOrigem(toqueId: string) {
  return comUsuario(async (u) => { await crm.removerOrigem(u, toqueId); return crm.lerComercial(u); });
}

export async function salvarContato(id: string | null, dados: { nome: string; telefone: string; documento: string }) {
  return comUsuario(async (u) => { const novo = await crm.salvarContato(u, id, dados); return { id: novo, lista: await crm.lerContatos(u) }; });
}

export async function carregarNotasDoContato(id: string) {
  return comUsuario((u) => crm.notasDoContato(u, id));
}

export async function anotarNoContato(id: string, texto: string) {
  return comUsuario(async (u) => { await crm.anotarContato(u, id, texto); return crm.notasDoContato(u, id); });
}

export async function criarOportunidade(dados: { telefone: string; nome: string; interesse: string; valor: string; etapa_id: string }) {
  return comUsuario(async (u) => { await crm.novaOportunidade(u, dados); return crm.lerComercial(u); });
}

export async function editarOportunidade(id: string, dados: { interesse?: string; valor?: string; etapa_id?: string }) {
  return comUsuario(async (u) => { await crm.editarOportunidade(u, id, dados); return crm.lerComercial(u); });
}

export async function arquivarOportunidade(id: string) {
  return comUsuario(async (u) => { await crm.arquivarOportunidade(u, id); return crm.lerComercial(u); });
}

// ---- Configuração do CRM ----
// Só a Planee (master) configura pela tela (13/10): a tela Configurações some para a clínica, e as ações recusam
// chamada direta. A IA e o n8n continuam mexendo pela API, com chave de escopo config.
const SO_PLANEE_CONFIG = 'As configurações do CRM são feitas pela Planee.';
function soPlanee(u: { nivel: string }) { if (u.nivel !== 'master') throw new ErroApi(403, SO_PLANEE_CONFIG); }

export async function carregarConfigCrm() {
  return comUsuario((u) => { soPlanee(u); return crm.lerConfigCrm(u); });
}

export async function salvarAssunto(id: string | null, dados: { nome: string; icone: string; ordem: string; palavras: string; cor?: string }) {
  return comUsuario(async (u) => { soPlanee(u); await crm.salvarTopico(u, id, dados); return crm.lerConfigCrm(u); });
}

// O funil comercial é onde a IA move os cartões: só a Planee (master) mexe nas etapas pela tela, e só pelo
// adm.planeelabia.com (16/12). No endereço de uma empresa ele não aparece nem para a Planee.
const SO_PLANEE_FUNIL = 'As etapas do funil comercial são configuradas pela Planee no adm.planeelabia.com, porque a IA move os cartões por elas.';
function soFunil(u: { nivel: string; empresaFixa: boolean }) { if (u.nivel !== 'master' || u.empresaFixa) throw new ErroApi(403, SO_PLANEE_FUNIL); }

export async function salvarEtapaDoFunil(id: string | null, dados: { nome: string; tipo: string; ordem: string; gatilho: string }) {
  return comUsuario(async (u) => {
    soFunil(u);
    await crm.salvarEtapaFunil(u, id, dados); return crm.lerConfigCrm(u);
  });
}

export async function arquivarDaConfig(recurso: 'topicos' | 'etapas', id: string) {
  return comUsuario(async (u) => {
    if (recurso !== 'topicos' && recurso !== 'etapas') throw new ErroApi(400, 'Item inválido.');
    if (recurso === 'etapas') soFunil(u); else soPlanee(u);
    await crm.arquivarItemConfig(u, recurso, id);
    return crm.lerConfigCrm(u);
  });
}

export async function salvarNomesDasEtapas(nomes: Record<string, string>) {
  return comUsuario(async (u) => { soPlanee(u); await crm.salvarNomesEtapas(u, nomes); return crm.lerConfigCrm(u); });
}

export async function salvarPrazosDoAtendimento(prazos: Record<string, Record<string, number>>) {
  return comUsuario(async (u) => { soPlanee(u); await crm.salvarPrazos(u, prazos); return crm.lerConfigCrm(u); });
}

// ---- Dias sem marcação pela IA (14/10): quem edita o quadro fecha e reabre dias ----
export async function carregarDiasSemIa() {
  return comUsuario((u) => diasIa.lerDiasSemIa(u));
}
export async function salvarDiasSemIa(dias: { prof: number | null; data: string; motivo: string }[]) {
  return comUsuario((u) => diasIa.salvarDiasSemIa(u, dias));
}

// ---- Acompanhamento de protocolo (14/10): quem edita o quadro marca a situação e a observação ----
// alvo: { id } do contato ou { telefone, nome } da conversa (cria o contato se faltar). situacao null tira a pessoa do
// protocolo; obs undefined mantém a observação. Devolve a lista e o contato atualizados.
export async function marcarProtocolo(alvo: prot.Alvo, situacao: string | null, obs?: string) {
  return comUsuario((u) => prot.marcarProtocoloDe(u, alvo, situacao, obs));
}

// ---- Histórico do paciente, agendamentos e comprovantes (migração 013) ----
export async function carregarHistorico(contatoId: string) {
  return comUsuario((u) => sv.historicoContato(u, contatoId));
}
export async function carregarServico(id: string) {
  return comUsuario((u) => sv.detalheServico(u, id));
}
export async function conferirPagamento(contatoId: string, pagamentoId: string, sim: boolean) {
  return comUsuario(async (u) => { await sv.conferir(u, pagamentoId, sim); return sv.historicoContato(u, contatoId); });
}
// Mensagens automáticas da IA: parar ou voltar a enviar para o contato (crm.editar). Devolve o histórico atualizado.
export async function mudarAutomaticas(contatoId: string, parar: boolean, motivo?: string) {
  return comUsuario(async (u) => { await sv.mudarAutomaticas(u, contatoId, parar, motivo); return sv.historicoContato(u, contatoId); });
}
// Fila "Comprovantes a conferir" (22/10): conferir e marcar a baixa na Feegow; devolvem a fila atualizada.
export async function conferirNaFila(pagamentoId: string, sim: boolean) {
  return comUsuario((u) => sv.conferirDaFila(u, pagamentoId, sim));
}
export async function marcarBaixadoNaFila(pagamentoId: string, sim: boolean) {
  return comUsuario((u) => sv.marcarBaixado(u, pagamentoId, sim));
}
export async function registrarPagamento(contatoId: string, form: FormData) {
  return comUsuario(async (u) => { await sv.registrarPagamento(u, contatoId, form); return sv.historicoContato(u, contatoId); });
}
