'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Relatorio, ResumoRelatorio, TipoRelatorio } from '@/lib/relatorios';
import { abrirRelatorio, carregarRelatorios, pedirRelatorio } from '@/lib/painel/acoes-duvidas';
import { Markdown } from './Markdown';
import s from './duvidas.module.css';

const FUSO = 'America/Sao_Paulo';
const hojeMenos = (dias: number) => new Date(Date.now() - dias * 86_400_000).toLocaleDateString('en-CA', { timeZone: FUSO });
const dataBr = (v: string | null) => {
  if (!v) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v;
};
const quando = (v: string | null) => {
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: FUSO });
};
const SITUACAO = { gerando: 'Gerando…', pronto: 'Pronto', erro: 'Erro' } as const;
const escapar = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// Sub-aba Relatórios (16/12): escolhe o tipo e o período, pede ao n8n da empresa, acompanha a lista e abre o pronto.
export function Relatorios({ tipos, ativa }: { tipos: TipoRelatorio[]; ativa: boolean }) {
  const [tipo, setTipo] = useState(tipos[0]?.id ?? '');
  const [de, setDe] = useState(() => hojeMenos(6));
  const [ate, setAte] = useState(() => hojeMenos(0));
  const [pedido, setPedido] = useState('');
  const [lista, setLista] = useState<ResumoRelatorio[] | null>(null);
  const [aberto, setAberto] = useState<Relatorio | null>(null);
  const [abrindo, setAbrindo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const conteudo = useRef<HTMLDivElement>(null);
  const nomeTipo = (id: string) => tipos.find((t) => t.id === id)?.nome ?? id;

  const recarregar = useCallback(async () => {
    const r = await carregarRelatorios();
    if (r.ok) { setLista(r.dados); setErro(null); }
    else if (r.sair) window.location.href = '/entrar?motivo=sessao&volta=/duvidas';
    else setErro(r.erro);
  }, []);

  useEffect(() => { if (ativa && lista === null) void recarregar(); }, [ativa, lista, recarregar]);
  // Enquanto algum estiver gerando, relê a lista a cada 10 s (só com a sub-aba aberta).
  const gerando = Boolean(lista?.some((x) => x.situacao === 'gerando'));
  useEffect(() => {
    if (!ativa || !gerando) return;
    const t = window.setInterval(() => { void recarregar(); }, 10_000);
    return () => window.clearInterval(t);
  }, [ativa, gerando, recarregar]);

  async function gerar() {
    if (enviando) return;
    setEnviando(true); setErro(null); setAviso(null);
    const r = await pedirRelatorio({ tipo, de, ate, pedido: tipo === 'livre' ? pedido : undefined });
    setEnviando(false);
    if (r.ok) { setLista(r.dados); setAviso('Pedido enviado. O relatório fica pronto em 1 a 4 minutos e aparece na lista.'); if (tipo === 'livre') setPedido(''); }
    else if (r.sair) window.location.href = '/entrar?motivo=sessao&volta=/duvidas';
    else setErro(r.erro);
  }

  async function abrir(id: string) {
    setAbrindo(id); setErro(null); setAviso(null);
    const r = await abrirRelatorio(id);
    setAbrindo(null);
    if (r.ok) setAberto(r.dados);
    else if (r.sair) window.location.href = '/entrar?motivo=sessao&volta=/duvidas';
    else setErro(r.erro);
  }

  async function copiar() {
    if (!aberto?.markdown) return;
    try { await navigator.clipboard.writeText(aberto.markdown); setAviso('Relatório copiado.'); }
    catch { setErro('Não consegui copiar. Selecione o texto e copie à mão.'); }
  }

  // "Baixar PDF": abre só o relatório numa janela e chama a impressão do navegador (Salvar como PDF).
  function pdf() {
    if (!aberto || !conteudo.current) return;
    const w = window.open('', '_blank');
    if (!w) { setErro('O navegador bloqueou a janela de impressão. Libere pop-ups para este endereço.'); return; }
    const titulo = escapar(aberto.titulo ?? nomeTipo(aberto.tipo));
    const periodo = aberto.de || aberto.ate ? `<p class="periodo">${escapar(`${dataBr(aberto.de)} a ${dataBr(aberto.ate)}`)}</p>` : '';
    w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${titulo}</title><style>
      body{font:14px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111;margin:32px;}
      h1{font-size:22px;margin:0 0 4px}h2{font-size:19px;margin:22px 0 8px}h3{font-size:16px;margin:18px 0 6px}h4{font-size:14px;margin:14px 0 4px}
      .periodo{color:#555;margin:0 0 18px}table{border-collapse:collapse;width:100%;margin:8px 0 14px;font-size:12.5px}
      th,td{border:1px solid #ccc;padding:5px 7px;text-align:left;vertical-align:top}th{background:#f2f2f2}
      code{font-family:ui-monospace,monospace;font-size:12.5px}blockquote{margin:8px 0;padding-left:10px;border-left:3px solid #ccc;color:#444}
      @page{margin:16mm}</style></head><body><h1>${titulo}</h1>${periodo}${conteudo.current.innerHTML}</body></html>`);
    w.document.close();
    w.focus();
    window.setTimeout(() => w.print(), 300);
  }

  if (aberto) {
    return (
      <div className={s.relatorio} data-relatorio-aberto={aberto.id}>
        <div className={s.relatorioTopo}>
          <button type="button" className={s.botaoSec} onClick={() => { setAberto(null); setAviso(null); }}>← Voltar à lista</button>
          <span className={s.espaco} />
          <button type="button" className={s.botaoSec} onClick={() => void copiar()} disabled={!aberto.markdown} data-relatorio-copiar>Copiar</button>
          <button type="button" className={s.botao} onClick={pdf} disabled={!aberto.markdown} data-relatorio-pdf>Baixar PDF</button>
        </div>
        {aviso && <div className={s.ok} role="status">{aviso}</div>}
        {erro && <div className={s.erro} role="alert">{erro}</div>}
        <div>
          <h2 className={s.relatorioTitulo}>{aberto.titulo ?? nomeTipo(aberto.tipo)}</h2>
          <p className={s.sub}>
            {aberto.de || aberto.ate ? `${dataBr(aberto.de)} a ${dataBr(aberto.ate)}` : ''}
            {aberto.pedido_por ? ` · pedido por ${aberto.pedido_por}` : ''}
            {aberto.pronto_em ? ` · pronto em ${quando(aberto.pronto_em)}` : ''}
          </p>
        </div>
        {aberto.situacao !== 'pronto' || !aberto.markdown
          ? <div className={s.vazio}>{aberto.situacao === 'erro' ? `Este relatório não ficou pronto${aberto.erro ? `: ${aberto.erro}` : '.'}` : 'Este relatório ainda está sendo gerado.'}</div>
          : <div className={s.md} ref={conteudo} data-relatorio-conteudo><Markdown texto={aberto.markdown} /></div>}
      </div>
    );
  }

  return (
    <div className={s.relatorios}>
      <form className={s.pedidoRel} onSubmit={(e) => { e.preventDefault(); void gerar(); }} aria-label="Pedir relatório">
        <div className={s.tipos} role="radiogroup" aria-label="Tipo de relatório">
          {tipos.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={tipo === t.id} className={s.tipo} data-tipo={t.id}
              onClick={() => setTipo(t.id)}>{t.nome}</button>
          ))}
        </div>
        <div className={s.periodo}>
          <label className={s.campoData}>De<input type="date" value={de} max={ate || undefined} onChange={(e) => setDe(e.target.value)} data-relatorio-de /></label>
          <label className={s.campoData}>Até<input type="date" value={ate} min={de || undefined} onChange={(e) => setAte(e.target.value)} data-relatorio-ate /></label>
        </div>
        {tipo === 'livre' && (
          <textarea className={s.campo} rows={3} maxLength={2000} value={pedido} onChange={(e) => setPedido(e.target.value)} data-relatorio-pedido
            placeholder="Escreva o que você quer no relatório (ex.: transferências por falta de informação, por motivo)." />
        )}
        {erro && <div className={s.erro} role="alert" data-relatorio-erro>{erro}</div>}
        {aviso && <div className={s.ok} role="status">{aviso}</div>}
        <div className={s.acoesRel}>
          <button type="submit" className={s.botao} disabled={enviando || !tipo || (tipo === 'livre' && !pedido.trim())} data-relatorio-gerar>
            {enviando ? 'Pedindo…' : 'Gerar relatório'}
          </button>
        </div>
      </form>

      <div className={s.listaRel} data-relatorios-lista>
        <div className={s.listaTopo}>
          <h2 className={s.secao}>Relatórios</h2>
          <button type="button" className={s.botaoSec} onClick={() => void recarregar()}>Atualizar</button>
        </div>
        {lista === null && !erro && <div className={s.vazio}>Carregando…</div>}
        {lista && !lista.length && <div className={s.vazio}>Nenhum relatório ainda. Escolha o tipo e clique em Gerar relatório.</div>}
        {lista?.map((x) => (
          <button key={x.id} type="button" className={s.itemRel} data-relatorio={x.id} data-situacao={x.situacao}
            disabled={x.situacao !== 'pronto' || abrindo === x.id} onClick={() => void abrir(x.id)}>
            <span className={s.itemTitulo}>{x.titulo ?? nomeTipo(x.tipo)}</span>
            <span className={s.itemInfo}>
              {x.de || x.ate ? `${dataBr(x.de)} a ${dataBr(x.ate)}` : ''}
              {x.pedido_por ? ` · ${x.pedido_por}` : ''}
              {x.criado_em ? ` · ${quando(x.criado_em)}` : ''}
            </span>
            <span className={s.selo} data-situacao={x.situacao} title={x.situacao === 'erro' && x.erro ? x.erro : undefined}>
              {abrindo === x.id ? 'Abrindo…' : SITUACAO[x.situacao]}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
