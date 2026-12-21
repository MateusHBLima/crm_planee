// Lembrete no cartão (migração 037, 21/12). Roda pelo rodar.sh, na empresa de teste (dados fictícios).
// Confere: assunto sem exige_lembrete abre como antes; com ele, "Lembrar em" (calendário com atalhos, sem dia passado)
// e "Responsável" são obrigatórios ("Escolha quando lembrar" e salvar desabilitado); o cartão mostra o selo
// "Lembrar em", "Atrasado desde" ou "Defina a data"; o detalhe troca data e responsável; a API e a ficha mostram
// lembrar_em, recusam dia inválido e ligam exige_lembrete pelo assunto; no celular o calendário cabe na tela.
const { chromium } = require('playwright');
const crypto = require('crypto');
const { execSync } = require('child_process');
const sql = (q) => execSync('psql -qAt -v ON_ERROR_STOP=1 "$DATABASE_URL"', { input: q, env: process.env }).toString().trim();
const B = process.env.BASE_URL || 'http://localhost:3100';
const out = (process.env.SAIDA || __dirname + '/saida') + '/';
const lancar = () => chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const res = []; const ok = (n, c, extra = '') => res.push((c ? 'OK   ' : 'FALHA') + ' ' + n + (extra ? ' — ' + extra : ''));
async function entrar(p, email) {
  await p.goto(B + '/crm'); await p.fill('#email', email); await p.fill('#senha', 'senha123');
  await Promise.all([p.waitForLoadState('networkidle'), p.click('button[type=submit]')]); await p.waitForTimeout(800);
  if (p.url().includes('/entrar/verificacao')) { await p.fill('#codigo', '123456'); await Promise.all([p.waitForLoadState('networkidle'), p.click('button[type=submit]')]); await p.waitForTimeout(800); }
}
const FUSO = 'America/Sao_Paulo';
const HOJE = new Date().toLocaleDateString('en-CA', { timeZone: FUSO });
const dia = (n) => { const d = new Date(HOJE + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const SEGUNDA = (() => { const w = new Date(HOJE + 'T12:00:00Z').getUTCDay(); return dia(((8 - w) % 7) || 7); })();
const TEL_SEM = '5547990037001', TEL_ATR = '5547990037002', TEL_FIM = '5547990037003';

(async () => {
  // Assunto com lembrete (o que a Neuro chama de "Retornos pendentes") e três cartões fictícios.
  sql(`insert into crm_topicos (id, ordem, nome, icone, palavras, exige_lembrete) values ('retornos', 90, 'Retornos pendentes', 'agenda', 'retorno', true)
         on conflict (id) do update set exige_lembrete = true, arquivado = false;
       insert into contatos (telefone, nome) values ('${TEL_SEM}', 'Lembrete Sem Data'), ('${TEL_ATR}', 'Lembrete Atrasado'), ('${TEL_FIM}', 'Lembrete Finalizado') on conflict do nothing;
       insert into atendimentos (contato_id, topico_id, resumo, aberto_por, lembrar_em, etapa, finalizado_em)
       select c.id, 'retornos', x.resumo, 'Teste', x.dia::date, x.etapa, case when x.etapa = 'finalizado' then now() end
         from (values ('${TEL_SEM}', 'Retorno sem data (fictício)', null, 'aguardando'), ('${TEL_ATR}', 'Retorno atrasado (fictício)', '${dia(-3)}', 'aguardando'),
                      ('${TEL_FIM}', 'Retorno finalizado (fictício)', '${dia(-3)}', 'finalizado')) x(tel, resumo, dia, etapa)
         join contatos c on c.telefone = x.tel`);
  const idSem = sql(`select a.id from atendimentos a join contatos c on c.id = a.contato_id where c.telefone = '${TEL_SEM}'`);

  const b = await lancar(); const erros = [];
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
  p.on('pageerror', (e) => erros.push(e.message.slice(0, 160)));
  await entrar(p, 'amanda@teste.local');
  await p.goto(B + '/crm'); await p.waitForLoadState('networkidle');

  // ---- Selos no quadro ----
  const cartao = (nome) => p.locator('article', { hasText: nome });
  ok('sem data num assunto que pede: "Defina a data"', ((await cartao('Lembrete Sem Data').locator('[data-lembrete]').textContent()) || '') === 'Defina a data');
  ok('data passada e cartão aberto: "Atrasado desde" em vermelho', ((await cartao('Lembrete Atrasado').locator('[data-lembrete]').textContent()) || '') === `Atrasado desde ${dm(dia(-3))}`
    && (await cartao('Lembrete Atrasado').locator('[data-lembrete]').getAttribute('data-lembrete')) === 'atrasado');
  ok('cartão finalizado: sem selo de lembrete', (await cartao('Lembrete Finalizado').locator('[data-lembrete]').count()) === 0);

  // ---- Novo atendimento ----
  await p.click('button:has-text("Novo atendimento")'); await p.waitForSelector('aside[aria-label="Novo atendimento"]');
  await p.fill('#na-telefone', '(47) 99003-7010'); await p.fill('#na-nome', 'Lembrete Novo'); await p.fill('#na-resumo', 'Ligar para remarcar o retorno (fictício).');
  await p.selectOption('#na-assunto', 'receita');
  ok('assunto sem lembrete: sem os campos novos e dá para salvar', (await p.locator('[data-campos-lembrete]').count()) === 0
    && await p.locator('aside[aria-label="Novo atendimento"] button[type=submit]').isEnabled());
  await p.selectOption('#na-assunto', 'retornos');
  const salvar = p.locator('aside[aria-label="Novo atendimento"] button[type=submit]');
  ok('assunto com lembrete: "Lembrar em" e "Responsável" aparecem; salvar desabilitado com "Escolha quando lembrar"',
    (await p.locator('[data-campos-lembrete]').count()) === 1 && await salvar.isDisabled()
    && ((await p.locator('[data-falta-lembrete]').textContent()) || '') === 'Escolha quando lembrar');
  ok('a data não se digita: não há campo de texto nem input de data', (await p.locator('[data-campos-lembrete] input').count()) === 0);
  ok('atalhos Hoje, Amanhã, Próxima segunda, Em 1 semana, Em 1 mês', (await p.locator('[data-atalho]').evaluateAll((xs) => xs.map((x) => x.textContent).join(','))) === 'Hoje,Amanhã,Próxima segunda,Em 1 semana,Em 1 mês');
  await p.click('[data-abrir-calendario]');
  ok('calendário abre em popover com hoje destacado', await p.locator('[data-calendario]').isVisible() && (await p.locator(`[data-dia="${HOJE}"][data-hoje]`).count()) === 1);
  const ontem = dia(-1);
  ok('dia passado não dá para escolher', ontem.slice(0, 7) !== HOJE.slice(0, 7)
    ? await p.locator('[data-cal-anterior]').isDisabled()
    : await p.locator(`[data-dia="${ontem}"]`).isDisabled());
  await p.screenshot({ path: out + 'lembrete_calendario.png' });
  await p.click('[data-cal-proximo]');
  ok('setas trocam o mês', ((await p.locator('[data-cal-mes]').textContent()) || '').length > 3);
  await p.click('[data-cal-anterior]');
  if (dia(2).slice(0, 7) !== HOJE.slice(0, 7)) await p.click('[data-cal-proximo]');
  await p.click(`[data-dia="${dia(2)}"]`);
  ok('escolher no calendário fecha e mostra o dia; ainda falta o responsável', !(await p.locator('[data-calendario]').isVisible())
    && ((await p.locator('[data-abrir-calendario]').textContent()) || '').includes(`${dm(dia(2))}/${dia(2).slice(0, 4)}`)
    && ((await p.locator('[data-falta-lembrete]').textContent()) || '') === 'Escolha o responsável' && await salvar.isDisabled());
  await p.click('[data-atalho="Amanhã"]');
  ok('atalho "Amanhã" marca o dia', (await p.locator('[data-atalho="Amanhã"]').getAttribute('aria-pressed')) === 'true');
  await p.locator('#na-responsavel option', { hasText: 'Amanda Teste' }).waitFor({ state: 'attached', timeout: 5000 });
  await p.selectOption('#na-responsavel', { label: 'Amanda Teste' });
  ok('com data e responsável, dá para salvar', await salvar.isEnabled() && (await p.locator('[data-falta-lembrete]').count()) === 0);
  await salvar.click(); await p.waitForTimeout(1500);
  ok('grava lembrar_em e o responsável (nome) no cartão', sql(`select a.lembrar_em || '|' || a.responsavel from atendimentos a join contatos c on c.id = a.contato_id where c.telefone = '5547990037010'`) === `${dia(1)}|Amanda Teste`);
  ok('o cartão novo mostra "Lembrar em"', ((await cartao('Lembrete Novo').locator('[data-lembrete]').textContent()) || '') === `Lembrar em ${dm(dia(1))}`);
  await p.screenshot({ path: out + 'lembrete_quadro.png', fullPage: false });

  // ---- Detalhe: definir a data de um cartão sem data ----
  await cartao('Lembrete Sem Data').locator('button').first().click(); await p.waitForTimeout(800);
  const det = p.locator('[data-lembrete-detalhe]');
  ok('detalhe mostra o bloco Lembrete, sem data e com salvar desabilitado', (await det.count()) === 1 && await det.locator('[data-salvar-lembrete]').isDisabled()
    && ((await det.locator('[data-falta-lembrete]').textContent()) || '') === 'Escolha quando lembrar');
  await det.locator('[data-atalho="Próxima segunda"]').click();
  await det.locator('#det-responsavel option', { hasText: 'Amanda Teste' }).waitFor({ state: 'attached', timeout: 5000 });
  await det.locator('#det-responsavel').selectOption({ label: 'Amanda Teste' });
  await det.locator('[data-salvar-lembrete]').click(); await p.waitForTimeout(1500);
  ok('salvar no detalhe grava a data e o responsável', sql(`select lembrar_em || '|' || responsavel from atendimentos where id = '${idSem}'`) === `${SEGUNDA}|Amanda Teste`);
  ok('e o selo do cartão vira "Lembrar em"', ((await cartao('Lembrete Sem Data').locator('[data-lembrete]').textContent()) || '') === `Lembrar em ${dm(SEGUNDA)}`);
  ok('o registro guarda quem mudou', sql(`select count(*) from painel_auditoria where alvo_id = '${idSem}' and detalhe ->> 'lembrar_em' = '${SEGUNDA}'`) === '1');
  await p.screenshot({ path: out + 'lembrete_detalhe.png' });
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);

  // ---- API e ficha ----
  const chave = 'teste-lembrete-' + crypto.randomBytes(8).toString('hex');
  sql(`insert into api_chaves (nome, hash, escopos) values ('Lembrete teste', '${crypto.createHash('sha256').update(chave).digest('hex')}', array['leitura','crm','config'])`);
  const api = (caminho, metodo = 'GET', corpo) => fetch(B + caminho, { method: metodo, headers: { authorization: 'Bearer ' + chave, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
    .then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
  let r = await api(`/api/v1/atendimentos/${idSem}`);
  ok('GET do atendimento traz lembrar_em como dia AAAA-MM-DD (sem hora nem fuso)', r.status === 200 && r.json?.lembrar_em === SEGUNDA, JSON.stringify(r.json?.lembrar_em));
  r = await api(`/api/v1/atendimentos?topico_id=retornos`);
  ok('a lista também traz o dia puro', r.status === 200 && (r.json?.itens ?? []).some((x) => x.lembrar_em === SEGUNDA), JSON.stringify((r.json?.itens ?? []).map((x) => x.lembrar_em)));
  r = await api(`/api/v1/ficha?telefone=${TEL_SEM}`);
  const naFicha = JSON.stringify(r.json || {});
  ok('a ficha traz lembrar_em', r.status === 200 && naFicha.includes(`"lembrar_em":"${SEGUNDA}"`), naFicha.slice(0, 200));
  r = await api(`/api/v1/atendimentos/${idSem}`, 'PATCH', { lembrar_em: '2026-13-01' });
  ok('API recusa dia inválido', r.status === 400, JSON.stringify(r.json).slice(0, 120));
  r = await api('/api/v1/topicos/receita', 'PATCH', { exige_lembrete: true });
  ok('API liga exige_lembrete no assunto', r.status === 200 && sql(`select exige_lembrete from crm_topicos where id = 'receita'`) === 't');
  await api('/api/v1/topicos/receita', 'PATCH', { exige_lembrete: false });

  // ---- Celular: calendário cabe na tela ----
  const cel = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true }); const c = await cel.newPage();
  c.on('pageerror', (e) => erros.push(e.message.slice(0, 160)));
  await entrar(c, 'amanda@teste.local');
  await c.goto(B + '/crm'); await c.waitForLoadState('networkidle');
  await c.click('button:has-text("Novo atendimento")'); await c.waitForSelector('aside[aria-label="Novo atendimento"]');
  await c.selectOption('#na-assunto', 'retornos'); await c.click('[data-abrir-calendario]'); await c.waitForTimeout(300);
  const caixa = await c.locator('[data-calendario]').boundingBox();
  ok('celular: o calendário cabe na largura da tela', Boolean(caixa) && caixa.x >= 0 && caixa.x + caixa.width <= 390, JSON.stringify(caixa));
  await c.screenshot({ path: out + 'lembrete_celular.png' });
  await cel.close();

  ok('sem erro de página', !erros.length, erros.join(' | '));

  // ---- Limpeza ----
  sql(`update api_chaves set ativa = false where nome = 'Lembrete teste';
       update atendimentos set arquivado = true where contato_id in (select id from contatos where telefone in ('${TEL_SEM}', '${TEL_ATR}', '${TEL_FIM}', '5547990037010'));
       update crm_topicos set arquivado = true, exige_lembrete = false where id = 'retornos'`);
  await b.close();
  console.log(res.join('\n'));
  const falhas = res.filter((x) => x.startsWith('FALHA')).length;
  console.log(`\n${res.length - falhas}/${res.length} ok`);
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
