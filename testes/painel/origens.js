// Origem do lead (migração 038, 22/12). Roda pelo rodar.sh, na empresa de teste (dados fictícios).
// Confere: o anúncio "Clique para o WhatsApp" (referral na wa_mensagens.bruto) vira origem sozinho; toque novo não
// troca a origem; whatsapp_direto (sem pista) perde para a primeira pista; campanha nunca é origem; origem fora da
// lista é recusada e crm_config "origens" acrescenta; "chave" não duplica; a ficha traz origem e caminho; na aba
// Comercial o cartão mostra "Veio de", o filtro por origem funciona e a equipe acrescenta e remove pela janela.
const { chromium } = require('playwright');
const crypto = require('crypto');
const { execSync, spawn } = require('child_process');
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
const TEL_A = '5547990038001', TEL_B = '5547990038002';
const antes = (dias) => new Date(Date.now() - dias * 86400000).toISOString();

(async () => {
  const etapa = sql(`select id from crm_etapas where tipo = 'aberta' and not arquivado order by ordem limit 1`);
  sql(`insert into contatos (telefone, nome) values ('${TEL_A}', 'Origem Anuncio'), ('${TEL_B}', 'Origem Indicada') on conflict do nothing;
       insert into oportunidades (contato_id, interesse, etapa_id) select id, 'Consulta (fictício)', '${etapa}' from contatos where telefone in ('${TEL_A}', '${TEL_B}');
       insert into envios_automaticos (contato_id, telefone, tipo, situacao, chave) select id, telefone, 'followup_1h', 'enviado', 'teste-origem-fu' from contatos where telefone = '${TEL_B}';
       insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, enviada_em, bruto)
       values ('teste-origem', '${TEL_A}', 'wamid.ORIGEM1', 'entrada', 'contato', 'text', 'I''m interested. Can I learn more?', '${antes(3)}',
               '{"from":"${TEL_A}","id":"wamid.ORIGEM1","type":"text","text":{"body":"I''m interested. Can I learn more?"},
                 "referral":{"source_url":"https://fb.me/ficticio","source_id":"120000000","source_type":"ad","headline":"Insônia (fictício)","ctwa_clid":"ARx-ficticio"}}'::jsonb)`);
  // Textos prontos (origens_textos): o segundo contato chegou por um botão conhecido, com duas mensagens no mesmo dia.
  const TEL_T = '5547990038004';
  sql(`insert into contatos (telefone, nome) values ('554790038004', 'Origem Texto') on conflict do nothing;
       insert into crm_config (chave, valor) values ('origens_textos', '[{"texto":"Olá! Vim pelo site (fictício)","origem":"site","detalhe":"Botão do site"},{"texto":"x","origem":"google"}]'::jsonb) on conflict (chave) do update set valor = excluded.valor;
       insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, enviada_em) values
         ('teste-origem', '${TEL_T}', 'wamid.ORIGEM2', 'entrada', 'contato', 'text', 'OLÁ! vim pelo site (fictício), quero marcar', '2026-12-10T15:00:00Z'),
         ('teste-origem', '${TEL_T}', 'wamid.ORIGEM3', 'entrada', 'contato', 'text', 'Olá! Vim pelo site (fictício)', '2026-12-10T15:05:00Z')`);
  const idT = sql(`select id from contatos where telefone = '554790038004'`);
  const idA = sql(`select id from contatos where telefone = '${TEL_A}'`);
  const idB = sql(`select id from contatos where telefone = '${TEL_B}'`);

  const chave = 'teste-origem-' + crypto.randomBytes(8).toString('hex');
  sql(`insert into api_chaves (nome, hash, escopos) values ('Sara teste', '${crypto.createHash('sha256').update(chave).digest('hex')}', array['leitura','crm','config'])`);
  const api = (caminho, metodo = 'GET', corpo) => fetch(B + caminho, { method: metodo, headers: { authorization: 'Bearer ' + chave, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined })
    .then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

  // ---- Anúncio lido sozinho ----
  let r = await api(`/api/v1/contatos/${idA}/origens`);
  ok('anúncio "Clique para o WhatsApp" vira a origem sozinho, com título e ctwa_clid', r.status === 200 && r.json?.origem?.origem === 'anuncio_meta'
    && r.json.origem.detalhe === 'Insônia (fictício)' && r.json.origem.dados?.ctwa_clid === 'ARx-ficticio' && r.json.origem.quem_registrou === 'painel', JSON.stringify(r.json));
  await api(`/api/v1/contatos/${idA}/origens`);
  ok('ler de novo não duplica o anúncio', sql(`select count(*) from contato_origens where referencia = 'wa:wamid.ORIGEM1'`) === '1');

  r = await api(`/api/v1/contatos/${idT}/origens`);
  ok('texto pronto conhecido vira a origem (sem o 9 no cadastro; duas mensagens no dia, um toque)', r.json?.caminho?.length === 1 && r.json.origem?.origem === 'site' && r.json.origem.detalhe === 'Botão do site', JSON.stringify(r.json?.caminho));

  // ---- Toque seguinte não troca a origem ----
  r = await api(`/api/v1/contatos/${idA}/origens`, 'POST', { origem: 'google', canal: 'whatsapp', detalhe: 'disse que achou no Google', quando: antes(1) });
  ok('toque depois do anúncio: 201, e_a_origem false, origem continua o anúncio', r.status === 201 && r.json?.e_a_origem === false && r.json?.origem === 'google' && r.json?.origem_do_lead?.origem === 'anuncio_meta'
    && r.json?.quem_registrou === 'Sara teste', JSON.stringify(r.json));
  r = await api(`/api/v1/contatos/${idA}/origens`, 'POST', { origem: 'vi_num_outdoor' });
  ok('origem fora da lista: 400 com a lista', r.status === 400 && /anuncio_meta/.test(r.json?.erro || ''), r.json?.erro);
  r = await api(`/api/v1/contatos/${idA}/origens`, 'POST', { origem: 'site', canal: 'pombo' });
  ok('canal inválido: 400', r.status === 400);

  // ---- Sem pista perde para a primeira pista; campanha nunca é origem ----
  r = await api('/api/v1/origens', 'POST', { contato_id: idB, origem: 'whatsapp_direto', quem_registrou: 'IA retroativo', quando: antes(5), dados: { confianca: 0.2 } });
  ok('recurso origens (retroativo): 201 com quem_registrou e dados', r.status === 201 && r.json?.quem_registrou === 'IA retroativo' && r.json?.dados?.confianca === 0.2, JSON.stringify(r.json));
  r = await api(`/api/v1/contatos/${idB}/origens`, 'POST', { origem: 'indicacao', detalhe: 'Dra. Fictícia', quando: antes(2) });
  ok('pista depois do "sem pista": vira a origem', r.status === 201 && r.json?.e_a_origem === true && r.json?.origem_do_lead?.detalhe === 'Dra. Fictícia', JSON.stringify(r.json));
  r = await api(`/api/v1/contatos/${idB}/origens`, 'POST', { origem: 'campanha', detalhe: 'Ver meu presente', quando: antes(10) });
  ok('campanha, mesmo mais antiga: entra no caminho e não vira origem', r.status === 201 && r.json?.e_a_origem === false && r.json?.origem_do_lead?.origem === 'indicacao');

  // ---- Origem da empresa e idempotência ----
  r = await api('/api/v1/config/origens', 'PUT', { valor: [{ id: 'parceira_ficticia', nome: 'Clínica parceira (fictícia)' }] });
  r = await api(`/api/v1/contatos/${idB}/origens`, 'POST', { origem: 'parceira_ficticia', quando: antes(1) });
  ok('crm_config "origens" acrescenta uma origem da empresa', r.status === 201, JSON.stringify(r.json));
  const n1 = sql(`select count(*) from contato_origens where contato_id = '${idB}'`);
  r = await api(`/api/v1/contatos/${idB}/origens`, 'POST', { origem: 'site', chave: 'rotina-123' });
  const r2 = await api(`/api/v1/contatos/${idB}/origens`, 'POST', { origem: 'site', chave: 'rotina-123' });
  ok('mesma "chave": repetido true e não grava de novo', r.status === 201 && r2.status === 200 && r2.json?.repetido === true
    && sql(`select count(*) from contato_origens where contato_id = '${idB}'`) === String(Number(n1) + 1));

  // ---- Ficha ----
  r = await api(`/api/v1/ficha?telefone=${TEL_A}`);
  const fa = r.json?.contatos?.[0];
  ok('ficha: contatos[].origem e caminho (do mais antigo ao mais novo)', fa?.origem?.origem === 'anuncio_meta' && fa?.caminho?.length === 2 && fa.caminho[1].origem === 'google', JSON.stringify(fa?.caminho));
  r = await api(`/api/v1/ficha?telefone=5547990038999`);
  ok('ficha de quem não existe continua igual', r.status === 200 && r.json?.encontrado === false);

  // ---- Código da conversa do Instagram (IG-XXXX) ----
  const TEL_IG = '5547990038003';
  const ig = { rede: 'instagram', conta_id: 'conta-origem', pessoa_id: 'pessoa-origem' };
  await api('/api/v1/redes/mensagens', 'POST', { rede: 'instagram', conta_id: 'conta-origem', pessoa: { id: 'pessoa-origem', usuario: 'ficticia' }, mid: 'mid-origem-1', direcao: 'entrada', origem: 'contato', texto: 'Oi (fictício)', enviada_em: antes(1) });
  const k1 = await api('/api/v1/redes/codigo', 'POST', ig); const k2 = await api('/api/v1/redes/codigo', 'POST', ig);
  ok('código da conversa: IG-XXXX e sempre o mesmo', /^IG-[2-9A-Z]{4}$/.test(k1.json?.codigo || '') && k1.json.codigo === k2.json?.codigo, JSON.stringify(k1.json));
  r = await api('/api/v1/redes/ligar', 'POST', { codigo: String(k1.json?.codigo).toLowerCase(), telefone: TEL_IG });
  const idIg = r.json?.contato_id;
  ok('ligar pelo código e o telefone', r.status === 200 && Boolean(idIg), JSON.stringify(r.json));
  r = await api('/api/v1/redes/ligar', 'POST', { codigo: k1.json?.codigo, telefone: TEL_A });
  ok('mesmo código com outro telefone: 409, não troca a ligação', r.status === 409);
  r = await api('/api/v1/redes/ligar', 'POST', { codigo: 'IG-ZZZZ', telefone: TEL_IG });
  ok('código que não existe: 404', r.status === 404);

  // ---- Tela: aba Comercial ----
  const b = await lancar(); const erros = [];
  const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  p.on('pageerror', (e) => erros.push(e.message.slice(0, 160)));
  await entrar(p, 'amanda@teste.local');
  await p.goto(B + '/crm'); await p.waitForLoadState('networkidle');
  await p.click('role=tab[name="Comercial"]'); await p.waitForTimeout(1500);
  const cartao = (nome) => p.locator('article', { hasText: nome });
  ok('cartão mostra "Veio de" com a origem', ((await cartao('Origem Anuncio').locator('[data-origem]').textContent()) || '') === 'Anúncio (Meta) · Insônia (fictício)'
    && ((await cartao('Origem Indicada').locator('[data-origem]').textContent()) || '') === 'Indicação · Dra. Fictícia');
  await p.selectOption('select[aria-label="Filtrar por origem"]', 'anuncio_meta'); await p.waitForTimeout(300);
  ok('filtro por origem: só os do anúncio', (await cartao('Origem Anuncio').count()) === 1 && (await cartao('Origem Indicada').count()) === 0);
  await p.screenshot({ path: out + 'origem_comercial.png' });
  await p.selectOption('select[aria-label="Filtrar por origem"]', ''); await p.waitForTimeout(300);

  await cartao('Origem Indicada').click(); await p.waitForSelector('aside[aria-label="Origem Indicada"]');
  const janela = p.locator('aside[aria-label="Origem Indicada"]');
  await janela.locator('ol li').first().waitFor();
  ok('janela: "De onde veio" com a origem, os 5 toques e o follow-up no caminho', ((await janela.locator('section[aria-label="De onde veio"]').textContent()) || '').includes('Veio de: Indicação · Dra. Fictícia')
    && (await janela.locator('li[data-passo=origem]').count()) === 5 && ((await janela.locator('li[data-passo=automatica]').textContent()) || '').includes('Follow-up 1h enviado'));
  // Editar sem trocar de etapa não entra no caminho; trocar de etapa entra uma vez.
  const outra = sql(`select id from crm_etapas where tipo = 'aberta' and not arquivado order by ordem offset 1 limit 1`);
  await p.selectOption('#op-etapa', outra); await janela.locator('button[type=submit]:has-text("Salvar")').click(); await p.waitForTimeout(1500);
  await cartao('Origem Indicada').click(); await p.waitForSelector('aside[aria-label="Origem Indicada"]');
  await p.fill('#op-interesse', 'Consulta online (fictício)'); await janela.locator('button[type=submit]:has-text("Salvar")').click(); await p.waitForTimeout(1500);
  await cartao('Origem Indicada').click(); await p.waitForSelector('aside[aria-label="Origem Indicada"]'); await janela.locator('ol li').first().waitFor();
  ok('caminho: mudança de etapa do funil entra uma vez', (await janela.locator('li[data-passo=funil]').count()) === 1);
  await janela.locator('button:has-text("Acrescentar origem")').click();
  await p.selectOption('#op-origem', 'indicacao_profissional'); await p.fill('#op-origem-detalhe', 'Dr. Fictício');
  await janela.locator('button:has-text("Registrar")').click(); await p.waitForTimeout(1500);
  const quem = sql(`select quem_registrou from contato_origens where contato_id = '${idB}' and origem = 'indicacao_profissional' and not arquivado`);
  ok('equipe acrescenta pela janela: grava com o nome de quem clicou', quem.length > 0 && quem !== 'Sara teste', quem);
  await cartao('Origem Indicada').click(); await p.waitForSelector('aside[aria-label="Origem Indicada"]');
  await janela.locator('ol li').first().waitFor();
  await p.screenshot({ path: out + 'origem_janela.png' });
  await janela.locator('button[aria-label^="Remover Veio de: Indicação"]').click(); await p.waitForTimeout(1500);
  r = await api(`/api/v1/contatos/${idB}/origens`);
  ok('remover a origem errada: a próxima pista mais antiga vira a origem', r.json?.origem?.origem === 'parceira_ficticia',
    JSON.stringify(r.json?.origem));
  ok('remover só arquiva (fica no banco)', sql(`select count(*) from contato_origens where contato_id = '${idB}' and origem = 'indicacao' and arquivado`) === '1');
  ok('sem erro de página', !erros.length, erros.join(' | '));
  await b.close();
  r = await api(`/api/v1/contatos/${idT}/origens`);
  ok('ler de novo não duplica o texto pronto', r.json?.caminho?.length === 1);
  r = await api(`/api/v1/contatos/${idIg}/origens`);
  ok('conversa do Instagram ligada vira a origem sozinha', r.json?.origem?.origem === 'instagram' && r.json.origem.detalhe === '@ficticia', JSON.stringify(r.json?.origem));

  // ---- A leitura automática não segura a ficha (28/12) ----
  // Outra sessão prende contato_origens para escrita por 6 s: a leitura automática fica parada, a ficha não.
  const trava = spawn('psql', ['-q', process.env.DATABASE_URL, '-c', 'begin', '-c', 'lock table contato_origens in share row exclusive mode', '-c', 'select pg_sleep(6)', '-c', 'commit'], { stdio: 'ignore' });
  const solta = new Promise((ok2) => trava.on('exit', ok2));
  await new Promise((ok2) => setTimeout(ok2, 1000));
  const t0 = Date.now();
  r = await api(`/api/v1/ficha?telefone=${TEL_A}`);
  const demora = Date.now() - t0;
  ok('leitura automática parada: a ficha responde sem esperar por ela', r.status === 200 && r.json?.contatos?.[0]?.origem?.origem === 'anuncio_meta' && demora < 3000 && trava.exitCode === null, demora + ' ms');
  await solta;
  r = await api(`/api/v1/ficha?telefone=${TEL_A}`);
  ok('solta a trava: a ficha continua certa', r.status === 200 && r.json?.contatos?.[0]?.origem?.origem === 'anuncio_meta');

  // ---- Limpeza ----
  sql(`update api_chaves set ativa = false where nome = 'Sara teste';
       update oportunidades set arquivado = true where contato_id in ('${idA}', '${idB}');
       update contato_origens set arquivado = true where contato_id in ('${idA}', '${idB}');
       delete from crm_config where chave in ('origens', 'origens_textos');
       delete from painel_auditoria where acao = 'ligar' and recurso = 'redes_conversas';
       delete from rs_mensagens where conta_id = 'instagram:conta-origem'; delete from rs_conversas where conta_id = 'instagram:conta-origem';
       delete from rs_contas where id = 'instagram:conta-origem'`);
  console.log(res.join('\n'));
  const falhas = res.filter((x) => x.startsWith('FALHA')).length;
  console.log(`\n${res.length - falhas}/${res.length} ok`);
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
