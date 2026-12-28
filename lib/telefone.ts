import { ErroApi } from '@/lib/db';

// Número brasileiro: "(47) 99999-1234", "5547999991234", "47 9999-1234" → só dígitos com 55. Recusa o que não parece telefone.
// Número de fora do Brasil (28/12): fica só com os dígitos, com o código do país e sem 55 na frente. Vale como de fora:
//   - o que começa com "+" (menos +55);
//   - EUA e Canadá sem o "+": 11 dígitos, 1 + código de área. Não existe código de área com 9 no meio, então nunca se
//     confunde com celular de DDD 11 a 19, que tem o 9 logo depois do DDD.
const INVALIDO = 'Telefone inválido. Use DDD + número, ex.: (47) 99999-1234. Número de fora do Brasil: comece com + e o código do país.';
const BRASIL = /^55\d{10,11}$/;
export const ehDoBrasil = (tel: string) => BRASIL.test(tel);

export function normalizarTelefone(t: unknown): string {
  const cru = String(t ?? '').trim();
  let d = cru.replace(/\D/g, '');
  if (cru.startsWith('+') && !d.startsWith('55')) {
    if (!/^[1-9]\d{7,14}$/.test(d)) throw new ErroApi(400, INVALIDO);
    return d;
  }
  if (/^1[2-9][0-8]\d{8}$/.test(d)) return d;
  if (!cru.startsWith('+') && (d.length === 10 || d.length === 11)) d = '55' + d;
  if (!BRASIL.test(d)) throw new ErroApi(400, INVALIDO);
  return d;
}

// Pela API (a IA manda o número que veio do WhatsApp, já com o código do país): 12 dígitos ou mais sem 55 na frente é de
// fora mesmo sem o "+". Na tela não: ali 12 dígitos costuma ser dedo a mais, e o erro avisa quem digitou.
export function telefoneDaApi(t: unknown): string {
  const cru = String(t ?? '').trim();
  const d = cru.replace(/\D/g, '');
  return normalizarTelefone(!cru.startsWith('+') && d.length >= 12 && !d.startsWith('55') ? '+' + d : cru);
}

// Número da conversa do WhatsApp (wa_id) ou já normalizado: está sempre completo, com o código do país.
export const telefoneDoWhats = (waId: unknown): string => normalizarTelefone('+' + String(waId ?? '').replace(/\D/g, ''));

// Mesmo telefone com e sem o 9: DDD + últimos 8 dígitos (regra tel_chave). Usar com os dois parâmetros
// devolvidos em uma consulta: `substr(dig, 3, 2) = $a and right(dig, 8) = $b`.
export function chaveTelefone(tel: string): [string, string] {
  return [tel.slice(2, 4), tel.slice(-8)];
}

export const SQL_MESMO_TELEFONE = (col: string, a: number, b: number) =>
  `substr(regexp_replace(${col}, '\\D', '', 'g'), 3, 2) = $${a} and right(regexp_replace(${col}, '\\D', '', 'g'), 8) = $${b}`;
