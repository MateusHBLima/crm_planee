'use client';

import { useEffect, useRef, useState } from 'react';
import type { Cartao, Etapa, Quadro as TQuadro } from '@/lib/painel/crm';
import { Icone } from '@/components/Icone';
import type { Origem } from './Crm';
import { BotaoEtiqueta, ChipsEtiquetas, temEtiquetas } from './Etiquetas';
import { SeloLembrete } from './Lembrete';
import { atraso, casaBusca, duracao, ha, nomeBonito, type Atraso, type criarFormatos } from './util';
import c from './crm.module.css';

type Fmt = ReturnType<typeof criarFormatos>;

// Fase (13/10): com uma fase escolhida, o quadro mostra só os cartões dela (finalizado mostra os finalizados, mesmo
// com "Mostrar finalizados" desligado).
// "esperando" (14/10): cartões abertos pela IA que ninguém da equipe respondeu ainda (Cartao.esperandoEquipe).
// "respondido" (14/10): cartões em aberto em que a equipe já respondeu o contato, para lembrar de finalizar.
export type Fase = Etapa | 'todas' | 'esperando' | 'respondido';
export function filtrar(cartoes: Cartao[], busca: string, origem: Origem, verFinal: boolean, fase: Fase = 'todas') {
  return cartoes.filter((k) =>
    (fase === 'todas' ? (verFinal || k.etapa !== 'finalizado') : fase === 'esperando' ? k.esperandoEquipe === true : fase === 'respondido' ? k.respondidoEquipe === true : k.etapa === fase)
    && (origem === 'todos' || (origem === 'sombra') === k.sombra)
    && casaBusca(busca, [k.nome, k.telefone, k.documento, k.resumo, k.responsavel]));
}

// Em cada coluna: aguardando e em atendimento juntos, por ordem de chegada (o mais antigo em cima), para que
// assumir não tire o cartão do lugar (09/10: o cartão "pulava" para baixo ao assumir). Depois os pendentes (parados
// de propósito, esperando algo interno) e, por último, os finalizados de hoje, o mais recente primeiro.
const GRUPO: Record<Etapa, number> = { aguardando: 0, em_atendimento: 0, pendente: 1, finalizado: 2 };
export function ordenar(a: Cartao, b: Cartao) {
  return GRUPO[a.etapa] - GRUPO[b.etapa]
    || (a.etapa === 'finalizado' ? (b.finalizado_em ?? b.aberto_em).localeCompare(a.finalizado_em ?? a.aberto_em) : a.aberto_em.localeCompare(b.aberto_em));
}

// coluna (15/10): com um assunto escolhido, o quadro mostra só a coluna dele, mais larga. null = todas.
// selecao (15/10): modo "Selecionar" do quadro; cada cartão em aberto ganha a caixa de marcar e o clique marca.
export type Selecao = { ids: ReadonlySet<string>; alternar: (id: string) => void };
export const selecionavel = (k: Cartao) => k.etapa !== 'finalizado' && !k.sombra;

export function Quadro({ quadro, busca, origem, verFinal, fase = 'todas', coluna = null, selecao, fmt, agora, ocupado, pendentes, podeEditar, podeConfig, onAbrir, onMover, onPassar, onEtiqueta }: {
  quadro: TQuadro; busca: string; origem: Origem; verFinal: boolean; fase?: Fase; coluna?: string | null; selecao?: Selecao; fmt: Fmt; agora: number | null; ocupado: boolean; pendentes?: ReadonlySet<string>; podeEditar: boolean; podeConfig: boolean;
  onAbrir: (id: string) => void; onMover: (id: string, e: Etapa) => void; onPassar?: (id: string) => void; onEtiqueta?: (id: string, etiqueta: string) => void;
}) {
  const vis = filtrar(quadro.cartoes, busca, origem, verFinal, fase).sort(ordenar);
  const ids = new Set(quadro.topicos.map((t) => t.id));
  const colunas: { id: string; nome: string; icone: string; cor: string | null }[] = quadro.topicos.map((t) => ({ id: t.id, nome: t.nome, icone: t.icone, cor: t.cor ?? null }));
  if (vis.some((k) => !k.topico_id || !ids.has(k.topico_id))) colunas.push({ id: '__sem', nome: 'Sem assunto', icone: 'outros', cor: null });
  const mostradas = coluna ? colunas.filter((col) => col.id === coluna) : colunas;

  if (!quadro.topicos.length) {
    return (
      <div className={c.vazioTela}>
        Nenhum assunto configurado no CRM.{' '}
        {podeConfig ? <a className={c.linkBotao} href="/configuracoes">Cadastrar assuntos em Configurações</a> : 'Peça a quem configura o CRM para cadastrar.'}
      </div>
    );
  }

  return (
    <RolagemQuadro chave={mostradas.length}>
      {mostradas.map((col) => {
        const cs = vis.filter((k) => (col.id === '__sem' ? !k.topico_id || !ids.has(k.topico_id) : k.topico_id === col.id));
        return (
          <section key={col.id} className={`${cs.length || coluna ? c.coluna : c.colunaVazia}${coluna ? ' ' + c.colunaSo : ''}`} aria-label={col.nome} data-cor={col.cor ?? undefined}>
            <div className={c.colTopo}>
              <span className={c.colIcone}><Icone nome={col.icone} tamanho={16} /></span>
              <span className={c.colNome} title={col.nome}>{col.nome}</span>
              <span className={c.colN}>{cs.length}</span>
            </div>
            {cs.map((k) => <CartaoQuadro key={k.id} k={k} quadro={quadro} fmt={fmt} selecao={selecao} nivel={k.sombra || temEtiquetas(quadro) ? 'ok' : atraso(k, quadro.prazos, agora)} ocupado={ocupado || Boolean(pendentes?.has(k.id))} podeEditar={podeEditar} onAbrir={onAbrir} onMover={onMover} onPassar={onPassar} onEtiqueta={onEtiqueta} />)}
            {!cs.length && <div className={c.nadaAberto}>{busca ? 'Nada com essa busca' : fase === 'esperando' ? 'Ninguém esperando a equipe' : fase === 'respondido' ? 'Nenhum cartão respondido esperando finalizar' : fase !== 'todas' ? `Nada em ${quadro.etapas[fase]}` : 'Nada aberto'}</div>}
          </section>
        );
      })}
    </RolagemQuadro>
  );
}

// Setas para as colunas que não cabem na tela (11/10): no notebook nem todo mundo rola de lado com o mouse.
// Aparecem só quando há colunas escondidas daquele lado; cada clique anda mais ou menos uma coluna.
function RolagemQuadro({ chave, children }: { chave: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [lados, setLados] = useState({ esq: false, dir: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const medir = () => setLados({ esq: el.scrollLeft > 4, dir: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    medir();
    el.addEventListener('scroll', medir, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(medir) : null;
    ro?.observe(el);
    return () => { el.removeEventListener('scroll', medir); ro?.disconnect(); };
  }, [chave]);
  const andar = (lado: 1 | -1) => ref.current?.scrollBy({ left: lado * Math.max(280, ref.current.clientWidth * 0.6), behavior: 'smooth' });
  return (
    <div className={c.quadroCaixa}>
      <div className={c.quadro} ref={ref} data-quadro>{children}</div>
      {lados.esq && <button type="button" className={c.rolarQuadro} data-lado="esq" aria-label="Ver colunas à esquerda" onClick={() => andar(-1)}>‹</button>}
      {lados.dir && <button type="button" className={c.rolarQuadro} data-lado="dir" aria-label="Ver mais colunas à direita" onClick={() => andar(1)}>›</button>}
    </div>
  );
}

const TEXTO_ATRASO: Record<Exclude<Atraso, 'ok'>, string> = { amarelo: 'Atenção', vermelho: 'Atrasado' };

function CartaoQuadro({ k, quadro, fmt, selecao, nivel, ocupado, podeEditar, onAbrir, onMover, onPassar, onEtiqueta }: {
  k: Cartao; quadro: TQuadro; fmt: Fmt; selecao?: Selecao; nivel: Atraso; ocupado: boolean; podeEditar: boolean;
  onAbrir: (id: string) => void; onMover: (id: string, e: Etapa) => void; onPassar?: (id: string) => void; onEtiqueta?: (id: string, etiqueta: string) => void;
}) {
  // Empresa com etiquetas (migração 032): as etiquetas no topo, como no Trello, e o botão Etiqueta no lugar de
  // Finalizar/Passar. A etapa e os selos de resposta não aparecem (a coluna é que diz onde o cartão está).
  const comEtiquetas = temEtiquetas(quadro);
  const fim = k.etapa === 'finalizado';
  const marcavel = Boolean(selecao) && selecionavel(k);
  const marcado = marcavel && selecao!.ids.has(k.id);
  return (
    <article className={fim ? c.cartaoFim : c.cartao} data-atraso={nivel === 'ok' ? undefined : nivel} data-marcado={marcado ? 'true' : undefined} data-etapa={k.etapa}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button,a,input,label')) return;
        if (marcavel) selecao!.alternar(k.id); else onAbrir(k.id);
      }}>
      {marcavel && (
        <label className={c.marcarCartao}>
          <input type="checkbox" checked={marcado} onChange={() => selecao!.alternar(k.id)} data-marcar={k.id} />
          <span>{marcado ? 'Selecionado' : 'Selecionar'}</span>
        </label>
      )}
      {/* Topo mais limpo (15/10): a etapa só aparece quando não é "aguardando" (o normal do quadro), e atraso e
          resposta da equipe viram uma linha só. */}
      <div className={c.cartaoTopo}>
        {comEtiquetas && <ChipsEtiquetas ids={k.etiquetas ?? []} etiquetas={quadro.etiquetas} />}
        {!comEtiquetas && k.etapa !== 'aguardando' && <EtapaPill etapa={k.etapa} nome={quadro.etapas[k.etapa]} />}
        {nivel !== 'ok' && (
          <span className={c.seloAtraso} data-atraso={nivel}>
            {k.alerta && k.etapa === 'aguardando' ? 'Alerta' : TEXTO_ATRASO[nivel]} · {k.etapa === 'pendente' ? 'parado ' : ''}<Relativo de={k.etapa === 'pendente' ? k.atualizado_em : k.aberto_em} />
          </span>
        )}
        {!comEtiquetas && k.esperandoEquipe && <span className={c.seloResposta} data-esperando title="Aberto pela IA e ninguém da equipe respondeu o contato desde então">sem resposta</span>}
        {!comEtiquetas && k.respondidoEquipe && <span className={c.seloResposta} data-respondido title="A equipe já respondeu o contato depois que o cartão abriu. Se resolveu, clique em Finalizar.">equipe respondeu</span>}
        {k.sombra && <span className={c.selo} title="Aberto pela Sara nova no modo sombra (não foi para o paciente)">sombra</span>}
        <SeloLembrete k={k} quadro={quadro} />
      </div>
      <div className={c.cartaoNome}>
        <button type="button" className={c.nomeBotao} onClick={() => onAbrir(k.id)}>{nomeBonito(k.nome) || 'Contato sem nome'}</button>
        <span className={c.resumo}>{k.resumo || 'Sem resumo.'}</span>
      </div>
      <div className={c.cartaoMeta}>
        <span><Icone nome="relogio" tamanho={14} /><span><span className={c.metaRot}>Aberto</span> {fmt.quando(k.aberto_em)}{k.aberto_por ? ` · ${k.aberto_por}` : ''}{!fim && k.etapa === 'aguardando' ? <> · <Relativo de={k.aberto_em} /></> : ''}</span></span>
        {/* Sem "Assumir" (13/10): o responsável só aparece quando existe (cartão passado para alguém ou em atendimento);
            no finalizado, vira "por quem" na linha do Finalizado. */}
        {!fim && k.responsavel && <span data-responsavel><Icone nome="pessoa" tamanho={14} /><span><span className={c.metaRot}>Responsável</span> {k.responsavel}</span></span>}
        {k.automatica && <span data-automatica={k.automatica.tipo}><Icone nome="conversa" tamanho={14} /><span><span className={c.metaRot}>{k.automatica.nome}</span> enviado {fmt.quando(k.automatica.quando)}</span></span>}
        {fim && k.finalizado_em && <span><Icone nome="finalizado" tamanho={14} /><span><span className={c.metaRot}>Finalizado</span> {fmt.quando(k.finalizado_em)}{k.responsavel ? ` por ${k.responsavel}` : ''} · total {duracao(k.aberto_em, k.finalizado_em)}</span></span>}
      </div>
      {/* Telefone e CPF ficam no detalhe (15/10); no cartão só o que ajuda a decidir. A busca continua achando por eles. */}
      {(k.notas > 0 || k.lead) && (
        <div className={c.chips}>
          {k.notas > 0 && <span className={c.chipNeutro}><Icone nome="nota" tamanho={12} /> {k.notas} {k.notas === 1 ? 'nota' : 'notas'}</span>}
          {k.lead && <span className={c.chipNeutro}>lead no funil</span>}
        </div>
      )}
      {podeEditar && (comEtiquetas
        ? onEtiqueta && <BotaoEtiqueta k={k} quadro={quadro} ocupado={ocupado} onEtiqueta={onEtiqueta} />
        : <Acoes k={k} quadro={quadro} ocupado={ocupado} onMover={onMover} onPassar={onPassar} />)}
    </article>
  );
}

export function EtapaPill({ etapa, nome }: { etapa: Etapa; nome: string }) {
  return <span className={c.pill} data-etapa={etapa}><Icone nome={etapa} tamanho={12} />{nome}</span>;
}

// "há 12 min" depende da hora: o servidor e o navegador podem calcular minutos diferentes. Sem o aviso de
// hidratação, o React acusava erro (#418) quando a página carregava na virada do minuto.
export function Relativo({ de }: { de: string | null | undefined }) {
  return <span suppressHydrationWarning>{ha(de)}</span>;
}

// Sem "Assumir" (13/10, pedido da clínica): quem resolve o cartão aguardando finaliza direto (o servidor grava quem
// finalizou como responsável). Cartões que já estão em atendimento continuam com pendente e finalizar.
export function Acoes({ k, quadro, ocupado, onMover, onPassar }: {
  k: Cartao; quadro: TQuadro; ocupado: boolean; onMover: (id: string, e: Etapa) => void; onPassar?: (id: string) => void;
}) {
  if (k.sombra) return null; // cartão sombra: só conferir e arquivar (o servidor também recusa)
  const b = (rotulo: string, fn: () => void, forte: boolean) => (
    <button key={rotulo} type="button" className={forte ? c.acaoPri : c.acaoSec} disabled={ocupado} onClick={fn}>{rotulo}</button>
  );
  return (
    <div className={c.acoes}>
      {k.etapa === 'aguardando' && b('Finalizar', () => onMover(k.id, 'finalizado'), true)}
      {k.etapa === 'em_atendimento' && [b(quadro.etapas.pendente, () => onMover(k.id, 'pendente'), false), b('Finalizar', () => onMover(k.id, 'finalizado'), true)]}
      {k.etapa === 'pendente' && [b('Retomar', () => onMover(k.id, 'em_atendimento'), false), b('Finalizar', () => onMover(k.id, 'finalizado'), true)]}
      {k.etapa === 'finalizado' && b('Reabrir', () => onMover(k.id, 'aguardando'), false)}
      {onPassar && k.etapa === 'aguardando' && (
        <button type="button" className={c.acaoSec} disabled={ocupado} onClick={() => onPassar(k.id)} data-passar title="Passar para outro assunto ou outra pessoa">
          <Icone nome="passar" tamanho={13} /> Passar
        </button>
      )}
    </div>
  );
}
