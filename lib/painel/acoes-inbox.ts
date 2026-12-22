'use server';

import { comUsuario } from './resposta';
import * as inbox from './inbox';
import * as crm from './crm';
import * as redes from './redes';
import * as conf from './conferencias';

// Ações da Inbox. Cada uma confere a sessão, a empresa e a permissão (inbox.ver; para enviar, inbox.responder) no servidor.

export async function carregarConversas(busca?: string) {
  return comUsuario((u) => inbox.listarConversas(u, busca), 'inbox');
}

// Abre (ou atualiza, ou pagina para trás) uma conversa. A equipe da empresa marca como lida ao abrir;
// o master só olha. Devolve as mensagens e a linha da lista já com as não lidas atualizadas.
export async function abrirConversa(numeroId: string, waId: string, antesDeId?: string | null) {
  return comUsuario((u) => inbox.lerConversa(u, numeroId, waId, antesDeId, { marcar: !antesDeId }), 'inbox');
}

// "Ver na conversa" de um comprovante (26/10): devolve a conversa da mensagem para a Inbox abrir nela.
export async function localizarMensagem(wamid: string) {
  return comUsuario((u) => inbox.localizarMensagem(u, wamid), 'inbox');
}

// Resposta pelo painel: vai ao webhook do n8n; a mensagem entra no espelho quando o receptor registra o envio.
// Devolve o wamid para a tela mostrar a bolha "enviando…" até a conversa trazer a mensagem.
export async function enviarMensagem(numeroId: string, waId: string, texto: string) {
  return comUsuario((u) => inbox.enviarMensagem(u, numeroId, waId, texto), 'inbox');
}

// Foto, vídeo, áudio ou documento (27/10). FormData: numero_id, wa_id, arquivo, legenda, voz ("1" = gravado na tela).
export async function enviarMidia(dados: FormData) {
  return comUsuario((u) => inbox.enviarMidia(u, String(dados.get('numero_id') ?? ''), String(dados.get('wa_id') ?? ''),
    dados.get('arquivo') as File | null, String(dados.get('legenda') ?? ''), dados.get('voz') === '1'), 'inbox');
}

// Assumir a conversa (a Sara fica quieta) ou devolver para a Sara. Devolve a linha da lista atualizada.
// prazo: '24h' (a Sara volta 24 h depois da última resposta da equipe) ou 'sempre' (até alguém devolver).
export async function assumirConversa(numeroId: string, waId: string, prazo: inbox.PrazoDono = '24h') {
  return comUsuario((u) => inbox.mudarDono(u, numeroId, waId, 'humano', prazo), 'inbox');
}

export async function devolverConversa(numeroId: string, waId: string) {
  return comUsuario((u) => inbox.mudarDono(u, numeroId, waId, 'ia'), 'inbox');
}

// Corrige o nome do contato na Inbox (e no CRM, para quem edita o CRM). Vazio volta ao nome do WhatsApp.
export async function renomearContato(numeroId: string, waId: string, nome: string) {
  return comUsuario((u) => inbox.renomearContato(u, numeroId, waId, nome), 'inbox');
}

// Link curto (10 min) para ouvir, ver ou baixar a mídia de uma mensagem.
export async function abrirMidia(numeroId: string, waId: string, mensagemId: string) {
  return comUsuario((u) => inbox.linkDaMidia(u, numeroId, waId, mensagemId), 'inbox');
}

// Marcar como não lida (14/10): a conversa volta a contar nas não lidas. Devolve a linha da lista atualizada.
export async function marcarNaoLida(numeroId: string, waId: string) {
  return comUsuario((u) => inbox.marcarNaoLida(u, numeroId, waId), 'inbox');
}

// Finalizar pela conversa (14/10): os atendimentos em aberto do número no CRM (quem edita o quadro).
// Devolve o que continua em aberto.
export async function finalizarPelaConversa(waId: string, ids: string[]) {
  return comUsuario((u) => crm.finalizarDoTelefone(u, waId, ids), 'inbox');
}

// Redes sociais (034, 23/11): resposta no direct pelo painel (permissão redes.responder), via n8n da conta.
export async function enviarNaRede(contaId: string, pessoaId: string, texto: string) {
  return comUsuario((u) => redes.enviarNaRede(u, contaId, pessoaId, texto), 'inbox');
}

// Conferir redes (039, 23/12): "Tudo certo", "Precisa ajustar" (com o texto) ou voltar para a lista (null). Permissão redes.conferir.
export async function conferirResposta(id: string, resultado: 'certo' | 'ajustar' | null, ajuste?: string) {
  return comUsuario((u) => conf.conferirResposta(u, id, resultado, ajuste), 'conferir');
}
