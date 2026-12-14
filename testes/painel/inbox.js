// Testes da Inbox (fases 1.1, 2.1 e 2.3): lista, conversa, rótulos por origem, mídia, citação, reação,
// editada/apagada, não lidas, CPF mascarado e auditoria do master, isolamento entre empresas, permissão,
// a resposta pelo painel contra um n8n falso (webhook painel_enviar) que também faz o papel do receptor,
// e Assumir / Devolver pra Sara (nome do agente em crm_config "agente"; com o aviso painel_retomar e a pausa por resposta no celular).
// Roda pelo rodar.sh, depois do central.js (usa a Clínica Outra e o admin dela). Dados 100% fictícios.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const { execSync } = require('child_process');
const out = (process.env.SAIDA || __dirname + '/saida') + '/'; fs.mkdirSync(out, { recursive: true });
const sql = (q, url = process.env.DATABASE_URL) => execSync(`psql -qAt -v ON_ERROR_STOP=1 "${url}"`, { input: q, env: process.env }).toString().trim();
const PORTA = new URL(process.env.BASE_URL || 'http://localhost:3100').port;
const GERAL = `http://localhost:${PORTA}`;
const OUTRA = `http://outra.localhost:${PORTA}`;
// Microfone falso (27/10): o teste grava um áudio pela Inbox sem pedir permissão a ninguém.
const lancar = () => chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const res = []; const ok = (n, c, extra = '') => res.push((c ? 'OK   ' : 'FALHA') + ' ' + n + (extra ? ' — ' + extra : ''));
async function entrar(p, base, email, senha = 'senha123', destino = '/inbox') {
  await p.goto(base + destino); await p.fill('#email', email); await p.fill('#senha', senha);
  await Promise.all([p.waitForLoadState('networkidle'), p.click('button[type=submit]')]); await p.waitForTimeout(700);
  if (p.url().includes('/entrar/verificacao')) { await p.fill('#codigo', '123456'); await Promise.all([p.waitForLoadState('networkidle'), p.click('button[type=submit]')]); await p.waitForTimeout(800); }
}

// Guarda o corpo das respostas das ações da Inbox (o que de fato chega ao navegador) e, em "acoes",
// o id e os argumentos de cada ação chamada (para chamá-la de novo direto, sem a tela).
async function capturar(p, lista, acoes = []) {
  // Leituras (lista e conversa) vêm de GET /api/painel/ler/*; ações (gravar) continuam em POST /inbox.
  await p.route((u) => u.pathname.startsWith('/api/painel/ler/'), async (route) => {
    const r = await route.fetch(); const corpo = await r.text(); lista.push(corpo);
    await route.fulfill({ response: r, body: corpo });
  });
  await p.route((u) => u.pathname === '/inbox', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    acoes.push({ id: route.request().headers()['next-action'], corpo: route.request().postData() || '' });
    const r = await route.fetch(); const corpo = await r.text(); lista.push(corpo);
    await route.fulfill({ response: r, body: corpo });
  });
}
// Chama uma ação do servidor direto (fetch com o id da ação), como faria alguém fora da tela.
const chamarAcao = (p, id, args) => p.evaluate(async ({ id, args }) => {
  const r = await fetch('/inbox', { method: 'POST', headers: { 'next-action': id, accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(args) });
  return r.status + ' ' + await r.text();
}, { id, args });

// n8n falso: recebe o aviso conversa_devolvida (painel_retomar) e confere o segredo. Os pedidos de envio (receptor
// falso, abaixo) entram na mesma lista, para os testes contarem tudo o que saiu do painel.
const n8n = { pedidos: [], n: 0 };
const dolar = (t) => '$q$' + String(t).replace(/\$q\$/g, '') + '$q$';
const servidorN8n = http.createServer((req, res) => {
  let corpo = ''; req.on('data', (x) => { corpo += x; }); req.on('end', () => {
    const d = (() => { try { return JSON.parse(corpo); } catch { return {}; } })();
    n8n.pedidos.push({ url: req.url, segredo: req.headers['x-painel-segredo'], corpo: d });
    const responder = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.headers['x-painel-segredo'] !== process.env.N8N_WEBHOOK_SEGREDO) return responder({ ok: false, erro: 'segredo' });
    responder({ ok: true });
  });
});
// Envio pela Inbox (POST /whatsapp/enviar no receptor, 26/10): confere a chave interna e, como o receptor faria depois
// de enviar pela Meta, grava a mensagem no espelho com origem 'painel' e quem mandou em bruto.por.
function receptorEnviar(req, res) {
  let corpo = ''; req.on('data', (x) => { corpo += x; }); req.on('end', () => {
    const d = (() => { try { return JSON.parse(corpo); } catch { return {}; } })();
    n8n.pedidos.push({ url: req.url, chave: req.headers['x-receptor-chave'], corpo: d });
    const responder = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.headers['x-receptor-chave'] !== process.env.RECEPTOR_CHAVE_INTERNA) return responder(401, { erro: 'chave inválida' });
    if (String(d.texto).includes('FALHAR')) return responder(200, { ok: false, erro: '131026', detalhe: 'Resposta com DADO_SENSIVEL do receptor' });
    const wamid = `wamid.TESTE${++n8n.n}`;
    sql(`insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, status, status_em, enviada_em, bruto)
           values (${dolar(d.phone_number_id)}, ${dolar(d.to)}, '${wamid}', 'saida', 'painel', 'text', ${dolar(d.texto)}, 'enviada', now(), now(),
                   jsonb_build_object('origem', 'registro', 'por', ${dolar(d.por)}));
         update wa_conversas set ultima_em = now(), ultima_resumo = left(${dolar(d.texto)}, 160), ultima_direcao = 'saida'
          where numero_id = ${dolar(d.phone_number_id)} and wa_id = ${dolar(d.to)};`);
    responder(200, { ok: true, wamid });
  });
}

// Mídia pela Inbox (POST /whatsapp/enviar-midia, 27/10): corpo = o arquivo, dados em x-envio (base64url). Como o
// receptor faria, grava a linha no espelho com origem 'painel' e o tipo que a Meta recebeu.
function receptorEnviarMidia(req, res) {
  const partes = []; req.on('data', (x) => partes.push(x)); req.on('end', () => {
    const corpo = Buffer.concat(partes);
    const d = (() => { try { return JSON.parse(Buffer.from(String(req.headers['x-envio'] || ''), 'base64url').toString('utf8')); } catch { return {}; } })();
    const mime = String(req.headers['content-type'] || '');
    n8n.pedidos.push({ url: req.url, chave: req.headers['x-receptor-chave'], corpo: d, mime, tamanho: corpo.length });
    const responder = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.headers['x-receptor-chave'] !== process.env.RECEPTOR_CHAVE_INTERNA) return responder(401, { erro: 'chave inválida' });
    if (String(d.nome).includes('CONVERSAO')) return responder(200, { ok: false, erro: 'conversao_falhou' });
    const tipo = d.voz || mime.startsWith('audio/') ? 'audio' : mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'document';
    const wamid = `wamid.MIDIA${++n8n.n}`;
    const midia = JSON.stringify({ id: 'up' + n8n.n, mime_type: tipo === 'audio' ? 'audio/ogg' : mime, filename: tipo === 'document' ? d.nome : undefined });
    sql(`insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, midia, status, status_em, enviada_em, bruto)
           values (${dolar(d.phone_number_id)}, ${dolar(d.to)}, '${wamid}', 'saida', 'painel', '${tipo}', ${d.legenda ? dolar(d.legenda) : 'null'}, ${dolar(midia)}::jsonb, 'enviada', now(), now(),
                   jsonb_build_object('origem', 'registro', 'por', ${dolar(d.por)}));
         update wa_conversas set ultima_em = now(), ultima_direcao = 'saida' where numero_id = ${dolar(d.phone_number_id)} and wa_id = ${dolar(d.to)};`);
    responder(200, { ok: true, wamid, tipo });
  });
}

// Receptor falso (GET /whatsapp/midia/<token>): como o de verdade, só entrega enquanto o link vale na central.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const receptor = { pedidos: [] };
const servidorReceptor = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/whatsapp/enviar') return receptorEnviar(req, res);
  if (req.method === 'POST' && req.url === '/whatsapp/enviar-midia') return receptorEnviarMidia(req, res);
  const tok = (req.url.match(/^\/whatsapp\/midia\/(?:[a-z0-9-]+\/)?([A-Za-z0-9_-]{24,128})$/) || [])[1];
  const achou = tok ? sql(`select caminho || '|' || coalesce(mime, '') from wa_midia_links where token = '${tok}' and expira_em > now()`) : '';
  receptor.pedidos.push({ tok, achou });
  if (!achou) { res.writeHead(404); return res.end(); }
  const [, mime] = achou.split('|');
  res.writeHead(200, { 'content-type': mime || 'application/octet-stream' }); res.end(mime.startsWith('image/') ? PNG : Buffer.alloc(64));
});

const NUM = '100000000000001';           // phone_number_id fictício da empresa de teste
const BIA = '5547900001001', CARLOS = '5547900001002', DANI = '5547900001003';
// Ontem ao meio-dia no fuso do painel: o separador "Ontem" não depende da hora em que o teste roda.
const ONTEM = `(date_trunc('day', now() at time zone 'America/Sao_Paulo') - interval '12 hours') at time zone 'America/Sao_Paulo'`;
const SEMENTE = `
delete from wa_reacoes; delete from wa_mensagens; delete from wa_conversas; delete from wa_contatos;
insert into crm_config (chave, valor) values ('agente', '{"nome": "Sara", "assumir": true, "avisos_url": "http://127.0.0.1:${process.env.PORTA_N8N || 3999}/painel-retomar"}') on conflict (chave) do update set valor = excluded.valor;
insert into wa_contatos (numero_id, wa_id, nome_perfil, nome_salvo) values
  ('${NUM}', '${BIA}', 'Bia perfil', 'Beatriz Ficticia'),
  ('${NUM}', '${CARLOS}', 'Carlos Ficticio', null),
  ('${NUM}', '${DANI}', 'Daniela Ficticia', null);
insert into wa_conversas (numero_id, wa_id, ultima_em, ultima_resumo, ultima_direcao, ultima_entrada_em, nao_lidas) values
  ('${NUM}', '${BIA}', now() - interval '5 minutes', 'Tipo de mensagem não suportado', 'entrada', now() - interval '5 minutes', 3),
  ('${NUM}', '${CARLOS}', now() - interval '2 days', 'Obrigado, até mais', 'saida', now() - interval '2 days', 0),
  ('${NUM}', '${DANI}', now() - interval '3 hours', 'Mensagem antiga 130', 'entrada', now() - interval '3 hours', 0);
insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, midia, resposta_a, status, editada_em, versoes, apagada_em, enviada_em, bruto, erro) values
  ('${NUM}', '${BIA}', 'wamid.TI1', 'entrada', 'contato', 'text', 'Oi, gostaria de marcar uma consulta', null, null, null, null, null, null, ${ONTEM}, '{"segredo":"BRUTO_SECRETO"}', null),
  ('${NUM}', '${BIA}', 'wamid.TI2', 'saida', 'api', 'desconhecido', null, null, null, 'entregue', null, null, null, ${ONTEM} + interval '10 minutes', null, null),
  ('${NUM}', '${BIA}', 'wamid.TI2b', 'saida', 'api', 'desconhecido', null, null, null, 'entregue', null, null, null, ${ONTEM} + interval '10 minutes 4 seconds', null, null),
  ('${NUM}', '${BIA}', 'wamid.TI3', 'entrada', 'contato', 'image', 'Foto do pedido médico', '{"id":"m1","mime_type":"image/png","caminho":"teste/100000000000001/CAMINHO_SECRETO.png"}', null, null, null, null, null, now() - interval '60 minutes', null, null),
  ('${NUM}', '${BIA}', 'wamid.TI4', 'saida', 'celular', 'text', 'Recebido, obrigado!', null, null, 'lida', now() - interval '45 minutes', '["Recebido"]', null, now() - interval '50 minutes', null, '{"x":"ERRO_SECRETO"}'),
  ('${NUM}', '${BIA}', 'wamid.TI5', 'entrada', 'contato', 'text', 'mensagem que vou apagar', null, null, null, null, null, now() - interval '39 minutes', now() - interval '40 minutes', null, null),
  ('${NUM}', '${BIA}', 'wamid.TI6', 'entrada', 'contato', 'text', 'Meu CPF é 123.456.789-09', null, null, null, null, null, null, now() - interval '30 minutes', null, null),
  ('${NUM}', '${BIA}', 'wamid.TI7', 'saida', 'celular', 'text', 'Pode ser às 15h?', null, 'wamid.TI1', 'enviada', null, null, null, now() - interval '20 minutes', null, null),
  ('${NUM}', '${BIA}', 'wamid.TA1', 'entrada', 'contato', 'audio', null, '{"id":"m3","mime_type":"audio/ogg; codecs=opus","caminho":"teste/100000000000001/wamid.TA1.ogg"}', null, null, null, null, null, now() - interval '17 minutes', null, null),
  ('${NUM}', '${BIA}', 'wamid.TA2', 'entrada', 'contato', 'audio', null, '{"id":"m4","mime_type":"audio/ogg","caminho":"clinica-outra/200000000000002/OUTRA.ogg"}', null, null, null, null, null, now() - interval '16 minutes', null, null),
  ('${NUM}', '${BIA}', 'wamid.TI8', 'entrada', 'contato', 'document', 'exame.pdf', '{"id":"m2","mime_type":"application/pdf","filename":"exame.pdf"}', null, null, null, null, null, now() - interval '15 minutes', null, null),
  ('${NUM}', '${BIA}', 'wamid.TI9', 'entrada', 'historico', 'text', 'Mensagem antiga importada', null, null, null, null, null, null, now() - interval '10 minutes', null, null),
  ('${NUM}', '${BIA}', 'wamid.TI10', 'entrada', 'contato', 'unsupported', 'Tipo de mensagem não suportado pelo WhatsApp oficial', null, null, null, null, null, null, now() - interval '5 minutes', null, null),
  ('${NUM}', '${CARLOS}', 'wamid.TC1', 'saida', 'celular', 'text', 'Obrigado, até mais', null, null, 'lida', null, null, null, now() - interval '2 days', null, null);
insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, enviada_em)
  select '${NUM}', '${DANI}', 'wamid.TD' || n, 'entrada', 'contato', 'text', 'Mensagem antiga ' || n, now() - interval '3 hours' - (130 - n) * interval '1 minute'
    from generate_series(1, 130) n;
insert into wa_reacoes (numero_id, wamid, autor, emoji, em) values ('${NUM}', 'wamid.TI4', '${BIA}', '👍', now() - interval '44 minutes');
`;

(async () => {
  sql(SEMENTE);
  await new Promise((r) => servidorN8n.listen(Number(process.env.PORTA_N8N || 3999), '127.0.0.1', r));
  await new Promise((r) => servidorReceptor.listen(Number(new URL(process.env.RECEPTOR_URL || 'http://127.0.0.1:3998').port), '127.0.0.1', r));
  const b = await lancar();
  const erros = [];
  const novo = async (vp = { width: 1280, height: 900 }, extra = {}) => {
    const c = await b.newContext({ viewport: vp, ...extra }); const p = await c.newPage();
    p.on('pageerror', (e) => erros.push(p.url() + ' ' + e.message.slice(0, 120)));
    return [c, p];
  };
  const item = (p, nome) => p.locator('section[aria-label="Conversas"] li', { hasText: nome });
  const conversa = (p) => p.locator('section[aria-label^="Conversa com"]');

  // ---- Secretária (Amanda, membro com inbox.ver) ----
  let [ctx, p] = await novo();
  const respostas = []; await capturar(p, respostas);
  await entrar(p, GERAL, 'amanda@teste.local');
  ok('Amanda abre a Inbox', p.url().endsWith('/inbox'), p.url());
  ok('lista mostra as conversas pelo nome salvo', (await item(p, 'Beatriz Ficticia').count()) === 1 && (await item(p, 'Carlos Ficticio').count()) === 1);
  ok('conversa com 3 não lidas mostra o contador', (await item(p, 'Beatriz Ficticia').locator('[aria-label="3 não lidas"]').textContent().catch(() => '')) === '3');
  // 15/10: a lista não mostra mais o selo "24h"; o cabeçalho só avisa quando a janela está fechada (teste mais abaixo).
  ok('lista sem o selo "24h"', (await item(p, 'Beatriz Ficticia').getByText('24h', { exact: true }).count()) === 0
    && (await item(p, 'Carlos Ficticio').getByText('24h', { exact: true }).count()) === 0);
  // 27/10: a última de saída aparece como "Você:", em qualquer empresa (antes, "Clínica:" fixo no código).
  ok('lista: última de saída com "Você:"', ((await item(p, 'Carlos Ficticio').textContent()) || '').includes('Você: Obrigado, até mais')
    && !((await p.locator('section[aria-label="Conversas"]').textContent()) || '').includes('Clínica:'));
  ok('ordem: a mais recente primeiro', ((await p.locator('section[aria-label="Conversas"] li').first().textContent()) || '').includes('Beatriz'));
  ok('sem inbox.responder: aviso de somente leitura', (await p.getByText('Somente leitura: sua conta não tem a permissão para responder pelo painel.').count()) === 1);

  await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await conversa(p).getByText('Oi, gostaria de marcar uma consulta').first().waitFor({ timeout: 8000 }).catch(() => {});
  const txt = ((await conversa(p).textContent()) || '').replace(/\s+/g, ' ');
  ok('conversa abre com as mensagens', txt.includes('Oi, gostaria de marcar uma consulta') && txt.includes('Pode ser às 15h?'), txt.slice(0, 200));
  ok('mensagem da Sara sem texto', txt.includes('Mensagem da Sara (texto ainda não registrado)'));
  ok('rótulos por origem (Sara, Equipe (celular), Histórico)', (await conversa(p).locator('[data-direcao="saida"]', { hasText: 'Sara' }).count()) === 2
    && txt.includes('Equipe (celular)') && txt.includes('Histórico'));
  ok('foto fora da tela ainda não pede o arquivo', !receptor.pedidos.length);
  await conversa(p).locator('[data-id]', { hasText: 'Foto do pedido médico' }).scrollIntoViewIfNeeded();
  const foto = conversa(p).locator('[data-id]', { hasText: 'Foto do pedido médico' }).locator('img');
  await foto.waitFor({ timeout: 8000 }).catch(() => {});
  const srcFoto = (await foto.getAttribute('src').catch(() => '')) || '';
  ok('foto aparece sozinha ao entrar na tela, com a legenda, por link curto do receptor', srcFoto.startsWith(process.env.RECEPTOR_URL + '/whatsapp/midia/') && txt.includes('Foto do pedido médico')
    && (await foto.evaluate((i) => i.complete && i.naturalWidth > 0).catch(() => false)), srcFoto);
  ok('documento com o nome do arquivo (sem repetir) e "baixando…" enquanto o receptor não baixou', txt.includes('Documento: exame.pdf · baixando…') && txt.split('exame.pdf').length === 2);
  const idA1 = sql("select id from wa_mensagens where wamid = 'wamid.TA1'"), idA2 = sql("select id from wa_mensagens where wamid = 'wamid.TA2'");
  const audio1 = conversa(p).locator(`[data-id="${idA1}"]`);
  await audio1.getByRole('button', { name: 'Ouvir áudio' }).click();
  await audio1.locator('audio').waitFor({ timeout: 8000 }).catch(() => {});
  const srcAudio = (await audio1.locator('audio').getAttribute('src').catch(() => '')) || '';
  ok('áudio: "Ouvir áudio" vira o player com o arquivo', srcAudio.startsWith(process.env.RECEPTOR_URL + '/whatsapp/midia/') && (await audio1.locator('audio[controls]').count()) === 1, srcAudio);
  // 27/10: o player ficava com largura zero dentro do balão (tocava e não dava para pausar nem voltar).
  const larguraAudio = (await audio1.locator('audio').boundingBox().catch(() => null))?.width ?? 0;
  ok('áudio: o player aparece inteiro (pausar e voltar à vista)', larguraAudio >= 200, String(larguraAudio));
  await p.waitForTimeout(500);
  const tokA = srcAudio.split('/').pop();
  ok('o receptor entregou o áudio pelo link (tipo sem o codecs)', receptor.pedidos.some((x) => x.tok === tokA && x.achou.endsWith('|audio/ogg')), JSON.stringify(receptor.pedidos.slice(-2)));
  ok('link curto vale 10 minutos e é da empresa', sql(`select count(*) from wa_midia_links where token = '${tokA}' and empresa_id = 'teste' and expira_em between now() + interval '9 minutes' and now() + interval '11 minutes'`) === '1');
  const audio2 = conversa(p).locator(`[data-id="${idA2}"]`);
  await audio2.getByRole('button', { name: 'Ouvir áudio' }).click(); await p.waitForTimeout(1200);
  ok('arquivo de outra empresa não abre', (await audio2.locator('audio').count()) === 0 && ((await audio2.locator('[role=alert]').textContent().catch(() => '')) || '').includes('Mídia não encontrada'));
  ok('tipo não suportado', txt.includes('Tipo de mensagem não suportado') && !txt.includes('pelo WhatsApp oficial'));
  ok('marcas de editada e apagada', (await conversa(p).locator('[data-id]', { hasText: 'Recebido, obrigado!' }).getByText('editada').count()) === 1
    && (await conversa(p).locator('[data-id]', { hasText: 'mensagem que vou apagar' }).getByText('apagada').count()) === 1);
  ok('reação embaixo da bolha', (await conversa(p).locator('[data-id]', { hasText: 'Recebido, obrigado!' }).getByText('👍').count()) === 1);

  // Texto da IA pelo histórico (visão falas_ia, supabase/visoes/falas_ia_n8n.sql): os dois balões sem texto recebem
  // os dois parágrafos da resposta, na ordem, e o texto fica gravado na mensagem. A fala do paciente não entra.
  const quando = (seg) => `to_char(((${ONTEM}) + interval '10 minutes' + interval '${seg} seconds') at time zone 'America/Sao_Paulo', 'DD-MM-YYYY HH24:MI:SS')`;
  sql(`create table if not exists ia_hist_teste (telefone text, "timestamp" text, conversation_history jsonb);
       delete from ia_hist_teste;
       insert into ia_hist_teste values
         ('${BIA}@s.whatsapp.net', ${quando(-3)}, '{"role":"model","parts":[{"text":"Olá! Eu sou a Sara.\\n\\nComo posso te chamar?"}]}'),
         ('${BIA}@s.whatsapp.net', ${quando(-60)}, '{"role":"user","parts":[{"text":"FALA_DO_PACIENTE"}]}'),
         ('${BIA}@s.whatsapp.net', 'data-ruim', '{"role":"model","parts":[{"text":"LINHA_RUIM"}]}');`);
  sql(fs.readFileSync(__dirname + '/../../supabase/visoes/falas_ia_n8n.sql', 'utf8').replace('public.mensagens_gemini_cliente', 'ia_hist_teste'));
  await item(p, 'Carlos Ficticio').getByRole('button').click(); await p.waitForTimeout(800);
  await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await conversa(p).getByText('Como posso te chamar?').first().waitFor({ timeout: 8000 }).catch(() => {});
  const txtIa = ((await conversa(p).textContent()) || '').replace(/\s+/g, ' ');
  ok('texto da Sara vem do histórico, um parágrafo por balão', txtIa.indexOf('Olá! Eu sou a Sara.') >= 0 && txtIa.indexOf('Olá! Eu sou a Sara.') < txtIa.indexOf('Como posso te chamar?')
    && !txtIa.includes('texto ainda não registrado') && !txtIa.includes('FALA_DO_PACIENTE') && !txtIa.includes('LINHA_RUIM')
    && (await conversa(p).locator('[data-direcao="saida"]', { hasText: 'Sara' }).count()) === 2, txtIa.slice(0, 220));
  ok('texto da Sara fica gravado na mensagem', sql(`select string_agg(texto, '|' order by enviada_em) || '#' || count(*) filter (where bruto->>'texto_de' = 'historico_ia') from wa_mensagens where wamid in ('wamid.TI2','wamid.TI2b')`) === 'Olá! Eu sou a Sara.|Como posso te chamar?#2');
  ok('resposta mostra a mensagem citada', ((await conversa(p).locator('[data-id]', { hasText: 'Pode ser às 15h?' }).locator('blockquote').textContent()) || '').includes('Oi, gostaria de marcar'));
  ok('status da saída (lida, enviada)', (await conversa(p).locator('[aria-label="Lida"]').count()) === 1 && (await conversa(p).locator('[aria-label="Enviada"]').count()) === 1);
  const seps = await conversa(p).locator('[role=separator]').allTextContents();
  ok('separadores de dia (Ontem ... Hoje)', seps[0] === 'Ontem' && seps[seps.length - 1] === 'Hoje', seps.join('|'));
  ok('secretária vê o CPF inteiro', txt.includes('123.456.789-09'));
  ok('sem inbox.responder: sem caixa de resposta', (await p.locator('#resposta-inbox').count()) === 0);
  await p.screenshot({ path: out + '20_inbox_claro.png' });
  await p.click('text=Tema escuro'); await p.waitForTimeout(400); await p.screenshot({ path: out + '21_inbox_escuro.png' }); await p.click('text=Tema claro');
  await p.waitForTimeout(500);
  ok('abrir zera as não lidas no banco', sql(`select nao_lidas || '|' || (lida_ate is not null) from wa_conversas where wa_id='${BIA}'`) === '0|true');
  ok('e a lista tira o contador', (await item(p, 'Beatriz Ficticia').locator('[aria-label$="não lidas"]').count()) === 0);
  // 16/10: quem leu fica gravado e aparece no cabeçalho; a abertura vai para o Registro (uma linha a cada 30 min).
  ok('abrir grava quem leu', sql(`select coalesce(lida_por, '') from wa_conversas where wa_id='${BIA}'`) === 'Amanda Teste');
  ok('cabeçalho mostra "Lida por"', ((await p.locator('[data-lida-por]').textContent()) || '').includes('Lida por Amanda Teste'));
  ok('abertura da equipe vai para a auditoria (ler_conversa)', sql(`select count(*) from central_auditoria a join painel_usuarios u on u.id = a.usuario_id
                    where a.acao = 'ler_conversa' and u.email = 'amanda@teste.local' and a.alvo = '${NUM}:1001'`) === '1');
  const tudo = respostas.join('\n');
  ok('caminho da mídia, bruto e erro não vão para o navegador', tudo.includes('Pode ser às 15h?') && !tudo.includes('CAMINHO_SECRETO') && !tudo.includes('BRUTO_SECRETO') && !tudo.includes('ERRO_SECRETO'),
    `${respostas.length} respostas; ` + ['Pode ser às 15h?', 'CAMINHO_SECRETO', 'BRUTO_SECRETO', 'ERRO_SECRETO'].map((k) => k + '=' + tudo.includes(k)).join(' '));

  // Empresa com dois números: a lista mostra por qual linha veio cada conversa
  ok('com um número só, sem etiqueta de linha', (await p.locator('section[aria-label="Conversas"] [data-linha]').count()) === 0);
  sql(`insert into whatsapp_numeros (phone_number_id, empresa_id, nome) values ('${NUM}', 'teste', 'Principal'), ('100000000000009', 'teste', 'Número de teste')
       on conflict (phone_number_id) do update set nome = excluded.nome, empresa_id = excluded.empresa_id`);
  await p.waitForTimeout(11000);
  // 15/10: o número com mais conversas é o principal e não ganha etiqueta; conversa de outro número mostra a linha.
  sql(`insert into wa_conversas (numero_id, wa_id, ultima_em, ultima_resumo, ultima_direcao) values ('100000000000009', '554788880099', now() - interval '2 days', 'oi', 'entrada') on conflict do nothing;
       insert into wa_contatos (numero_id, wa_id, nome_salvo) values ('100000000000009', '554788880099', 'Linha Dois Ficticia') on conflict do nothing;`);
  await p.waitForTimeout(11000);
  ok('com dois números: conversa do principal sem etiqueta, a do outro número com a linha',
    (await item(p, 'Beatriz Ficticia').locator('[data-linha]').count()) === 0
    && ((await item(p, 'Linha Dois Ficticia').locator('[data-linha]').textContent().catch(() => '')) || '') === 'Número de teste');
  sql(`delete from wa_contatos where wa_id = '554788880099'; delete from wa_conversas where wa_id = '554788880099';
       delete from whatsapp_numeros where phone_number_id in ('${NUM}', '100000000000009')`);

  // Atualização automática: mensagem nova chega sem recarregar
  sql(`insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, enviada_em) values ('${NUM}', '${BIA}', 'wamid.TI11', 'entrada', 'contato', 'text', 'Chegou agora durante o teste', now());
       update wa_conversas set ultima_em = now(), ultima_resumo = 'Chegou agora durante o teste', nao_lidas = nao_lidas + 1 where wa_id = '${BIA}';`);
  await p.waitForTimeout(12000);
  ok('mensagem nova aparece sozinha em 10 s', (await conversa(p).getByText('Chegou agora durante o teste').count()) === 1);
  ok('com a conversa aberta, a nova já conta como lida', sql(`select nao_lidas from wa_conversas where wa_id='${BIA}'`) === '0');

  // Busca no servidor
  await p.fill('#busca-inbox', 'carl'); await p.waitForTimeout(1500);
  ok('busca pelo nome', (await p.locator('section[aria-label="Conversas"] li').count()) === 1 && (await item(p, 'Carlos Ficticio').count()) === 1);
  await p.fill('#busca-inbox', '1003'); await p.waitForTimeout(1500);
  ok('busca pelos dígitos do número', (await p.locator('section[aria-label="Conversas"] li').count()) === 1 && (await item(p, 'Daniela Ficticia').count()) === 1);
  await p.fill('#busca-inbox', 'ninguém%'); await p.waitForTimeout(1500);
  ok('busca sem resultado', (await p.getByText('Nenhuma conversa encontrada.').count()) === 1);
  await p.fill('#busca-inbox', ''); await p.waitForTimeout(1500);

  // Páginas antigas
  await item(p, 'Daniela Ficticia').getByRole('button').click();
  await conversa(p).getByText('Mensagem antiga 130', { exact: true }).waitFor({ timeout: 8000 }).catch(() => {});
  ok('conversa longa abre nas 100 mais recentes', (await conversa(p).getByText('Mensagem antiga 31', { exact: true }).count()) === 1
    && (await conversa(p).getByText('Mensagem antiga 30', { exact: true }).count()) === 0);
  await conversa(p).getByRole('button', { name: 'Carregar mais antigas' }).click(); await p.waitForTimeout(1500);
  ok('"Carregar mais antigas" traz o começo e some no fim', (await conversa(p).getByText('Mensagem antiga 1', { exact: true }).count()) === 1
    && (await conversa(p).getByRole('button', { name: 'Carregar mais antigas' }).count()) === 0
    && (await conversa(p).locator('[data-id]').count()) === 130);
  // Rolou para cima: a atualização automática não puxa para o fim
  await p.evaluate(() => { const el = document.querySelector('[data-id]').parentElement.parentElement; el.scrollTop = 0; });
  sql(`insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, enviada_em) values ('${NUM}', '${DANI}', 'wamid.TD131', 'entrada', 'contato', 'text', 'Mensagem antiga 131', now());`);
  await p.waitForTimeout(12000);
  const rol = await p.evaluate(() => document.querySelector('[data-id]').parentElement.parentElement.scrollTop);
  ok('mensagem nova chega sem perder a posição de quem rolou para cima', rol < 50 && (await conversa(p).locator('[data-id]').count()) === 131, String(rol));
  await ctx.close();

  // ---- Celular: uma coluna por vez ----
  [ctx, p] = await novo({ width: 390, height: 844 }, { isMobile: true });
  await entrar(p, GERAL, 'amanda@teste.local');
  ok('celular: só a lista', await p.locator('section[aria-label="Conversas"]').isVisible() && !(await p.getByText('Escolha uma conversa na lista').isVisible()));
  await item(p, 'Beatriz Ficticia').getByRole('button').click(); await p.waitForTimeout(1500);
  ok('celular: abre a conversa no lugar da lista', await conversa(p).isVisible() && !(await p.locator('section[aria-label="Conversas"]').isVisible()));
  await p.screenshot({ path: out + '22_inbox_celular.png' });
  const larg = await p.evaluate(() => document.documentElement.scrollWidth); ok('celular sem rolagem lateral', larg <= 390, String(larg));
  await p.getByRole('button', { name: 'Voltar para a lista' }).click(); await p.waitForTimeout(300);
  ok('celular: Voltar mostra a lista', await p.locator('section[aria-label="Conversas"]').isVisible());
  await ctx.close();

  // ---- Resposta pelo painel (fase 2.3): a empresa libera e a Amanda recebe "Responder pelo painel" ----
  sql(`update empresas set modulos = array_append(modulos, 'inbox.responder') where id = 'teste' and not 'inbox.responder' = any(modulos);
       update painel_vinculos set permissoes = array_append(permissoes, 'inbox.responder')
        where usuario_id = (select id from painel_usuarios where email = 'amanda@teste.local') and empresa_id = 'teste';`);
  const idAmanda = sql(`select id from painel_usuarios where email = 'amanda@teste.local'`);
  [ctx, p] = await novo();
  const respR = [], acoesR = []; await capturar(p, respR, acoesR);
  await entrar(p, GERAL, 'amanda@teste.local');
  await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await conversa(p).getByText('Pode ser às 15h?').waitFor({ timeout: 8000 }).catch(() => {});
  // Nome editável: o lápis troca o nome na Inbox e no contato do CRM com o mesmo telefone, com histórico no banco da empresa
  sql(`insert into contatos (nome, telefone) values ('Nome antigo no CRM', '${BIA}') on conflict (telefone) do update set nome = excluded.nome, arquivado = false;
       update painel_vinculos set permissoes = array_append(permissoes, 'crm.editar')
        where usuario_id = '${idAmanda}' and empresa_id = 'teste' and not 'crm.editar' = any(permissoes);`);
  let antesNome = acoesR.length;
  await p.getByRole('button', { name: 'Editar o nome do contato' }).click();
  await p.fill('#nome-contato', '  Beatriz   Corrigida '); await p.press('#nome-contato', 'Enter');
  await conversa(p).locator('header').getByText('Beatriz Corrigida').waitFor({ timeout: 8000 }).catch(() => {});
  const acaoRenomear = (acoesR[antesNome] || {}).id;
  ok('lápis troca o nome no cabeçalho e na lista', (await conversa(p).locator('header').getByText('Beatriz Corrigida', { exact: true }).count()) === 1 && (await item(p, 'Beatriz Corrigida').count()) === 1);
  ok('nome do painel gravado sem mexer no nome da agenda', sql(`select nome_painel || '|' || nome_salvo || '|' || nome_painel_por from wa_contatos where wa_id='${BIA}'`) === 'Beatriz Corrigida|Beatriz Ficticia|Amanda Teste');
  ok('histórico da troca no banco da empresa', sql(`select anterior || '|' || novo || '|' || por from wa_contatos_nomes where wa_id='${BIA}' order by id desc limit 1`) === 'Beatriz Ficticia|Beatriz Corrigida|Amanda Teste');
  ok('contato do CRM com o mesmo telefone atualizado', sql(`select nome from contatos where telefone='${BIA}'`) === 'Beatriz Corrigida');
  const audNome = sql(`select coalesce(detalhe::text, '') from central_auditoria where acao = 'renomear_contato' order by id desc limit 1`);
  ok('auditoria central registra a troca sem o nome', audNome.includes('limpou') && !audNome.includes('Beatriz'), audNome);
  ok('sincronização da agenda não apaga o nome do painel', (sql(`update wa_contatos set nome_salvo = 'Bia da agenda' where wa_id='${BIA}'`), true)
    && sql(`select coalesce(nullif(nome_painel,''), nome_salvo) from wa_contatos where wa_id='${BIA}'`) === 'Beatriz Corrigida');
  sql(`update wa_contatos set nome_salvo = 'Beatriz Ficticia' where wa_id='${BIA}'`);
  // Vazio volta ao nome da agenda
  await p.getByRole('button', { name: 'Editar o nome do contato' }).click();
  await p.fill('#nome-contato', ''); await p.press('#nome-contato', 'Enter');
  await conversa(p).locator('header').getByText('Beatriz Ficticia').waitFor({ timeout: 8000 }).catch(() => {});
  ok('nome vazio volta ao nome do WhatsApp', (await conversa(p).locator('header').getByText('Beatriz Ficticia', { exact: true }).count()) === 1
    && sql(`select coalesce(nome_painel, 'NULO') from wa_contatos where wa_id='${BIA}'`) === 'NULO'
    && sql(`select nome from contatos where telefone='${BIA}'`) === 'Beatriz Corrigida');
  const longo = await chamarAcao(p, acaoRenomear, [NUM, BIA, 'x'.repeat(81)]);
  ok('nome com mais de 80 caracteres é recusado', longo.includes('passou de 80'), longo.slice(0, 120));
  ok('secretária com a permissão vê a caixa de resposta', await p.locator('#resposta-inbox').isEnabled() && (await p.getByText(/Somente leitura/).count()) === 0);
  const audEnvioAntes = Number(sql(`select count(*) from central_auditoria where acao = 'enviar_mensagem'`));
  await p.fill('#resposta-inbox', 'Resposta fictícia pelo painel'); await p.press('#resposta-inbox', 'Enter');
  await conversa(p).locator('[data-id]', { hasText: 'Resposta fictícia pelo painel' }).waitFor({ timeout: 8000 }).catch(() => {});
  const bolhaR = conversa(p).locator('[data-id]', { hasText: 'Resposta fictícia pelo painel' });
  ok('Enter envia e a bolha aparece como "Painel · Amanda Teste"', (await bolhaR.count()) === 1 && ((await bolhaR.textContent()) || '').includes('Painel · Amanda Teste'),
    ((await bolhaR.textContent().catch(() => '')) || '').slice(0, 120));
  ok('a bolha "enviando…" some quando o espelho traz a mensagem', (await conversa(p).locator('[data-pendente]').count()) === 0 && (await p.inputValue('#resposta-inbox')) === '');
  const ped = n8n.pedidos[n8n.pedidos.length - 1] || { corpo: {} };
  ok('receptor recebe a chave interna e os campos certos', ped.url === '/whatsapp/enviar' && ped.chave === process.env.RECEPTOR_CHAVE_INTERNA
    && ped.corpo.phone_number_id === NUM && ped.corpo.to === BIA && ped.corpo.texto === 'Resposta fictícia pelo painel'
    && ped.corpo.por === 'Amanda Teste', JSON.stringify({ ...ped, chave: ped.chave ? '…' : null }).slice(0, 300));
  ok('painel não grava no espelho: a linha é a do receptor (falso)', sql(`select count(*) || '|' || min(origem) from wa_mensagens where texto = 'Resposta fictícia pelo painel'`) === '1|painel');
  const audE = sql(`select a.empresa_id || '|' || a.alvo || '|' || coalesce(a.detalhe::text, '') from central_auditoria a where a.acao = 'enviar_mensagem' order by a.id desc limit 1`);
  ok('envio registrado na auditoria central, sem o texto', Number(sql(`select count(*) from central_auditoria where acao = 'enviar_mensagem'`)) === audEnvioAntes + 1
    && audE.startsWith(`teste|${NUM}:1001|`) && audE.includes('enviada') && !audE.includes('Resposta fictícia') && !audE.includes(BIA), audE);
  // 27/10 (Mateus): responder pelo painel é como responder pelo celular. A conversa não passa para a equipe; a Sara
  // só fica quieta pelo tempo de sempre (pausa da resposta da equipe). Assumir por 24 h ou sempre é só pelo botão.
  await p.waitForTimeout(800);
  ok('responder pelo painel não assume a conversa', sql(`select dono || '|' || coalesce(dono_ate::text, '-') from wa_conversas where wa_id='${BIA}'`) === 'ia|-'
    && sql(`select count(*) from central_auditoria where acao = 'assumir_conversa' and alvo = '${NUM}:1001'`) === '0');
  const cab = () => p.locator('section[aria-label^="Conversa com"] header');
  await p.reload(); await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await cab().getByText(/pausada até/).waitFor({ timeout: 8000 }).catch(() => {});
  ok('depois da resposta pelo painel: "Sara pausada até" (a equipe respondeu) e o botão Assumir',
    /Sara pausada até \d{2}:\d{2} \(a equipe respondeu\)/.test(((await cab().textContent()) || '').replace(/\s+/g, ' '))
    && (await p.getByRole('button', { name: 'Assumir', exact: true }).count()) === 1, ((await cab().textContent()) || '').slice(0, 200));
  // Pausa por empresa (27/10): crm_config "agente".pausa_min muda o "pausada até" (a clínica e a SSA têm tempos diferentes).
  sql(`update crm_config set valor = valor || '{"pausa_min": 30}' where chave = 'agente'`);
  const esperado30 = sql(`select to_char((max(enviada_em) + interval '30 minutes') at time zone 'America/Sao_Paulo', 'HH24:MI') from wa_mensagens where wa_id = '${BIA}' and origem in ('celular', 'painel')`);
  await p.reload(); await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await cab().getByText(/pausada até/).waitFor({ timeout: 8000 }).catch(() => {});
  ok('pausa da empresa (30 min): "Sara pausada até" 30 min depois da resposta', ((await cab().textContent()) || '').includes(`Sara pausada até ${esperado30}`),
    `${esperado30} | ${((await cab().textContent()) || '').slice(0, 160)}`);
  sql(`update crm_config set valor = valor - 'pausa_min' where chave = 'agente'`);
  // Para os testes de Devolver a seguir, a conversa fica com a equipe como se alguém tivesse clicado em Assumir.
  sql(`update wa_conversas set dono = 'humano', dono_por = 'Amanda Teste', dono_em = now(), dono_ate = now() + interval '24 hours' where wa_id = '${BIA}'`);
  await p.reload(); await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await p.getByRole('button', { name: 'Devolver pra Sara' }).waitFor({ timeout: 8000 }).catch(() => {});
  ok('lista marca a conversa com a equipe', (await item(p, 'Beatriz Ficticia').getByText('Equipe', { exact: true }).count()) === 1
    && (await item(p, 'Carlos Ficticio').getByText('Equipe', { exact: true }).count()) === 0);
  // Shift+Enter quebra a linha
  const nAntesShift = n8n.pedidos.length;
  await p.fill('#resposta-inbox', 'Linha 1'); await p.press('#resposta-inbox', 'Shift+Enter'); await p.type('#resposta-inbox', 'Linha 2'); await p.waitForTimeout(500);
  ok('Shift+Enter não envia', n8n.pedidos.length === nAntesShift && (await p.inputValue('#resposta-inbox')) === 'Linha 1\nLinha 2');
  await p.getByRole('button', { name: 'Enviar', exact: true }).click(); await p.waitForTimeout(2000);
  ok('botão Enviar manda o texto com a quebra de linha', (n8n.pedidos[n8n.pedidos.length - 1] || { corpo: {} }).corpo.texto === 'Linha 1\nLinha 2');
  // Erro da Meta: mensagem curta na própria caixa, sem o corpo da resposta do n8n
  await p.fill('#resposta-inbox', 'Isto vai FALHAR'); await p.press('#resposta-inbox', 'Enter'); await p.waitForTimeout(2000);
  const erroE = (await conversa(p).locator('[role=alert]').textContent().catch(() => '')) || '';
  ok('erro da Meta aparece na caixa, sem vazar a resposta', erroE.includes('A Meta recusou o envio (código 131026)') && !respR.join('\n').includes('DADO_SENSIVEL')
    && (await p.inputValue('#resposta-inbox')) === 'Isto vai FALHAR', erroE);
  // Comando ("/r") não sai pelo painel: o n8n trataria como a equipe digitando o comando (27/10).
  const nCmd = n8n.pedidos.length;
  await p.fill('#resposta-inbox', '/r'); await p.press('#resposta-inbox', 'Enter'); await p.waitForTimeout(1500);
  ok('"/r" é recusado na hora, sem chegar ao receptor', ((await conversa(p).locator('[role=alert]').textContent().catch(() => '')) || '').includes('Comandos (como /r) não podem ser enviados')
    && n8n.pedidos.length === nCmd);
  await p.fill('#resposta-inbox', '');
  // Foto com legenda (27/10): 📎, legenda na caixa, Enter envia; o receptor recebe o arquivo inteiro e os dados.
  ok('caixa vazia mostra 📎 e 🎤 (gravar áudio)', await p.getByRole('button', { name: 'Anexar foto, vídeo, áudio ou documento' }).isEnabled()
    && await p.getByRole('button', { name: 'Gravar áudio' }).isEnabled());
  await p.setInputFiles('[data-seletor-arquivo]', { name: 'mapa.png', mimeType: 'image/png', buffer: PNG });
  ok('arquivo escolhido aparece acima da caixa, com o tamanho', ((await conversa(p).locator('[data-anexo]').textContent().catch(() => '')) || '').includes('mapa.png')
    && ((await conversa(p).locator('[data-anexo]').textContent()) || '').includes('O texto vai como legenda'));
  const audMidiaAntes = Number(sql(`select count(*) from central_auditoria where acao = 'enviar_midia'`));
  await p.fill('#resposta-inbox', 'Mapa da clínica fictícia'); await p.press('#resposta-inbox', 'Enter');
  await conversa(p).locator('[data-id]', { hasText: 'Mapa da clínica fictícia' }).waitFor({ timeout: 10000 }).catch(() => {});
  const pedFoto = n8n.pedidos.filter((x) => x.url === '/whatsapp/enviar-midia').pop() || { corpo: {} };
  ok('foto: receptor recebe a chave, o arquivo inteiro, o tipo, a legenda e quem mandou', pedFoto.chave === process.env.RECEPTOR_CHAVE_INTERNA
    && pedFoto.mime === 'image/png' && pedFoto.tamanho === PNG.length && pedFoto.corpo.nome === 'mapa.png' && pedFoto.corpo.legenda === 'Mapa da clínica fictícia'
    && pedFoto.corpo.voz === false && pedFoto.corpo.por === 'Amanda Teste' && pedFoto.corpo.phone_number_id === NUM && pedFoto.corpo.to === BIA,
    JSON.stringify({ ...pedFoto, chave: pedFoto.chave ? '…' : null }).slice(0, 300));
  const bolhaFoto = conversa(p).locator('[data-id]', { hasText: 'Mapa da clínica fictícia' });
  ok('foto: bolha "Painel · Amanda Teste" com a legenda, caixa e anexo limpos', (await bolhaFoto.count()) === 1 && ((await bolhaFoto.textContent()) || '').includes('Painel · Amanda Teste')
    && (await p.inputValue('#resposta-inbox')) === '' && (await conversa(p).locator('[data-anexo]').count()) === 0);
  const audM = sql(`select coalesce(detalhe::text, '') from central_auditoria where acao = 'enviar_midia' order by id desc limit 1`);
  ok('mídia na auditoria central, sem legenda nem nome do arquivo', Number(sql(`select count(*) from central_auditoria where acao = 'enviar_midia'`)) === audMidiaAntes + 1
    && audM.includes('enviada') && audM.includes('image') && !audM.includes('Mapa') && !audM.includes('mapa.png'), audM);
  // Arquivo de áudio com texto: o áudio vai sem legenda e o texto vai numa mensagem à parte.
  await p.setInputFiles('[data-seletor-arquivo]', { name: 'orientacao.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(4096, 1) });
  ok('áudio escolhido avisa que o texto vai à parte', ((await conversa(p).locator('[data-anexo]').textContent()) || '').includes('O texto vai numa mensagem à parte'));
  const nAud = n8n.pedidos.length;
  await p.fill('#resposta-inbox', 'Ouça a orientação acima'); await p.press('#resposta-inbox', 'Enter');
  await conversa(p).locator('[data-id]', { hasText: 'Ouça a orientação acima' }).waitFor({ timeout: 10000 }).catch(() => {});
  const novosAud = n8n.pedidos.slice(nAud);
  ok('áudio + texto: primeiro o áudio (sem legenda), depois o texto', novosAud.length === 2 && novosAud[0].url === '/whatsapp/enviar-midia' && novosAud[0].corpo.legenda === ''
    && novosAud[0].mime === 'audio/mpeg' && novosAud[1].url === '/whatsapp/enviar' && novosAud[1].corpo.texto === 'Ouça a orientação acima', JSON.stringify(novosAud.map((x) => [x.url, x.mime, x.corpo.legenda ?? x.corpo.texto])));
  // Gravar áudio pela tela: microfone (falso no teste) → "Parar e enviar" → mensagem de voz.
  const nGrav = n8n.pedidos.length;
  await p.getByRole('button', { name: 'Gravar áudio' }).click();
  await conversa(p).locator('[data-gravando]').waitFor({ timeout: 8000 }).catch(() => {});
  ok('gravando: mostra o tempo, Cancelar e Parar e enviar', ((await conversa(p).locator('[data-gravando]').textContent().catch(() => '')) || '').includes('Gravando 0:0'));
  await p.waitForTimeout(2200);
  await p.getByRole('button', { name: 'Parar e enviar' }).click();
  await p.waitForTimeout(3000);
  const pedVoz = n8n.pedidos.slice(nGrav).find((x) => x.url === '/whatsapp/enviar-midia') || { corpo: {} };
  ok('áudio gravado vai como voz, com o arquivo do navegador', pedVoz.corpo.voz === true && /^audio\/(webm|ogg|mp4)/.test(pedVoz.mime || '') && pedVoz.tamanho > 200
    && /^gravacao\.(webm|ogg|m4a)$/.test(pedVoz.corpo.nome || ''), JSON.stringify({ mime: pedVoz.mime, tamanho: pedVoz.tamanho, nome: pedVoz.corpo.nome, voz: pedVoz.corpo.voz }));
  ok('depois de gravar, a caixa volta', (await conversa(p).locator('[data-gravando]').count()) === 0 && await p.locator('#resposta-inbox').isEnabled());
  // Cancelar a gravação não manda nada.
  const nCanc = n8n.pedidos.length;
  await p.getByRole('button', { name: 'Gravar áudio' }).click();
  await conversa(p).locator('[data-gravando]').waitFor({ timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(800);
  await conversa(p).locator('[data-gravando]').getByRole('button', { name: 'Cancelar' }).click(); await p.waitForTimeout(1200);
  ok('Cancelar a gravação não envia', n8n.pedidos.length === nCanc && (await conversa(p).locator('[data-gravando]').count()) === 0);
  // Erro do receptor (conversão) aparece curto na caixa, e o arquivo continua escolhido para tentar de novo.
  await p.setInputFiles('[data-seletor-arquivo]', { name: 'CONVERSAO.webm', mimeType: 'video/webm', buffer: Buffer.alloc(512, 2) });
  await p.press('#resposta-inbox', 'Enter'); await p.waitForTimeout(2000);
  ok('erro de conversão: mensagem clara e o arquivo fica', ((await conversa(p).locator('[role=alert]').textContent().catch(() => '')) || '').includes('Não consegui converter este arquivo')
    && (await conversa(p).locator('[data-anexo]').count()) === 1);
  await conversa(p).getByRole('button', { name: 'Tirar o arquivo' }).click();
  // Arquivo acima de 25 MB não sai da tela.
  const nGrande = n8n.pedidos.length;
  await p.setInputFiles('[data-seletor-arquivo]', { name: 'grande.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(26 * 1024 * 1024) });
  ok('arquivo acima de 25 MB é recusado na tela', ((await conversa(p).locator('[role=alert]').textContent().catch(() => '')) || '').includes('acima de 25 MB')
    && (await conversa(p).locator('[data-anexo]').count()) === 0 && n8n.pedidos.length === nGrande);
  // Nome da IA que vem no texto ("*Sara:*" + quebra) sai da bolha: o nome já está em cima (27/10).
  sql(`insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, status, enviada_em) values ('${NUM}', '${BIA}', 'wamid.PREFIXO', 'saida', 'api', 'text', E'*Sara:*\nPosso confirmar seu horário?', 'entregue', now() - interval '2 hours')`);
  await p.reload(); await item(p, 'Beatriz Ficticia').getByRole('button').click();
  const bolhaPre = conversa(p).locator('[data-id]', { hasText: 'Posso confirmar seu horário?' });
  await bolhaPre.waitFor({ timeout: 8000 }).catch(() => {});
  ok('"*Sara:*" no começo do texto da IA não aparece na bolha', (await bolhaPre.count()) === 1 && !((await bolhaPre.textContent()) || '').includes('*Sara:*')
    && sql(`select texto from wa_mensagens where wamid = 'wamid.PREFIXO'`).startsWith('*Sara:*'), ((await bolhaPre.textContent()) || '').slice(0, 120));
  // 28/10: a Sara passou a mandar "*Sara*" (sem os dois pontos); os modelos antigos da Meta ainda têm "*Sara:*".
  sql(`insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, status, enviada_em) values ('${NUM}', '${BIA}', 'wamid.PREFIXO2', 'saida', 'api', 'text', E'*Sara*\\nSeu retorno está confirmado.', 'entregue', now() - interval '110 minutes')`);
  await p.reload(); await item(p, 'Beatriz Ficticia').getByRole('button').click();
  const bolhaPre2 = conversa(p).locator('[data-id]', { hasText: 'Seu retorno está confirmado.' });
  await bolhaPre2.waitFor({ timeout: 8000 }).catch(() => {});
  ok('"*Sara*" (sem dois pontos) também sai da bolha', (await bolhaPre2.count()) === 1 && !((await bolhaPre2.textContent()) || '').includes('*Sara*'),
    ((await bolhaPre2.textContent()) || '').slice(0, 120));
  // 03/11: nome + linha em branco (como a Amanda da SSA manda) não deixa espaço em cima do texto.
  sql(`insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, status, enviada_em) values ('${NUM}', '${BIA}', 'wamid.PREFIXO3', 'saida', 'api', 'text', E'*Sara*\\n\\nTexto sem espaço em cima.\\n', 'entregue', now() - interval '109 minutes')`);
  await p.reload(); await item(p, 'Beatriz Ficticia').getByRole('button').click();
  const bolhaPre3 = conversa(p).locator('[data-id]', { hasText: 'Texto sem espaço em cima.' });
  await bolhaPre3.waitFor({ timeout: 8000 }).catch(() => {});
  const textoPre3 = await bolhaPre3.locator('p').first().evaluate((e) => e.textContent).catch(() => null);
  ok('nome + linha em branco: a bolha começa direto no texto', textoPre3 === 'Texto sem espaço em cima.', JSON.stringify(textoPre3));
  await p.screenshot({ path: out + '23_inbox_resposta.png' });
  // As respostas pelo painel acima pausam a Sara por alguns minutos (como o celular); daqui em diante os testes
  // olham só o dono da conversa, então elas ficam no passado.
  sql(`update wa_mensagens set enviada_em = now() - interval '1 hour' where wa_id = '${BIA}' and origem = 'painel'`);
  // Devolver pra Sara: volta para a IA e, com a última mensagem do contato, avisa o n8n para ela responder já
  sql(`update wa_conversas set ultima_direcao = 'entrada' where wa_id = '${BIA}'`);
  const nRet = n8n.pedidos.filter((x) => x.url === '/painel-retomar').length;
  let antesDono = acoesR.length;
  await p.getByRole('button', { name: 'Devolver pra Sara' }).click();
  await p.getByRole('button', { name: 'Assumir', exact: true }).waitFor({ timeout: 8000 }).catch(() => {});
  const acaoDevolver = (acoesR[antesDono] || {}).id;
  ok('Devolver pra Sara: banco volta para a IA e o cabeçalho mostra "Sara atendendo"',
    sql(`select dono || '|' || dono_por from wa_conversas where wa_id='${BIA}'`) === 'ia|Amanda Teste' && ((await cab().textContent()) || '').includes('Sara atendendo'));
  const ret = n8n.pedidos.filter((x) => x.url === '/painel-retomar');
  const ultRet = ret[ret.length - 1] || { corpo: {} };
  ok('devolver avisa o n8n (painel_retomar) com segredo e sem texto da conversa', ret.length === nRet + 1 && ultRet.segredo === 'segredo-n8n-de-teste'
    && ultRet.corpo.evento === 'conversa_devolvida' && ultRet.corpo.numero_id === NUM && ultRet.corpo.wa_id === BIA && ultRet.corpo.por === 'Amanda Teste'
    && ultRet.corpo.empresa === 'teste' && Object.keys(ultRet.corpo).length === 5, JSON.stringify(ultRet.corpo));
  ok('devolver fica na auditoria', sql(`select count(*) from central_auditoria where acao = 'devolver_conversa' and alvo = '${NUM}:1001'`) === '1');
  // Assumir pelo botão (sem enviar nada)
  antesDono = acoesR.length;
  await p.getByRole('button', { name: 'Assumir', exact: true }).click();
  ok('Assumir pergunta por quanto tempo', (await p.getByRole('group', { name: 'Assumir por quanto tempo' }).count()) === 1
    && (await p.getByRole('button', { name: 'Por 24 h' }).count()) === 1 && (await p.getByRole('button', { name: 'Sempre', exact: true }).count()) === 1);
  await p.getByRole('button', { name: 'Por 24 h' }).click();
  await p.getByRole('button', { name: 'Devolver pra Sara' }).waitFor({ timeout: 8000 }).catch(() => {});
  const acaoAssumir = (acoesR[antesDono] || {}).id;
  ok('Assumir por 24 h: equipe no banco com prazo, sem mandar mensagem', sql(`select dono || '|' || (dono_ate between now() + interval '23 hours' and now() + interval '25 hours') from wa_conversas where wa_id='${BIA}'`) === 'humano|true'
    && n8n.pedidos.filter((x) => x.url === '/painel-retomar').length === nRet + 1);
  ok('cabeçalho mostra até quando', /Equipe atendendo · Amanda Teste · até \d{2}\/\d{2} \d{2}:\d{2}/.test(((await cab().textContent()) || '')), ((await cab().textContent()) || '').slice(0, 200));
  await p.screenshot({ path: out + '24_inbox_assumida.png' });
  // Devolver com a última mensagem da clínica: não avisa o n8n (não há o que responder)
  sql(`update wa_conversas set ultima_direcao = 'saida' where wa_id = '${BIA}'`);
  const devolve2 = await chamarAcao(p, acaoDevolver, [NUM, BIA]);
  ok('devolver sem mensagem do contato pendente não avisa o n8n', devolve2.startsWith('200') && sql(`select dono from wa_conversas where wa_id='${BIA}'`) === 'ia'
    && n8n.pedidos.filter((x) => x.url === '/painel-retomar').length === nRet + 1, devolve2.slice(0, 120));
  // IA que ainda não respeita o Assumir (crm_config "agente" sem assumir: true, 27/10): o botão some e a ação recusa.
  sql(`update crm_config set valor = valor - 'assumir' where chave = 'agente'`);
  await p.reload(); await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await conversa(p).getByText('Pode ser às 15h?').waitFor({ timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(500);
  const semAssumir = await chamarAcao(p, acaoAssumir, [NUM, BIA, '24h']);
  ok('IA sem "assumir": sem botão Assumir e a ação recusa com o motivo', (await p.getByRole('button', { name: 'Assumir', exact: true }).count()) === 0
    && semAssumir.includes('ainda não respeita o Assumir') && sql(`select dono from wa_conversas where wa_id='${BIA}'`) === 'ia', semAssumir.slice(0, 160));
  sql(`update crm_config set valor = valor || '{"assumir": true}' where chave = 'agente'`);
  // Assumir "Sempre": sem prazo, "Fixa" na lista e no cabeçalho; contato esperando há mais de 30 min fica vermelho
  await p.reload(); await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await conversa(p).getByText('Pode ser às 15h?').waitFor({ timeout: 8000 }).catch(() => {});
  await p.getByRole('button', { name: 'Assumir', exact: true }).click();
  await p.getByRole('button', { name: 'Sempre', exact: true }).click();
  await p.getByRole('button', { name: 'Devolver pra Sara' }).waitFor({ timeout: 8000 }).catch(() => {});
  ok('Assumir sempre: equipe no banco sem prazo', sql(`select dono || '|' || coalesce(dono_ate::text, 'sem prazo') from wa_conversas where wa_id='${BIA}'`) === 'humano|sem prazo'
    && sql(`select count(*) from central_auditoria where acao = 'assumir_conversa' and alvo = '${NUM}:1001' and detalhe::text like '%sempre%'`) === '1');
  ok('cabeçalho e lista mostram "Fixa"', ((await cab().textContent()) || '').includes('Fixa com a equipe · Amanda Teste')
    && (await item(p, 'Beatriz Ficticia').getByText('Fixa', { exact: true }).count()) === 1);
  sql(`update wa_conversas set ultima_direcao = 'entrada', ultima_em = now() - interval '40 minutes' where wa_id = '${BIA}'`);
  await p.waitForTimeout(11000);
  ok('fixa com o contato sem resposta há 40 min fica vermelha na lista', (await item(p, 'Beatriz Ficticia').locator('[data-esperando="true"]').count()) === 1);
  sql(`update wa_conversas set ultima_direcao = 'saida', ultima_em = now() where wa_id = '${BIA}'`);
  // Prazo vencido: a Sara volta sozinha (o painel mostra "Sara atendendo" e o botão Assumir)
  sql(`update wa_conversas set dono_ate = now() - interval '1 minute' where wa_id = '${BIA}'`);
  await p.waitForTimeout(11000);
  ok('prazo vencido: "Sara atendendo" e botão Assumir', ((await cab().textContent()) || '').includes('Sara atendendo')
    && (await p.getByRole('button', { name: 'Assumir', exact: true }).count()) === 1 && (await item(p, 'Beatriz Ficticia').getByText('Equipe', { exact: true }).count()) === 0);
  const devolve3 = await chamarAcao(p, acaoDevolver, [NUM, BIA]);
  ok('devolver uma conversa já vencida não avisa nem audita de novo', devolve3.startsWith('200')
    && sql(`select count(*) from central_auditoria where acao = 'devolver_conversa' and alvo = '${NUM}:1001'`) === '2');
  sql(`update wa_conversas set dono = 'ia', dono_ate = null where wa_id = '${BIA}'`);
  // Equipe respondeu pelo celular agora: a Sara fica pausada (sem mudar o dono)
  sql(`insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, enviada_em) values ('${NUM}', '${DANI}', 'wamid.TDCEL', 'saida', 'celular', 'text', 'Respondi pelo celular', now() - interval '1 minute')`);
  await item(p, 'Daniela Ficticia').getByRole('button').click();
  await conversa(p).getByText('Respondi pelo celular').waitFor({ timeout: 8000 }).catch(() => {});
  const cabDani = ((await cab().textContent()) || '').replace(/\s+/g, ' ');
  ok('resposta pelo celular: "Sara pausada até" com o botão Assumir', /Sara pausada até \d{2}:\d{2} \(a equipe respondeu\)/.test(cabDani)
    && (await p.getByRole('button', { name: 'Assumir', exact: true }).count()) === 1 && sql(`select dono from wa_conversas where wa_id='${DANI}'`) === 'ia', cabDani.slice(0, 160));
  await p.screenshot({ path: out + '25_inbox_pausa_celular.png' });
  await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await conversa(p).getByText('Pode ser às 15h?').waitFor({ timeout: 8000 }).catch(() => {});
  const acaoEnviar = (acoesR.find((a) => a.corpo.includes('Resposta fictícia pelo painel')) || {}).id;
  ok('id da ação de enviar capturado', Boolean(acaoEnviar));
  // Janela de 24 h fechada: caixa desligada com o motivo, e a ação recusa mesmo chamada direto
  await item(p, 'Carlos Ficticio').getByRole('button').click();
  await conversa(p).getByText('Obrigado, até mais').first().waitFor({ timeout: 8000 }).catch(() => {});
  const linkFora = conversa(p).locator('footer a', { hasText: 'Abrir no WhatsApp' });
  ok('fora da janela: botão "Abrir no WhatsApp" leva ao WhatsApp Web oficial na conversa do contato',
    (await linkFora.getAttribute('href').catch(() => '')) === `https://web.whatsapp.com/send?phone=${CARLOS}`
    && (await linkFora.getAttribute('target').catch(() => '')) === 'whatsapp-clinica'
    && await (async () => { await conversa(p).locator('[data-menu-mais]').click(); const n = await conversa(p).locator('header a', { hasText: 'Abrir no WhatsApp' }).count(); await p.keyboard.press('Escape'); return n === 1; })()
    && (await conversa(p).getByText('Janela de 24 h fechada').count()) === 1);
  ok('fora da janela: caixa desligada com a explicação', (await p.locator('#resposta-inbox').isDisabled())
    && (await p.getByText('Fora da janela de 24 h: a Meta só permite modelo aprovado. Responda pelo celular ou espere o contato escrever.').count()) === 1
    && (await p.getByRole('button', { name: 'Gravar áudio' }).isDisabled()) && (await p.getByRole('button', { name: 'Anexar foto, vídeo, áudio ou documento' }).isDisabled()));
  const nPed = n8n.pedidos.length;
  const fora = await chamarAcao(p, acaoEnviar, [NUM, CARLOS, 'Tentativa fora da janela']);
  ok('fora da janela: a ação recusa mesmo chamada direto', fora.includes('Fora da janela de 24 h') && n8n.pedidos.length === nPed, fora.slice(0, 160));
  // Sem a permissão: a ação recusa chamada direto e a tela volta a ser só leitura
  sql(`update painel_vinculos set permissoes = array_remove(permissoes, 'inbox.responder') where usuario_id = '${idAmanda}' and empresa_id = 'teste'`);
  const semPerm = await chamarAcao(p, acaoEnviar, [NUM, BIA, 'Tentativa sem permissão']);
  ok('sem inbox.responder: a ação recusa chamada direto', semPerm.includes('não tem permissão para responder') && n8n.pedidos.length === nPed, semPerm.slice(0, 160));
  const semPermNome = await chamarAcao(p, acaoRenomear, [NUM, BIA, 'Tentativa sem permissão']);
  ok('sem inbox.responder: renomear recusa chamada direto', Boolean(acaoRenomear) && semPermNome.includes('não tem permissão para editar contatos')
    && sql(`select coalesce(nome_painel, 'NULO') from wa_contatos where wa_id='${BIA}'`) === 'NULO', semPermNome.slice(0, 160));
  const semPermDono = await chamarAcao(p, acaoAssumir, [NUM, BIA]);
  ok('sem inbox.responder: assumir recusa chamada direto', Boolean(acaoAssumir) && semPermDono.includes('não tem permissão para atender pelo painel')
    && sql(`select dono from wa_conversas where wa_id='${BIA}'`) === 'ia', semPermDono.slice(0, 160));
  await p.goto(GERAL + '/inbox'); await item(p, 'Beatriz Ficticia').getByRole('button').click(); await p.waitForTimeout(1500);
  ok('sem inbox.responder: a caixa some', (await p.locator('#resposta-inbox').count()) === 0 && (await p.getByText(/Somente leitura/).count()) === 1);
  ok('sem inbox.responder: sem o lápis do nome', (await p.getByRole('button', { name: 'Editar o nome do contato' }).count()) === 0);
  ok('sem inbox.responder: sem "Abrir no WhatsApp"', (await p.getByText('Abrir no WhatsApp').count()) === 0);
  ok('sem inbox.responder: sem botão Assumir, mas vê quem atende', (await p.getByRole('button', { name: 'Assumir', exact: true }).count()) === 0
    && ((await cab().textContent()) || '').includes('Sara atendendo'));
  await ctx.close();
  sql(`update empresas set modulos = array_remove(modulos, 'inbox.responder') where id = 'teste'`);

  // ---- Master (Planee): CPF mascarado, não mexe nas não lidas, acesso auditado ----
  sql(`update wa_conversas set nao_lidas = 3 where wa_id = '${BIA}'`);
  const audAntes = Number(sql(`select count(*) from central_auditoria where acao = 'abrir_conversa'`));
  [ctx, p] = await novo();
  const respM = []; await capturar(p, respM);
  await entrar(p, GERAL, 'planee@teste.local', 'senha123', '/empresas');
  await Promise.all([p.waitForURL(/\/inbox$/), p.selectOption('#trocar-empresa', 'teste')]); await p.waitForTimeout(800);
  await p.goto(GERAL + '/inbox');
  await item(p, 'Beatriz Ficticia').first().waitFor({ timeout: 8000 }).catch(() => undefined); // a lista chega depois da tela (09/10)
  ok('master abre a Inbox da empresa escolhida', p.url().endsWith('/inbox') && (await item(p, 'Beatriz Ficticia').count()) === 1, p.url());
  ok('master vê o aviso da visão da Planee', (await p.getByText(/Visão da Planee/).count()) === 1);
  await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await conversa(p).getByText(/Meu CPF/).waitFor({ timeout: 8000 }).catch(() => {});
  const txtM = ((await conversa(p).textContent()) || '');
  ok('master vê o CPF mascarado', txtM.includes('Meu CPF é ***.***.***-09') && !txtM.includes('123.456.789'), txtM.slice(0, 120));
  ok('CPF não sai do servidor para o master', respM.join('\n').includes('***.***.***-09') && !respM.join('\n').includes('123.456.789'), respM.length + ' respostas');
  await p.waitForTimeout(11500); // passa por uma atualização automática
  ok('master não zera as não lidas da clínica', sql(`select nao_lidas || '|' || coalesce(lida_ate::text, '') from wa_conversas where wa_id='${BIA}'`).startsWith('3|'));
  const aud = sql(`select empresa_id || '|' || alvo || '|' || coalesce(detalhe::text, '') from central_auditoria a join painel_usuarios u on u.id = a.usuario_id
                    where a.acao = 'abrir_conversa' and u.email = 'planee@teste.local' order by a.id desc limit 1`);
  ok('acesso do master registrado na auditoria central (sem telefone inteiro)', aud === `teste|${NUM}:1001|` && !aud.includes(BIA), aud);
  ok('atualização automática não repete a linha da auditoria', Number(sql(`select count(*) from central_auditoria where acao = 'abrir_conversa'`)) === audAntes + 1);
  // 15/10: o master também marca como não lida (só soma, nunca esconde nada da clínica) e fica na auditoria.
  sql(`update wa_conversas set nao_lidas = 0, lida_ate = now() where wa_id = '${BIA}'`);
  await p.click('[data-menu-mais]'); await p.click('[data-nao-lida]'); await p.waitForTimeout(1200);
  ok('master marca como não lida', sql(`select nao_lidas || '|' || (lida_ate is null) from wa_conversas where wa_id='${BIA}'`) === '1|true');
  ok('e a marcação do master fica na auditoria central', sql(`select alvo from central_auditoria a join painel_usuarios u on u.id = a.usuario_id
                    where a.acao = 'marcar_nao_lida' and u.email = 'planee@teste.local' order by a.id desc limit 1`) === `${NUM}:1001`);
  await ctx.close();

  // ---- Empresa de demonstração (migração 036, 14/12): o master usa como um usuário ----
  // Marcado na tela Empresas; sem máscara de CPF, sem o aviso da visão da Planee, abrir marca como lida.
  sql(`update wa_conversas set nao_lidas = 3, lida_ate = null where wa_id = '${BIA}'`);
  [ctx, p] = await novo();
  const respD = []; await capturar(p, respD);
  await entrar(p, GERAL, 'planee@teste.local', 'senha123', '/empresas');
  const caixaDemo = p.locator('[data-demonstracao="teste"]');
  ok('tela Empresas: caixa "Empresa de demonstração" desmarcada', (await caixaDemo.count()) === 1 && !(await caixaDemo.isChecked()));
  await caixaDemo.click(); await p.waitForTimeout(2500);
  ok('marcar grava no banco central e aparece o selo', sql(`select demonstracao from empresas where id = 'teste'`) === 't'
    && (await p.locator('[data-empresa="teste"] [data-selo-demonstracao]').count()) === 1);
  ok('a outra empresa continua sem demonstração', sql(`select demonstracao from empresas where id = 'clinica-outra'`) === 'f');
  await Promise.all([p.waitForURL(/\/inbox$/), p.selectOption('#trocar-empresa', 'teste')]); await p.waitForTimeout(800);
  await p.goto(GERAL + '/inbox');
  await item(p, 'Beatriz Ficticia').first().waitFor({ timeout: 8000 }).catch(() => undefined);
  ok('demonstração: sem o aviso da visão da Planee', (await p.getByText(/Visão da Planee/).count()) === 0);
  await item(p, 'Beatriz Ficticia').getByRole('button').click();
  await conversa(p).getByText(/Meu CPF/).waitFor({ timeout: 8000 }).catch(() => {});
  const txtD = ((await conversa(p).textContent()) || '');
  ok('demonstração: master vê o texto sem máscara, como um usuário', txtD.includes('123.456.789'), txtD.slice(0, 120));
  await p.waitForTimeout(2500);
  ok('demonstração: abrir marca como lida', sql(`select nao_lidas from wa_conversas where wa_id='${BIA}'`) === '0');
  ok('demonstração: leitura registrada como de usuário (ler_conversa)', sql(`select count(*) from central_auditoria a join painel_usuarios u on u.id = a.usuario_id
                    where a.acao = 'ler_conversa' and u.email = 'planee@teste.local'`) !== '0');
  await p.goto(GERAL + '/empresas'); await p.waitForTimeout(800);
  await p.locator(`[data-demonstracao="teste"]`).click(); await p.waitForTimeout(2500);
  ok('desmarcar volta à visão da Planee', sql(`select demonstracao from empresas where id = 'teste'`) === 'f');
  await ctx.close();

  // ---- Outra empresa: banco próprio, não vê as conversas da empresa de teste ----
  sql(`delete from wa_conversas; delete from wa_contatos;
       insert into wa_contatos (numero_id, wa_id, nome_perfil) values ('200000000000002', '5548900002001', 'Elisa Outra Ficticia');
       insert into wa_conversas (numero_id, wa_id, ultima_em, ultima_resumo, ultima_direcao) values ('200000000000002', '5548900002001', now(), 'Conversa só da Clínica Outra', 'entrada');
       delete from crm_config where chave = 'agente';`, process.env.OUTRA_DATABASE_URL);
  sql(`update empresas set modulos = array_append(modulos, 'inbox.ver') where id = 'clinica-outra' and not 'inbox.ver' = any(modulos)`);
  [ctx, p] = await novo();
  await entrar(p, OUTRA, 'admin2@teste.local', 'senhaforte1');
  ok('admin da outra empresa abre a Inbox dela', p.url().endsWith('/inbox'), p.url());
  ok('e vê só as conversas do banco dela', (await item(p, 'Elisa Outra Ficticia').count()) === 1 && (await item(p, 'Beatriz Ficticia').count()) === 0 && (await item(p, 'Carlos Ficticio').count()) === 0);
  // Sem crm_config "agente", o nome do agente é "IA": o "Sara" da empresa de teste não vaza para a outra.
  await item(p, 'Elisa Outra Ficticia').getByRole('button').click();
  await p.getByText('IA atendendo').first().waitFor({ timeout: 8000 }).catch(() => {});
  ok('outra empresa sem nome de agente: "IA atendendo", sem "Sara"', (await p.getByText('IA atendendo').count()) >= 1 && (await p.getByText(/Sara/).count()) === 0);
  await ctx.close();
  sql(`update empresas set modulos = array_remove(modulos, 'inbox.ver') where id = 'clinica-outra'`);

  // ---- Comprovante ligado à mensagem (26/10): "Ver na conversa" abre a Inbox na mensagem, destacada ----
  const tinhaInbox = sql(`select 'inbox.ver' = any(modulos) from empresas where id = 'teste'`) === 't';
  const tinhaPag = sql(`select 'pagamentos.ver' = any(modulos) from empresas where id = 'teste'`) === 't';
  sql(`update empresas set modulos = array(select distinct unnest(modulos || array['inbox.ver','pagamentos.ver'])) where id = 'teste'`);
  // 150 mensagens depois da do comprovante: ela fica fora da primeira página (100) e a tela precisa buscar a anterior.
  sql(`insert into wa_mensagens (numero_id, wa_id, wamid, direcao, origem, tipo, texto, enviada_em)
         select '${NUM}', '${BIA}', 'wamid.ENCHE' || g, 'entrada', 'contato', 'text', 'Mensagem de enchimento ' || g, ${ONTEM} + make_interval(mins => 20 + g)
           from generate_series(1, 150) g;
       insert into pagamentos (contato_id, valor, forma, wamid, criado_por, descricao)
         values ('00000000-0000-4000-8000-000000000001', 800, 'pix', 'wamid.TI1', 'IA', 'Comprovante de teste da Inbox');`);
  [ctx, p] = await novo();
  await entrar(p, GERAL, 'gestor@teste.local', 'senha123', '/comprovantes');
  await p.waitForTimeout(1500);
  const linkConv = p.locator('[data-ver-conversa]').first();
  ok('fila de comprovantes tem "Ver na conversa"', (await linkConv.count()) === 1 && ((await linkConv.getAttribute('href')) || '').includes('msg=wamid.TI1'),
    await linkConv.getAttribute('href').catch(() => ''));
  await linkConv.click();
  await p.waitForURL(/\/inbox\?msg=/, { timeout: 8000 }).catch(() => {});
  await p.locator('[data-destaque="true"]').waitFor({ timeout: 15000 }).catch(() => {});
  const dest = p.locator('[data-destaque="true"]');
  ok('abre a conversa certa, busca a página antiga e destaca a mensagem do comprovante', (await dest.count()) === 1
    && ((await dest.textContent()) || '').includes('Oi, gostaria de marcar uma consulta'), ((await dest.textContent().catch(() => '')) || '').slice(0, 120));
  const visivel = await dest.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }).catch(() => false);
  ok('a mensagem destacada está na tela (rolou até ela)', visivel);
  const selo = p.locator('[data-comprovante]').first();
  ok('a mensagem mostra o comprovante com valor e paciente', (await selo.count()) === 1 && /R\$\s?800,00/.test((await selo.textContent()) || '') && ((await selo.textContent()) || '').includes('Marina Teste'),
    ((await selo.textContent().catch(() => '')) || '').slice(0, 120));
  const statusMsg = await p.evaluate(async () => (await fetch('/inbox?msg=wamid.NAO_EXISTE')).status);
  await p.goto(GERAL + '/inbox?msg=wamid.NAO_EXISTE'); await p.waitForTimeout(2000);
  ok('mensagem que não está no espelho avisa, sem quebrar a tela', statusMsg === 200 && ((await p.textContent('body')) || '').includes('ainda não está no espelho'));
  await ctx.close();
  sql(`delete from pagamentos where descricao = 'Comprovante de teste da Inbox'; delete from wa_mensagens where wamid like 'wamid.ENCHE%';`);
  if (!tinhaPag) sql(`update empresas set modulos = array_remove(modulos, 'pagamentos.ver') where id = 'teste'`);
  if (!tinhaInbox) sql(`update empresas set modulos = array_remove(modulos, 'inbox.ver') where id = 'teste'`);

  // ---- Sem inbox.ver: a tela não abre nem por URL ----
  sql(`update painel_vinculos set permissoes = array_remove(permissoes, 'inbox.ver') where usuario_id = (select id from painel_usuarios where email = 'amanda@teste.local') and empresa_id = 'teste'`);
  [ctx, p] = await novo();
  await entrar(p, GERAL, 'amanda@teste.local', 'senha123', '/crm');
  await p.goto(GERAL + '/inbox');
  ok('sem inbox.ver, /inbox volta para outra tela', !p.url().endsWith('/inbox') && !((await p.textContent('nav')) || '').includes('Inbox'), p.url());
  await ctx.close();
  sql(`update painel_vinculos set permissoes = array_prepend('inbox.ver', permissoes) where usuario_id = (select id from painel_usuarios where email = 'amanda@teste.local') and empresa_id = 'teste'`);

  ok('sem erro de página', erros.length === 0, erros.join(' | ').slice(0, 300));
  console.log(res.join('\n')); await b.close(); servidorN8n.close(); servidorReceptor.close();
  const falhas = res.filter((l) => l.startsWith('FALHA')).length; console.log(`\n${res.length - falhas} de ${res.length} passaram`); if (falhas) process.exit(1);
})().catch((e) => { console.log(res.join('\n')); console.error('ERRO', e.message); process.exit(1); });
