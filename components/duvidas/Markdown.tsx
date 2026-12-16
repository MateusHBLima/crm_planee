import { Fragment, type ReactNode } from 'react';

// Markdown dos relatórios da IA (16/12): títulos, parágrafos, listas, tabelas, negrito, itálico, código e linha.
// Monta elementos do React (nada de HTML cru), então texto vindo do n8n nunca vira código na página.

function inline(texto: string, chave: string): ReactNode[] {
  const saida: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let ultimo = 0; let i = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) {
    if (m.index > ultimo) saida.push(texto.slice(ultimo, m.index));
    const t = m[0]; const k = `${chave}-${i++}`;
    if (t.startsWith('**') || t.startsWith('__')) saida.push(<strong key={k}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) saida.push(<code key={k}>{t.slice(1, -1)}</code>);
    else saida.push(<em key={k}>{t.slice(1, -1)}</em>);
    ultimo = m.index + t.length;
  }
  if (ultimo < texto.length) saida.push(texto.slice(ultimo));
  return saida;
}

const celulas = (linha: string) => linha.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const separadorTabela = (linha: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(linha);

export function Markdown({ texto }: { texto: string }) {
  const linhas = texto.replace(/\r\n?/g, '\n').split('\n');
  const blocos: ReactNode[] = [];
  let i = 0; let n = 0;
  while (i < linhas.length) {
    const l = linhas[i];
    const k = `b${n++}`;
    if (!l.trim()) { i++; continue; }
    const t = /^(#{1,4})\s+(.*)$/.exec(l);
    if (t) {
      const nivel = t[1].length; const c = inline(t[2], k);
      blocos.push(nivel === 1 ? <h2 key={k}>{c}</h2> : nivel === 2 ? <h3 key={k}>{c}</h3> : <h4 key={k}>{c}</h4>);
      i++; continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { blocos.push(<hr key={k} />); i++; continue; }
    if (l.includes('|') && i + 1 < linhas.length && separadorTabela(linhas[i + 1])) {
      const cab = celulas(l); i += 2;
      const corpo: string[][] = [];
      while (i < linhas.length && linhas[i].includes('|') && linhas[i].trim()) { corpo.push(celulas(linhas[i])); i++; }
      blocos.push(
        <div key={k} data-md-tabela>
          <table>
            <thead><tr>{cab.map((c, j) => <th key={j}>{inline(c, `${k}h${j}`)}</th>)}</tr></thead>
            <tbody>{corpo.map((r, a) => <tr key={a}>{cab.map((_, j) => <td key={j}>{inline(r[j] ?? '', `${k}${a}-${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      const numerada = /^\s*\d+[.)]\s+/.test(l);
      const itens: string[] = [];
      while (i < linhas.length && /^\s*([-*+]|\d+[.)])\s+/.test(linhas[i])) { itens.push(linhas[i].replace(/^\s*([-*+]|\d+[.)])\s+/, '')); i++; }
      const lis = itens.map((it, j) => <li key={j}>{inline(it, `${k}l${j}`)}</li>);
      blocos.push(numerada ? <ol key={k}>{lis}</ol> : <ul key={k}>{lis}</ul>);
      continue;
    }
    if (/^>\s?/.test(l)) {
      const q: string[] = [];
      while (i < linhas.length && /^>\s?/.test(linhas[i])) { q.push(linhas[i].replace(/^>\s?/, '')); i++; }
      blocos.push(<blockquote key={k}>{inline(q.join(' '), k)}</blockquote>);
      continue;
    }
    const p: string[] = [];
    while (i < linhas.length && linhas[i].trim() && !/^(#{1,4}\s|\s*([-*+]|\d+[.)])\s+|>|\s*(-{3,}|\*{3,})\s*$)/.test(linhas[i])
      && !(linhas[i].includes('|') && i + 1 < linhas.length && separadorTabela(linhas[i + 1]))) { p.push(linhas[i]); i++; }
    if (!p.length) { p.push(l); i++; }
    blocos.push(<p key={k}>{p.map((x, j) => <Fragment key={j}>{j > 0 && <br />}{inline(x, `${k}p${j}`)}</Fragment>)}</p>);
  }
  return <>{blocos}</>;
}
