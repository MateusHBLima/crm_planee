'use client';

import { useEffect, useRef, useState } from 'react';
import type { Cartao, PessoaCrm, Quadro as TQuadro } from '@/lib/painel/crm';
import { carregarPessoasDoCrm } from '@/lib/painel/leitura-cliente';
import { Icone } from '@/components/Icone';
import c from './crm.module.css';

// Lembrete do cartão (migração 037, 21/12): nos assuntos com exige_lembrete, "Lembrar em" (escolhido num calendário,
// nunca digitado) e "Responsável" são obrigatórios. O n8n da empresa lê lembrar_em e manda o aviso no WhatsApp do
// responsável. As datas são dias AAAA-MM-DD; "hoje" vem do servidor, no fuso do painel.

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SEMANA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const paraData = (d: string) => { const [a, m, x] = d.split('-').map(Number); return new Date(Date.UTC(a, m - 1, x)); };
const paraTexto = (d: Date) => d.toISOString().slice(0, 10);
const somarDias = (d: string, n: number) => { const x = paraData(d); x.setUTCDate(x.getUTCDate() + n); return paraTexto(x); };
const somarMes = (d: string) => {
  const x = paraData(d); const dia = x.getUTCDate();
  const y = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 1));
  const ultimo = new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth() + 1, 0)).getUTCDate();
  y.setUTCDate(Math.min(dia, ultimo));
  return paraTexto(y);
};
const proximaSegunda = (d: string) => { const w = paraData(d).getUTCDay(); return somarDias(d, ((8 - w) % 7) || 7); };
export const diaMes = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const diaLongo = (d: string) => `${DIAS[paraData(d).getUTCDay()]}, ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

export const exigeLembrete = (quadro: TQuadro, topico: string | null) => Boolean(topico && quadro.topicos.find((t) => t.id === topico)?.exige_lembrete);

// Selo do cartão: "Lembrar em 11/01", "Atrasado desde 11/01" (vermelho) ou, sem data num assunto que pede, "Defina a data".
export function SeloLembrete({ k, quadro }: { k: Cartao; quadro: TQuadro }) {
  if (k.etapa === 'finalizado') return null;
  if (!k.lembrar_em) {
    return exigeLembrete(quadro, k.topico_id)
      ? <span className={c.seloLembrete} data-lembrete="sem-data" title="Escolha no cartão quando lembrar o responsável">Defina a data</span>
      : null;
  }
  const atrasado = k.lembrar_em < quadro.hoje;
  return (
    <span className={c.seloLembrete} data-lembrete={atrasado ? 'atrasado' : k.lembrar_em === quadro.hoje ? 'hoje' : 'futuro'} title={diaLongo(k.lembrar_em)}>
      {atrasado ? `Atrasado desde ${diaMes(k.lembrar_em)}` : `Lembrar em ${diaMes(k.lembrar_em)}`}
    </span>
  );
}

// Escolha do dia: atalhos e um calendário em popover (mês, setas, hoje destacado). Dias passados não dão para clicar.
export function DataLembrete({ id, valor, hoje, onMudar, desabilitado = false }: {
  id: string; valor: string | null; hoje: string; onMudar: (d: string) => void; desabilitado?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const [mes, setMes] = useState(() => (valor && valor >= hoje ? valor : hoje).slice(0, 7));
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setAberto(false); } };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc, true); };
  }, [aberto]);

  const atalhos: [string, string][] = [
    ['Hoje', hoje], ['Amanhã', somarDias(hoje, 1)], ['Próxima segunda', proximaSegunda(hoje)],
    ['Em 1 semana', somarDias(hoje, 7)], ['Em 1 mês', somarMes(hoje)],
  ];
  const escolher = (d: string) => { if (d < hoje) return; onMudar(d); setMes(d.slice(0, 7)); setAberto(false); };

  const [ano, m] = mes.split('-').map(Number);
  const primeiro = new Date(Date.UTC(ano, m - 1, 1));
  const total = new Date(Date.UTC(ano, m, 0)).getUTCDate();
  const vazios = primeiro.getUTCDay();
  const dias = Array.from({ length: total }, (_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`);
  const mudarMes = (n: number) => { const x = new Date(Date.UTC(ano, m - 1 + n, 1)); setMes(paraTexto(x).slice(0, 7)); };
  const podeVoltar = mes > hoje.slice(0, 7);

  return (
    <div className={c.lembrete} ref={caixa} data-data-lembrete={id}>
      <div className={c.lembreteAtalhos} role="group" aria-label="Atalhos de data">
        {atalhos.map(([nome, d]) => (
          <button key={nome} type="button" className={c.lembreteAtalho} aria-pressed={valor === d} disabled={desabilitado}
            onClick={() => escolher(d)} data-atalho={nome}>{nome}</button>
        ))}
      </div>
      <button type="button" id={id} className={c.lembreteBotao} aria-haspopup="dialog" aria-expanded={aberto} disabled={desabilitado}
        onClick={() => setAberto((x) => !x)} data-abrir-calendario>
        <Icone nome="agenda" tamanho={15} /> {valor ? diaLongo(valor) : 'Escolher no calendário'}
      </button>
      {aberto && (
        <div className={c.calendario} role="dialog" aria-label="Calendário" data-calendario>
          <div className={c.calTopo}>
            <button type="button" className={c.calSeta} onClick={() => mudarMes(-1)} disabled={!podeVoltar} aria-label="Mês anterior" data-cal-anterior>‹</button>
            <strong data-cal-mes>{MESES[m - 1]} de {ano}</strong>
            <button type="button" className={c.calSeta} onClick={() => mudarMes(1)} aria-label="Próximo mês" data-cal-proximo>›</button>
          </div>
          <div className={c.calGrade}>
            {SEMANA.map((s, i) => <span key={i} className={c.calSemana} aria-hidden="true">{s}</span>)}
            {Array.from({ length: vazios }, (_, i) => <span key={`v${i}`} />)}
            {dias.map((d) => (
              <button key={d} type="button" className={c.calDia} disabled={d < hoje} onClick={() => escolher(d)}
                aria-pressed={valor === d} data-hoje={d === hoje || undefined} data-dia={d} aria-label={diaLongo(d)}>
                {Number(d.slice(8))}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Lista de quem atende no CRM (para o responsável). Carrega uma vez por janela aberta.
export function usePessoasDoCrm(ligado: boolean, onErro?: (t: string) => void) {
  const [pessoas, setPessoas] = useState<PessoaCrm[] | null>(null);
  const erro = useRef(onErro);
  erro.current = onErro;
  useEffect(() => {
    if (!ligado || pessoas) return;
    let vivo = true;
    carregarPessoasDoCrm().then((r) => { if (!vivo) return; if (r.ok) setPessoas(r.dados); else { setPessoas([]); erro.current?.(r.erro); } });
    return () => { vivo = false; };
  }, [ligado, pessoas]);
  return pessoas;
}

// "Lembrar em" + "Responsável", usados ao abrir e no detalhe do cartão.
export function CamposLembrete({ prefixo, hoje, dia, pessoa, pessoas, onDia, onPessoa, desabilitado = false }: {
  prefixo: string; hoje: string; dia: string | null; pessoa: string; pessoas: PessoaCrm[] | null;
  onDia: (d: string) => void; onPessoa: (id: string) => void; desabilitado?: boolean;
}) {
  return (
    <div className={c.lembreteCampos} data-campos-lembrete>
      <div className={c.campo}>
        <span id={`${prefixo}-lembrar-rotulo`}>Lembrar em *</span>
        <DataLembrete id={`${prefixo}-lembrar`} valor={dia} hoje={hoje} onMudar={onDia} desabilitado={desabilitado} />
      </div>
      <label className={c.campo}>
        <span>Responsável *</span>
        <select id={`${prefixo}-responsavel`} value={pessoa} onChange={(e) => onPessoa(e.target.value)} disabled={desabilitado || pessoas === null} required data-responsavel-lembrete>
          <option value="">{pessoas === null ? 'Carregando…' : 'Quem vai ser lembrado'}</option>
          {(pessoas ?? []).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
        </select>
      </label>
    </div>
  );
}

// O que falta para salvar (null = pode salvar).
export const faltaNoLembrete = (dia: string | null, pessoa: string, hoje: string) =>
  !dia ? 'Escolha quando lembrar' : dia < hoje ? 'Escolha uma data de hoje em diante' : !pessoa ? 'Escolha o responsável' : null;

// Bloco "Lembrete" no detalhe do cartão: mostra e, para quem edita, troca a data e o responsável.
export function LembreteDoDetalhe({ k, quadro, podeEditar, ocupado, onErro, onSalvar }: {
  k: Cartao; quadro: TQuadro; podeEditar: boolean; ocupado: boolean; onErro: (t: string) => void;
  onSalvar: (id: string, dados: { dia: string; pessoa: PessoaCrm }) => void;
}) {
  const editavel = podeEditar && !k.sombra && k.etapa !== 'finalizado';
  const pessoas = usePessoasDoCrm(editavel, onErro);
  const [dia, setDia] = useState<string | null>(k.lembrar_em);
  const [pessoa, setPessoa] = useState('');
  // O responsável do cartão é um nome: acha a pessoa da lista com esse nome quando a lista chega.
  useEffect(() => {
    if (pessoas && !pessoa && k.responsavel) setPessoa(pessoas.find((p) => p.nome === k.responsavel)?.id ?? '');
  }, [pessoas, pessoa, k.responsavel]);
  const escolhida = pessoas?.find((p) => p.id === pessoa) ?? null;
  const falta = faltaNoLembrete(dia, pessoa, quadro.hoje);
  const igual = dia === k.lembrar_em && (escolhida?.nome ?? null) === k.responsavel;
  return (
    <section className={c.detBloco} data-lembrete-detalhe>
      <h3 className={c.rotuloSec}>Lembrete</h3>
      {!editavel ? (
        <p className={c.detMeta}>{k.lembrar_em ? `Lembrar em ${diaLongo(k.lembrar_em)}` : 'Sem data de lembrete.'}{k.responsavel ? ` · ${k.responsavel}` : ''}</p>
      ) : (
        <form className={c.lembreteCampos} onSubmit={(e) => { e.preventDefault(); if (!falta && escolhida && dia) onSalvar(k.id, { dia, pessoa: escolhida }); }}>
          <CamposLembrete prefixo="det" hoje={quadro.hoje} dia={dia} pessoa={pessoa} pessoas={pessoas} onDia={setDia} onPessoa={setPessoa} desabilitado={ocupado} />
          {falta && <p className={c.faltaLembrete} data-falta-lembrete>{falta}</p>}
          <div className={c.acoes}>
            <button type="submit" className={c.acaoPri} disabled={ocupado || Boolean(falta) || igual} data-salvar-lembrete>Salvar lembrete</button>
          </div>
        </form>
      )}
    </section>
  );
}
