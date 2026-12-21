'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import type { Cartao, Etapa, Evento, Quadro as TQuadro } from '@/lib/painel/crm';
import { anotarAtendimento } from '@/lib/painel/acoes';
import { carregarDetalhe, carregarPessoasDoCrm } from '@/lib/painel/leitura-cliente';
import type { PessoaCrm } from '@/lib/painel/crm';
import { Icone } from '@/components/Icone';
import { Acoes, EtapaPill, Relativo } from './Quadro';
import { cpfBonito, linkWhatsApp, telefoneBonito, type criarFormatos } from './util';
import { HistoricoPaciente } from './Historico';
import { ProtocoloRapido } from './Protocolo';
import { EtiquetasDoDetalhe, temEtiquetas } from './Etiquetas';
import { exigeLembrete, LembreteDoDetalhe } from './Lembrete';
import c from './crm.module.css';

type Fmt = ReturnType<typeof criarFormatos>;

export type DadosPassar = { topico: string; pessoa: { id: string; nome: string } | null; recado: string };

export function Detalhe({ cartao: k, quadro, fmt, podeArquivar, podeEditar, podeConferir, podeProtocolo = false, ocupado, onFechar, onMover, onAssunto, onArquivar, onErro, onAviso, passarAberto = false, onPassar, onEtiqueta, onLembrete }: {
  cartao: Cartao; quadro: TQuadro; fmt: Fmt; podeArquivar: boolean; podeEditar: boolean; podeConferir: boolean; podeProtocolo?: boolean; nome: string; ocupado: boolean;
  onFechar: () => void; onMover: (id: string, e: Etapa) => void;
  onAssunto: (id: string, t: string) => void; onArquivar: (id: string) => void; onErro: (t: string) => void; onAviso?: (t: string) => void;
  passarAberto?: boolean; onPassar?: (id: string, d: DadosPassar) => void; onEtiqueta?: (id: string, etiqueta: string) => void;
  onLembrete?: (id: string, d: { dia: string; pessoa: PessoaCrm }) => void;
}) {
  const comEtiquetas = temEtiquetas(quadro);
  const [passando, setPassando] = useState(passarAberto);
  const [eventos, setEventos] = useState<Evento[] | null>(null);
  // O quadro traz o resumo cortado; o texto inteiro chega com o detalhe.
  const [resumo, setResumo] = useState<string | null>(null);
  const [nota, setNota] = useState('');
  const [confirmarArquivo, setConfirmarArquivo] = useState(false);
  const [salvando, iniciar] = useTransition();
  const painel = useRef<HTMLElement>(null);

  // Recarrega o histórico quando o cartão muda (etapa, responsável, notas, etiquetas) e quando chega o cartão do
  // servidor (atualizado_em): a mudança feita na hora pela tela vem antes de a auditoria estar gravada.
  const assinatura = `${k.etapa}|${k.responsavel}|${k.notas}|${k.topico_id}|${(k.etiquetas ?? []).join(',')}|${k.atualizado_em}`;
  useEffect(() => {
    let vivo = true;
    carregarDetalhe(k.id).then((r) => {
      if (!vivo) return;
      if (r.ok) { setEventos(r.dados.eventos); setResumo(r.dados.cartao.resumo); }
      else onErro(r.erro);
    });
    return () => { vivo = false; };
  }, [k.id, assinatura, onErro]);

  // Foco só ao abrir (U1): com onFechar novo a cada desenho, o foco voltava ao painel no meio da nota.
  const fecharRef = useRef(onFechar);
  fecharRef.current = onFechar;
  useEffect(() => {
    painel.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') fecharRef.current(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [k.id]);

  const salvarNota = () => iniciar(async () => {
    const r = await anotarAtendimento(k.id, nota);
    if (!r.ok) { onErro(r.erro); return; }
    setEventos(r.dados.eventos);
    setNota('');
  });

  const wa = linkWhatsApp(k.telefone);
  const copiar = async (t: string) => { try { await navigator.clipboard.writeText(t); } catch { /* sem permissão: o texto continua selecionável */ } };

  return (
    <div className={c.fundoDetalhe} onClick={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <aside ref={painel} tabIndex={-1} role="dialog" aria-modal="true" className={c.detalhe} aria-label={`Atendimento de ${k.nome || 'contato sem nome'}`}>
        <header className={c.detTopo}>
          <div className={c.detTitulo}>
            {!comEtiquetas && <EtapaPill etapa={k.etapa} nome={quadro.etapas[k.etapa]} />}
            <h2>{k.nome || 'Contato sem nome'}</h2>
          </div>
          <button type="button" className={c.fechar} onClick={onFechar} aria-label="Fechar"><Icone nome="fechar" tamanho={18} /></button>
        </header>

        <div className={c.detCorpo}>
          {k.sombra && <p className={c.detSombra}>Cartão da Sara nova no modo sombra: ela não respondeu o paciente. Serve para conferir o que ela teria feito.</p>}

          <section className={c.detBloco}>
            <h3 className={c.rotuloSec}>Contato</h3>
            <div className={c.detLinhas}>
              {k.telefone && (
                <div className={c.detLinha}>
                  <span className={c.metaRot}>Telefone</span>
                  <span className={c.mono}>{telefoneBonito(k.telefone)}</span>
                  <button type="button" className={c.linkBotao} onClick={() => copiar(k.telefone ?? '')}>Copiar</button>
                  {wa && <a className={c.linkBotao} href={wa} target="_blank" rel="noreferrer"><Icone nome="conversa" tamanho={13} /> Abrir no WhatsApp</a>}
                  <a className={c.linkBotao} href={`/inbox?tel=${String(k.telefone).replace(/\D/g, '')}`} data-abrir-inbox><Icone nome="inbox" tamanho={13} /> Abrir na Inbox</a>
                </div>
              )}
              {k.documento && <div className={c.detLinha}><span className={c.metaRot}>CPF</span><span className={c.mono}>{cpfBonito(k.documento)}</span></div>}
              {k.lead && <div className={c.detLinha}><span className={c.metaRot}>Funil</span><span>Ligado a uma oportunidade</span></div>}
            </div>
          </section>

          {/* Acompanhamento de protocolo direto no cartão (15/10): a situação do contato deste atendimento. */}
          {podeProtocolo && k.contato_id && !k.sombra && (
            <section className={c.detBloco} data-protocolo-cartao>
              <h3 className={c.rotuloSec}>Protocolo</h3>
              <ProtocoloRapido alvo={{ id: k.contato_id }} fuso={quadro.fuso} podeEditar={podeEditar} onErro={onErro} onAviso={onAviso ?? (() => undefined)} />
            </section>
          )}

          <section className={c.detBloco}>
            <h3 className={c.rotuloSec}>O que foi pedido</h3>
            <p className={c.detResumo}>{(resumo ?? k.resumo) || 'Sem resumo.'}</p>
            <p className={c.detMeta}>
              Aberto {fmt.quando(k.aberto_em)}{k.aberto_por ? ` por ${k.aberto_por}` : ''}
              {k.etapa !== 'finalizado' ? <> · <Relativo de={k.aberto_em} /></> : k.finalizado_em ? ` · finalizado ${fmt.quando(k.finalizado_em)}` : ''}
              {k.responsavel ? ` · responsável ${k.responsavel}` : ''}
            </p>
          </section>

          {(exigeLembrete(quadro, k.topico_id) || k.lembrar_em) && (
            <LembreteDoDetalhe key={`${k.id}|${k.lembrar_em}|${k.responsavel}`} k={k} quadro={quadro} podeEditar={podeEditar && Boolean(onLembrete)} ocupado={ocupado}
              onErro={onErro} onSalvar={onLembrete ?? (() => undefined)} />
          )}

          <section className={c.detBloco}>
            <h3 className={c.rotuloSec}>Andamento</h3>
            {comEtiquetas
              ? <div data-etiquetas-detalhe><EtiquetasDoDetalhe k={k} quadro={quadro} ocupado={ocupado} podeEditar={podeEditar && Boolean(onEtiqueta)} onEtiqueta={onEtiqueta ?? (() => undefined)} /></div>
              : podeEditar && <Acoes k={k} quadro={quadro} ocupado={ocupado} onMover={onMover} />}
            <div className={c.detCampos}>
              {!comEtiquetas && <label className={c.campo}>
                <span>Etapa</span>
                <select id="det-etapa" value={k.etapa} disabled={ocupado || !podeEditar || k.sombra} onChange={(e) => onMover(k.id, e.target.value as Etapa)}>
                  {(Object.keys(quadro.etapas) as Etapa[]).map((e) => <option key={e} value={e}>{quadro.etapas[e]}</option>)}
                </select>
              </label>}
              <label className={c.campo}>
                <span>{comEtiquetas ? 'Coluna' : 'Assunto'}</span>
                <select id="det-assunto" value={k.topico_id ?? ''} disabled={ocupado || !podeEditar} onChange={(e) => onAssunto(k.id, e.target.value)}>
                  {!k.topico_id && <option value="">Sem assunto</option>}
                  {quadro.topicos.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                </select>
              </label>
            </div>
            {podeEditar && onPassar && !k.sombra && !comEtiquetas && (passando
              ? <Passar k={k} quadro={quadro} ocupado={ocupado} onErro={onErro} onCancelar={() => setPassando(false)} onPassar={(d) => onPassar(k.id, d)} />
              : <button type="button" id="det-passar" className={c.acaoSec} data-passar disabled={ocupado} onClick={() => setPassando(true)}>
                  <Icone nome="passar" tamanho={13} /> Passar para…
                </button>)}
          </section>

          <section className={c.detBloco}>
            <h3 className={c.rotuloSec}>Histórico e notas</h3>
            {eventos === null ? <p className={c.detMeta}>Carregando…</p> : (
              <ol className={c.historico}>
                {eventos.map((ev, i) => (
                  <li key={i} className={ev.tipo === 'nota' ? c.evNota : c.evAcao}>
                    <span className={c.evQuando}>{fmt.quando(ev.quando)}</span>
                    <span className={c.evTexto}>{ev.tipo === 'nota' ? <><strong>{ev.quem || 'Nota'}:</strong> {ev.texto}</> : <>{ev.texto}{ev.quem ? ` · ${ev.quem}` : ''}</>}</span>
                  </li>
                ))}
              </ol>
            )}
            {podeEditar && <form className={c.formNota} onSubmit={(e) => { e.preventDefault(); if (nota.trim()) salvarNota(); }}>
              <label className={c.visivelLeitor} htmlFor="nova-nota">Nova nota interna</label>
              <textarea id="nova-nota" value={nota} onChange={(e) => setNota(e.target.value)} rows={3} maxLength={4000}
                placeholder="Nota interna (o paciente não vê)" />
              <button type="submit" className={c.acaoPri} disabled={salvando || !nota.trim()}>{salvando ? 'Salvando…' : 'Salvar nota'}</button>
            </form>}
          </section>

          {k.contato_id && (
            <section className={c.detBloco}>
              <HistoricoPaciente key={k.contato_id} contatoId={k.contato_id} fmt={fmt} podeConferir={podeConferir} compacto onErro={onErro} />
            </section>
          )}

          {podeArquivar && (
            <section className={c.detBloco}>
              {!confirmarArquivo ? (
                <button type="button" className={c.botaoPerigo} onClick={() => setConfirmarArquivo(true)} disabled={ocupado}>
                  <Icone nome="arquivo" tamanho={15} /> Arquivar atendimento
                </button>
              ) : (
                <div className={c.confirmar}>
                  <span>Arquivar tira o cartão do quadro. Ele continua guardado no banco.</span>
                  <div className={c.acoes}>
                    <button type="button" className={c.acaoSec} onClick={() => setConfirmarArquivo(false)}>Cancelar</button>
                    <button type="button" className={c.botaoPerigoCheio} onClick={() => onArquivar(k.id)} disabled={ocupado}>Arquivar</button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}

// "Passar para…" (11/10): o paciente falou com a pessoa errada (ex.: a Amanda recebeu um assunto da Dra. Ariane).
// Escolhe o assunto (coluna) e, se quiser, a pessoa: o cartão volta para "aguardando" e o aviso vai para quem recebe.
function Passar({ k, quadro, ocupado, onErro, onCancelar, onPassar }: {
  k: Cartao; quadro: TQuadro; ocupado: boolean; onErro: (t: string) => void; onCancelar: () => void; onPassar: (d: DadosPassar) => void;
}) {
  const [pessoas, setPessoas] = useState<PessoaCrm[] | null>(null);
  const outro = quadro.topicos.find((t) => t.id !== k.topico_id)?.id ?? '';
  const [topico, setTopico] = useState(outro);
  const [mexeuNoAssunto, setMexeuNoAssunto] = useState(false);
  const [pessoa, setPessoa] = useState('');
  const [recado, setRecado] = useState('');
  useEffect(() => {
    let vivo = true;
    carregarPessoasDoCrm().then((r) => { if (!vivo) return; if (r.ok) setPessoas(r.dados); else { setPessoas([]); onErro(r.erro); } });
    return () => { vivo = false; };
  }, [onErro]);
  // Escolheu a pessoa e ela cuida de um assunto só: o assunto vem junto (dá para trocar).
  const escolherPessoa = (id: string) => {
    setPessoa(id);
    const p = pessoas?.find((x) => x.id === id);
    if (p && !mexeuNoAssunto && p.assuntos?.length === 1 && quadro.topicos.some((t) => t.id === p.assuntos![0])) setTopico(p.assuntos[0]);
  };
  const escolhida = pessoas?.find((x) => x.id === pessoa) ?? null;
  const mesmoLugar = topico === k.topico_id && !escolhida;
  return (
    <form className={c.passar} aria-label="Passar para" onSubmit={(e) => {
      e.preventDefault();
      if (!topico || mesmoLugar) return;
      onPassar({ topico, pessoa: escolhida ? { id: escolhida.id, nome: escolhida.nome } : null, recado: recado.trim() });
    }}>
      <div className={c.detCampos}>
        <label className={c.campo}>
          <span>Passar para o assunto</span>
          <select id="passar-assunto" value={topico} onChange={(e) => { setTopico(e.target.value); setMexeuNoAssunto(true); }} required>
            {quadro.topicos.map((t) => <option key={t.id} value={t.id}>{t.nome}{t.id === k.topico_id ? ' (atual)' : ''}</option>)}
          </select>
        </label>
        <label className={c.campo}>
          <span>Pessoa (opcional)</span>
          <select id="passar-pessoa" value={pessoa} onChange={(e) => escolherPessoa(e.target.value)} disabled={pessoas === null}>
            <option value="">{pessoas === null ? 'Carregando…' : 'Quem cuida do assunto'}</option>
            {(pessoas ?? []).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </label>
      </div>
      <label className={c.campo}>
        <span>Recado (opcional, fica nas notas)</span>
        <textarea id="passar-recado" rows={2} maxLength={1000} value={recado} onChange={(e) => setRecado(e.target.value)} placeholder="Ex.: paciente pediu para falar com a doutora sobre o retorno" />
      </label>
      <p className={c.passarDica}>O cartão volta para &quot;aguardando&quot; e quem recebe é avisado. Fica registrado que foi você quem passou.</p>
      <div className={c.acoes}>
        <button type="button" className={c.acaoSec} onClick={onCancelar}>Cancelar</button>
        <button type="submit" className={c.acaoPri} disabled={ocupado || !topico || mesmoLugar}>Passar</button>
      </div>
    </form>
  );
}
