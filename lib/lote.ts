import 'server-only';
import { Client, type Pool, type QueryResult } from 'pg';
import { registrarErro } from '@/lib/db';

// Várias leituras numa ida só ao banco (30/12). O banco da empresa pode ficar em outra região (~0,2 s por ida) e cada
// réplica tem poucas conexões: a ficha da API fazia ~14 idas em fila, passava de 3 s sozinha e de 6 s com cinco
// pedidos juntos, e o n8n desiste em 5 s.
//
// lote(db) devolve um "banco" só de leitura: as consultas pedidas ao mesmo tempo (Promise.all) saem juntas, separadas
// por ";", e cada uma recebe o seu resultado. As funções que já recebem o banco funcionam sem mudar nada.
// - Os valores entram no texto pelo escape do próprio driver (Client.escapeLiteral); tipo desconhecido não entra no lote.
// - Se uma consulta falhar (ex.: tabela de uma migração que falta), o lote é refeito uma a uma, do jeito normal: cada
//   função trata o próprio erro como antes.
type Item = { sql: string; vals: unknown[]; ok: (r: QueryResult) => void; falha: (e: unknown) => void };

const SO_LEITURA = /^\s*(select|with)\b/i;
const ESCREVE = /\b(insert|update|delete|merge|truncate|alter|create|drop|grant|call|do|into)\b/i;
const escapar = (s: string) => Client.prototype.escapeLiteral(s);

function literal(v: unknown): string | null {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return v.includes('\0') ? null : escapar(v);
  if (typeof v === 'number') return Number.isFinite(v) ? escapar(String(v)) : null;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v) && v.every((x) => typeof x === 'string' && !x.includes('\0'))) {
    return escapar(`{${v.map((x) => `"${String(x).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`);
  }
  return null;
}

// Texto da consulta com os valores dentro, ou null quando ela não pode ir no lote.
export function textoDoLote(sql: string, vals: unknown[]): string | null {
  if (!SO_LEITURA.test(sql) || ESCREVE.test(sql) || sql.includes(';') || sql.includes('--')) return null;
  const lits = vals.map(literal);
  if (lits.some((l) => l === null)) return null;
  let falta = false;
  const texto = sql.replace(/\$(\d+)/g, (_, n) => { const l = lits[Number(n) - 1]; if (l === undefined || l === null) { falta = true; return ''; } return ` ${l} `; });
  return falta ? null : texto;
}

export function lote(db: Pool): Pool {
  let fila: Item[] = [];
  const sozinha = (i: Item) => { db.query(i.sql, i.vals).then(i.ok, i.falha); };
  const enviar = async () => {
    const itens = fila; fila = [];
    const textos = itens.map((i) => textoDoLote(i.sql, i.vals));
    const juntos = itens.filter((_, n) => textos[n] !== null);
    itens.filter((_, n) => textos[n] === null).forEach(sozinha);
    if (juntos.length < 2) { juntos.forEach(sozinha); return; }
    try {
      const r = (await db.query(textos.filter((t) => t !== null).join(';\n'))) as unknown as QueryResult[];
      if (!Array.isArray(r) || r.length !== juntos.length) throw new Error(`lote: ${juntos.length} consultas e ${Array.isArray(r) ? r.length : 1} resposta(s)`);
      juntos.forEach((i, n) => i.ok(r[n]));
    } catch (e) {
      if (!['42P01', '42703'].includes((e as { code?: string }).code ?? '')) registrarErro('lote de leitura (refeito uma a uma)', e);
      juntos.forEach(sozinha);
    }
  };
  const query = (sql: string, vals: unknown[] = []) => new Promise<QueryResult>((ok, falha) => {
    fila.push({ sql, vals, ok, falha });
    if (fila.length === 1) setImmediate(() => { void enviar(); });
  });
  return { query } as unknown as Pool;
}
