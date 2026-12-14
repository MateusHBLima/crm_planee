import 'server-only';
import { segredoN8n } from '@/lib/integracoes';
import { baseReceptor, criarLinkMidia } from '@/lib/midia-link';
import { bancoDaEmpresa, central, ErroApi, registrarErro, transacao } from '@/lib/db';
import { atorDe, pode, type Usuario } from '@/lib/sessao';
import * as api from '@/lib/api/servico';
import { chaveTelefone, normalizarTelefone, SQL_MESMO_TELEFONE } from '@/lib/telefone';
import { fuso, mascararTexto } from './crm';
import { auditar } from './gestao';
import { completarFalasDaIa } from './falas-ia';
import { agenteDoValor, type ConfigAgente } from '@/lib/agente';
import { nomeDoTipo, seloDoTelefone, SQL_EH_FOLLOWUP, type Selo } from '@/lib/automaticas';

// Inbox: espelho do WhatsApp (fase 1.1) e resposta pelo painel (fase 2.3). Lê as tabelas wa_* que o receptor
// (servicos/receptor) grava no banco de cada empresa (migração 008). O painel não fala com a Meta: a resposta vai
// para o webhook do n8n, que envia e avisa o receptor, e é o receptor que grava a mensagem no espelho.
// Nunca vai para o navegador: o caminho do arquivo de mídia, o objeto bruto da Meta e o erro de envio.

function db(u: Usuario) {
  if (!u.empresa) throw new ErroApi(403, 'Escolha uma empresa para abrir a inbox.');
  if (!pode(u, 'inbox.ver')) throw new ErroApi(403, 'Você não tem acesso à inbox nesta empresa.');
  return bancoDaEmpresa(u.empresa);
}

// Banco da empresa sem a migração 008: mensagem clara em vez de erro genérico.
async function consultar<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if ((e as { code?: string }).code === '42P01') {
      throw new ErroApi(503, 'O espelho do WhatsApp ainda não foi instalado no banco desta empresa (migração 008).');
    }
    if ((e as { code?: string }).code === '42703') {
      throw new ErroApi(503, 'Falta atualizar o espelho do WhatsApp no banco desta empresa (migrações 009, 010 e 012).');
    }
    throw e;
  }
}

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
const JANELA_MS = 24 * 60 * 60 * 1000;
const POR_PAGINA = 100;
const ID_NUMERO = /^[A-Za-z0-9_.:-]{1,64}$/;
const SO_DIGITOS = /^\d{5,20}$/;
// Minutos que a IA fica quieta depois de uma resposta da equipe, pelo celular ou pelo painel: por empresa
// (lib/agente.ts, crm_config "agente".pausa_min). O receptor usa a mesma regra (GET /whatsapp/atendimento).
// Horas que a conversa assumida "por 24 h" fica com a equipe depois da última resposta dela (o receptor usa a mesma).
const ASSUMIR_HORAS = () => Number(process.env.INBOX_ASSUMIR_HORAS) || 24;
// Conversa com a equipe agora: dono humano sem prazo (sempre) ou com o prazo ainda valendo.
const SQL_COM_EQUIPE = `(dono = 'humano' and (dono_ate is null or dono_ate > now()))`;

// O receptor grava o nome do tipo quando a mensagem não tem texto (resumo da lista); a tela mostra em português.
const RESUMO_TIPO: Record<string, string> = {
  image: 'Foto', video: 'Vídeo', audio: 'Áudio', document: 'Documento', sticker: 'Figurinha', location: 'Localização',
  contacts: 'Contato', unsupported: 'Tipo de mensagem não suportado', desconhecido: 'Mensagem enviada',
};

// Quem atende: 'ia' (Sara) ou 'humano' (equipe assumiu no painel). pausa_ate: a equipe respondeu pelo celular e
// a Sara fica quieta até esse horário (mesma regra do receptor, GET /whatsapp/atendimento).
export type Conversa = {
  numero_id: string; wa_id: string; nome: string | null;
  ultima_em: string | null; ultima_resumo: string | null; ultima_direcao: string | null;
  nao_lidas: number; janela_aberta: boolean;
  dono: 'ia' | 'humano'; dono_por: string | null; dono_em: string | null; pausa_ate: string | null;
  // Com a equipe: até quando (assumida por 24 h) ou sempre (até alguém devolver).
  dono_ate: string | null; dono_sempre: boolean;
  // Quem da equipe leu por último e quando (migração 026). Só com a conversa lida (sem não lidas).
  lida_por: string | null; lida_em: string | null;
};
// linhas: nome de cada número da empresa (quando ela tem mais de um), para a lista mostrar por qual linha veio.
// assumir: a IA da empresa respeita o Assumir do painel (crm_config "agente".assumir); sem isso o botão não aparece.
export type ListaConversas = { conversas: Conversa[]; fuso: string; lidoEm: string; linhas: Record<string, string> | null; agente: string; assumir: boolean };

export type Mensagem = {
  id: string; wamid: string; por: string | null; direcao: 'entrada' | 'saida'; origem: 'contato' | 'celular' | 'api' | 'historico' | 'painel';
  tipo: string; texto: string | null;
  // pronta: o receptor já baixou o arquivo (dá para ouvir, ver ou baixar); erro: a Meta não entregou o arquivo.
  midia: { mime_type: string | null; filename: string | null; pronta: boolean; erro: boolean } | null;
  status: string | null; editada: boolean; apagada: boolean; em: string;
  reacoes: { emoji: string; daEmpresa: boolean }[];
  citada: { encontrada: boolean; tipo: string | null; texto: string | null; direcao: string | null } | null;
  // Mensagem automática da IA (follow-up, retomada, lembrete...), casada com envios_automaticos pelo wamid ou pelo texto.
  automatica?: string | null;
  // Comprovante registrado a partir desta mensagem (pagamentos.wamid, 26/10), só para quem vê os comprovantes.
  comprovante?: { id: string; valor: number | null; paciente: string | null; conferido: boolean; suspeito: boolean } | null;
};
// selo: mensagens automáticas da IA (follow-up, recusa), migração 017; null sem selo ou sem a 017.
export type ConversaAberta = { conversa: Conversa; mensagens: Mensagem[]; temMais: boolean; fuso: string; selo: Selo | null };

function limparConversa(u: Usuario, r: Record<string, unknown>, pausaMin: number): Conversa {
  let resumo = r.ultima_resumo == null ? null : String(r.ultima_resumo);
  if (resumo && RESUMO_TIPO[resumo]) resumo = RESUMO_TIPO[resumo];
  if (resumo && u.visaoPlanee) resumo = mascararTexto(resumo);
  const entrada = r.ultima_entrada_em ? new Date(r.ultima_entrada_em as string).getTime() : 0;
  const pausa = r.celular_em ? new Date(r.celular_em as string).getTime() + pausaMin * 60_000 : 0;
  // Prazo vencido: a Sara já voltou (o receptor responde "sara_responde: true"), mesmo com dono = 'humano' gravado.
  const comEquipe = r.dono === 'humano' && (!r.dono_ate || new Date(r.dono_ate as string).getTime() > Date.now());
  return {
    numero_id: String(r.numero_id), wa_id: String(r.wa_id), nome: (r.nome as string | null) ?? null,
    ultima_em: iso(r.ultima_em), ultima_resumo: resumo, ultima_direcao: (r.ultima_direcao as string | null) ?? null,
    nao_lidas: Number(r.nao_lidas) || 0, janela_aberta: entrada > 0 && Date.now() - entrada < JANELA_MS,
    dono: comEquipe ? 'humano' : 'ia', dono_por: (r.dono_por as string | null) ?? null, dono_em: iso(r.dono_em),
    pausa_ate: pausa > Date.now() ? new Date(pausa).toISOString() : null,
    dono_ate: comEquipe ? iso(r.dono_ate) : null, dono_sempre: comEquipe && !r.dono_ate,
    lida_por: !Number(r.nao_lidas) && r.lida_ate && r.lida_por ? String(r.lida_por) : null,
    lida_em: !Number(r.nao_lidas) && r.lida_ate && r.lida_por ? iso(r.lida_ate) : null,
  };
}

const SELECT_CONVERSA = `
  select c.numero_id, c.wa_id, coalesce(nullif(k.nome_painel, ''), nullif(k.nome_salvo, ''), nullif(k.nome_perfil, '')) as nome,
         c.ultima_em, c.ultima_resumo, c.ultima_direcao, c.ultima_entrada_em, c.nao_lidas, c.dono, c.dono_por, c.dono_em, c.dono_ate,
         c.lida_ate, to_jsonb(c) ->> 'lida_por' as lida_por,
         (select max(m.enviada_em) from wa_mensagens m
           where m.numero_id = c.numero_id and m.wa_id = c.wa_id and m.origem in ('celular', 'painel')) as celular_em
    from wa_conversas c left join wa_contatos k on k.numero_id = c.numero_id and k.wa_id = c.wa_id`;

// Filtro "Em follow-up": o contato recebeu follow-up da IA nos últimos 31 dias e não respondeu depois (migração 017).
const SQL_EM_FOLLOWUP = `
        and exists (select 1 from envios_automaticos e join contatos ct on ct.id = e.contato_id
                     where ${SQL_EH_FOLLOWUP('e.tipo')} and e.situacao = 'enviado' and e.quando > now() - interval '31 days'
                       and ct.automaticas_paradas_em is null
                       and substr(regexp_replace(e.telefone, '\\D', '', 'g'), 3, 2) = substr(c.wa_id, 3, 2)
                       and right(regexp_replace(e.telefone, '\\D', '', 'g'), 8) = right(c.wa_id, 8)
                       and e.quando > coalesce(c.ultima_entrada_em, '-infinity'::timestamptz))`;

export async function listarConversas(u: Usuario, busca?: string, filtro?: string | null): Promise<ListaConversas> {
  const q = String(busca ?? '').trim().slice(0, 80);
  // Busca pelo nome (sem curinga vindo da tela) ou pelos dígitos do número (3 ou mais).
  const nome = q.replace(/[\\%_]/g, (x) => '\\' + x);
  const dig = q.replace(/\D/g, '');
  const followup = filtro === 'followup';
  let r;
  // Os números da empresa (banco central) vêm junto, em paralelo: com um número só, a tela não mostra a linha.
  const linhas = linhasDaEmpresa(u);
  const agente = lerAgente(u);
  try {
    r = await consultar(() => db(u).query(
      `${SELECT_CONVERSA}
        where not c.arquivada
          and ($1 = '' or coalesce(k.nome_painel, '') ilike '%' || $1 || '%'
               or coalesce(k.nome_salvo, '') ilike '%' || $1 || '%' or coalesce(k.nome_perfil, '') ilike '%' || $1 || '%'
               or (length($2) >= 3 and c.wa_id like '%' || $2 || '%'))${followup ? SQL_EM_FOLLOWUP : ''}
        order by c.ultima_em desc nulls last limit 300`, [nome, dig]));
  } catch (e) {
    // Banco ainda sem a 017: o filtro de follow-up volta vazio, em vez de erro.
    if (followup && ['42P01', '42703'].includes((e as { code?: string }).code ?? '')) {
      const a = await agente;
      return { conversas: [], fuso: fuso(), lidoEm: new Date().toISOString(), linhas: await linhas, agente: a.nome, assumir: a.assumir };
    }
    throw e;
  }
  const a = await agente;
  return { conversas: r.rows.map((x) => limparConversa(u, x, a.pausaMin)), fuso: fuso(), lidoEm: new Date().toISOString(), linhas: await linhas, agente: a.nome, assumir: a.assumir };
}

// Configuração do agente de IA da empresa (crm_config "agente"): lib/agente.ts.
export { AGENTE_PADRAO, nomeDoValorAgente, agenteDoValor, type ConfigAgente } from '@/lib/agente';
export async function lerAgente(u: Usuario): Promise<ConfigAgente> {
  try {
    const r = await db(u).query(`select valor from crm_config where chave = 'agente'`);
    return agenteDoValor(r.rows[0]?.valor);
  } catch {
    return agenteDoValor(null); // banco sem crm_config: a Inbox abre do mesmo jeito
  }
}

// Números cadastrados da empresa (banco central). Com um só, a tela não mostra etiqueta de linha.
async function linhasDaEmpresa(u: Usuario): Promise<Record<string, string> | null> {
  try {
    const r = await central().query(
      `select n.phone_number_id as id, coalesce(nullif(n.nome, ''), nullif(to_jsonb(n)->>'verificado_nome', ''), n.telefone, n.phone_number_id) as nome
         from whatsapp_numeros n where n.empresa_id = $1`, [u.empresa!.id]);
    return r.rowCount && r.rowCount > 1 ? Object.fromEntries(r.rows.map((x) => [String(x.id), String(x.nome)])) : null;
  } catch (e) {
    if ((e as { code?: string }).code === '42P01') return null;
    throw e;
  }
}

function validar(numeroId: string, waId: string) {
  if (!ID_NUMERO.test(String(numeroId ?? '')) || !SO_DIGITOS.test(String(waId ?? ''))) throw new ErroApi(400, 'Conversa inválida.');
}

async function lerConversaResumo(u: Usuario, numeroId: string, waId: string): Promise<Conversa> {
  const [r, a] = await Promise.all([consultar(() => db(u).query(`${SELECT_CONVERSA} where c.numero_id = $1 and c.wa_id = $2`, [numeroId, waId])), lerAgente(u)]);
  if (!r.rowCount) throw new ErroApi(404, 'Conversa não encontrada.');
  return limparConversa(u, r.rows[0], a.pausaMin);
}

// Quem abriu cada conversa fica na auditoria central (tela Registro): só o número da empresa e os 4 últimos
// dígitos do contato, nunca o telefone inteiro nem o conteúdo. O master como "abrir_conversa" (acesso da Planee);
// a equipe como "ler_conversa" (16/10, pedido do Mateus). Uma linha por pessoa e conversa a cada 30 min, para a
// atualização automática da tela não encher a auditoria.
async function registrarAbertura(u: Usuario, numeroId: string, waId: string) {
  if (!u.empresa) return;
  const acao = u.visaoPlanee ? 'abrir_conversa' : 'ler_conversa';
  const alvo = `${numeroId}:${waId.slice(-4)}`;
  const c = central();
  const ja = await c.query(
    `select 1 from central_auditoria where usuario_id = $1 and empresa_id = $2 and acao = $4 and alvo = $3
        and quando > now() - interval '30 minutes' limit 1`, [u.id, u.empresa.id, alvo, acao]);
  if (!ja.rowCount) await auditar(c, u, u.empresa.id, acao, alvo, undefined);
}

// Abrir a conversa (09/10): uma ida ao banco traz o resumo da conversa, a página de mensagens, as reações e as
// citadas; depois, em paralelo, o texto da Sara que faltava, o selo, o "lida" e o registro de acesso do master.
// Antes eram ~8 idas em fila (~2 s com o banco em outra região); agora são 2.
export async function lerConversa(u: Usuario, numeroId: string, waId: string, antesDeId?: string | null, opcoes: { marcar?: boolean } = {}): Promise<ConversaAberta> {
  validar(numeroId, waId);
  if (antesDeId != null && !/^\d{1,18}$/.test(String(antesDeId))) throw new ErroApi(400, 'Página inválida.');
  const banco = db(u);
  const agenteP = lerAgente(u); // em paralelo com a consulta: a pausa da IA é por empresa
  // Página mais recente, ou a anterior a uma mensagem (mesma ordem da tela: horário da Meta e id).
  const r = await consultar(() => banco.query(
    `with conv as (${SELECT_CONVERSA} where c.numero_id = $1 and c.wa_id = $2),
     pag as (
       select m.id, m.wamid, m.direcao, case when m.origem = 'painel' then left(m.bruto->>'por', 80)
                   when m.origem = 'historico' then case m.bruto->>'autor' when 'ia' then 'IA' when 'equipe' then 'Equipe' end end as por, m.origem, m.tipo, m.texto, m.resposta_a, m.status,
              m.midia->>'mime_type' as mime_type, m.midia->>'filename' as filename, (m.midia is not null) as tem_midia,
              (m.midia->>'caminho') is not null as midia_pronta, (m.midia->>'erro') is not null as midia_erro,
              m.editada_em, m.apagada_em, m.enviada_em, coalesce(m.bruto->>'texto_de', '') as texto_de
         from wa_mensagens m
        where exists (select 1 from conv) and m.numero_id = $1 and m.wa_id = $2 and m.tipo <> 'reaction'
          and ($3::bigint is null or (m.enviada_em, m.id) < (select a.enviada_em, a.id from wa_mensagens a
                                                              where a.id = $3::bigint and a.numero_id = $1 and a.wa_id = $2))
        order by m.enviada_em desc, m.id desc limit $4)
     select (select row_to_json(conv) from conv) as conversa,
            coalesce((select json_agg(json_build_object('id', p.id::text, 'wamid', p.wamid, 'direcao', p.direcao, 'por', p.por, 'origem', p.origem,
                        'tipo', p.tipo, 'texto', p.texto, 'resposta_a', p.resposta_a, 'status', p.status, 'mime_type', p.mime_type,
                        'filename', p.filename, 'tem_midia', p.tem_midia, 'midia_pronta', p.midia_pronta, 'midia_erro', p.midia_erro, 'editada_em', p.editada_em, 'apagada_em', p.apagada_em,
                        'enviada_em', p.enviada_em, 'texto_de', p.texto_de) order by p.enviada_em desc, p.id desc) from pag p), '[]'::json) as msgs,
            coalesce((select json_agg(x) from (select wamid, autor, emoji from wa_reacoes
                        where numero_id = $1 and wamid in (select wamid from pag) order by em) x), '[]'::json) as reacoes,
            coalesce((select json_agg(x) from (select wamid, tipo, left(texto, 160) as texto, direcao from wa_mensagens
                        where numero_id = $1 and wamid in (select resposta_a from pag where resposta_a is not null)) x), '[]'::json) as citadas`,
    [numeroId, waId, antesDeId ?? null, POR_PAGINA + 1]));
  const x = r.rows[0] ?? {};
  if (!x.conversa) throw new ErroApi(404, 'Conversa não encontrada.');
  const conversa = limparConversa(u, x.conversa as Record<string, unknown>, (await agenteP).pausaMin);
  const todas = x.msgs as Record<string, unknown>[];
  const temMais = todas.length > POR_PAGINA;
  const linhas = todas.slice(0, POR_PAGINA).reverse();
  const primeira = !antesDeId;
  const marcar = Boolean(opcoes.marcar) && primeira && !u.visaoPlanee;
  const entrada = (x.conversa as Record<string, unknown>).ultima_entrada_em;

  // Em paralelo: o texto da Sara que faltava (lib/painel/falas-ia.ts), o selo das automáticas (só na primeira página),
  // o "lida" da equipe e o registro de acesso do master. Selo e registro são extras: falha neles não derruba a tela.
  // As automáticas são casadas depois do texto da Sara completado (o casamento usa o texto quando falta o wamid).
  const completar = completarFalasDaIa(banco, waId, linhas);
  const [, seloBruto, leu, , autos, comprovantes] = await Promise.all([
    completar,
    primeira
      ? seloDoTelefone(banco, waId, entrada ? new Date(entrada as string).toISOString() : null).catch((e) => { registrarErro('selo das automáticas', e); return null; })
      : Promise.resolve(null),
    marcar ? marcarLida(u, numeroId, waId) : Promise.resolve(false),
    registrarAbertura(u, numeroId, waId).catch((e) => registrarErro('registro de abertura da conversa', e)),
    completar.then(() => automaticasDaPagina(banco, waId, linhas)).catch((e) => { registrarErro('automáticas na conversa', e); return new Map<string, string>(); }),
    pode(u, 'pagamentos.ver') ? comprovantesDaPagina(banco, linhas).catch((e) => { registrarErro('comprovantes na conversa', e); return new Map<string, NonNullable<Mensagem['comprovante']>>(); })
      : Promise.resolve(new Map<string, NonNullable<Mensagem['comprovante']>>()),
  ]);
  if (marcar) {
    conversa.nao_lidas = 0;
    if (leu) { conversa.lida_por = u.nome; conversa.lida_em = new Date().toISOString(); }
  }
  const selo: Selo | null = seloBruto && u.visaoPlanee ? { ...seloBruto, texto: mascararTexto(seloBruto.texto) } : seloBruto;

  const porWamid = new Map<string, Mensagem['reacoes']>();
  for (const y of x.reacoes as Record<string, unknown>[]) {
    const l = porWamid.get(String(y.wamid)) ?? [];
    l.push({ emoji: String(y.emoji), daEmpresa: y.autor === 'empresa' });
    porWamid.set(String(y.wamid), l);
  }
  const mascarar = (t: string | null) => (t && u.visaoPlanee ? mascararTexto(t) : t);
  const citadaPor = new Map((x.citadas as Record<string, unknown>[]).map((y) => [String(y.wamid), y]));

  const mensagens: Mensagem[] = linhas.map((m) => {
    const cit = m.resposta_a ? citadaPor.get(String(m.resposta_a)) : undefined;
    return {
      id: String(m.id), wamid: String(m.wamid), por: (m.por as string | null) ?? null, direcao: m.direcao as Mensagem['direcao'], origem: m.origem as Mensagem['origem'], tipo: String(m.tipo),
      texto: mascarar(m.texto == null ? null : String(m.texto)),
      midia: m.tem_midia ? { mime_type: (m.mime_type as string | null) ?? null, filename: (m.filename as string | null) ?? null, pronta: Boolean(m.midia_pronta), erro: Boolean(m.midia_erro) } : null,
      status: m.direcao === 'saida' ? ((m.status as string | null) ?? null) : null,
      editada: Boolean(m.editada_em), apagada: Boolean(m.apagada_em), em: iso(m.enviada_em) as string,
      reacoes: porWamid.get(String(m.wamid)) ?? [],
      automatica: autos.get(String(m.id)) ?? null,
      comprovante: comprovantes.get(String(m.wamid)) ?? null,
      citada: m.resposta_a
        ? cit
          ? { encontrada: true, tipo: String(cit.tipo), texto: mascarar(cit.texto == null ? null : String(cit.texto)), direcao: String(cit.direcao) }
          : { encontrada: false, tipo: null, texto: null, direcao: null }
        : null,
    };
  });
  return { conversa, mensagens, temMais, fuso: fuso(), selo };
}

// Comprovantes registrados a partir das mensagens da página (pagamentos.wamid, migração 013). O nome é o do paciente
// do pagamento, que pode não ser o dono do número (a mãe paga a consulta do filho). Banco sem a 013: nenhum.
async function comprovantesDaPagina(banco: ReturnType<typeof db>, linhas: Record<string, unknown>[]) {
  const mapa = new Map<string, NonNullable<Mensagem['comprovante']>>();
  const wamids = linhas.filter((m) => m.direcao === 'entrada' && m.wamid).map((m) => String(m.wamid));
  if (!wamids.length) return mapa;
  let r;
  try {
    r = await banco.query(
      `select p.id, p.wamid, p.valor, p.conferido_em is not null as conferido, p.analise = 'suspeito' as suspeito, c.nome
         from pagamentos p left join contatos c on c.id = p.contato_id
        where p.wamid = any($1::text[]) and not p.arquivado order by p.criado_em`, [wamids]);
  } catch (e) { if ((e as { code?: string }).code === '42P01') return mapa; throw e; }
  for (const x of r.rows) {
    mapa.set(String(x.wamid), { id: String(x.id), valor: x.valor == null ? null : Number(x.valor), paciente: (x.nome as string) ?? null, conferido: Boolean(x.conferido), suspeito: Boolean(x.suspeito) });
  }
  return mapa;
}

// Link "Ver na conversa" (26/10): acha a conversa de uma mensagem pelo wamid, no banco da empresa de quem pediu.
export async function localizarMensagem(u: Usuario, wamid: string): Promise<{ numero_id: string; wa_id: string; id: string }> {
  const w = String(wamid ?? '');
  if (!WAMID.test(w)) throw new ErroApi(400, 'Mensagem inválida.');
  const r = await consultar(() => db(u).query(
    `select numero_id, wa_id, id::text as id from wa_mensagens where wamid = $1 order by id limit 1`, [w]));
  if (!r.rowCount) throw new ErroApi(404, 'Essa mensagem ainda não está no espelho do WhatsApp.');
  return r.rows[0];
}

// Quais mensagens da página saíram como automáticas da IA (envios_automaticos, migração 017): pelo wamid ou, quando a
// IA não mandou o wamid, pelo texto (o envio da Sara pode ter "Sara:" no topo). Devolve id da mensagem → nome do tipo.
const normalizar = (t: string) => t.replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
async function automaticasDaPagina(banco: ReturnType<typeof db>, waId: string, linhas: Record<string, unknown>[]): Promise<Map<string, string>> {
  const saidas = linhas.filter((m) => m.direcao === 'saida');
  const mapa = new Map<string, string>();
  if (!saidas.length) return mapa;
  const d = waId.replace(/\D/g, '');
  let r;
  try {
    r = await banco.query(
      `select tipo, wamid, texto from envios_automaticos
        where situacao = 'enviado' and substr(regexp_replace(telefone, '\\D', '', 'g'), 3, 2) = $1
          and right(regexp_replace(telefone, '\\D', '', 'g'), 8) = $2 and quando >= $3::timestamptz - interval '1 day'
        order by quando desc limit 200`, [d.slice(2, 4), d.slice(-8), saidas[0].enviada_em]);
  } catch (e) { if ((e as { code?: string }).code === '42P01') return mapa; throw e; }
  for (const m of saidas) {
    const texto = m.texto == null ? '' : normalizar(String(m.texto));
    const e = r.rows.find((x) => (x.wamid && x.wamid === m.wamid) || (x.texto && texto && texto.includes(normalizar(String(x.texto)))));
    if (e) mapa.set(String(m.id), nomeDoTipo(String(e.tipo)));
  }
  return mapa;
}

// ---- Ouvir, ver e baixar as mídias (áudio, foto, vídeo, documento) ----
// O arquivo fica no Storage (o receptor baixa da Meta). A tela pede um link curto: aqui se confere a sessão, a empresa
// e a conversa, e grava-se no banco da empresa um token aleatório que vale 10 min; o receptor entrega o arquivo por ele.
// O caminho do arquivo nunca vai para o navegador.
const LINK_MIDIA_MIN = 10;

export async function linkDaMidia(u: Usuario, numeroId: string, waId: string, mensagemId: string): Promise<{ url: string; mime: string | null }> {
  validar(numeroId, waId);
  if (!/^\d{1,18}$/.test(String(mensagemId ?? ''))) throw new ErroApi(400, 'Mensagem inválida.');
  const r = await consultar(() => db(u).query(
    `select m.midia->>'caminho' as caminho, m.midia->>'mime_type' as mime, (m.midia->>'erro') is not null as erro
       from wa_mensagens m where m.id = $1 and m.numero_id = $2 and m.wa_id = $3 and m.midia is not null`, [mensagemId, numeroId, waId]));
  const x = r.rows[0];
  if (!x) throw new ErroApi(404, 'Mídia não encontrada.');
  if (!x.caminho) throw new ErroApi(409, x.erro ? 'A Meta não entregou este arquivo.' : 'O arquivo ainda está sendo baixado. Tente em alguns segundos.');
  // O receptor grava cada arquivo na pasta da empresa dona do número: arquivo de outra empresa não sai daqui.
  if (!String(x.caminho).startsWith(`${u.empresa!.id}/`)) throw new ErroApi(404, 'Mídia não encontrada.');
  const mime = x.mime ? String(x.mime).split(';')[0].trim().slice(0, 100) || null : null;
  let url: string;
  try {
    url = await criarLinkMidia(db(u), u.empresa!.id, x.caminho, mime, LINK_MIDIA_MIN);
  } catch (e) {
    if ((e as { code?: string }).code === '42P01') throw new ErroApi(503, 'Falta a migração 020 no banco da empresa para abrir as mídias.');
    throw e;
  }
  if (u.visaoPlanee) await auditar(central(), u, u.empresa!.id, 'abrir_midia', `${numeroId}:${waId.slice(-4)}`, undefined);
  return { url, mime };
}

// A equipe da empresa abriu a conversa: zera as não lidas e guarda quem leu (migração 026). O master (Planee) só
// olha: não muda o estado da clínica. Devolve se marcou agora (havia algo novo para ler).
export async function marcarLida(u: Usuario, numeroId: string, waId: string): Promise<boolean> {
  validar(numeroId, waId);
  const banco = db(u);
  if (u.visaoPlanee) return false;
  const onde = `where numero_id = $1 and wa_id = $2 and (nao_lidas <> 0 or lida_ate is null or lida_ate < ultima_em)`;
  try {
    // Direto (sem consultar): o 42703 da falta da 026 precisa chegar aqui, não virar o aviso das migrações 009/010/012.
    const r = await banco.query(`update wa_conversas set nao_lidas = 0, lida_ate = now(), lida_por = $3 ${onde}`, [numeroId, waId, u.nome]);
    return Boolean(r.rowCount);
  } catch (e) {
    // Banco ainda sem a 026: marca como lida sem o nome.
    if ((e as { code?: string }).code !== '42703') throw e;
    const r = await consultar(() => banco.query(`update wa_conversas set nao_lidas = 0, lida_ate = now() ${onde}`, [numeroId, waId]));
    return Boolean(r.rowCount);
  }
}

// "Marcar como não lida" (14/10, pedido da Letícia): a conversa volta a contar como não lida, para lembrar de
// voltar nela. A tela fecha a conversa logo depois (aberta, a atualização automática marcaria como lida de novo).
// O master também pode (15/10, pedido do Mateus): marcar não lida só soma, nunca esconde nada da clínica, e fica na
// auditoria central. Abrir a conversa pelo master continua sem marcar como lida. Desde 16/10 a marcação da equipe
// também vai para a auditoria (tela Registro).
export async function marcarNaoLida(u: Usuario, numeroId: string, waId: string): Promise<Conversa> {
  validar(numeroId, waId);
  const banco = db(u);
  const r = await consultar(() => banco.query(
    `update wa_conversas set nao_lidas = greatest(nao_lidas, 1), lida_ate = null where numero_id = $1 and wa_id = $2`, [numeroId, waId]));
  if (!r.rowCount) throw new ErroApi(404, 'Conversa não encontrada.');
  await auditar(central(), u, u.empresa!.id, 'marcar_nao_lida', `${numeroId}:${waId.slice(-4)}`, undefined);
  return lerConversaResumo(u, numeroId, waId);
}

// ---- Responder pelo painel (fase 2.3) ----

const ENVIO_MS = 15000;
const MAX_TEXTO = 4096;
const WAMID = /^[A-Za-z0-9_.=:+/-]{1,200}$/;
// Texto que é só um comando ("/r", "/p"...): o n8n recebe o eco como se a equipe digitasse o comando ("/r" apaga o
// histórico da conversa). Frase que começa com barra é texto normal.
const SO_COMANDO = /^\/\S+$/;
const MSG_COMANDO = 'Comandos (como /r) não podem ser enviados pelo painel.';
export const MSG_FORA_DA_JANELA = 'Fora da janela de 24 h: a Meta só permite modelo aprovado. Responda pelo celular ou espere o contato escrever.';

// Manda a resposta ao receptor (POST /whatsapp/enviar, 26/10), que envia pela Meta com o token do número, grava no
// espelho e repassa o eco para a IA da empresa ([EQUIPE] no histórico). Nenhum workflow de envio no n8n.
// Só dentro da janela de 24 h (fora dela a Meta exige modelo aprovado). Toda tentativa vai para a auditoria
// central, sem o texto. Erro do n8n ou da Meta volta como mensagem curta, sem repassar o corpo da resposta.
export async function enviarMensagem(u: Usuario, numeroId: string, waId: string, texto: string): Promise<{ wamid: string }> {
  validar(numeroId, waId);
  const banco = db(u);
  if (!pode(u, 'inbox.responder')) throw new ErroApi(403, 'Você não tem permissão para responder pelo painel nesta empresa.');
  const t = String(texto ?? '').trim();
  if (!t) throw new ErroApi(400, 'Escreva a mensagem antes de enviar.');
  if (t.length > MAX_TEXTO) throw new ErroApi(400, 'A mensagem passou de 4.096 caracteres.');
  if (SO_COMANDO.test(t)) throw new ErroApi(400, MSG_COMANDO);

  const r = await consultar(() => banco.query(`select ultima_entrada_em from wa_conversas where numero_id = $1 and wa_id = $2`, [numeroId, waId]));
  if (!r.rowCount) throw new ErroApi(404, 'Conversa não encontrada.');
  const entrada = r.rows[0].ultima_entrada_em ? new Date(r.rows[0].ultima_entrada_em).getTime() : 0;
  if (!entrada) throw new ErroApi(409, 'Este contato ainda não escreveu para a empresa: a Meta só permite começar a conversa com modelo aprovado. Responda pelo celular.');
  if (Date.now() - entrada >= JANELA_MS) throw new ErroApi(409, MSG_FORA_DA_JANELA);

  const chave = process.env.RECEPTOR_CHAVE_INTERNA;
  if (!chave) throw new ErroApi(503, 'Envio pelo painel ainda não configurado (falta RECEPTOR_CHAVE_INTERNA na stack do painel).');

  // Responder pelo painel é como responder pelo celular (27/10, Mateus): a Sara fica quieta pelo tempo de sempre
  // (SARA_PAUSA_CELULAR_MIN) e volta sozinha. Só fica com a equipe por 24 h ou "sempre" quem clicar em Assumir.
  // Se a conversa já está assumida por prazo, o receptor empurra o prazo ao registrar o envio.

  const alvo = `${numeroId}:${waId.slice(-4)}`;
  const registrar = (resultado: string) => auditar(central(), u, u.empresa!.id, 'enviar_mensagem', alvo, { resultado }).catch(() => undefined);
  const ctrl = new AbortController();
  const tempo = setTimeout(() => ctrl.abort(), ENVIO_MS);
  let resposta: { ok?: unknown; wamid?: unknown; erro?: unknown } | null = null;
  let status = 0;
  try {
    // O receptor confere o número (só envia por número cadastrado, com o token dele) e a chave interna.
    const x = await fetch(`${baseReceptor()}/whatsapp/enviar`, {
      method: 'POST', signal: ctrl.signal, cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-receptor-chave': chave },
      body: JSON.stringify({ phone_number_id: numeroId, to: waId, texto: t, por: u.nome }),
    });
    status = x.status;
    resposta = await x.json().catch(() => null);
  } catch (e) {
    await registrar('sem_resposta');
    throw new ErroApi(502, (e as { name?: string }).name === 'AbortError'
      ? 'O envio demorou demais e não foi confirmado. Confira no WhatsApp antes de mandar de novo.'
      : 'Não foi possível falar com o serviço de envio. Tente de novo em instantes.');
  } finally {
    clearTimeout(tempo);
  }

  if (status >= 200 && status < 300 && resposta?.ok === true && typeof resposta.wamid === 'string' && WAMID.test(resposta.wamid)) {
    await registrar('enviada');
    return { wamid: resposta.wamid };
  }
  await registrar('falhou');
  // Só o código da Meta (números e letras), nunca o resto da resposta.
  const codigo = resposta && resposta.ok === false && resposta.erro != null ? String(resposta.erro).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 20) : '';
  // 131047: a janela de 24 h fechou entre a última leitura e o envio.
  if (codigo === '131047') throw new ErroApi(409, MSG_FORA_DA_JANELA);
  throw new ErroApi(502, codigo ? `A Meta recusou o envio (código ${codigo}).` : 'O serviço de envio não confirmou a mensagem. Tente de novo em instantes.');
}

// ---- Foto, vídeo, áudio e documento pela Inbox (27/10) ----
// O arquivo vai ao receptor (POST /whatsapp/enviar-midia), que converte quando precisa (áudio gravado na tela vira
// mensagem de voz; vídeo fora de MP4 vira MP4), sobe na Meta, envia, guarda no Storage, grava no espelho e avisa a
// IA. Mesmas travas do texto: permissão, janela de 24 h, auditoria sem conteúdo.
const MB = 1024 * 1024;
export const MAX_MIDIA = 25 * MB;
const ENVIO_MIDIA_MS = 180000;
const ERRO_MIDIA: Record<string, string> = {
  grande_demais: 'Arquivo grande demais para o WhatsApp (foto até 5 MB vira documento; áudio e vídeo até 16 MB). Mande pelo celular.',
  arquivo_vazio: 'O arquivo chegou vazio. Escolha de novo.',
  conversao_falhou: 'Não consegui converter este arquivo para o WhatsApp. Tente outro formato ou mande pelo celular.',
  upload_falhou: 'A Meta não aceitou o arquivo. Tente de novo ou mande pelo celular.',
  sem_token: 'Este número ainda não tem o token da Meta cadastrado no painel.',
};

export async function enviarMidia(u: Usuario, numeroId: string, waId: string, arquivo: File | null, legenda: string, voz: boolean): Promise<{ wamid: string; tipo: string }> {
  validar(numeroId, waId);
  const banco = db(u);
  if (!pode(u, 'inbox.responder')) throw new ErroApi(403, 'Você não tem permissão para responder pelo painel nesta empresa.');
  if (!arquivo || typeof arquivo === 'string' || !arquivo.size) throw new ErroApi(400, 'Escolha o arquivo antes de enviar.');
  if (arquivo.size > MAX_MIDIA) throw new ErroApi(400, 'Arquivo acima de 25 MB: mande pelo celular.');
  const l = String(legenda ?? '').trim();
  if (l.length > 1024) throw new ErroApi(400, 'A legenda passou de 1.024 caracteres.');
  if (SO_COMANDO.test(l)) throw new ErroApi(400, MSG_COMANDO);

  const r = await consultar(() => banco.query(`select ultima_entrada_em from wa_conversas where numero_id = $1 and wa_id = $2`, [numeroId, waId]));
  if (!r.rowCount) throw new ErroApi(404, 'Conversa não encontrada.');
  const entrada = r.rows[0].ultima_entrada_em ? new Date(r.rows[0].ultima_entrada_em).getTime() : 0;
  if (!entrada) throw new ErroApi(409, 'Este contato ainda não escreveu para a empresa: a Meta só permite começar a conversa com modelo aprovado. Responda pelo celular.');
  if (Date.now() - entrada >= JANELA_MS) throw new ErroApi(409, MSG_FORA_DA_JANELA);

  const chave = process.env.RECEPTOR_CHAVE_INTERNA;
  if (!chave) throw new ErroApi(503, 'Envio pelo painel ainda não configurado (falta RECEPTOR_CHAVE_INTERNA na stack do painel).');

  const alvo = `${numeroId}:${waId.slice(-4)}`;
  const registrar = (resultado: string, tipo?: string) => auditar(central(), u, u.empresa!.id, 'enviar_midia', alvo, { resultado, tipo: tipo ?? null }).catch(() => undefined);
  const nome = String(arquivo.name || '').slice(0, 120);
  const mime = String(arquivo.type || 'application/octet-stream').slice(0, 100);
  const dados = Buffer.from(JSON.stringify({ phone_number_id: numeroId, to: waId, nome, legenda: l, por: u.nome, voz: Boolean(voz) })).toString('base64url');
  const ctrl = new AbortController();
  const tempo = setTimeout(() => ctrl.abort(), ENVIO_MIDIA_MS);
  let resposta: { ok?: unknown; wamid?: unknown; tipo?: unknown; erro?: unknown } | null = null;
  let status = 0;
  try {
    const x = await fetch(`${baseReceptor()}/whatsapp/enviar-midia`, {
      method: 'POST', signal: ctrl.signal, cache: 'no-store',
      headers: { 'content-type': mime, 'x-receptor-chave': chave, 'x-envio': dados },
      body: new Uint8Array(await arquivo.arrayBuffer()),
    });
    status = x.status;
    resposta = await x.json().catch(() => null);
  } catch (e) {
    await registrar('sem_resposta');
    throw new ErroApi(502, (e as { name?: string }).name === 'AbortError'
      ? 'O envio demorou demais e não foi confirmado. Confira no WhatsApp antes de mandar de novo.'
      : 'Não foi possível falar com o serviço de envio. Tente de novo em instantes.');
  } finally {
    clearTimeout(tempo);
  }
  if (status >= 200 && status < 300 && resposta?.ok === true && typeof resposta.wamid === 'string' && WAMID.test(resposta.wamid)) {
    const tipo = typeof resposta.tipo === 'string' ? resposta.tipo.replace(/[^a-z]/g, '').slice(0, 20) : 'document';
    await registrar('enviada', tipo);
    return { wamid: resposta.wamid, tipo };
  }
  await registrar('falhou');
  const codigo = resposta && resposta.ok === false && resposta.erro != null ? String(resposta.erro).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 30) : '';
  if (codigo === '131047') throw new ErroApi(409, MSG_FORA_DA_JANELA);
  if (ERRO_MIDIA[codigo]) throw new ErroApi(400, ERRO_MIDIA[codigo]);
  if (status === 413) throw new ErroApi(400, 'Arquivo grande demais para o serviço de envio.');
  throw new ErroApi(502, codigo ? `A Meta recusou o arquivo (código ${codigo}).` : 'O serviço de envio não confirmou o arquivo. Tente de novo em instantes.');
}

// ---- Quem atende: assumir e devolver para a Sara (fase 2.1, versão da Inbox) ----

const auditarDono = (u: Usuario, acao: string, numeroId: string, waId: string, extra?: Record<string, unknown>) =>
  auditar(central(), u, u.empresa!.id, acao, `${numeroId}:${waId.slice(-4)}`, extra).catch(() => undefined);

export type PrazoDono = '24h' | 'sempre';

// Assumir por 24 h (a Sara volta sozinha 24 h depois da última resposta da equipe) ou sempre (até alguém devolver).
// Devolver: a IA volta a responder; se a última mensagem é do contato, avisa a IA da empresa (crm_config
// "agente".avisos_url) para ela responder já. Só quem pode responder. Assumir só onde a IA respeita (agente.assumir).
export async function mudarDono(u: Usuario, numeroId: string, waId: string, dono: 'ia' | 'humano', prazo: PrazoDono = '24h'): Promise<Conversa> {
  validar(numeroId, waId);
  if (dono !== 'ia' && dono !== 'humano') throw new ErroApi(400, 'Escolha assumir ou devolver.');
  if (prazo !== '24h' && prazo !== 'sempre') throw new ErroApi(400, 'Escolha por 24 h ou sempre.');
  const banco = db(u);
  if (!pode(u, 'inbox.responder')) throw new ErroApi(403, 'Você não tem permissão para atender pelo painel nesta empresa.');
  const agente = await lerAgente(u);
  // A IA desta empresa ainda não consulta o dono da conversa: assumir não a calaria (27/10). Devolver continua, para
  // limpar conversa assumida antes.
  if (dono === 'humano' && !agente.assumir) throw new ErroApi(409, `A ${agente.nome} desta empresa ainda não respeita o Assumir. Responda pela conversa: ela fica quieta depois de cada resposta da equipe.`);
  const r = dono === 'humano'
    ? await consultar(() => banco.query(
      `update wa_conversas set dono = 'humano', dono_em = now(), dono_por = $3,
              dono_ate = case when $4 then null else now() + make_interval(hours => $5) end
        where numero_id = $1 and wa_id = $2 returning ultima_direcao`, [numeroId, waId, u.nome, prazo === 'sempre', ASSUMIR_HORAS()]))
    : await consultar(() => banco.query(
      `update wa_conversas set dono = 'ia', dono_em = now(), dono_por = $3, dono_ate = null
        where numero_id = $1 and wa_id = $2 and ${SQL_COM_EQUIPE} returning ultima_direcao`, [numeroId, waId, u.nome]));
  if (r.rowCount) {
    await auditarDono(u, dono === 'humano' ? 'assumir_conversa' : 'devolver_conversa', numeroId, waId, dono === 'humano' ? { prazo } : undefined);
    if (dono === 'ia' && r.rows[0].ultima_direcao === 'entrada') await avisarDevolvida(u, numeroId, waId, agente.avisosUrl);
  }
  return lerConversaResumo(u, numeroId, waId);
}

// O aviso é extra: sem o endereço, ou com o n8n fora, a IA responde na próxima mensagem do contato.
// O endereço é da empresa (crm_config "agente".avisos_url, 27/10): nunca um endereço único para todas, que mandaria
// o telefone do cliente de uma empresa para a IA de outra.
async function avisarDevolvida(u: Usuario, numeroId: string, waId: string, url: string | null) {
  if (!url) return;
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 3000);
  await fetch(url, {
    method: 'POST', signal: ctrl.signal,
    headers: { 'content-type': 'application/json', 'x-painel-segredo': await segredoN8n(u.empresa?.id) },
    body: JSON.stringify({ evento: 'conversa_devolvida', empresa: u.empresa!.id, numero_id: numeroId, wa_id: waId, por: u.nome }),
  }).catch(() => undefined).finally(() => clearTimeout(t));
}

// ---- Nome do contato corrigido pela equipe ----

const MAX_NOME = 80;

// Troca o nome que o painel mostra. Vazio volta ao nome da agenda do celular ou do perfil do WhatsApp.
// O nome do painel fica em wa_contatos.nome_painel (a sincronização da agenda não mexe nele) e cada troca vai para
// wa_contatos_nomes no banco da empresa. Quem também edita o CRM atualiza junto o contato do CRM com o mesmo
// telefone (pela API do CRM); empresa sem CRM no banco segue só com a Inbox.
export async function renomearContato(u: Usuario, numeroId: string, waId: string, nome: unknown): Promise<Conversa> {
  validar(numeroId, waId);
  const banco = db(u);
  if (!pode(u, 'inbox.responder')) throw new ErroApi(403, 'Você não tem permissão para editar contatos nesta empresa.');
  const n = String(nome ?? '').replace(/\s+/g, ' ').trim();
  if (n.length > MAX_NOME) throw new ErroApi(400, `O nome passou de ${MAX_NOME} caracteres.`);
  const novo = n || null;

  const anterior = await consultar(() => transacao(async (c) => {
    const a = await c.query(
      `select coalesce(nullif(k.nome_painel, ''), nullif(k.nome_salvo, ''), nullif(k.nome_perfil, '')) as nome
         from wa_conversas w left join wa_contatos k on k.numero_id = w.numero_id and k.wa_id = w.wa_id
        where w.numero_id = $1 and w.wa_id = $2`, [numeroId, waId]);
    if (!a.rowCount) throw new ErroApi(404, 'Conversa não encontrada.');
    await c.query(
      `insert into wa_contatos (numero_id, wa_id, nome_painel, nome_painel_em, nome_painel_por) values ($1, $2, $3, now(), $4)
       on conflict (numero_id, wa_id) do update set nome_painel = excluded.nome_painel, nome_painel_em = now(),
         nome_painel_por = excluded.nome_painel_por, atualizado_em = now()`, [numeroId, waId, novo, u.nome]);
    await c.query(`insert into wa_contatos_nomes (numero_id, wa_id, anterior, novo, por) values ($1, $2, $3, $4, $5)`,
      [numeroId, waId, a.rows[0].nome ?? null, novo, u.nome]);
    return (a.rows[0].nome as string | null) ?? null;
  }, banco));

  // Na auditoria central só a ação e o alvo; os nomes ficam no banco da empresa.
  await auditar(central(), u, u.empresa!.id, 'renomear_contato', `${numeroId}:${waId.slice(-4)}`, { limpou: !novo }).catch(() => undefined);
  if (novo && novo !== anterior) await atualizarNomeNoCrm(u, waId, novo);
  return lerConversaResumo(u, numeroId, waId);
}

async function atualizarNomeNoCrm(u: Usuario, waId: string, nome: string) {
  if (!pode(u, 'crm.editar')) return;
  try {
    const tel = normalizarTelefone(waId);
    const r = await db(u).query(
      `select id from contatos where not arquivado and ${SQL_MESMO_TELEFONE('telefone', 1, 2)} order by criado_em limit 1`,
      chaveTelefone(tel));
    if (r.rowCount) await api.atualizar(atorDe(u), 'contatos', String(r.rows[0].id), { nome });
  } catch (e) {
    // Empresa sem o CRM no banco (42P01) ou telefone fora do padrão: a troca na Inbox já valeu.
    if ((e as { code?: string }).code !== '42P01' && !(e instanceof ErroApi)) registrarErro('renomear contato no CRM', e);
  }
}
