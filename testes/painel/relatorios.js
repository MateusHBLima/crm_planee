// Sub-aba Relatórios da aba Dúvidas e ferramentas de relatório do conector MCP (16/12). Roda pelo rodar.sh, depois do
// duvidas.js, na empresa de teste. O n8n é falso (nesta porta). Confere: sem a configuração "relatorios", não há sub-aba
// nem ferramentas; com ela, Perguntas e Relatórios, "Relatório da semana" primeiro, período padrão de 7 dias, pedido com
// o segredo e quem pediu, "Outro" exige o texto, a lista relê sozinha enquanto gera, o relatório abre com tabela, Copiar e
// Baixar PDF; no MCP, descrever_dados, consultar_dados e salvar_relatorio repassam ao n8n e respeitam os escopos.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');
const sql = (q, url = process.env.DATABASE_URL) => execSync(`psql -qAt -v ON_ERROR_STOP=1 "${url}"`, { input: q, env: process.env }).toString().trim();
const B = process.env.BASE_URL || 'http://localhost:3100';
const PORTA = Number(process.env.PORTA_RELATORIOS || 3994);
const out = (process.env.SAIDA || __dirname + '/saida') + '/';
const lancar = () => chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const res = []; const ok = (n, c, extra = '') => res.push((c ? 'OK   ' : 'FALHA') + ' ' + n + (extra ? ' — ' + extra : ''));
const MOD_SQL = fs.readFileSync(path.join(__dirname, '../../supabase/modulos/duvidas/001_duvidas.sql'), 'utf8');
const daPessoa = (email) => `empresa_id = 'teste' and usuario_id = (select id from painel_usuarios where email = '${email}')`;

async function entrar(p, email, destino = '/crm') {
  await p.goto(B + destino); await p.fill('#email', email); await p.fill('#senha', 'senha123');
  await Promise.all([p.waitForLoadState('networkidle'), p.click('button[type=submit]')]); await p.waitForTimeout(800);
  if (p.url().includes('/entrar/verificacao')) { await p.fill('#codigo', '123456'); await Promise.all([p.waitForLoadState('networkidle'), p.click('button[type=submit]')]); await p.waitForTimeout(800); }
}

(async () => {
  // ---- n8n falso: guarda os relatórios em memória; "gerar" fica pronto na terceira leitura da lista ----
  const pedidos = []; const rels = []; let leituras = 0;
  const MD = '# Relatório fictício\n\nTexto com **negrito**.\n\n## Transferências\n\n| Dia | Total | Respondidas |\n|---|---|---|\n| 15/12 | 8 | 6 |\n| 16/12 | 5 | 2 |\n\n- item um\n- item <script>alert(1)</script> dois\n';
  const n8n = http.createServer((req, resp) => {
    let corpo = ''; req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
      const j = JSON.parse(corpo || '{}');
      pedidos.push({ segredo: req.headers['x-painel-segredo'], j });
      const r = (o, status = 200) => { resp.writeHead(status, { 'content-type': 'application/json' }); resp.end(JSON.stringify(o)); };
      if (req.headers['x-painel-segredo'] !== 'segredo-n8n-de-teste') return r({ erro: 'segredo' }, 401);
      if (j.acao === 'gerar') {
        const x = { id: rels.length + 101, tipo: j.tipo, titulo: null, de: j.de ?? '2026-12-09', ate: j.ate ?? '2026-12-16', situacao: 'gerando', pedido: j.pedido ?? null, pedido_por: j.pedido_por, criado_em: new Date().toISOString(), pronto_em: null, erro: null };
        rels.unshift(x); leituras = 0;
        return r({ id: x.id, situacao: 'gerando', tipo: x.tipo, de: x.de, ate: x.ate });
      }
      if (j.acao === 'listar') {
        leituras++;
        if (leituras >= 3) rels.forEach((x) => { if (x.situacao === 'gerando') { x.situacao = 'pronto'; x.titulo = 'Relatório da semana (fictício)'; x.pronto_em = new Date().toISOString(); } });
        return r({ relatorios: rels.map(({ markdown, ...x }) => x) });
      }
      if (j.acao === 'obter') { const x = rels.find((y) => y.id === j.id); return x ? r({ relatorio: { ...x, markdown: x.markdown ?? MD } }) : r({ erro: 'nao_encontrado' }, 404); }
      if (j.acao === 'dicionario') return r({ dicionario: 'Tabelas fictícias: acoes, mensagens.' });
      if (j.acao === 'consultar') return /^\s*(select|with)\b/i.test(j.sql) ? r({ ok: true, n: 1, linhas: [{ total: 8 }] }) : r({ ok: false, erro: 'só SELECT ou WITH' });
      if (j.acao === 'salvar') { const x = { id: rels.length + 101, tipo: j.tipo, titulo: j.titulo, de: j.de, ate: j.ate, situacao: 'pronto', pedido: null, pedido_por: j.pedido_por, criado_em: new Date().toISOString(), pronto_em: new Date().toISOString(), erro: null, markdown: j.markdown }; rels.unshift(x); return r({ ok: true, id: x.id, titulo: x.titulo }); }
      return r({ erro: 'acao' }, 400);
    });
  });
  await new Promise((r) => n8n.listen(PORTA, '127.0.0.1', r));
  const URL_N8N = `http://127.0.0.1:${PORTA}/webhook/relatorios`;

  // Dúvidas ligada na empresa de teste para a Amanda (o duvidas.js desliga no fim).
  sql(`update empresas set modulos = array(select distinct unnest(modulos || array['m.duvidas.ver'])) where id = 'teste'`);
  sql(MOD_SQL.replace('TROQUE_PELO_ID_DA_EMPRESA', 'teste'));
  sql(`update painel_vinculos set permissoes = array(select distinct unnest(permissoes || array['m.duvidas.ver'])) where ${daPessoa('amanda@teste.local')}`);
  sql(`delete from crm_config where chave = 'relatorios'`);

  const b = await lancar(); const erros = [];
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const p = await ctx.newPage(); p.on('pageerror', (e) => erros.push(e.message.slice(0, 160)));
  await entrar(p, 'amanda@teste.local');

  await p.goto(B + '/duvidas'); await p.waitForLoadState('networkidle');
  ok('sem a configuração "relatorios": a aba Dúvidas fica só com o chat', p.url().endsWith('/duvidas') && (await p.locator('[data-aba]').count()) === 0
    && (await p.locator('[data-duvida-texto]').count()) === 1, p.url());

  // MCP sem a configuração: sem as ferramentas de relatório
  const chave = 'teste-rel-' + crypto.randomBytes(8).toString('hex');
  const chaveLeitura = 'teste-rel-l-' + crypto.randomBytes(8).toString('hex');
  sql(`insert into api_chaves (nome, hash, escopos) values ('Relatorios teste', '${crypto.createHash('sha256').update(chave).digest('hex')}', array['leitura','crm']),
       ('Relatorios leitura', '${crypto.createHash('sha256').update(chaveLeitura).digest('hex')}', array['leitura'])`);
  const mcp = (body, k = chave) => fetch(B + '/api/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + k, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const ferramentas = async () => (await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools.map((t) => t.name);
  ok('MCP sem a configuração: sem descrever_dados, consultar_dados e salvar_relatorio', !(await ferramentas()).some((n) => ['descrever_dados', 'consultar_dados', 'salvar_relatorio'].includes(n)));

  // ---- Com a configuração ----
  sql(`insert into crm_config (chave, valor) values ('relatorios', '${JSON.stringify({ url: URL_N8N, tipos: [
    { id: 'agenda', nome: 'Agenda da semana' }, { id: 'transferencias', nome: 'Transferências e tempo de resposta' },
    { id: 'livre', nome: 'Outro (escrever o pedido)' }, { id: 'semanal', nome: 'Relatório da semana' }, { id: 'Ruim!', nome: 'id inválido' }] })}'::jsonb)`);
  await p.goto(B + '/duvidas'); await p.waitForLoadState('networkidle');
  ok('com a configuração: sub-abas Perguntas e Relatórios, Perguntas aberta', (await p.locator('[data-aba]').count()) === 2
    && (await p.getAttribute('[data-aba="perguntas"]', 'aria-selected')) === 'true' && await p.locator('[data-duvida-texto]').isVisible());
  await p.click('[data-aba="relatorios"]'); await p.waitForTimeout(1200);
  const tipos = await p.$$eval('[data-tipo]', (xs) => xs.map((x) => x.getAttribute('data-tipo')));
  ok('"Relatório da semana" é o primeiro botão; id inválido fica de fora', tipos.join(',') === 'semanal,agenda,transferencias,livre', tipos.join(','));
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const seis = new Date(Date.now() - 6 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  ok('período padrão: últimos 7 dias', (await p.inputValue('[data-relatorio-de]')) === seis && (await p.inputValue('[data-relatorio-ate]')) === hoje);
  ok('lista vazia avisa', ((await p.textContent('[data-relatorios-lista]')) || '').includes('Nenhum relatório ainda'));
  ok('o painel pediu a lista ao n8n com o segredo', pedidos.some((x) => x.j.acao === 'listar' && x.segredo === 'segredo-n8n-de-teste'));

  await p.click('[data-tipo="livre"]');
  ok('"Outro" mostra a caixa e não deixa gerar vazio', await p.locator('[data-relatorio-pedido]').isVisible() && await p.locator('[data-relatorio-gerar]').isDisabled());
  await p.click('[data-tipo="semanal"]');
  await p.fill('[data-relatorio-de]', '2026-12-09'); await p.fill('[data-relatorio-ate]', '2026-12-15');
  await p.click('[data-relatorio-gerar]'); await p.waitForTimeout(1500);
  const g = pedidos.find((x) => x.j.acao === 'gerar');
  ok('gerar manda tipo, período e quem pediu', g && g.j.tipo === 'semanal' && g.j.de === '2026-12-09' && g.j.ate === '2026-12-15' && g.j.pedido_por === 'Amanda Teste' && g.segredo === 'segredo-n8n-de-teste', JSON.stringify(g?.j));
  ok('na lista aparece como "Gerando…"', ((await p.locator('[data-relatorio="101"]').textContent()) || '').includes('Gerando'));
  ok('o pedido fica no Registro central (sem o texto)', sql("select count(*) from central_auditoria where acao='relatorio_gerar' and detalhe->>'tipo'='semanal'") === '1');
  await p.waitForTimeout(21_500);
  ok('a lista relê sozinha e o relatório fica pronto', ((await p.locator('[data-relatorio="101"]').textContent()) || '').includes('Pronto'), await p.locator('[data-relatorio="101"]').textContent());

  await p.screenshot({ path: out + 'relatorios_lista.png', fullPage: true });
  await p.click('[data-relatorio="101"]'); await p.waitForTimeout(1200);
  await p.screenshot({ path: out + 'relatorios_aberto.png', fullPage: true });
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300);
  await p.screenshot({ path: out + 'relatorios_aberto_celular.png', fullPage: true });
  await p.setViewportSize({ width: 1280, height: 900 });
  const conteudo = p.locator('[data-relatorio-conteudo]');
  ok('abre o relatório com títulos, tabela e lista', (await conteudo.locator('table tr').count()) === 3 && (await conteudo.locator('h3', { hasText: 'Transferências' }).count()) === 1
    && (await conteudo.locator('strong', { hasText: 'negrito' }).count()) === 1 && (await conteudo.locator('li').count()) === 2);
  ok('HTML vindo do n8n vira texto, não código', (await conteudo.locator('script').count()) === 0 && ((await conteudo.textContent()) || '').includes('<script>alert(1)</script>'));
  await p.click('[data-relatorio-copiar]'); await p.waitForTimeout(400);
  ok('Copiar põe o Markdown na área de transferência', (await p.evaluate(() => navigator.clipboard.readText())).startsWith('# Relatório fictício'));
  const [janela] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-relatorio-pdf]')]);
  await janela.waitForLoadState(); 
  ok('Baixar PDF abre só o relatório para imprimir', ((await janela.title()) || '').includes('Relatório da semana') && (await janela.locator('table').count()) === 1 && (await janela.locator('nav').count()) === 0);
  await janela.close();

  // ---- MCP ----
  const lista = await ferramentas();
  ok('MCP com a configuração: as três ferramentas aparecem', ['descrever_dados', 'consultar_dados', 'salvar_relatorio'].every((n) => lista.includes(n)), lista.join(','));
  let r = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'descrever_dados', arguments: {} } });
  ok('descrever_dados devolve o dicionário do n8n', !r.result.isError && r.result.content[0].text.includes('Tabelas fictícias'));
  r = await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'consultar_dados', arguments: { sql: 'select count(*) as total from acoes' } } });
  ok('consultar_dados repassa e devolve as linhas', !r.result.isError && JSON.parse(r.result.content[0].text).linhas[0].total === 8 && pedidos.some((x) => x.j.acao === 'consultar'));
  r = await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'salvar_relatorio', arguments: { titulo: 'Semana 09 a 15/12', tipo: 'semanal', de: '2026-12-09', ate: '2026-12-15', markdown: '# Semana\n\nTudo certo.' } } }, chaveLeitura);
  ok('salvar_relatorio com chave só de leitura é recusado', r.result.isError === true && !pedidos.some((x) => x.j.acao === 'salvar'));
  r = await mcp({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'salvar_relatorio', arguments: { titulo: 'Semana 09 a 15/12', tipo: 'semanal', de: '15/12/2026', markdown: 'x' } } });
  ok('salvar_relatorio recusa data fora do formato', r.result.isError === true);
  r = await mcp({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'salvar_relatorio', arguments: { titulo: 'Semana 09 a 15/12', tipo: 'semanal', de: '2026-12-09', ate: '2026-12-15', markdown: '# Semana\n\nTudo certo.' } } });
  const sv = pedidos.find((x) => x.j.acao === 'salvar');
  ok('salvar_relatorio repassa com pedido_por "Claude" e fica na auditoria', !r.result.isError && sv?.j.pedido_por === 'Claude' && sv?.j.titulo === 'Semana 09 a 15/12'
    && sql("select count(*) from painel_auditoria where acao='salvar_relatorio'") === '1', r.result.content[0].text.slice(0, 160));
  await p.click('text=Voltar à lista'); await p.click('text=Atualizar'); await p.waitForTimeout(1200);
  ok('o relatório salvo pelo Claude aparece pronto na lista', ((await p.textContent('[data-relatorios-lista]')) || '').includes('Semana 09 a 15/12'));

  // ---- Sem permissão: nem a tela nem as ações ----
  sql(`update painel_vinculos set permissoes = array_remove(permissoes, 'm.duvidas.ver') where ${daPessoa('amanda@teste.local')}`);
  await p.goto(B + '/duvidas'); await p.waitForLoadState('networkidle');
  ok('sem "Usar a aba Dúvidas": sem a tela', !p.url().endsWith('/duvidas'), p.url());
  ok('sem erro de página', !erros.length, erros.join(' | '));

  // ---- Limpeza ----
  sql(`delete from crm_config where chave = 'relatorios'; update api_chaves set ativa = false where nome in ('Relatorios teste', 'Relatorios leitura');
       update empresas set modulos = array_remove(modulos, 'm.duvidas.ver') where id = 'teste'`);
  await b.close(); n8n.close();
  console.log(res.join('\n'));
  const falhas = res.filter((x) => x.startsWith('FALHA')).length;
  console.log(`\n${res.length - falhas}/${res.length} ok`);
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
