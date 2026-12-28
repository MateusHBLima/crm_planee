'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { ConversaAberta, Conversa, ListaConversas, Mensagem } from '@/lib/painel/inbox';
import { abrirMidia, assumirConversa, devolverConversa, enviarMensagem, enviarMidia, finalizarPelaConversa, localizarMensagem, marcarNaoLida, renomearContato } from '@/lib/painel/acoes-inbox';
import { abrirConversa, carregarAbertosDaConversa, carregarConversas, carregarQuadro } from '@/lib/painel/leitura-cliente';
import type { Quadro as TQuadro } from '@/lib/painel/crm';
import { NovoAtendimento } from '@/components/crm/Formularios';
import type { AbertoDaConversa } from '@/lib/painel/crm';
import { lembrado, lembrar } from '@/lib/painel/memoria-cliente';
import type { Resposta } from '@/lib/painel/acoes';
import { Icone } from '@/components/Icone';
import { telefoneBonito } from '@/components/crm/util';
import { AvisarPlanee, type AlvoAviso } from '@/components/planee/AvisarPlanee';
import sp from '@/components/planee/planee.module.css';
import cc from '@/components/crm/crm.module.css';
import { ProtocoloRapido } from '@/components/crm/Protocolo';
import c from './inbox.module.css';

// Inbox (fases 1.1, 2.1 e 2.3): lista de conversas à esquerda e a conversa aberta à direita, com a caixa de resposta
// e os botões Assumir / Devolver para a IA para quem tem inbox.responder. Atualiza a lista e a conversa aberta a cada 10 s, sem tirar a pessoa do ponto
// onde ela rolou. A resposta enviada aparece como "enviando…" até o receptor gravá-la no espelho.

const ATUALIZA_MS = 10000;
type Chave = { numero_id: string; wa_id: string };
type Aberta = Omit<ConversaAberta, 'fuso'>;
type Pendente = { chave: string; wamid: string; texto: string; em: string };
const FORA_DA_JANELA = 'Fora da janela de 24 h: a Meta só permite modelo aprovado. Responda pelo celular ou espere o contato escrever.';
const chaveDe = (k: Chave) => k.numero_id + ':' + k.wa_id;
// WhatsApp Web oficial da empresa, já na conversa do contato. Fora das 24 h a equipe manda por ali (sem modelo);
// a mensagem volta para a Inbox pelo eco da coexistência e a IA fica pausada pela regra do celular.
const linkWhatsApp = (waId: string) => `https://web.whatsapp.com/send?phone=${encodeURIComponent(waId)}`;

// Quem mandou cada mensagem. O nome do agente de IA vem da empresa (crm_config "agente", 27/10), nunca do código.
const AUTOR: Record<Exclude<Mensagem['origem'], 'api'>, string> = { contato: '', celular: 'Equipe (celular)', historico: 'Histórico', painel: 'Painel' };
const rotuloDe = (origem: Mensagem['origem'], agente: string) => (origem === 'api' ? agente : AUTOR[origem] ?? '');
// A IA pode mandar o próprio nome em cima do texto ("*Sara*" ou "*Amanda:*" + quebra de linha, como o contato vê).
// A bolha já tem o nome em cima: na tela o prefixo sai, e o texto gravado continua igual (27/10; sem os dois pontos
// desde 28/10, e os modelos antigos da Meta ainda com eles). Nome solto, sem asteriscos nem dois pontos, fica.
const escaparRegex = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const semPrefixo = (texto: string, agente: string) => {
  if (!agente) return texto;
  const a = escaparRegex(agente);
  return texto.replace(new RegExp(`^\\s*(\\*${a}:?\\*|${a}:)[ \\t]*(\\r?\\n|$)`, 'i'), '').trim();
};
// Linhas em branco no começo e no fim do texto não aparecem na bolha (03/11: a Amanda manda "*Amanda*" + linha vazia,
// e sobrava um espaço em cima). Vale para toda mensagem, de qualquer empresa.
const aparado = (t: string) => t.replace(/^\s+|\s+$/g, '');
// Na lista o resumo vem numa linha só ("*Sara* Olá…"): sai o nome com os asteriscos.
const semPrefixoResumo = (texto: string, agente: string) =>
  agente ? texto.replace(new RegExp(`^\\s*\\*${escaparRegex(agente)}:?\\*\\s*`, 'i'), '') : texto;
const MIDIA: Record<string, string> = {
  image: 'Foto', audio: 'Áudio', video: 'Vídeo', document: 'Documento', sticker: 'Figurinha', location: 'Localização', contacts: 'Contato',
};
const STATUS: Record<string, { marca: string; nome: string }> = {
  pendente: { marca: '…', nome: 'Pendente' }, enviada: { marca: '✓', nome: 'Enviada' }, entregue: { marca: '✓✓', nome: 'Entregue' },
  lida: { marca: '✓✓', nome: 'Lida' }, reproduzida: { marca: '✓✓', nome: 'Reproduzida' }, falhou: { marca: '!', nome: 'Não enviada' },
};

// Conversa fixa com a equipe e o contato esperando resposta há mais de 30 min: a lista destaca em vermelho.
const ESPERA_FIXA_MS = 30 * 60_000;
const esperandoEquipe = (k: Conversa) => k.ultima_direcao === 'entrada' && Boolean(k.ultima_em) && Date.now() - new Date(k.ultima_em as string).getTime() > ESPERA_FIXA_MS;

const mesma = (a: Chave | null, b: Chave | null) => Boolean(a && b && a.numero_id === b.numero_id && a.wa_id === b.wa_id);
const nomeDe = (k: Conversa) => k.nome || telefoneBonito(k.wa_id);
const iniciais = (k: Conversa) => (k.nome ? k.nome.trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase() : '#');

// Junta a página nova com o que já está na tela (páginas antigas carregadas ficam), na ordem da conversa.
function mesclar(atuais: Mensagem[], novas: Mensagem[]): Mensagem[] {
  const m = new Map(atuais.map((x) => [x.id, x]));
  for (const x of novas) m.set(x.id, x);
  return [...m.values()].sort((a, b) => a.em.localeCompare(b.em) || Number(a.id) - Number(b.id));
}

function criarDatas(fuso: string) {
  const chave = new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' });
  const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit' });
  const curto = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit' });
  const longo = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const hoje = () => chave.format(new Date());
  const ontem = () => chave.format(new Date(Date.now() - 86400000));
  return {
    dia: (iso: string) => chave.format(new Date(iso)),
    hora: (iso: string) => hora.format(new Date(iso)),
    // Lista: "14:02" hoje, "Ontem", "29/09" antes disso
    lista(iso: string | null) {
      if (!iso) return '';
      const k = chave.format(new Date(iso));
      return k === hoje() ? hora.format(new Date(iso)) : k === ontem() ? 'Ontem' : curto.format(new Date(iso));
    },
    // Prazo: "14:02" hoje, "06/10 14:02" em outro dia
    prazo(iso: string) {
      const d = new Date(iso);
      return chave.format(d) === hoje() ? hora.format(d) : `${curto.format(d)} ${hora.format(d)}`;
    },
    // Separador da conversa: "Hoje", "Ontem", "segunda-feira, 29 de setembro de 2026"
    separador(iso: string) {
      const k = chave.format(new Date(iso));
      return k === hoje() ? 'Hoje' : k === ontem() ? 'Ontem' : longo.format(new Date(iso));
    },
  };
}

// podeFinalizar (crm.editar): botão Finalizar no cabeçalho, para os atendimentos em aberto do número (14/10).
// podeVerCrm (crm.ver): botão Cartões, que abre na lateral os cartões em aberto do número, cada um levando ao CRM (22/10).
// seletor (23/11): seletor de canal (WhatsApp ▾ Instagram), só para quem vê as redes sociais; fica ao lado do título.
export type PropsInbox = { inicial: ListaConversas; mascarado: boolean; podeResponder: boolean; podeFinalizar?: boolean; podeVerCrm?: boolean; podeProtocolo?: boolean; nome: string; empresaId?: string; seletor?: ReactNode };

const ETAPA_CARTAO: Record<string, string> = { aguardando: 'Aguardando equipe', em_atendimento: 'Em atendimento', pendente: 'Pendente interno' };

export function Inbox({ inicial, mascarado, podeResponder, podeFinalizar = false, podeVerCrm = podeFinalizar, podeProtocolo = false, nome, empresaId = '', seletor }: PropsInbox) {
  const [lista, setLista] = useState(inicial);
  const agente = lista.agente || 'IA'; // lista guardada antes de 27/10 não traz o nome
  // Assumir só aparece onde a IA da empresa respeita (crm_config "agente".assumir, 27/10). Devolver continua.
  const podeAssumir = lista.assumir === true;
  const inicialRef = useRef(inicial);
  // Memória da aba (lib/painel/memoria-cliente.ts): a lista sem busca e as conversas já abertas aparecem na hora.
  const memLista = `${empresaId}:conversas`;
  const memConversa = useCallback((k: Chave) => `${empresaId}:conversa:${chaveDe(k)}`, [empresaId]);
  const [busca, setBusca] = useState('');
  const [soFollowup, setSoFollowup] = useState(false);
  const filtroRef = useRef<string | null>(null);
  filtroRef.current = soFollowup ? 'followup' : null;
  const [aberta, setAberta] = useState<Chave | null>(null);
  const [dados, setDados] = useState<Aberta | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [carregandoAntigas, setCarregandoAntigas] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [falhouAtualizar, setFalhouAtualizar] = useState(false);
  const [pendentes, setPendentes] = useState<Pendente[]>([]);
  const [mudandoDono, setMudandoDono] = useState(false);
  const [avisando, setAvisando] = useState<AlvoAviso | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [escolhendoPrazo, setEscolhendoPrazo] = useState(false);
  // Só mostrar as não lidas (14/10). A conversa aberta continua na lista mesmo depois de lida.
  const [soNaoLidas, setSoNaoLidas] = useState(false);
  // Atendimentos em aberto no CRM para o número da conversa aberta (botão Finalizar, 14/10).
  const [abertos, setAbertos] = useState<{ wa: string; lista: AbertoDaConversa[] } | null>(null);
  const [escolhendoFinalizar, setEscolhendoFinalizar] = useState(false);
  const [finalizando, setFinalizando] = useState(false);
  // Protocolo do contato direto da conversa (15/10): painel abaixo do cabeçalho.
  const [protocoloAberto, setProtocoloAberto] = useState(false);
  // Cartões em aberto do número, na lateral da conversa (22/10).
  const [cartoesAberto, setCartoesAberto] = useState(false);
  // "Novo cartão" pela conversa (03/11): o formulário do CRM com o contato preenchido. As colunas vêm do quadro.
  const [novoCartao, setNovoCartao] = useState<TQuadro | null>(null);
  const [abrindoCartao, setAbrindoCartao] = useState(false);
  const datas = useMemo(() => criarDatas(lista.fuso), [lista.fuso]);
  // "Ver na conversa" de um comprovante (/inbox?msg=<wamid>, 26/10): a conversa abre e vai buscando as páginas antigas
  // até achar a mensagem, que fica destacada no meio da tela.
  const alvo = useRef<{ wamid: string; paginas: number } | null>(null);
  const [destaque, setDestaque] = useState<string | null>(null);

  const abertaRef = useRef<Chave | null>(null);
  abertaRef.current = aberta;
  const buscaRef = useRef('');
  buscaRef.current = busca;
  const rolagem = useRef<HTMLDivElement>(null);
  // O que fazer com a rolagem depois de desenhar as mensagens novas.
  const ajuste = useRef<{ tipo: 'fim' } | { tipo: 'manter'; altura: number; topo: number } | null>(null);

  const tratar = useCallback(<T,>(r: Resposta<T>): T | null => {
    if (!r.ok) {
      if (r.sair) { window.location.href = `/entrar?motivo=sessao&volta=${encodeURIComponent(window.location.pathname)}`; return null; }
      setAviso(r.erro);
      return null;
    }
    return r.dados;
  }, []);

  // A linha da lista volta do servidor com as não lidas já zeradas (ou não, para o master).
  const atualizarLinha = useCallback((k: Conversa) => {
    setLista((l) => ({ ...l, conversas: l.conversas.map((x) => (mesma(x, k) ? k : x)) }));
  }, []);

  const abrir = useCallback(async (k: Chave) => {
    const guardada = lembrado<Aberta>(memConversa(k));
    setAberta(k); setDados(guardada ?? null); setCarregando(!guardada); setAviso(null);
    if (guardada) ajuste.current = { tipo: 'fim' };
    // A equipe abriu: as não lidas somem na hora (o servidor confirma em seguida). O master só olha.
    if (!mascarado) setLista((l) => ({ ...l, conversas: l.conversas.map((x) => (mesma(x, k) && x.nao_lidas ? { ...x, nao_lidas: 0 } : x)) }));
    const d = tratar(await abrirConversa(k.numero_id, k.wa_id));
    if (!mesma(abertaRef.current, k)) return;
    setCarregando(false);
    if (!d) return;
    if (guardada) aplicarAtualizacaoRef.current({ conversa: d.conversa, mensagens: d.mensagens, temMais: d.temMais, selo: d.selo });
    else {
      ajuste.current = { tipo: 'fim' };
      setDados({ conversa: d.conversa, mensagens: d.mensagens, temMais: d.temMais, selo: d.selo });
    }
    atualizarLinha(d.conversa);
  }, [tratar, atualizarLinha, memConversa, mascarado]);

  // Leitura antecipada: o mouse parou numa conversa da lista por um instante. Quando a pessoa clica, as mensagens
  // já estão na memória e aparecem na hora. Não marca como lida (quem marca é o clique).
  const antecipando = useRef(new Set<string>());
  const timerPrevia = useRef<number | null>(null);
  const previa = useCallback((k: Chave) => {
    if (timerPrevia.current) window.clearTimeout(timerPrevia.current);
    // O master não antecipa: cada leitura dele vai para a auditoria de acesso, e passar o mouse não é abrir.
    if (mascarado) return;
    const chave = memConversa(k);
    if (lembrado(chave) || antecipando.current.has(chave) || mesma(abertaRef.current, k)) return;
    timerPrevia.current = window.setTimeout(async () => {
      antecipando.current.add(chave);
      const r = await abrirConversa(k.numero_id, k.wa_id, null, true);
      antecipando.current.delete(chave);
      if (r.ok && !lembrado(chave)) lembrar(chave, { conversa: r.dados.conversa, mensagens: r.dados.mensagens, temMais: r.dados.temMais, selo: r.dados.selo });
    }, 150);
  }, [memConversa, mascarado]);
  const cancelarPrevia = useCallback(() => { if (timerPrevia.current) window.clearTimeout(timerPrevia.current); timerPrevia.current = null; }, []);

  const carregarAntigasRef = useRef<() => Promise<void>>(async () => undefined);
  const carregarAntigas = useCallback(async () => {
    const k = abertaRef.current;
    if (!k || !dados?.mensagens.length) return;
    setCarregandoAntigas(true);
    const d = tratar(await abrirConversa(k.numero_id, k.wa_id, dados.mensagens[0].id));
    setCarregandoAntigas(false);
    if (!d || !mesma(abertaRef.current, k)) return;
    const el = rolagem.current;
    ajuste.current = el ? { tipo: 'manter', altura: el.scrollHeight, topo: el.scrollTop } : null;
    setDados((x) => (x ? { ...x, mensagens: mesclar(x.mensagens, d.mensagens), temMais: d.temMais } : x));
  }, [dados, tratar]);
  carregarAntigasRef.current = carregarAntigas;

  // Procura a mensagem do link: achou, rola até ela e destaca; não achou, busca a página anterior (até 30, 3.000 mensagens).
  useEffect(() => {
    const a = alvo.current;
    if (!a || !dados || carregando || carregandoAntigas) return;
    const m = dados.mensagens.find((x) => x.wamid === a.wamid);
    if (m) {
      alvo.current = null;
      setDestaque(m.id);
      window.requestAnimationFrame(() => rolagem.current?.querySelector(`[data-id="${m.id}"]`)?.scrollIntoView({ block: 'center' }));
      return;
    }
    if (dados.temMais && a.paginas < 30) { a.paginas += 1; void carregarAntigasRef.current(); return; }
    alvo.current = null;
    setAviso('Não achei a mensagem do comprovante nesta conversa.');
  }, [dados, carregando, carregandoAntigas]);
  useEffect(() => {
    if (!destaque) return;
    const t = window.setTimeout(() => setDestaque(null), 8000);
    return () => window.clearTimeout(t);
  }, [destaque]);

  useLayoutEffect(() => {
    const el = rolagem.current; const a = ajuste.current;
    if (!el || !a) return;
    ajuste.current = null;
    if (a.tipo === 'fim') el.scrollTop = el.scrollHeight;
    else el.scrollTop = a.topo + (el.scrollHeight - a.altura);
  }, [dados, pendentes]);

  // Junta a página mais recente da conversa com a tela; só desce para o fim se a pessoa já estava perto dele.
  const aplicarAtualizacao = useCallback((d: Aberta) => {
    const el = rolagem.current;
    const pertoDoFim = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setDados((x) => {
      if (!x) return x;
      const mensagens = mesclar(x.mensagens, d.mensagens);
      if (pertoDoFim && mensagens.length !== x.mensagens.length) ajuste.current = { tipo: 'fim' };
      return { ...x, conversa: d.conversa, mensagens, selo: d.selo };
    });
  }, []);

  const aplicarAtualizacaoRef = useRef(aplicarAtualizacao);
  aplicarAtualizacaoRef.current = aplicarAtualizacao;

  // Guarda na memória da aba a conversa aberta e a lista sem busca (voltar à Inbox ou reabrir mostra na hora).
  useEffect(() => { if (aberta && dados) lembrar(memConversa(aberta), dados); }, [aberta, dados, memConversa]);
  useEffect(() => { if (!busca.trim() && !soFollowup) lembrar(memLista, lista); }, [lista, busca, soFollowup, memLista]);

  // A bolha "enviando…" sai quando a conversa já traz a mensagem com o mesmo wamid.
  useEffect(() => {
    if (!dados || !pendentes.length) return;
    const vistos = new Set(dados.mensagens.map((m) => m.wamid));
    if (pendentes.some((p) => vistos.has(p.wamid))) setPendentes((ps) => ps.filter((p) => !vistos.has(p.wamid)));
  }, [dados, pendentes]);

  const enviar = useCallback(async (texto: string): Promise<string | null> => {
    const k = abertaRef.current;
    if (!k) return 'Abra uma conversa antes de responder.';
    const r = await enviarMensagem(k.numero_id, k.wa_id, texto);
    if (!r.ok) {
      if (r.sair) { window.location.href = `/entrar?motivo=sessao&volta=${encodeURIComponent(window.location.pathname)}`; return null; }
      return r.erro;
    }
    ajuste.current = { tipo: 'fim' };
    setPendentes((ps) => [...ps, { chave: chaveDe(k), wamid: r.dados.wamid, texto: texto.trim(), em: new Date().toISOString() }]);
    // Traz a conversa na hora (o receptor costuma gravar antes desta resposta voltar).
    const conv = await abrirConversa(k.numero_id, k.wa_id);
    if (conv.ok && mesma(abertaRef.current, k)) { aplicarAtualizacao(conv.dados); atualizarLinha(conv.dados.conversa); }
    return null;
  }, [aplicarAtualizacao, atualizarLinha]);

  // Foto, vídeo, áudio ou documento (27/10). Áudio não tem legenda no WhatsApp: o texto vai numa mensagem à parte.
  const enviarArquivo = useCallback(async (arquivo: File, legenda: string, voz: boolean): Promise<string | null> => {
    const k = abertaRef.current;
    if (!k) return 'Abra uma conversa antes de responder.';
    const f = new FormData();
    f.set('numero_id', k.numero_id); f.set('wa_id', k.wa_id); f.set('arquivo', await fotoEmPe(arquivo)); f.set('voz', voz ? '1' : '0');
    const audio = voz || arquivo.type.startsWith('audio/');
    if (!audio) f.set('legenda', legenda);
    const r = await enviarMidia(f);
    if (!r.ok) {
      if (r.sair) { window.location.href = `/entrar?motivo=sessao&volta=${encodeURIComponent(window.location.pathname)}`; return null; }
      return r.erro;
    }
    ajuste.current = { tipo: 'fim' };
    const rotulo = voz ? '🎤 Áudio gravado' : `📎 ${arquivo.name || MIDIA[r.dados.tipo] || 'Arquivo'}`;
    setPendentes((ps) => [...ps, { chave: chaveDe(k), wamid: r.dados.wamid, texto: !audio && legenda.trim() ? `${rotulo} · ${legenda.trim()}` : rotulo, em: new Date().toISOString() }]);
    if (audio && legenda.trim()) return enviar(legenda);
    const conv = await abrirConversa(k.numero_id, k.wa_id);
    if (conv.ok && mesma(abertaRef.current, k)) { aplicarAtualizacao(conv.dados); atualizarLinha(conv.dados.conversa); }
    return null;
  }, [aplicarAtualizacao, atualizarLinha, enviar]);

  // Assumir (a IA fica quieta nesta conversa) ou devolver para a IA.
  const trocarDono = useCallback(async (dono: 'ia' | 'humano', prazo: '24h' | 'sempre' = '24h') => {
    const k = abertaRef.current;
    if (!k) return;
    setMudandoDono(true); setAviso(null); setEscolhendoPrazo(false);
    const d = tratar(await (dono === 'humano' ? assumirConversa(k.numero_id, k.wa_id, prazo) : devolverConversa(k.numero_id, k.wa_id)));
    setMudandoDono(false);
    if (!d || !mesma(abertaRef.current, k)) return;
    setDados((x) => (x ? { ...x, conversa: d } : x));
    atualizarLinha(d);
  }, [tratar, atualizarLinha]);

  // Atendimentos em aberto do número (para quem finaliza ou vê o CRM). Erro aqui não atrapalha a conversa: o botão só some.
  const buscarAbertos = useCallback(async (k: Chave) => {
    if (!podeFinalizar && !podeVerCrm) return;
    const r = await carregarAbertosDaConversa(k.wa_id);
    if (r.ok && mesma(abertaRef.current, k)) setAbertos({ wa: k.wa_id, lista: r.dados });
  }, [podeFinalizar, podeVerCrm]);
  useEffect(() => {
    setAbertos(null); setEscolhendoFinalizar(false); setProtocoloAberto(false); setCartoesAberto(false);
    if (aberta) void buscarAbertos(aberta);
  }, [aberta, buscarAbertos]);

  const finalizar = useCallback(async (ids: string[]) => {
    const k = abertaRef.current;
    if (!k || !ids.length) return;
    setFinalizando(true); setAviso(null);
    const r = await finalizarPelaConversa(k.wa_id, ids);
    setFinalizando(false);
    if (!r.ok) { tratar(r); void buscarAbertos(k); return; }
    if (!mesma(abertaRef.current, k)) return;
    setAbertos({ wa: k.wa_id, lista: r.dados }); setEscolhendoFinalizar(false);
    setOk(ids.length === 1 ? 'Atendimento finalizado no CRM.' : `${ids.length} atendimentos finalizados no CRM.`);
  }, [tratar, buscarAbertos]);

  // Marcar como não lida (14/10): volta a contar nas não lidas e a conversa fecha (aberta, ela seria lida de novo).
  const naoLida = useCallback(async () => {
    const k = abertaRef.current;
    if (!k) return;
    const d = tratar(await marcarNaoLida(k.numero_id, k.wa_id));
    if (!d) return;
    atualizarLinha(d);
    if (mesma(abertaRef.current, k)) { setAberta(null); setDados(null); }
    setOk('Conversa marcada como não lida.');
  }, [tratar, atualizarLinha]);

  // Link direto para uma conversa (/inbox?numero=...&wa=...): o Interno Planee abre o aviso na conversa certa.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const numero = q.get('numero'); const wa = q.get('wa');
    const msg = q.get('msg');
    if (msg) {
      void localizarMensagem(msg).then((r) => {
        const d = tratar(r);
        if (!d) return;
        alvo.current = { wamid: msg, paginas: 0 };
        abrir({ numero_id: d.numero_id, wa_id: d.wa_id });
      });
      return;
    }
    if (numero && wa && /^\d{5,30}$/.test(numero) && /^\d{8,20}$/.test(wa)) abrir({ numero_id: numero, wa_id: wa });
    // Do cartão do CRM (/inbox?tel=55...; 14/10): busca pelos 8 últimos dígitos e abre a conversa se houver uma só.
    const tel = (q.get('tel') ?? '').replace(/\D/g, '');
    if (!numero && tel.length >= 10) {
      const fim = tel.slice(-8);
      setBusca(fim); buscaRef.current = fim;
      void carregarConversas(fim, filtroRef.current).then((r) => {
        if (!r.ok) return;
        setLista(r.dados);
        const certas = r.dados.conversas.filter((k) => k.wa_id.slice(2, 4) === tel.slice(2, 4) && k.wa_id.slice(-8) === fim);
        if (certas.length === 1) abrir(certas[0]);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abrir]);

  useEffect(() => {
    if (!ok) return;
    const t = window.setTimeout(() => setOk(null), 3500);
    return () => window.clearTimeout(t);
  }, [ok]);

  // Busca no servidor (nome ou dígitos do número), com uma pausa curta enquanto a pessoa digita.
  const primeira = useRef(true);
  useEffect(() => {
    if (primeira.current) { primeira.current = false; return; }
    const t = window.setTimeout(async () => {
      const r = await carregarConversas(busca, filtroRef.current);
      if (r.ok && buscaRef.current === busca) setLista(r.dados);
      else if (!r.ok) tratar(r);
    }, 300);
    return () => window.clearTimeout(t);
  }, [busca, soFollowup, tratar]);

  const buscarAbertosRef = useRef(buscarAbertos);
  buscarAbertosRef.current = buscarAbertos;
  // Atualização automática da lista e da conversa aberta, só com a aba do navegador visível.
  useEffect(() => {
    let parado = false;
    const tick = async () => {
      if (parado || document.hidden) return;
      const k = abertaRef.current;
      const [l, conv] = await Promise.all([
        carregarConversas(buscaRef.current, filtroRef.current),
        k ? abrirConversa(k.numero_id, k.wa_id) : Promise.resolve(null),
      ]);
      if (parado) return;
      if (l.ok) { setLista(l.dados); setFalhouAtualizar(false); }
      else if (l.sair) { window.location.href = '/entrar?motivo=sessao'; return; }
      else setFalhouAtualizar(true);
      if (conv && conv.ok && mesma(abertaRef.current, k)) aplicarAtualizacao(conv.dados);
      if (k) void buscarAbertosRef.current(k);
    };
    const id = window.setInterval(tick, ATUALIZA_MS);
    const vis = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', vis);
    // Lista vinda da memória da aba (voltou à Inbox): mostra na hora e já busca a atual.
    if (Date.now() - new Date(inicialRef.current.lidoEm).getTime() > 3000) tick();
    return () => { parado = true; window.clearInterval(id); document.removeEventListener('visibilitychange', vis); };
  }, [aplicarAtualizacao]);

  const total = lista.conversas.length;
  // Número principal = o que tem mais conversas na lista (15/10): só as conversas de outros números ganham a etiqueta.
  const principal = useMemo(() => {
    if (!lista.linhas) return null;
    const n = new Map<string, number>();
    for (const k of lista.conversas) n.set(k.numero_id, (n.get(k.numero_id) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }, [lista]);
  const visiveis = soNaoLidas ? lista.conversas.filter((k) => k.nao_lidas > 0 || mesma(k, aberta)) : lista.conversas;
  const abertosAgora = abertos && aberta && abertos.wa === aberta.wa_id ? abertos.lista : [];
  const naoLidas = lista.conversas.reduce((s, k) => s + (k.nao_lidas > 0 ? 1 : 0), 0);
  const atual = dados?.conversa ?? (aberta ? lista.conversas.find((k) => mesma(k, aberta)) ?? null : null);
  const meusPendentes = aberta && dados ? pendentes.filter((p) => p.chave === chaveDe(aberta)) : [];

  return (
    <div className={c.tela} data-aberta={aberta ? 'true' : 'false'}>
      <section className={c.lista} aria-label="Conversas">
        <div className={c.listaTopo}>
          <div className={c.listaTitulo}>
            <span className={c.tituloCanal}><h1 className={c.titulo}>Inbox</h1>{seletor}</span>
            <span className={c.contagem}>
              {total === 1 ? '1 conversa' : `${total} conversas`}{naoLidas ? ` · ${naoLidas} ${naoLidas === 1 ? 'não lida' : 'não lidas'}` : ''}
            </span>
          </div>
          <label className={c.busca}>
            <span className={c.visivelLeitor}>Buscar conversa</span>
            <Icone nome="busca" tamanho={16} />
            <input id="busca-inbox" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou número" />
          </label>
          <div className={c.filtros}>
            <button type="button" className={c.filtro} aria-pressed={soFollowup} onClick={() => setSoFollowup((x) => !x)}
              title={`Contatos que receberam follow-up da ${agente} e ainda não responderam`}>Em follow-up</button>
            <button type="button" className={c.filtro} aria-pressed={soNaoLidas} data-filtro-nao-lidas onClick={() => setSoNaoLidas((x) => !x)}
              title="Só as conversas não lidas (inclusive as marcadas como não lidas)">Não lidas{naoLidas ? ` · ${naoLidas}` : ''}</button>
          </div>
          {falhouAtualizar && <p className={c.subErro}>Sem conexão com o banco agora. Tentando de novo.</p>}
          {mascarado && <p className={c.notaMaster}>Visão da Planee: CPF mascarado e acesso registrado. Abrir uma conversa não a marca como lida para a equipe.</p>}
        </div>
        <ul className={c.itens}>
          {visiveis.map((k) => (
            <li key={k.numero_id + ':' + k.wa_id}>
              <button type="button" className={c.item} aria-current={mesma(k, aberta) ? 'true' : undefined} data-wa={k.wa_id} onClick={() => abrir(k)}
                onMouseEnter={() => previa(k)} onMouseLeave={cancelarPrevia} onFocus={() => previa(k)}>
                <span className={c.avatar} aria-hidden="true">{iniciais(k)}</span>
                <span className={c.itemTexto}>
                  <span className={c.itemLinha}>
                    <span className={k.nao_lidas ? c.itemNomeForte : c.itemNome}>{nomeDe(k)}</span>
                    <span className={c.itemHora}>{datas.lista(k.ultima_em)}</span>
                  </span>
                  <span className={c.itemLinha}>
                    <span className={c.previa}>{k.ultima_direcao === 'saida' ? 'Você: ' : ''}{k.ultima_direcao === 'saida' ? semPrefixoResumo(k.ultima_resumo ?? '', agente) : (k.ultima_resumo ?? '')}</span>
                    {lista.linhas && k.numero_id !== principal && <span className={c.tagLinha} data-linha={k.numero_id} title="Número da empresa que recebeu a conversa">{lista.linhas[k.numero_id] ?? k.numero_id}</span>}
                    {k.dono === 'humano' && (
                      <span className={c.tagEquipe} data-sempre={k.dono_sempre ? 'true' : undefined}
                        data-esperando={k.dono_sempre && esperandoEquipe(k) ? 'true' : undefined}
                        title={`${k.dono_sempre ? 'Fixa com' : 'Com'} a equipe${k.dono_por ? ': ' + k.dono_por : ''}${k.dono_ate ? ' até ' + datas.prazo(k.dono_ate) : ''}${k.dono_sempre && esperandoEquipe(k) ? ' · contato sem resposta há mais de 30 min' : ''}`}>
                        {k.dono_sempre ? 'Fixa' : 'Equipe'}
                      </span>
                    )}
                    {k.nao_lidas > 0 && <span className={c.naoLidas} aria-label={`${k.nao_lidas} não lidas`}>{k.nao_lidas}</span>}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {total > 0 && !visiveis.length && <div className={c.vazio}>Nenhuma conversa não lida.</div>}
        {!total && (
          <div className={c.vazio}>
            {soFollowup ? 'Ninguém em follow-up sem resposta agora.' : busca.trim() ? 'Nenhuma conversa encontrada.' : 'Nenhuma conversa ainda. Quando o WhatsApp da empresa receber mensagens, elas aparecem aqui.'}
          </div>
        )}
      </section>

      <section className={c.conversa} aria-label={atual ? `Conversa com ${nomeDe(atual)}` : 'Conversa'}>
        {!aberta ? (
          <div className={c.semConversa}>
            <Icone nome="inbox" tamanho={36} />
            <span>Escolha uma conversa na lista</span>
          </div>
        ) : (
          <>
            <header className={c.cabeca}>
              <button type="button" className={c.voltar} onClick={() => { setAberta(null); setDados(null); }} aria-label="Voltar para a lista">
                <span aria-hidden="true">←</span><span className={c.voltarTexto}> Voltar</span>
              </button>
              {atual && (
                <>
                  <span className={c.avatarGrande} aria-hidden="true">{iniciais(atual)}</span>
                  <div className={c.cabecaTexto}>
                    {podeResponder ? (
                      <NomeEditavel key={chaveDe(atual)} conversa={atual} onSalvar={async (nome) => {
                        const k = abertaRef.current;
                        if (!k) return 'Abra uma conversa antes.';
                        const r = await renomearContato(k.numero_id, k.wa_id, nome);
                        if (!r.ok) return r.sair ? null : r.erro;
                        if (mesma(abertaRef.current, k)) { setDados((x) => (x ? { ...x, conversa: r.dados } : x)); atualizarLinha(r.dados); }
                        return null;
                      }} />
                    ) : <h2 className={c.cabecaNome}>{nomeDe(atual)}</h2>}
                    <span className={c.cabecaLinha}>
                      <span className={c.mono}>{telefoneBonito(atual.wa_id)}</span>
                      {lista.linhas && atual.numero_id !== principal && <span className={c.tagLinha} title="Número da empresa desta conversa">{lista.linhas[atual.numero_id] ?? atual.numero_id}</span>}
                      {/* Só o caso que muda o que dá para fazer (15/10): janela fechada = não dá para responder pelo painel. */}
                      {!atual.janela_aberta && <span className={c.pilula} data-aberta="false">Janela de 24 h fechada</span>}
                      <span className={c.dono} data-dono={atual.dono === 'humano' ? 'equipe' : atual.pausa_ate ? 'pausa' : 'sara'}>
                        {atual.dono === 'humano'
                          ? atual.dono_sempre
                            ? `Fixa com a equipe${atual.dono_por ? ' · ' + atual.dono_por : ''}`
                            : `Equipe atendendo${atual.dono_por ? ' · ' + atual.dono_por : ''}${atual.dono_ate ? ` · até ${datas.prazo(atual.dono_ate)}` : ''}`
                          : atual.pausa_ate ? `${agente} pausada até ${datas.hora(atual.pausa_ate)} (a equipe respondeu)` : `${agente} atendendo`}
                      </span>
                      {atual.lida_por && atual.lida_em && (
                        <span className={c.lidaPor} data-lida-por title="Quem da equipe abriu a conversa por último">
                          Lida por {atual.lida_por} · {datas.prazo(atual.lida_em)}
                        </span>
                      )}
                      {dados?.selo && (
                        <span className={c.seloAuto} data-selo={dados.selo.tipo} title={`Mensagens automáticas da ${agente} · desde ${datas.hora(dados.selo.desde)}`}>
                          {dados.selo.texto}
                        </span>
                      )}
                    </span>
                  </div>
                  <div className={c.acoesCabeca}>
                  {podeFinalizar && abertosAgora.length > 0 && (
                    <button type="button" className={c.botaoDonoForte} disabled={finalizando} data-finalizar-conversa
                      aria-expanded={abertosAgora.length > 1 ? escolhendoFinalizar : undefined}
                      onClick={() => (abertosAgora.length === 1 ? finalizar([abertosAgora[0].id]) : setEscolhendoFinalizar((x) => !x))}
                      title={abertosAgora.length === 1
                        ? `Finaliza no CRM: ${abertosAgora[0].assunto ?? 'Sem assunto'} · ${abertosAgora[0].resumo.slice(0, 120)}`
                        : 'Escolha qual atendimento finalizar no CRM'}>
                      {finalizando ? 'Finalizando…' : abertosAgora.length === 1 ? 'Finalizar' : `Finalizar (${abertosAgora.length})`}
                    </button>
                  )}
                  {podeVerCrm && (
                    <button type="button" className={c.botaoDono} data-cartoes-conversa aria-expanded={cartoesAberto}
                      onClick={() => { setCartoesAberto((x) => !x); setProtocoloAberto(false); setEscolhendoFinalizar(false); if (!cartoesAberto && aberta) void buscarAbertos(aberta); }}
                      title="Cartões em aberto no CRM deste contato">
                      {abertosAgora.length ? `Cartões (${abertosAgora.length})` : 'Cartões'}
                    </button>
                  )}
                  {podeFinalizar && (
                    <button type="button" className={c.botaoDono} data-novo-cartao disabled={abrindoCartao}
                      onClick={async () => {
                        setAbrindoCartao(true);
                        const r = await carregarQuadro().catch(() => ({ ok: false as const, erro: 'Sem conexão com o painel agora. Tente de novo.' }));
                        setAbrindoCartao(false);
                        if (r.ok) setNovoCartao(r.dados); else tratar(r);
                      }}
                      title="Abre um cartão no CRM para este contato">
                      {abrindoCartao ? 'Abrindo…' : 'Novo cartão'}
                    </button>
                  )}
                  {/* Menu "Mais" (15/10): Protocolo, Não lida e Abrir no WhatsApp saem do cabeçalho para despoluir. */}
                  <MenuMais>
                    {podeFinalizar && podeProtocolo && (
                      <button type="button" data-protocolo-conversa onClick={() => { setProtocoloAberto((x) => !x); setCartoesAberto(false); }}
                        title="Acompanhamento de protocolo deste contato">{protocoloAberto ? 'Fechar protocolo' : 'Protocolo'}</button>
                    )}
                    <button type="button" data-nao-lida onClick={naoLida}
                      title="Volta a contar como não lida, para lembrar de responder depois">Marcar como não lida</button>
                    {podeResponder && (
                      <a href={linkWhatsApp(atual.wa_id)} target="whatsapp-clinica" rel="noopener noreferrer"
                        title="Abre o WhatsApp Web da empresa nesta conversa. O que você mandar por lá aparece aqui.">
                        Abrir no WhatsApp
                      </a>
                    )}
                  </MenuMais>
                  {podeResponder && (atual.dono === 'humano' || (podeAssumir && !escolhendoPrazo)) && (
                    <button type="button" className={c.botaoDono} disabled={mudandoDono}
                      onClick={() => (atual.dono === 'humano' ? trocarDono('ia') : setEscolhendoPrazo(true))}
                      title={atual.dono === 'humano' ? `${agente} volta a responder esta conversa` : `${agente} fica quieta nesta conversa: por 24 h ou sempre`}>
                      {mudandoDono ? 'Aguarde…' : atual.dono === 'humano' ? `Devolver pra ${agente}` : 'Assumir'}
                    </button>
                  )}
                  {podeResponder && podeAssumir && atual.dono !== 'humano' && escolhendoPrazo && (
                    <span className={c.prazoDono} role="group" aria-label="Assumir por quanto tempo">
                      <button type="button" className={c.botaoDonoForte} disabled={mudandoDono} onClick={() => trocarDono('humano', '24h')}
                        title={`${agente} volta sozinha 24 h depois da última resposta da equipe`}>Por 24 h</button>
                      <button type="button" className={c.botaoDono} disabled={mudandoDono} onClick={() => trocarDono('humano', 'sempre')}
                        title={`A conversa fica com você até alguém clicar em Devolver pra ${agente}`}>Sempre</button>
                      <button type="button" className={c.botaoDonoTexto} onClick={() => setEscolhendoPrazo(false)}>Cancelar</button>
                    </span>
                  )}
                  </div>
                </>
              )}
            </header>
            {protocoloAberto && atual && podeFinalizar && podeProtocolo && (
              <div className={c.finalizarLista} data-painel-protocolo>
                <div className={cc.tela} style={{ flexGrow: 0 }}>
                  <ProtocoloRapido alvo={{ telefone: atual.wa_id, nome: atual.nome }} fuso={lista.fuso} podeEditar={podeFinalizar}
                    onAviso={(t) => setOk(t)} onErro={(t) => setAviso(t)} />
                </div>
              </div>
            )}
            {escolhendoFinalizar && abertosAgora.length > 1 && (
              <div className={c.finalizarLista} role="group" aria-label="Atendimentos em aberto no CRM" data-lista-finalizar>
                <ul>
                  {abertosAgora.map((a) => (
                    <li key={a.id}>
                      <span><strong>{a.assunto ?? 'Sem assunto'}</strong>{a.nome && atual && a.nome !== atual.nome ? ` · ${a.nome}` : ''} · {a.resumo}</span>
                      <button type="button" className={c.botaoDono} disabled={finalizando} data-finalizar-um={a.id} onClick={() => finalizar([a.id])}>Finalizar</button>
                    </li>
                  ))}
                </ul>
                <div className={c.prazoDono}>
                  <button type="button" className={c.botaoDonoForte} disabled={finalizando} onClick={() => finalizar(abertosAgora.map((a) => a.id))}>Finalizar todos</button>
                  <button type="button" className={c.botaoDonoTexto} onClick={() => setEscolhendoFinalizar(false)}>Cancelar</button>
                </div>
              </div>
            )}
            {cartoesAberto && atual && podeVerCrm && (
              <aside className={c.lateralCartoes} aria-label="Cartões em aberto no CRM" data-painel-cartoes>
                <div className={c.lateralTopo}>
                  <strong>Cartões em aberto</strong>
                  <button type="button" className={c.botaoDonoTexto} onClick={() => setCartoesAberto(false)} aria-label="Fechar cartões">Fechar</button>
                </div>
                {!abertos || abertos.wa !== atual.wa_id ? <p className={c.lateralVazio}>Carregando…</p> : abertosAgora.length === 0 ? (
                  <p className={c.lateralVazio}>Nenhum cartão em aberto para este contato.</p>
                ) : (
                  <ul className={c.lateralLista}>
                    {abertosAgora.map((a) => (
                      <li key={a.id}>
                        <Link href={`/crm?cartao=${a.id}`} className={c.cartaoLateral} data-abrir-cartao={a.id} title="Abrir este cartão no CRM">
                          <span className={c.cartaoLateralTopo}>
                            <strong>{a.assunto ?? 'Sem assunto'}</strong>
                            <span className={c.cartaoLateralEtapa} data-etapa={a.etapa}>{ETAPA_CARTAO[a.etapa] ?? a.etapa}</span>
                          </span>
                          <span className={c.cartaoLateralResumo}>{a.resumo || 'Sem resumo'}</span>
                          <span className={c.cartaoLateralMeta}>
                            Aberto: {datas.prazo(a.aberto_em)}{a.responsavel ? ` · ${a.responsavel}` : ''}{a.nome && a.nome !== atual.nome ? ` · ${a.nome}` : ''}
                          </span>
                          <span className={c.cartaoLateralAbrir}>Abrir no CRM →</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </aside>
            )}
            <div className={c.mensagens} ref={rolagem}>
              {carregando && <p className={c.carregando}>Carregando a conversa…</p>}
              {dados?.temMais && (
                <button type="button" className={c.maisAntigas} onClick={carregarAntigas} disabled={carregandoAntigas}>
                  {carregandoAntigas ? 'Carregando…' : 'Carregar mais antigas'}
                </button>
              )}
              {dados && !dados.mensagens.length && <p className={c.carregando}>Nenhuma mensagem nesta conversa ainda.</p>}
              {dados?.mensagens.map((m, i) => {
                const novoDia = i === 0 || datas.dia(dados.mensagens[i - 1].em) !== datas.dia(m.em);
                return (
                  <div key={m.id} className={c.bloco}>
                    {novoDia && <div className={c.dia} role="separator"><span>{datas.separador(m.em)}</span></div>}
                    <Bolha m={m} agente={agente} hora={datas.hora(m.em)} nomeContato={atual ? nomeDe(atual) : 'Contato'} numeroId={dados.conversa.numero_id} waId={dados.conversa.wa_id}
                      destacada={m.id === destaque}
                      onAvisar={mascarado || !aberta ? undefined : () => setAvisando({
                        numero_id: aberta.numero_id, wa_id: aberta.wa_id, wamid: m.wamid, autor: autorDe(m, atual ? nomeDe(atual) : 'Contato', agente),
                        trecho: m.texto || (MIDIA[m.tipo] ?? null),
                      })} />
                  </div>
                );
              })}
              {meusPendentes.map((p) => (
                <div key={p.wamid} className={c.bloco}>
                  <div className={c.linha} data-direcao="saida" data-pendente="true">
                    <span className={c.autor} data-tipo="equipe">Painel · {nome}</span>
                    <div className={c.bolha} data-tipo="equipe" data-pendente="true"><p className={c.texto}>{p.texto}</p></div>
                    <span className={c.meta}><span className={c.mono}>{datas.hora(p.em)}</span><span className={c.marca}>enviando…</span></span>
                  </div>
                </div>
              ))}
            </div>
            {podeResponder && atual && (
              <Compositor key={chaveDe(aberta)} janelaAberta={atual.janela_aberta} onEnviar={enviar} onEnviarArquivo={enviarArquivo} link={linkWhatsApp(atual.wa_id)} />
            )}
          </>
        )}
        {!podeResponder && <footer className={c.rodape}>Somente leitura: sua conta não tem a permissão para responder pelo painel.</footer>}
      </section>

      {novoCartao && atual && (
        <NovoAtendimento quadro={novoCartao} titulo="Novo cartão" telefone={atual.wa_id.startsWith('55') ? atual.wa_id : '+' + atual.wa_id} nome={atual.nome ?? ''} onFechar={() => setNovoCartao(null)}
          onPronto={() => { setNovoCartao(null); setOk('Cartão aberto no CRM.'); if (aberta) void buscarAbertos(aberta); }} />
      )}
      {avisando && (
        <AvisarPlanee alvo={avisando} agente={agente} onFechar={() => setAvisando(null)}
          onPronto={() => { setAvisando(null); setOk('Aviso enviado para a Planee. A resposta aparece na tela Planee.'); }} />
      )}
      <div className={c.aviso} role="status" aria-live="polite">
        {ok && !aviso && <span className={c.avisoOk}>{ok}</span>}
        {aviso && (
          <span className={c.avisoErro}>
            {aviso}
            <button type="button" aria-label="Fechar aviso" onClick={() => setAviso(null)}><Icone nome="fechar" tamanho={13} /></button>
          </span>
        )}
      </div>
    </div>
  );
}

// Nome do contato com lápis: Enter salva, Esc cancela. Vazio volta ao nome do WhatsApp.
function NomeEditavel({ conversa, onSalvar }: { conversa: Conversa; onSalvar: (nome: string) => Promise<string | null> }) {
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState(conversa.nome ?? '');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const salvar = async () => {
    if (salvando) return;
    setSalvando(true); setErro(null);
    const e = await onSalvar(valor);
    setSalvando(false);
    if (e) setErro(e); else setEditando(false);
  };
  if (!editando) {
    return (
      <span className={c.nomeLinha}>
        <h2 className={c.cabecaNome}>{nomeDe(conversa)}</h2>
        <button type="button" className={c.lapis} aria-label="Editar o nome do contato" title="Editar o nome do contato"
          onClick={() => { setValor(conversa.nome ?? ''); setErro(null); setEditando(true); }}>✎</button>
      </span>
    );
  }
  return (
    <span className={c.nomeLinha}>
      <label htmlFor="nome-contato" className={c.visivelLeitor}>Nome do contato</label>
      <input id="nome-contato" className={c.nomeCampo} value={valor} maxLength={80} autoFocus disabled={salvando}
        placeholder="Nome do contato (vazio volta ao do WhatsApp)"
        onChange={(e) => setValor(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); salvar(); } if (e.key === 'Escape') setEditando(false); }} />
      <button type="button" className={c.nomeSalvar} onClick={salvar} disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</button>
      <button type="button" className={c.nomeCancelar} onClick={() => setEditando(false)} disabled={salvando}>Cancelar</button>
      {erro && <span className={c.nomeErro} role="alert">{erro}</span>}
    </span>
  );
}

// Caixa de resposta: Enter envia, Shift+Enter quebra a linha. Fora da janela de 24 h fica desligada, com o motivo.
// 27/10: 📎 anexa foto, vídeo, áudio ou documento (o texto vira a legenda; colar uma imagem também anexa) e 🎤 grava
// um áudio que chega ao contato como mensagem de voz.
const MAX_ARQUIVO = 25 * 1024 * 1024;
const tamanho = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const minSeg = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
// Formato da gravação: ogg/opus onde o navegador grava (Firefox); webm/opus no Chrome e Edge; mp4 no Safari.
// O receptor converte para ogg/opus antes de mandar.
// Foto do celular (28/10): a câmera grava a foto "deitada" e marca no EXIF para girar; o WhatsApp do contato ignora
// essa marca e a foto chegava de lado. O navegador já mostra a foto em pé: redesenhamos assim, em JPEG 0,9, com no
// máximo 3000 px no lado maior (fica abaixo do limite de 5 MB da Meta). Qualquer problema: manda o arquivo original.
async function fotoEmPe(arquivo: File): Promise<File> {
  if (!/^image\/(jpeg|jpg|heic|heif)$/i.test(arquivo.type) || typeof createImageBitmap === 'undefined') return arquivo;
  try {
    const img = await createImageBitmap(arquivo, { imageOrientation: 'from-image' });
    const escala = Math.min(1, 3000 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * escala); canvas.height = Math.round(img.height * escala);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.9));
    if (!blob) return arquivo;
    return new File([blob], arquivo.name.replace(/\.(jpe?g|heic|heif)$/i, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return arquivo; }
}

function formatoGravacao(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  return ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
}

function Compositor({ janelaAberta, onEnviar, onEnviarArquivo, link }: {
  janelaAberta: boolean; onEnviar: (texto: string) => Promise<string | null>;
  onEnviarArquivo: (arquivo: File, legenda: string, voz: boolean) => Promise<string | null>; link: string;
}) {
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [gravando, setGravando] = useState<{ inicio: number; segundos: number } | null>(null);
  const seletor = useRef<HTMLInputElement>(null);
  const gravador = useRef<{ rec: MediaRecorder; partes: Blob[]; stream: MediaStream; enviar: boolean } | null>(null);

  // Fecha o microfone se a conversa trocar no meio da gravação.
  useEffect(() => () => { const g = gravador.current; if (g) { g.enviar = false; if (g.rec.state !== 'inactive') g.rec.stop(); g.stream.getTracks().forEach((t) => t.stop()); } }, []);
  useEffect(() => {
    if (!gravando) return;
    const t = setInterval(() => setGravando((g) => (g ? { ...g, segundos: Math.floor((Date.now() - g.inicio) / 1000) } : g)), 500);
    return () => clearInterval(t);
  }, [gravando]);

  const escolher = (f: File | null | undefined) => {
    setErro(null);
    if (!f) return;
    if (f.size > MAX_ARQUIVO) { setErro('Arquivo acima de 25 MB: mande pelo celular.'); return; }
    if (!f.size) { setErro('O arquivo está vazio.'); return; }
    setArquivo(f);
  };

  const mandar = async () => {
    if (enviando || !janelaAberta || (!texto.trim() && !arquivo)) return;
    setEnviando(true); setErro(null);
    const e = arquivo ? await onEnviarArquivo(arquivo, texto, false) : await onEnviar(texto);
    setEnviando(false);
    if (e) setErro(e); else { setTexto(''); setArquivo(null); }
  };

  const gravar = async () => {
    setErro(null);
    const tipo = formatoGravacao();
    if (!tipo || !navigator.mediaDevices?.getUserMedia) { setErro('Este navegador não grava áudio. Use o Chrome, o Edge ou o Firefox, ou mande pelo celular.'); return; }
    let stream: MediaStream;
    // 28/10: voz mais limpa (cancelamento de eco, redução de ruído e ganho automático) e gravação em 128 kbps; o receptor
    // converte uma vez só para a voz do WhatsApp. Antes gravava em 32 kbps e convertia para 24 kbps: o som ficava abafado.
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
    catch { setErro('Sem acesso ao microfone. Libere o microfone para o painel no navegador e tente de novo.'); return; }
    const rec = new MediaRecorder(stream, { mimeType: tipo, audioBitsPerSecond: 128000 });
    const g = { rec, partes: [] as Blob[], stream, enviar: false };
    rec.ondataavailable = (ev) => { if (ev.data.size) g.partes.push(ev.data); };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      gravador.current = null; setGravando(null);
      if (!g.enviar) return;
      const base = tipo.split(';')[0];
      const blob = new Blob(g.partes, { type: base });
      if (blob.size < 200) { setErro('A gravação ficou vazia. Tente de novo.'); return; }
      const ext = base.endsWith('ogg') ? 'ogg' : base.endsWith('mp4') ? 'm4a' : 'webm';
      setEnviando(true);
      const e = await onEnviarArquivo(new File([blob], `gravacao.${ext}`, { type: base }), '', true);
      setEnviando(false);
      if (e) setErro(e);
    };
    gravador.current = g;
    rec.start(1000);
    setGravando({ inicio: Date.now(), segundos: 0 });
  };
  const pararGravacao = (enviar: boolean) => {
    const g = gravador.current;
    if (!g) return;
    g.enviar = enviar;
    if (g.rec.state !== 'inactive') g.rec.stop();
  };

  const desligado = !janelaAberta || enviando;
  return (
    <footer className={c.compositor}>
      {!janelaAberta && (
        <div className={c.foraJanelaBloco}>
          <p className={c.foraJanela}>{FORA_DA_JANELA}</p>
          <a className={c.botaoDono} href={link} target="whatsapp-clinica" rel="noopener noreferrer">Abrir no WhatsApp</a>
        </div>
      )}
      {arquivo && (
        <div className={c.anexo} data-anexo>
          <span className={c.anexoNome}>📎 {arquivo.name || 'Arquivo'} · {tamanho(arquivo.size)}</span>
          <span className={c.anexoDica}>{arquivo.type.startsWith('audio/') ? 'O texto vai numa mensagem à parte' : 'O texto vai como legenda'}</span>
          <button type="button" className={c.anexoTirar} onClick={() => setArquivo(null)} disabled={enviando} aria-label="Tirar o arquivo">✕</button>
        </div>
      )}
      {gravando ? (
        <div className={c.gravando} role="status" data-gravando>
          <span className={c.gravandoPonto} aria-hidden="true" />
          <span>Gravando {minSeg(gravando.segundos)}</span>
          <button type="button" className={c.botaoDonoTexto} onClick={() => pararGravacao(false)}>Cancelar</button>
          <button type="button" className={c.enviar} onClick={() => pararGravacao(true)}>Parar e enviar</button>
        </div>
      ) : (
        <div className={c.caixa} data-desligada={janelaAberta ? undefined : 'true'}>
          <input ref={seletor} type="file" hidden data-seletor-arquivo
            onChange={(e) => { escolher(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className={c.botaoAnexo} onClick={() => seletor.current?.click()} disabled={desligado}
            aria-label="Anexar foto, vídeo, áudio ou documento" title="Anexar foto, vídeo, áudio ou documento (até 25 MB)">📎</button>
          <label htmlFor="resposta-inbox" className={c.visivelLeitor}>Resposta</label>
          <textarea id="resposta-inbox" value={texto} maxLength={arquivo ? 1024 : 4096} disabled={desligado}
            placeholder={!janelaAberta ? 'Resposta desligada fora da janela de 24 h' : arquivo ? 'Legenda (opcional). Enter envia.' : 'Escreva a resposta. Enter envia; Shift+Enter quebra a linha.'}
            onChange={(e) => { setTexto(e.target.value); if (erro) setErro(null); }}
            onPaste={(e) => { const f = e.clipboardData?.files?.[0]; if (f) { e.preventDefault(); escolher(f); } }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); mandar(); } }} />
          {!texto.trim() && !arquivo ? (
            <button type="button" className={c.botaoAnexo} onClick={gravar} disabled={desligado}
              aria-label="Gravar áudio" title="Gravar áudio (chega como mensagem de voz)">🎤</button>
          ) : (
            <button type="button" className={c.enviar} onClick={mandar} disabled={desligado || (!texto.trim() && !arquivo)}>
              {enviando ? 'Enviando…' : 'Enviar'}
            </button>
          )}
        </div>
      )}
      {enviando && !texto.trim() && !arquivo && !gravando && <p className={c.foraJanela} role="status">Enviando o áudio…</p>}
      {erro && <p className={c.erroEnvio} role="alert">{erro}</p>}
    </footer>
  );
}

const autorDe = (m: Mensagem, nomeContato: string, agente: string) =>
  m.direcao === 'entrada' ? nomeContato : m.por && (m.origem === 'painel' || m.origem === 'historico') ? `${rotuloDe(m.origem, agente)} · ${m.por}` : rotuloDe(m.origem, agente) || 'Equipe';

// Menu "⋯" de cada mensagem. Hoje só "Avisar a Planee"; outras ações entram aqui.
function MenuMensagem({ lado, onAvisar }: { lado: 'esquerda' | 'direita'; onAvisar: () => void }) {
  const [aberto, setAberto] = useState(false);
  const caixa = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(false); };
    document.addEventListener('mousedown', fora); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc); };
  }, [aberto]);
  return (
    <span className={sp.menuCaixa} ref={caixa}>
      <button type="button" className={sp.menuBotao} aria-label="Opções da mensagem" aria-haspopup="menu" aria-expanded={aberto}
        onClick={() => setAberto((x) => !x)}>⋯</button>
      {aberto && (
        <span className={sp.menu} role="menu" data-lado={lado}>
          <button type="button" role="menuitem" autoFocus onClick={() => { setAberto(false); onAvisar(); }}>Avisar a Planee</button>
        </span>
      )}
    </span>
  );
}

// Áudio, foto, vídeo e documento como no WhatsApp: a foto aparece sozinha quando entra na tela; áudio e vídeo tocam
// no player; o documento abre em outra aba. O arquivo vem por um link curto (10 min) que o servidor cria a cada pedido.
function Midia({ m, numeroId, waId, rotulo }: { m: Mensagem; numeroId: string; waId: string; rotulo: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const visual = m.tipo === 'image' || m.tipo === 'sticker';
  const pronta = Boolean(m.midia?.pronta);

  const pedir = useCallback(async (): Promise<string | null> => {
    setCarregando(true); setErro(null);
    const r = await abrirMidia(numeroId, waId, m.id);
    setCarregando(false);
    if (!r.ok) { setErro(r.erro); return null; }
    setUrl(r.dados.url);
    return r.dados.url;
  }, [numeroId, waId, m.id]);

  useEffect(() => {
    if (!visual || !pronta || url || erro || !caixa.current) return;
    const io = new IntersectionObserver((v) => { if (v.some((x) => x.isIntersecting)) { io.disconnect(); void pedir(); } }, { rootMargin: '300px' });
    io.observe(caixa.current);
    return () => io.disconnect();
  }, [visual, pronta, url, erro, pedir]);

  const nomeArquivo = m.tipo === 'document' ? m.midia?.filename : null;
  const titulo = nomeArquivo ? `${rotulo}: ${nomeArquivo}` : rotulo;
  if (!pronta) {
    const situacao = !m.midia ? '' : m.midia.erro ? ' · arquivo indisponível' : ' · baixando…';
    return <span className={c.midia} data-tipo={m.tipo}>{titulo}{situacao}</span>;
  }

  let corpo: React.ReactNode;
  if (visual) {
    corpo = url
      ? <a href={url} target="_blank" rel="noopener noreferrer" title="Abrir em tamanho real">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={m.tipo === 'sticker' ? c.figurinha : c.foto} src={url} alt={rotulo} onError={() => { setUrl(null); setErro('Não consegui abrir a imagem.'); }} />
        </a>
      : <span className={c.fotoVazia} data-tipo={m.tipo}>{carregando ? 'Carregando…' : rotulo}</span>;
  } else if (m.tipo === 'audio') {
    corpo = url
      ? <audio className={c.audio} controls autoPlay preload="auto" src={url} data-midia="audio" />
      : <button type="button" className={c.tocar} onClick={() => void pedir()} disabled={carregando} aria-label="Ouvir áudio">
          <span aria-hidden="true">▶</span> {carregando ? 'Carregando…' : 'Ouvir áudio'}
        </button>;
  } else if (m.tipo === 'video') {
    corpo = url
      ? <video className={c.video} controls autoPlay playsInline src={url} data-midia="video" />
      : <button type="button" className={c.tocar} onClick={() => void pedir()} disabled={carregando} aria-label="Assistir vídeo">
          <span aria-hidden="true">▶</span> {carregando ? 'Carregando…' : 'Assistir vídeo'}
        </button>;
  } else {
    // Documento: a aba abre no clique (o navegador não bloqueia) e recebe o endereço quando o link fica pronto.
    corpo = (
      <button type="button" className={c.tocar} disabled={carregando} data-midia="documento"
        onClick={async () => {
          const aba = window.open('', '_blank');
          const link = await pedir();
          if (aba) { if (link) { aba.opener = null; aba.location.href = link; } else aba.close(); }
        }}>
        {carregando ? 'Abrindo…' : `Abrir ${nomeArquivo ? nomeArquivo : 'documento'}`}
      </button>
    );
  }
  return (
    <div ref={caixa} className={c.caixaMidia} data-tipo={m.tipo}>
      {corpo}
      {erro && <span className={c.erroMidia} role="alert">{erro}</span>}
    </div>
  );
}

function Bolha({ m, agente, hora, nomeContato, numeroId, waId, onAvisar, destacada = false }: { m: Mensagem; agente: string; hora: string; nomeContato: string; numeroId: string; waId: string; onAvisar?: () => void; destacada?: boolean }) {
  const tipoBolha = m.direcao === 'entrada' ? 'entrada' : m.origem === 'api' || (m.origem === 'historico' && m.por === 'IA') ? 'sara' : 'equipe';
  const autor = (m.por && (m.origem === 'painel' || m.origem === 'historico') ? `${rotuloDe(m.origem, agente)} · ${m.por}` : rotuloDe(m.origem, agente) || (m.automatica ? agente : '')) + (m.automatica ? ` · ${m.automatica}` : '');
  const st = m.direcao === 'saida' && m.status ? STATUS[m.status] : undefined;
  const rotMidia = MIDIA[m.tipo];
  let conteudo: React.ReactNode;
  if (m.origem === 'api' && m.tipo === 'desconhecido' && !m.texto) {
    conteudo = <p className={c.semTexto}>Mensagem da {agente} (texto ainda não registrado)</p>;
  } else if (m.tipo === 'unsupported') {
    conteudo = <p className={c.semTexto}>Tipo de mensagem não suportado</p>;
  } else if (rotMidia) {
    const nomeArquivo = m.tipo === 'document' ? m.midia?.filename : null;
    const legenda = m.texto && m.texto !== nomeArquivo ? aparado(m.origem === 'api' ? semPrefixo(m.texto, agente) : m.texto) || null : null;
    const temArquivo = ['image', 'sticker', 'audio', 'video', 'document'].includes(m.tipo);
    conteudo = (
      <>
        {temArquivo
          ? <Midia m={m} numeroId={numeroId} waId={waId} rotulo={rotMidia} />
          : <span className={c.midia} data-tipo={m.tipo}>{rotMidia}</span>}
        {legenda && <p className={c.texto}>{legenda}</p>}
      </>
    );
  } else {
    // O selo em cima da bolha já diz que é automática: o "[AUTOMÁTICA · followup_1h]" do texto sai (15/10).
    const limpo = m.texto ? m.texto.replace(/^\s*\[AUTOM[ÁA]TICA[^\]]*\]\s*/i, '') : '';
    const texto = aparado(m.origem === 'api' || (m.origem === 'historico' && m.por === 'IA') ? semPrefixo(limpo, agente) : limpo);
    conteudo = texto ? <p className={c.texto}>{texto}</p> : <p className={c.semTexto}>Mensagem sem texto</p>;
  }
  return (
    <div className={c.linha} data-direcao={m.direcao} data-id={m.id} data-destaque={destacada ? 'true' : undefined}>
      {autor && <span className={c.autor} data-tipo={tipoBolha}>{autor}</span>}
      <div className={c.bolha} data-tipo={tipoBolha} data-apagada={m.apagada ? 'true' : undefined}>
        {m.citada && (
          <blockquote className={c.citada}>
            {m.citada.encontrada ? (
              <>
                <span className={c.citadaAutor}>{m.citada.direcao === 'entrada' ? nomeContato : 'Você'}</span>
                <span className={c.citadaTexto}>{m.citada.texto || MIDIA[m.citada.tipo ?? ''] || 'Mensagem'}</span>
              </>
            ) : <span className={c.citadaTexto}>Mensagem citada não está no espelho</span>}
          </blockquote>
        )}
        {conteudo}
        {m.comprovante && <SeloComprovante k={m.comprovante} />}
      </div>
      {m.reacoes.length > 0 && (
        <span className={c.reacoes}>
          {m.reacoes.map((r, i) => (
            <span key={i} title={r.daEmpresa ? 'Reação da equipe' : 'Reação do contato'}>{r.emoji}</span>
          ))}
        </span>
      )}
      <span className={c.meta}>
        <span className={c.mono}>{hora}</span>
        {m.editada && <span className={c.marca}>editada</span>}
        {m.apagada && <span className={c.marcaApagada}>apagada</span>}
        {st && <span className={c.status} data-status={m.status} title={st.nome} aria-label={st.nome}>{st.marca}</span>}
        {onAvisar && <MenuMensagem lado={m.direcao === 'saida' ? 'direita' : 'esquerda'} onAvisar={onAvisar} />}
      </span>
    </div>
  );
}

// Comprovante registrado a partir desta mensagem (26/10): valor, paciente e situação, com o arquivo guardado.
const reaisSelo = (v: number | null) => (v === null ? 'valor não lido' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function SeloComprovante({ k }: { k: NonNullable<Mensagem['comprovante']> }) {
  const estado = k.conferido ? 'Conferido' : k.suspeito ? 'Suspeito, a conferir' : 'A conferir';
  return (
    <div className={c.seloComprovante} data-comprovante={k.id} data-estado={k.conferido ? 'conferido' : k.suspeito ? 'suspeito' : 'aberto'}>
      <span><strong>Comprovante</strong> · {reaisSelo(k.valor)}{k.paciente ? ` · ${k.paciente}` : ''} · {estado}</span>
      <a href={`/api/painel/pagamentos/${k.id}/arquivo`} target="_blank" rel="noopener noreferrer">Ver arquivo</a>
    </div>
  );
}

// Menu "Mais" do cabeçalho da conversa (15/10): abre e fecha no clique, fecha com Esc, clique fora ou ao escolher.
function MenuMais({ children }: { children: React.ReactNode }) {
  const [aberto, setAberto] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (caixa.current && !caixa.current.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(false); };
    document.addEventListener('mousedown', fora); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc); };
  }, [aberto]);
  return (
    <div className={c.menuMais} ref={caixa}>
      <button type="button" className={c.botaoDono} aria-haspopup="menu" aria-expanded={aberto} data-menu-mais
        onClick={() => setAberto((x) => !x)} title="Mais ações">⋯ Mais</button>
      {aberto && <div className={c.menuMaisLista} role="menu" onClick={() => setAberto(false)}>{children}</div>}
    </div>
  );
}
