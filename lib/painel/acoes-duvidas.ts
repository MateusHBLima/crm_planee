'use server';

import { comUsuario } from './resposta';
import * as d from './duvidas';
import * as r from './relatorios';

// Aba Dúvidas (módulo duvidas): cada ação confere a sessão, a empresa e a permissão m.duvidas.ver no servidor.
export async function perguntarDuvida(texto: string) {
  return comUsuario((u) => d.perguntar(u, texto), 'duvidas');
}

export async function carregarDuvidas() {
  return comUsuario((u) => d.minhasDuvidas(u), 'duvidas');
}

// Sub-aba Relatórios (16/12): o relatório é feito e guardado pela IA da empresa no n8n; o painel pede, lista e mostra.
export async function carregarRelatorios() {
  return comUsuario((u) => r.listarRelatorios(u), 'relatorios');
}

export async function abrirRelatorio(id: string) {
  return comUsuario((u) => r.obterRelatorio(u, id), 'relatorios');
}

export async function pedirRelatorio(dados: { tipo: string; de?: string; ate?: string; pedido?: string }) {
  return comUsuario((u) => r.gerarRelatorio(u, dados), 'relatorios');
}
