'use client';

import { useEffect, useRef, useState } from 'react';
import type { Conversa, Duvida, InicioDuvidas } from '@/lib/painel/duvidas';
import type { TipoRelatorio } from '@/lib/relatorios';
import { abrirConversa, arquivarConversa, perguntarDuvida, renomearConversa } from '@/lib/painel/acoes-duvidas';
import { Relatorios } from './Relatorios';
import s from './duvidas.module.css';

const FUSO = 'America/Sao_Paulo';
const hora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: FUSO });
const dia = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: FUSO });

// Aba Dúvidas (módulo duvidas): a pessoa pergunta, o agente da empresa responde. Enter envia; Shift+Enter quebra a linha.
// Conversas (17/12): coluna à esquerda com as conversas da pessoa (no celular, um menu), "Nova conversa", renomear e
// arquivar; abre na última usada. O master vê as de todos, com o nome de quem perguntou, e só lê as dos outros.
// Com a configuração "relatorios" (16/12), aparecem as sub-abas Perguntas e Relatórios.
export function Duvidas({ empresa, inicial, valores, tiposRelatorio = null }: { empresa: string; inicial: InicioDuvidas; valores: boolean; tiposRelatorio?: TipoRelatorio[] | null }) {
  const [aba, setAba] = useState<'perguntas' | 'relatorios'>('perguntas');
  const comRelatorios = Boolean(tiposRelatorio?.length);
  const [conversas, setConversas] = useState<Conversa[]>(inicial.conversas);
  const [aberta, setAberta] = useState<string | null>(inicial.aberta);
  const [lista, setLista] = useState<Duvida[]>(inicial.mensagens);
  const [carregando, setCarregando] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [nome, setNome] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const fim = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const atual = conversas.find((c) => c.id === aberta) ?? null;
  const soLeitura = Boolean(atual && !atual.minha);
  const ocupado = Boolean(enviando || carregando);

  useEffect(() => { if (aba === 'perguntas') fim.current?.scrollIntoView({ block: 'end' }); }, [lista.length, enviando, aba, aberta]);

  const sair = () => { window.location.href = '/entrar?motivo=sessao&volta=/duvidas'; };

  async function abrir(id: string) {
    setMenu(false);
    if (id === aberta || ocupado) return;
    setCarregando(id); setErro(null); setNome(null);
    const r = await abrirConversa(id);
    setCarregando(null);
    if (r.ok) { setAberta(id); setLista(r.dados); }
    else if (r.sair) sair();
    else setErro(r.erro);
  }

  function nova() {
    setMenu(false);
    if (ocupado) return;
    setAberta(null); setLista([]); setErro(null); setNome(null);
    window.setTimeout(() => campo.current?.focus(), 0);
  }

  async function enviar() {
    const t = texto.trim();
    if (!t || ocupado || soLeitura) return;
    setEnviando(t); setErro(null); setTexto('');
    const r = await perguntarDuvida(t, aberta);
    setEnviando(null);
    if (r.ok) {
      const c = r.dados.conversa;
      setAberta(c.id);
      setLista((l) => [...l, r.dados.duvida]);
      setConversas((cs) => [c, ...cs.filter((x) => x.id !== c.id)]);
    } else if (r.sair) sair();
    else { setErro(r.erro); setTexto(t); }
  }

  async function salvarNome() {
    if (!atual || nome === null) return;
    const r = await renomearConversa(atual.id, nome);
    if (r.ok) { setConversas((cs) => cs.map((x) => (x.id === r.dados.id ? r.dados : x))); setNome(null); setErro(null); }
    else if (r.sair) sair();
    else setErro(r.erro);
  }

  async function arquivar() {
    if (!atual || ocupado) return;
    const r = await arquivarConversa(atual.id);
    if (r.ok) { setConversas((cs) => cs.filter((x) => x.id !== atual.id)); nova(); }
    else if (r.sair) sair();
    else setErro(r.erro);
  }

  return (
    <div className={s.tela}>
      <header>
        <p className={s.rotulo}>{empresa}</p>
        <h1 className={s.titulo}>Dúvidas</h1>
        <p className={s.sub}>
          Pergunte sobre os sistemas da {empresa}. As respostas vêm do agente da empresa e cada pessoa vê só as próprias conversas.
          {!valores && ' Valores e preços não aparecem para o seu acesso.'}
        </p>
        {comRelatorios && (
          <div className={s.abas} role="tablist" aria-label="Dúvidas">
            <button type="button" role="tab" id="aba-perguntas" aria-selected={aba === 'perguntas'} aria-controls="painel-perguntas" className={s.aba}
              onClick={() => setAba('perguntas')} data-aba="perguntas">Perguntas</button>
            <button type="button" role="tab" id="aba-relatorios" aria-selected={aba === 'relatorios'} aria-controls="painel-relatorios" className={s.aba}
              onClick={() => setAba('relatorios')} data-aba="relatorios">Relatórios</button>
          </div>
        )}
      </header>

      {comRelatorios && (
        <div id="painel-relatorios" role="tabpanel" aria-labelledby="aba-relatorios" hidden={aba !== 'relatorios'}>
          <Relatorios tipos={tiposRelatorio!} ativa={aba === 'relatorios'} />
        </div>
      )}

      <div className={s.painel} id="painel-perguntas" role={comRelatorios ? 'tabpanel' : undefined} aria-labelledby={comRelatorios ? 'aba-perguntas' : undefined} hidden={aba !== 'perguntas'}>
      <div className={s.conversas}>
        {menu && <div className={s.fundo} onClick={() => setMenu(false)} aria-hidden="true" />}
        <aside className={s.coluna} data-conversas data-aberta={menu || undefined} aria-label="Conversas">
          <button type="button" className={s.nova} onClick={nova} disabled={ocupado} data-nova-conversa>+ Nova conversa</button>
          {!conversas.length && <div className={s.semConversa}>Nenhuma conversa ainda.</div>}
          <nav className={s.itens}>
            {conversas.map((c) => (
              <button key={c.id} type="button" className={s.conversa} aria-current={c.id === aberta || undefined} disabled={ocupado && c.id !== aberta}
                onClick={() => void abrir(c.id)} data-conversa={c.id}>
                <span className={s.conversaTitulo}>{c.titulo}</span>
                <span className={s.conversaInfo}>{!c.minha && c.usuario_nome ? `${c.usuario_nome} · ` : ''}{carregando === c.id ? 'Abrindo…' : dia(c.atualizado_em)}</span>
              </button>
            ))}
          </nav>
        </aside>

        <section className={s.chat}>
          <div className={s.chatTopo}>
            <button type="button" className={s.menuBotao} onClick={() => setMenu(true)} data-abrir-conversas aria-label="Abrir as conversas">☰ Conversas</button>
            {nome !== null && atual ? (
              <form className={s.renomear} onSubmit={(e) => { e.preventDefault(); void salvarNome(); }}>
                <input className={s.campoNome} value={nome} maxLength={80} autoFocus onChange={(e) => setNome(e.target.value)} data-conversa-nome aria-label="Nome da conversa" />
                <button type="submit" className={s.botaoSec} data-conversa-salvar>Salvar</button>
                <button type="button" className={s.botaoSec} onClick={() => setNome(null)}>Cancelar</button>
              </form>
            ) : (
              <>
                <h2 className={s.chatTitulo} data-conversa-titulo>{atual ? atual.titulo : 'Nova conversa'}</h2>
                {atual?.minha && (
                  <span className={s.chatAcoes}>
                    <button type="button" className={s.botaoSec} onClick={() => setNome(atual.titulo)} disabled={ocupado} data-conversa-renomear>Renomear</button>
                    <button type="button" className={s.botaoSec} onClick={() => void arquivar()} disabled={ocupado} data-conversa-arquivar>Arquivar</button>
                  </span>
                )}
              </>
            )}
          </div>
          {soLeitura && <div className={s.leitura} data-so-leitura>Conversa de {atual!.usuario_nome ?? 'outra pessoa'}. Só leitura.</div>}

          <div className={s.lista} data-duvidas-lista>
            {!lista.length && !enviando && <div className={s.vazio}>{aberta ? 'Nenhuma pergunta nesta conversa.' : 'Escreva a primeira pergunta aqui embaixo para começar uma conversa.'}</div>}
            {lista.map((d) => (
              <div key={d.id} className={s.par} data-duvida={d.id}>
                <div className={s.pergunta} data-pergunta>
                  <div className={s.texto}>{d.pergunta}</div>
                  <div className={s.hora}>{hora(d.criado_em)}</div>
                </div>
                <div className={d.erro ? s.respostaErro : s.resposta} data-resposta data-erro={d.erro ?? undefined}>
                  <div className={s.texto}>{d.resposta ?? 'Sem resposta.'}</div>
                  {d.respondido_em && <div className={s.hora}>{hora(d.respondido_em)}</div>}
                </div>
              </div>
            ))}
            {enviando && (
              <div className={s.par}>
                <div className={s.pergunta}><div className={s.texto}>{enviando}</div></div>
                <div className={s.resposta} data-pensando><div className={s.pensando}>Procurando a resposta…</div></div>
              </div>
            )}
            <div ref={fim} />
          </div>

          {!soLeitura && (
            <form className={s.envio} onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
              {erro && <div className={s.erro} role="alert" data-duvida-erro>{erro}</div>}
              <div className={s.linha}>
                <textarea ref={campo} className={s.campo} data-duvida-texto value={texto} rows={2} maxLength={2000} placeholder="Escreva a sua dúvida. Enter envia; Shift+Enter quebra a linha."
                  onChange={(e) => setTexto(e.target.value)} disabled={Boolean(enviando)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void enviar(); } }} />
                <button type="submit" className={s.botao} data-duvida-enviar disabled={!texto.trim() || ocupado}>Enviar</button>
              </div>
            </form>
          )}
          {soLeitura && erro && <div className={s.erro} role="alert">{erro}</div>}
        </section>
      </div>
      </div>
    </div>
  );
}
