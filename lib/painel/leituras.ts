import 'server-only';
import { ErroApi } from '@/lib/db';
import type { Usuario } from '@/lib/sessao';
import * as crm from './crm';
import * as sv from './servicos';
import * as inbox from './inbox';
import * as redes from './redes';
import * as conf from './conferencias';
import * as ap from './agenda-propria';
import * as av from './avisos';
import * as pl from './planee';
import * as rs from './resultados';
import * as ag from './agenda';
import * as rg from './registro';
import * as prot from './protocolo';
import { lerCaminho } from './caminho';
import { lerIntervalo } from '@/lib/periodo';

// Leituras das telas, servidas por GET /api/painel/ler/<recurso> (rota em app/api/painel/ler).
// Por que rota e não "ação do servidor": o Next.js roda as ações uma por vez em cada navegador. Com as
// atualizações automáticas (quadro a cada 15 s, Inbox a cada 10 s) na mesma fila, o clique da pessoa esperava
// atrás delas e parecia travado (08/10). As rotas GET rodam em paralelo; as ações ficam só para gravar.
// As mesmas regras de sempre: sessão, empresa e permissão conferidas no servidor a cada pedido.

const exigir = (q: URLSearchParams, k: string) => {
  const v = q.get(k);
  if (!v) throw new ErroApi(400, `Falta "${k}".`);
  return v;
};

export const LEITURAS: Record<string, (u: Usuario, q: URLSearchParams) => Promise<unknown>> = {
  // Quadro de agora, ou os cartões abertos num período (?de=YYYY-MM-DD&ate=YYYY-MM-DD, filtro de data, 11/10).
  quadro: (u, q) => crm.lerQuadro(u, lerIntervalo(q.get('de'), q.get('ate'))),
  // Pessoas que atendem no CRM (para "Passar para…"): só nome e assuntos.
  equipe_crm: (u) => crm.pessoasDoCrm(u),
  // Registro (11/10): o que cada pessoa fez no painel. Só admin e Planee. ?de&ate&pessoa&area&sistema&antes
  registro: (u, q) => rg.lerRegistro(u, q),
  detalhe: (u, q) => crm.lerDetalhe(u, exigir(q, 'id')),
  comercial: (u) => crm.lerComercial(u),
  // Caminho do lead (038, 22/12): linha do tempo da janela do cartão Comercial.
  caminho_lead: (u, q) => lerCaminho(u, exigir(q, 'id')),
  contatos: (u) => crm.lerContatos(u),
  // Acompanhamento de protocolo (14/10): quem está em análise, em protocolo, em acompanhamento ou encerrado.
  protocolos: (u) => prot.lerProtocolos(u),
  // Protocolo de um contato (cartão do CRM: ?id=; conversa da Inbox: ?tel=&nome=).
  protocolo_contato: (u, q) => prot.protocoloDoContato(u, { id: q.get('id'), telefone: q.get('tel'), nome: q.get('nome') }),
  atendimentos_contato: (u, q) => crm.lerAtendimentosDoContato(u, exigir(q, 'id')),
  notas_contato: (u, q) => crm.notasDoContato(u, exigir(q, 'id')),
  historico: (u, q) => sv.historicoContato(u, exigir(q, 'id')),
  servico: (u, q) => sv.detalheServico(u, exigir(q, 'id')),
  conversas: (u, q) => inbox.listarConversas(u, q.get('busca') ?? undefined, q.get('filtro')),
  // Atendimentos em aberto do número da conversa (botão Finalizar na Inbox, 14/10). Sem acesso ao CRM: lista vazia.
  abertos_conversa: (u, q) => crm.abertosDoTelefone(u, exigir(q, 'wa')),
  // Abrir ou atualizar a conversa marca como lida (a equipe; o master só olha). Paginar para trás e a leitura
  // antecipada (previa=1, mouse em cima da conversa na lista) não marcam.
  conversa: (u, q) => {
    const antes = q.get('antes');
    return inbox.lerConversa(u, exigir(q, 'numero'), exigir(q, 'wa'), antes, { marcar: !antes && q.get('previa') !== '1' });
  },
  // Redes sociais na Inbox (034, 23/11): contas do seletor, lista de uma conta e conversa aberta.
  // Agenda própria (035, 23/11): semana/dia com cadastro, grade, bloqueios e agendamentos.
  agenda_propria: (u, q) => ap.lerAgendaPropria(u, q.get('de'), q.get('ate')),
  redes: (u) => redes.contasDaInbox(u),
  // Conferir redes (039, 23/12): fila (?ver=pendentes|conferidos|ajustar&tipo=), só a contagem (?contar=1) e a conversa.
  conferencias: (u, q) => conf.filaConferencias(u, { ver: q.get('ver'), tipo: q.get('tipo'), contar: q.get('contar') === '1' }),
  conferencia_conversa: (u, q) => conf.conversaDaConferencia(u, exigir(q, 'id')),
  rede_conversas: (u, q) => redes.listarConversasRede(u, exigir(q, 'conta'), q.get('busca')),
  rede_conversa: (u, q) => {
    const antes = q.get('antes');
    return redes.lerConversaRede(u, exigir(q, 'conta'), exigir(q, 'pessoa'), antes, { marcar: !antes });
  },
  // Avisos para a Planee, novidades e saúde (08/10). As da Planee conferem master lá dentro.
  planee_empresa: async (u) => ({ avisos: await av.meusAvisos(u), novidades: await pl.novidadesDaEmpresa(u) }),
  faixa: (u) => pl.faixaDaEmpresa(u),
  avisos: (u, q) => av.listarAvisos(u, { estado: q.get('estado'), empresa: q.get('empresa') }),
  aviso: (u, q) => av.abrirAviso(u, exigir(q, 'id')),
  saude: (u) => pl.saudeClientes(u),
  saude_empresa: (u, q) => pl.saudeEmpresa(u, exigir(q, 'id')),
  novidades: (u) => pl.listarNovidades(u),
  integracoes: (u) => pl.listarIntegracoes(u),
  // Resultados da empresa (fase 1.3, 09/10): ?periodo=7|30|90|mes
  // ou ?de=YYYY-MM-DD&ate=YYYY-MM-DD (filtro de data, 11/10)
  resultados: (u, q) => rs.lerResultados(u, q.get('periodo'), lerIntervalo(q.get('de'), q.get('ate'))),
  // Agenda do dia (09/10): ?dia=YYYY-MM-DD
  agenda: (u, q) => ag.lerAgenda(u, q.get('dia')),
  // Fila "Comprovantes a conferir" (22/10). ?contar=1: só o total, para o contador do menu.
  comprovantes: (u, q) => sv.filaComprovantes(u, q.get('contar') === '1'),
};
