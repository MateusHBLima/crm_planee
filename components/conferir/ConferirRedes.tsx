'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FalaConferencia, FilaConferencias, ItemConferencia } from '@/lib/painel/conferencias';
import { carregarConferencias, carregarConversaConferencia } from '@/lib/painel/leitura-cliente';
import { conferirResposta } from '@/lib/painel/acoes-inbox';
import { Esqueleto } from '@/components/Esqueleto';
import { NOME_REDE } from '@/components/inbox/InboxRede';
import { avisarTotalConferir } from './ContadorConferir';
import c from './conferir.module.css';

// Conferir redes (23/12): cada resposta da IA nos directs e comentários, da mais antiga para a mais nova. "Tudo certo"
// tira da lista; "Precisa ajustar" pede o que mudar e tira também. Em Conferidos dá para rever e devolver. Um item que
// está com texto sendo escrito nunca some sozinho: a atualização automática só acrescenta e mantém os abertos.

const ATUALIZA_MS = 60_000;
type Ver = 'pendentes' | 'conferidos' | 'ajustar';
type Tipo = '' | 'direct' | 'comentario';
const SITUACAO: Record<ItemConferencia['situacao'], string> = {
  enviado: 'Enviado', so_curtir: 'Só curtiu, não respondeu', sem_resposta: 'Escolheu não responder',
  em_revisao: 'Ficou em revisão, não enviado', falhou: 'Falhou, não enviado', sombra: 'Modo sombra, não enviado',
};
const sair = () => { window.location.href = `/entrar?motivo=sessao&volta=${encodeURIComponent(window.location.pathname)}`; };

export function ConferirRedes() {
  const [ver, setVer] = useState<Ver>('pendentes');
  const [tipo, setTipo] = useState<Tipo>('');
  const [fila, setFila] = useState<FilaConferencias | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [lendo, setLendo] = useState(false);
  const filtro = useRef('');
  filtro.current = `${ver}|${tipo}`;

  const ler = useCallback(async (juntar = false) => {
    const pedido = `${ver}|${tipo}`;
    const r = await carregarConferencias({ ver, tipo: tipo || undefined });
    if (filtro.current !== pedido) return;
    setLendo(false);
    if (!r.ok) { if (r.sair) sair(); else setErro(r.erro); return; }
    setErro(null);
    avisarTotalConferir(r.dados.total);
    // Atualização automática: os itens que já estão na tela ficam (a pessoa pode estar escrevendo num deles).
    setFila((f) => {
      if (!juntar || !f) return r.dados;
      const novos = new Map(r.dados.itens.map((x) => [x.id, x]));
      const ja = new Set(f.itens.map((x) => x.id));
      return { ...r.dados, itens: [...f.itens.map((x) => novos.get(x.id) ?? x), ...r.dados.itens.filter((x) => !ja.has(x.id))] };
    });
  }, [ver, tipo]);

  useEffect(() => { setLendo(true); setFila((f) => (f ? { ...f, itens: [], mais: false } : f)); void ler(); }, [ler]);
  useEffect(() => {
    if (ver !== 'pendentes') return;
    const t = window.setInterval(() => { if (!document.hidden) void ler(true); }, ATUALIZA_MS);
    return () => window.clearInterval(t);
  }, [ler, ver]);
  useEffect(() => {
    if (!aviso) return;
    const t = window.setTimeout(() => setAviso(null), 3500);
    return () => window.clearTimeout(t);
  }, [aviso]);

  const quando = useMemo(() => {
    const f = new Intl.DateTimeFormat('pt-BR', { timeZone: fila?.fuso ?? 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return (iso: string | null) => (iso ? f.format(new Date(iso)) : '');
  }, [fila?.fuso]);

  if (!fila) return erro ? <div className={c.tela}><h1 className={c.titulo}>Conferir redes</h1><p className={c.erro} role="alert">{erro}</p></div> : <Esqueleto titulo="Conferir redes" />;

  const tirar = (item: ItemConferencia, total: number, texto: string) => {
    const sobra = fila.itens.filter((x) => x.id !== item.id);
    const d = ver === 'pendentes' ? -1 : 1;
    setFila({ ...fila, itens: sobra, total, directs: fila.directs + (item.tipo === 'direct' ? d : 0), comentarios: fila.comentarios + (item.tipo === 'comentario' ? d : 0) });
    avisarTotalConferir(total);
    setAviso(texto); setErro(null);
    if (sobra.length < 10 && fila.mais) void ler(true);
  };
  const doFiltro = tipo === 'direct' ? fila.directs : tipo === 'comentario' ? fila.comentarios : fila.total;

  return (
    <div className={c.tela} data-conferir>
      <div className={c.topo}>
        <div>
          <h1 className={c.titulo}>Conferir redes</h1>
          <p className={c.sub}>
            {!fila.instalado ? 'A conferência ainda não foi instalada no banco desta empresa.'
              : fila.total === 0 ? `Tudo conferido. As próximas respostas de ${fila.agente} aparecem aqui.`
              : `${fila.total === 1 ? 'Falta 1 resposta' : `Faltam ${fila.total} respostas`} de ${fila.agente}. O que você confere sai da lista.`}
          </p>
        </div>
        <button type="button" className={c.botaoSec} onClick={() => void ler()}>Atualizar</button>
      </div>

      <div className={c.filtros}>
        <div className={c.grupo} role="group" aria-label="O que mostrar">
          {([['pendentes', `A conferir (${fila.total})`], ['conferidos', 'Já conferidos'], ['ajustar', 'Precisam ajuste']] as [Ver, string][]).map(([id, nome]) => (
            <button key={id} type="button" className={c.chip} aria-pressed={ver === id} data-ver={id} onClick={() => setVer(id)}>{nome}</button>
          ))}
        </div>
        <div className={c.grupo} role="group" aria-label="Direct ou comentário">
          {([['', 'Tudo'], ['direct', 'Directs'], ['comentario', 'Comentários']] as [Tipo, string][]).map(([id, nome]) => (
            <button key={id} type="button" className={c.chip} aria-pressed={tipo === id} data-tipo={id || 'tudo'} onClick={() => setTipo(id)}>
              {nome}{ver === 'pendentes' && id ? ` (${id === 'direct' ? fila.directs : fila.comentarios})` : ''}
            </button>
          ))}
        </div>
      </div>

      {erro && <p className={c.erro} role="alert">{erro}</p>}
      {fila.itens.length > 0 ? (
        <ul className={c.lista}>
          {fila.itens.map((x) => <Item key={x.id} x={x} agente={fila.agente} quando={quando} onSaiu={tirar} onErro={setErro} />)}
        </ul>
      ) : lendo ? <p className={c.meta}>Carregando…</p> : fila.instalado && !(ver === 'pendentes' && doFiltro > 0) && (
        <p className={c.vazio}>{ver === 'pendentes' ? 'Nada para conferir aqui.' : ver === 'ajustar' ? 'Nenhum pedido de ajuste ainda.' : 'Nada conferido ainda.'}</p>
      )}
      {fila.mais && <p className={c.meta}>{ver === 'pendentes' ? 'Mostrando as 50 mais antigas. As próximas entram conforme você confere.' : 'Mostrando as 50 mais novas.'}</p>}
      {aviso && <p className={c.aviso} role="status">{aviso}</p>}
    </div>
  );
}

function Item({ x, agente, quando, onSaiu, onErro }: {
  x: ItemConferencia; agente: string; quando: (iso: string | null) => string;
  onSaiu: (x: ItemConferencia, total: number, aviso: string) => void; onErro: (t: string | null) => void;
}) {
  const [salvando, setSalvando] = useState(false);
  const [escrevendo, setEscrevendo] = useState(false);
  const [ajuste, setAjuste] = useState('');
  const [falas, setFalas] = useState<FalaConferencia[] | null>(null);
  const [aberta, setAberta] = useState(false);
  const quem = x.nome || (x.usuario ? `@${x.usuario}` : 'Pessoa sem nome');
  const enviou = x.situacao === 'enviado';

  async function marcar(resultado: 'certo' | 'ajustar' | null) {
    if (salvando || (resultado === 'ajustar' && !ajuste.trim())) return;
    setSalvando(true); onErro(null);
    const r = await conferirResposta(x.id, resultado, ajuste).catch(() => ({ ok: false as const, erro: 'Sem conexão agora. Tente de novo.', sair: false }));
    setSalvando(false);
    if (!r.ok) { if (r.sair) sair(); else onErro(r.erro); return; }
    onSaiu(x, r.dados.total, resultado === 'certo' ? 'Conferido.' : resultado === 'ajustar' ? 'Ajuste anotado.' : 'Voltou para a lista.');
  }
  async function verConversa() {
    if (aberta) { setAberta(false); return; }
    setAberta(true);
    if (falas) return;
    const r = await carregarConversaConferencia(x.id);
    if (r.ok) setFalas(r.dados.falas); else { setAberta(false); onErro(r.erro); }
  }

  return (
    <li className={c.item} data-item={x.id} data-situacao={x.situacao}>
      <div className={c.itemTopo}>
        <span className={c.tag}>{x.tipo === 'direct' ? 'Direct' : 'Comentário'} · {NOME_REDE[x.rede] ?? x.rede}</span>
        <span className={c.selo} data-enviou={enviou ? 'sim' : 'nao'}>{SITUACAO[x.situacao]}</span>
        <span className={c.quando}>{quando(x.em)}</span>
      </div>
      {x.tipo === 'comentario' && (x.post_titulo || x.post_url) && (
        <p className={c.post}>No post: {x.post_url ? <a href={x.post_url} target="_blank" rel="noopener noreferrer">{x.post_titulo || 'abrir o post'}</a> : x.post_titulo}</p>
      )}
      <Fala quem={quem} extra={x.nome && x.usuario ? `@${x.usuario}` : ''} texto={x.mensagem ?? '(sem texto)'} de="pessoa" />
      {x.resposta && <Fala quem={agente} extra={x.tipo === 'comentario' ? 'resposta pública' : ''} texto={x.resposta} de="ia" />}
      {x.direct && <Fala quem={agente} extra="no direct" texto={x.direct} de="ia" />}
      {!x.resposta && !x.direct && <p className={c.semResposta}>{agente} não escreveu resposta.</p>}
      {x.motivo && <p className={c.meta}>Motivo: {x.motivo}</p>}
      {x.tem_conversa && (
        <button type="button" className={c.link} aria-expanded={aberta} onClick={() => void verConversa()} data-ver-conversa>{aberta ? 'Fechar a conversa' : 'Ver a conversa'}</button>
      )}
      {aberta && (
        <div className={c.conversa} data-conversa>
          {!falas ? <p className={c.meta}>Carregando…</p> : falas.map((f) => (
            <p key={f.id} className={c.linha} data-de={f.de}><strong>{f.de === 'pessoa' ? quem : f.de === 'ia' ? agente : 'Equipe'}</strong> <span>{quando(f.em)}</span><br />{f.texto}</p>
          ))}
        </div>
      )}

      {x.resultado ? (
        <div className={c.feito}>
          <p className={c.meta}><strong>{x.resultado === 'certo' ? 'Tudo certo' : 'Precisa ajustar'}</strong> · {x.conferido_por ?? 'equipe'}, {quando(x.conferido_em)}</p>
          {x.ajuste && <p className={c.ajuste}>{x.ajuste}</p>}
          <button type="button" className={c.link} disabled={salvando} onClick={() => void marcar(null)} data-devolver>Voltar para a lista</button>
        </div>
      ) : escrevendo ? (
        <form className={c.form} onSubmit={(e) => { e.preventDefault(); void marcar('ajustar'); }}>
          <label htmlFor={`ajuste-${x.id}`}>O que precisa mudar?</label>
          <textarea id={`ajuste-${x.id}`} autoFocus rows={3} maxLength={2000} value={ajuste} onChange={(e) => setAjuste(e.target.value)} placeholder="Ex.: tirar a primeira frase e ser mais acolhedora" />
          <div className={c.acoes}>
            <button type="submit" className={c.botaoPri} disabled={salvando || !ajuste.trim()} data-salvar-ajuste>{salvando ? 'Salvando…' : 'Salvar ajuste'}</button>
            <button type="button" className={c.botaoSec} disabled={salvando} onClick={() => setEscrevendo(false)}>Cancelar</button>
          </div>
        </form>
      ) : (
        <div className={c.acoes}>
          <button type="button" className={c.botaoPri} disabled={salvando} onClick={() => void marcar('certo')} data-certo>{salvando ? 'Salvando…' : 'Tudo certo'}</button>
          <button type="button" className={c.botaoSec} disabled={salvando} onClick={() => setEscrevendo(true)} data-ajustar>Precisa ajustar</button>
        </div>
      )}
    </li>
  );
}

function Fala({ quem, extra, texto, de }: { quem: string; extra: string; texto: string; de: 'pessoa' | 'ia' }) {
  return (
    <div className={c.fala} data-de={de}>
      <span className={c.falaQuem}>{quem}{extra && <small> {extra}</small>}</span>
      <p>{texto}</p>
    </div>
  );
}
