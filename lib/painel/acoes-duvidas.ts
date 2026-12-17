'use server';

import { comUsuario } from './resposta';
import * as d from './duvidas';
import * as r from './relatorios';

// Aba Dúvidas (módulo duvidas): cada ação confere a sessão, a empresa e a permissão m.duvidas.ver no servidor.
export async function perguntarDuvida(texto: string, conversa: string | null = null) {
  return comUsuario((u) => d.perguntar(u, texto, conversa), 'duvidas');
}

// Conversas (17/12): cada pessoa mexe só nas suas; o master também abre (só lê) as dos outros.
export async function carregarConversas() {
  return comUsuario((u) => d.listarConversas(u), 'duvidas');
}

export async function abrirConversa(id: string) {
  return comUsuario((u) => d.mensagensDaConversa(u, id), 'duvidas');
}

export async function renomearConversa(id: string, titulo: string) {
  return comUsuario((u) => d.renomearConversa(u, id, titulo), 'duvidas');
}

export async function arquivarConversa(id: string) {
  return comUsuario((u) => d.arquivarConversa(u, id), 'duvidas');
}

// Sub-aba Relatórios (16/12): o relatório é feito e guardado pela IA da empresa no n8n; o painel pede, lista e mostra.
export async function carregarRelatorios() {
  return comUsuario((u) => r.listarRelatorios(u), 'relatorios');
}

export async function abrirRelatorio(id: string) {
  return comUsuario((u) => r.obterRelatorio(u, id), 'relatorios');
}
