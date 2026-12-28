// Número de fora do Brasil (28/12). Roda pelo rodar.sh, na empresa de teste (dados fictícios).
// Confere: ficha, funil e envio automático com número de fora (com e sem "+", EUA com 11 dígitos, Holanda com "+");
// um contato só por número; número do Brasil igual a antes; vínculo de pessoas só no Brasil; na tela, "+351..." entra,
// 12 dígitos sem "+" é recusado e editar o contato de fora não estraga o número.
const { chromium } = require('playwright');
const crypto = require('crypto');
const { execSync } = require('child_process');
const sql = (q) => execSync('psql -qAt -v ON_ERROR_STOP=1 "$DATABASE_URL"', { input: q, env: process.env }).toString().trim();
const B = process.env.BASE_URL || 'http://localhost:3100';
const lancar = () => chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const res = []; const ok = (n, c, extra = '') => res.push((c ? 'OK   ' : 'FALHA') + ' ' + n + (extra ? ' — ' + extra : ''));
async function entrar(p, email) {
  await p.goto(B + '/crm'); await p.fill('#email', email); await p.fill('#senha', 'senha123');
  await Promise.all([p.waitForLoadState('networkidle'), p.click('button[type=submit]')]); await p.waitForTimeout(800);
}
const PT = '351900000101', EUA = '14075550102', NL = '31600000103', PT_TELA = '351900000104', BR = '5519955500102';

(async () => {
  const chave = 'teste-fora-' + crypto.randomBytes(8).toString('hex');
  sql(`insert into api_chaves (nome, hash, escopos) values ('Fora teste', '${crypto.createHash('sha256').update(chave).digest('hex')}', array['leitura','crm','config'])`);
  const api = (caminho, metodo = 'GET', corpo) => fetch(B + caminho, { method: metodo, headers: { authorization: 'Bearer ' + chave, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
    .then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
  const etapa = sql(`select id from crm_etapas where tipo = 'aberta' and not arquivado order by ordem limit 1`);
  const quantos = (fim) => sql(`select count(*) || '|' || min(telefone) from contatos where telefone like '%${fim}'`);
  const funil = (telefone, nome) => api('/api/v1/funil', 'POST', { telefone, etapa_id: etapa, interesse: 'Consulta (fictício)', nome });

  let r = await funil(PT, 'Fora Portugal');
  ok('funil com 12 dígitos de Portugal: cria com o número certo', r.status < 300 && quantos('900000101') === '1|' + PT, JSON.stringify(r.json));
  r = await api(`/api/v1/ficha?telefone=${PT}`);
  ok('ficha de Portugal sem "+"', r.status === 200 && r.json?.encontrado === true && r.json.telefone === PT, JSON.stringify(r.json).slice(0, 120));
  r = await api(`/api/v1/ficha?telefone=+${PT}`);
  const r2 = await api(`/api/v1/ficha?telefone=%2B${PT}`);
  ok('ficha com "+" (codificado ou não): a mesma pessoa', r.json?.encontrado === true && r2.json?.encontrado === true);

  r = await funil(EUA, 'Fora EUA');
  ok('funil com 11 dígitos dos EUA: não vira DDD 14', r.status < 300 && quantos('5550102') === '1|' + EUA, quantos('5550102'));
  r = await api('/api/v1/automaticas/envios', 'POST', { telefone: EUA, tipo: 'followup_1h', situacao: 'enviado', chave: 'fora-eua-1' });
  const r3 = await funil('+' + NL, 'Fora Holanda');
  const r4 = await api('/api/v1/automaticas/envios', 'POST', { telefone: '+' + NL, tipo: 'followup_1h', situacao: 'enviado', chave: 'fora-nl-1' });
  ok('envio automático usa o mesmo contato (EUA e Holanda com "+")', r.status < 300 && r3.status < 300 && r4.status < 300
    && quantos('5550102') === '1|' + EUA && quantos('600000103') === '1|' + NL, [r.status, r3.status, r4.status, quantos('600000103')].join(' '));
  r = await api(`/api/v1/ficha?telefone=%2B${NL}`);
  ok('ficha da Holanda com "+"', r.json?.encontrado === true && r.json.contatos?.[0]?.nome === 'Fora Holanda');

  r = await funil('(19) 95550-0102', 'Dentro Brasil');
  ok('Brasil com DDD 19 continua igual', r.status < 300 && quantos('955500102') === '1|' + BR, quantos('955500102'));
  r = await api('/api/v1/ficha?telefone=1995550010');
  ok('Brasil com 10 dígitos continua ganhando o 55', r.json?.telefone === '551995550010', r.json?.telefone);
  r = await api('/api/v1/ficha?telefone=%2B554799');
  ok('+55 incompleto: 400', r.status === 400, r.json?.erro);
  const idPt = sql(`select id from contatos where telefone = '${PT}'`);
  r = await api('/api/v1/contato_telefones', 'POST', { contato_id: idPt, telefone: PT, papel: 'familiar' });
  ok('ligar pessoas a número de fora: 400 explicado, sem erro interno', r.status === 400 && /Brasil/.test(r.json?.erro || ''), r.json?.erro);

  // ---- Tela ----
  const b = await lancar(); const erros = [];
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  p.on('pageerror', (e) => erros.push(e.message.slice(0, 160)));
  await entrar(p, 'amanda@teste.local');
  await p.goto(B + '/crm'); await p.waitForLoadState('networkidle');
  await p.click('button:has-text("Novo atendimento")'); await p.waitForSelector('aside[aria-label="Novo atendimento"]');
  await p.fill('#na-telefone', PT_TELA); await p.fill('#na-nome', 'Fora Tela'); await p.fill('#na-resumo', 'Pedido de fora (fictício).');
  await p.selectOption('#na-assunto', 'receita');
  await p.click('aside[aria-label="Novo atendimento"] button[type=submit]'); await p.waitForTimeout(1500);
  ok('tela: 12 dígitos sem "+" é recusado e explica o "+"', /comece com \+/.test((await p.locator('aside[role=dialog] [role=alert]').textContent()) || ''));
  await p.fill('#na-telefone', '+351 900 000 104');
  await p.click('aside[aria-label="Novo atendimento"] button[type=submit]'); await p.waitForTimeout(2000);
  ok('tela: com "+" entra com o número certo', quantos('900000104') === '1|' + PT_TELA, quantos('900000104'));
  await p.click('role=tab[name="Contatos"]'); await p.waitForTimeout(1500);
  const linha = p.locator('section[aria-label="Lista de contatos"] button', { hasText: 'Fora Holanda' }).first();
  ok('tela: número de fora aparece com "+" e o código do país', ((await p.locator('main').textContent()) || '').includes('+' + NL));
  await linha.click(); await p.waitForTimeout(800);
  await p.locator('section[aria-label="Ficha do contato"] button:has-text("Editar")').first().click(); await p.waitForTimeout(500);
  ok('editar: o campo vem com o "+"', (await p.inputValue('#ct-telefone')) === '+' + NL, await p.inputValue('#ct-telefone'));
  await p.fill('#ct-nome', 'Fora Holanda Editada');
  await p.locator('aside[role=dialog] button[type=submit]').first().click(); await p.waitForTimeout(1800);
  ok('editar o nome não muda o número', sql(`select telefone from contatos where nome = 'Fora Holanda Editada'`) === NL);
  ok('sem erro de página', !erros.length, erros.join(' | '));
  await b.close();

  // ---- Limpeza ----
  sql(`update api_chaves set ativa = false where nome = 'Fora teste';
       update oportunidades set arquivado = true where contato_id in (select id from contatos where nome like 'Fora %' or nome = 'Dentro Brasil');
       update atendimentos set arquivado = true where contato_id in (select id from contatos where nome like 'Fora %');
       delete from envios_automaticos where chave in ('fora-eua-1', 'fora-nl-1');
       update contatos set arquivado = true where nome like 'Fora %' or nome = 'Dentro Brasil'`);
  console.log(res.join('\n'));
  const falhas = res.filter((x) => x.startsWith('FALHA')).length;
  console.log(`\n${res.length - falhas}/${res.length} ok`);
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(1); });
