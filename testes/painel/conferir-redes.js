// Conferir redes (migração 039, 23/12). Roda pelo rodar.sh, na empresa de teste. Tudo fictício.
// Confere: a API grava cada decisão da IA (idempotente, atualiza até ser conferida, 409 depois) e devolve as correções;
// redes.ver sozinha não dá acesso (nem ao menu, nem à leitura, nem à ação); quem tem redes.conferir vê a lista do mais
// antigo ao mais novo, abre a conversa, marca "Tudo certo" e "Precisa ajustar", revê e devolve; cabe no celular.
const { chromium } = require('playwright');
const crypto = require('crypto');
const { execSync } = require('child_process');
const sql = (q, url = process.env.DATABASE_URL) => execSync(`psql -qAt -v ON_ERROR_STOP=1 "${url}"`, { input: q, env: process.env }).toString().trim();
const B = process.env.BASE_URL || 'http://localhost:3100';
const out = (process.env.SAIDA || __dirname + '/saida') + '/';
const lancar = () => chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const res = []; const ok = (n, c, extra = '') => res.push((c ? 'OK   ' : 'FALHA') + ' ' + n + (extra ? ' — ' + extra : ''));
const AMANDA = `empresa_id = 'teste' and usuario_id = (select id from painel_usuarios where email = 'amanda@teste.local')`;
async function entrar(p, destino) {
  await p.goto(B + destino); await p.fill('#email', 'amanda@teste.local'); await p.fill('#senha', 'senha123');
  await Promise.all([p.waitForLoadState('networkidle'), p.click('button[type=submit]')]); await p.waitForTimeout(800);
}
const ha = (min) => new Date(Date.now() - min * 60000).toISOString();

(async () => {
  const antes = { modulos: sql(`select modulos from empresas where id = 'teste'`), perms: sql(`select permissoes from painel_vinculos where ${AMANDA}`) };
  const nova = (nome, escopos) => {
    const k = 'teste-conferir-' + crypto.randomBytes(8).toString('hex');
    sql(`insert into api_chaves (nome, hash, escopos) values ('${nome}', '${crypto.createHash('sha256').update(k).digest('hex')}', array[${escopos}])`); return k;
  };
  const chave = nova('conferir teste', `'leitura','crm'`), soLe = nova('conferir le', `'leitura'`);
  const api = async (corpo, q = '', k = chave) => {
    const r = await fetch(B + '/api/v1/redes/conferencias' + q, { method: corpo ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + k, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
    return { s: r.status, j: await r.json().catch(() => null) };
  };
  const base = { rede: 'instagram', conta_id: 'conta-conferir' };
  const bia = { id: 'mc:conf-1', usuario: '@bia.conf', nome: 'Bia Conferida' };

  // ---- API ----
  await fetch(B + '/api/v1/redes/mensagens', { method: 'POST', headers: { authorization: 'Bearer ' + chave, 'content-type': 'application/json' },
    body: JSON.stringify({ ...base, pessoa: bia, mid: 'conf-m1', direcao: 'entrada', texto: 'Oi, atende criança? (fictício)', enviada_em: ha(50) }) });
  let r = await api({ ...base, chave: 'exec-1', tipo: 'direct', situacao: 'em_revisao', pessoa: bia, mensagem: 'Oi, atende criança? (fictício)', motivo: 'A conferência reprovou duas vezes', em: ha(49) });
  ok('API: grava uma decisão (direct em revisão, sem resposta)', r.s === 200 && r.j?.repetido === false && r.j?.resultado === null, JSON.stringify(r));
  r = await api({ ...base, chave: 'exec-1', tipo: 'direct', situacao: 'enviado', resposta: 'Atendemos sim, Bia! (fictício)' });
  ok('API: mudou a situação, o motivo antigo sai', sql(`select motivo is null from rs_conferencias where chave = 'exec-1'`) === 't');
  ok('API: mesma chave atualiza, sem duplicar nem apagar o que já tinha', r.s === 200 && r.j?.repetido === true
    && sql(`select count(*) || '|' || max(situacao) || '|' || max(mensagem) from rs_conferencias where chave = 'exec-1'`) === '1|enviado|Oi, atende criança? (fictício)');
  await api({ ...base, chave: 'com-1', tipo: 'comentario', situacao: 'enviado', pessoa: { usuario: 'caio.conf' }, post: { id: 'p1', url: 'https://instagram.com/p/ficticio', titulo: 'Reel fictício' },
    mensagem: 'Minha mãe está assim (fictício)', resposta: 'Te escrevi no direct 💙', direct: 'Oi, Caio! Quer contar mais? (fictício)', em: ha(40) });
  await api({ ...base, rede: 'tiktok', chave: 'com-2', tipo: 'comentario', situacao: 'so_curtir', pessoa: { usuario: 'duda.conf' }, mensagem: '👏👏', em: ha(30) });
  const ruins = await Promise.all([api({ ...base, chave: 'x1', tipo: 'story', situacao: 'enviado', resposta: 'a' }), api({ ...base, chave: 'x2', tipo: 'direct', situacao: 'ok', resposta: 'a' }),
    api({ ...base, chave: 'x3', tipo: 'direct', situacao: 'enviado' }), api({ ...base, tipo: 'direct', situacao: 'enviado', resposta: 'a' }), api(null, '?resultado=talvez')]);
  ok('API: valida tipo, situacao, resposta, chave e resultado (400)', ruins.every((x) => x.s === 400), ruins.map((x) => x.s).join(' '));
  r = await api({ ...base, chave: 'x4', tipo: 'direct', situacao: 'enviado', resposta: 'a' }, '', soLe);
  ok('API: chave só de leitura não grava (403)', r.s === 403);
  r = await api(null, '?resultado=pendente', soLe);
  ok('API: pendentes', r.s === 200 && r.j?.itens?.filter((x) => x.conta_id === 'conta-conferir').length === 3 && r.j.mais === false, JSON.stringify(r.j).slice(0, 200));

  // ---- Permissão própria ----
  const b = await lancar(); const erros = [];
  const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); p.on('pageerror', (e) => erros.push(e.message.slice(0, 160)));
  sql(`update empresas set modulos = array(select distinct unnest(modulos || array['redes.ver','redes.responder','redes.conferir'])) where id = 'teste';
       update painel_vinculos set permissoes = array['inbox.ver','redes.ver','redes.responder'] where ${AMANDA}`);
  await entrar(p, '/inbox');
  const lerApi = () => p.evaluate(() => fetch('/api/painel/ler/conferencias').then((x) => x.json()));
  const semAcesso = await lerApi();
  ok('quem só vê e responde nas redes: sem o menu e sem a leitura', (await p.locator('nav a[href="/conferir"]').count()) === 0 && semAcesso.ok === false, JSON.stringify(semAcesso));
  await p.goto(B + '/conferir'); await p.waitForLoadState('networkidle');
  ok('endereço direto: volta para a tela que a pessoa pode ver', !p.url().includes('/conferir'), p.url());

  // ---- Lista ---- (a sessão fica até 30 s em memória: entra de novo)
  sql(`update painel_vinculos set permissoes = array['redes.conferir'] where ${AMANDA}`);
  await p.context().clearCookies(); await p.waitForTimeout(31000); await entrar(p, '/conferir');
  await p.locator('[data-item]').first().waitFor({ timeout: 15000 });
  const item = (t) => p.locator('[data-item]', { hasText: t });
  ok('só redes.conferir: abre a tela, do mais antigo ao mais novo, com directs e comentários de todas as redes', (await p.locator('[data-item]').count()) === 3
    && (await p.locator('[data-item]').first().textContent()).includes('Bia Conferida') && (await item('👏👏').textContent()).includes('Comentário · TikTok'));
  ok('contador no menu', await p.locator('[data-contador-conferir="3"]').waitFor({ timeout: 8000 }).then(() => true, () => false));
  const com = await item('Minha mãe').textContent();
  ok('comentário: post, resposta pública e direct', com.includes('Reel fictício') && com.includes('Te escrevi no direct') && com.includes('Quer contar mais?')
    && (await item('Minha mãe').locator('a').getAttribute('href')) === 'https://instagram.com/p/ficticio');
  ok('só curtiu: aparece com o aviso', (await item('👏👏').textContent()).includes('Só curtiu, não respondeu'));
  await item('Bia Conferida').locator('[data-ver-conversa]').click(); await item('Bia Conferida').locator('[data-conversa] p[data-de]').first().waitFor();
  ok('ver a conversa abre no próprio item, sem precisar da Inbox', (await item('Bia Conferida').locator('[data-conversa]').textContent()).includes('Oi, atende criança?'));
  await p.screenshot({ path: out + 'conferir_lista.png', fullPage: true });
  await p.click('[data-tipo=comentario]'); await p.waitForTimeout(900);
  ok('filtro Comentários', (await p.locator('[data-item]').count()) === 2 && (await item('Bia Conferida').count()) === 0);
  await p.click('[data-tipo=tudo]'); await p.waitForTimeout(900);

  // ---- Marcar ----
  await item('Bia Conferida').locator('[data-certo]').click(); await item('Bia Conferida').waitFor({ state: 'detached' });
  ok('Tudo certo: sai da lista, grava quem conferiu e o contador cai', sql(`select resultado || '|' || conferido_por from rs_conferencias where chave = 'exec-1'`) === 'certo|Amanda Teste'
    && (await p.locator('[data-contador-conferir="2"]').count()) === 1);
  await item('Minha mãe').locator('[data-ajustar]').click();
  ok('Precisa ajustar: só salva com texto', await item('Minha mãe').locator('[data-salvar-ajuste]').isDisabled());
  await item('Minha mãe').locator('textarea').fill('Abrir pela mãe dela (fictício)'); await item('Minha mãe').locator('[data-salvar-ajuste]').click(); await item('Minha mãe').waitFor({ state: 'detached' });
  r = await api(null, `?resultado=ajustar&desde=${encodeURIComponent(ha(5))}`);
  const aj = r.j?.itens?.find((x) => x.chave === 'com-1');
  ok('API devolve a correção com o texto dela', aj?.ajuste === 'Abrir pela mãe dela (fictício)' && aj?.conferido_por === 'Amanda Teste' && aj?.post?.titulo === 'Reel fictício' && aj?.rede === 'instagram', JSON.stringify(aj));
  ok('API: desde no futuro não traz nada', (await api(null, `?desde=${encodeURIComponent(ha(-5))}`)).j?.itens?.length === 0);
  r = await api({ ...base, chave: 'com-1', tipo: 'comentario', situacao: 'enviado', resposta: 'Outro texto' });
  const igual = await api({ ...base, chave: 'com-1', tipo: 'comentario', situacao: 'enviado', resposta: 'Te escrevi no direct 💙' });
  ok('depois de conferida: texto diferente dá 409, reenvio igual passa', r.s === 409 && r.j?.detalhe?.codigo === 'ja_conferida' && igual.s === 200 && igual.j?.resultado === 'ajustar', `${r.s} ${igual.s}`);
  ok('auditoria sem o texto', sql(`select count(*) from painel_auditoria where recurso = 'redes_conferencias' and acao = 'conferir' and detalhe ? 'resultado' and not detalhe ? 'ajuste'`) === '2');

  // ---- Rever e devolver ----
  await p.click('[data-ver=ajustar]'); await item('Minha mãe').waitFor();
  ok('Precisam ajuste: mostra o texto e quem conferiu', (await item('Minha mãe').textContent()).includes('Abrir pela mãe dela') && (await p.locator('[data-item]').count()) === 1);
  await p.click('[data-ver=conferidos]'); await item('Bia Conferida').waitFor();
  ok('Já conferidos: os dois', (await p.locator('[data-item]').count()) === 2);
  await item('Bia Conferida').locator('[data-devolver]').click(); await item('Bia Conferida').waitFor({ state: 'detached' });
  await p.click('[data-ver=pendentes]'); await item('Bia Conferida').waitFor();
  ok('Voltar para a lista: volta a pendente, sem nome', sql(`select coalesce(resultado, '-') || coalesce(conferido_por, '-') from rs_conferencias where chave = 'exec-1'`) === '--');
  // Duas pessoas no mesmo item: a segunda é avisada e não troca a marca.
  sql(`update rs_conferencias set resultado = 'certo', conferido_por = 'Outra Pessoa', conferido_em = now() where chave = 'com-2'`);
  await item('👏👏').locator('[data-certo]').click(); await p.waitForTimeout(1200);
  ok('outra pessoa já conferiu: avisa e mantém a marca dela', ((await p.locator('[data-conferir] [role=alert]').textContent().catch(() => '')) || '').includes('Outra Pessoa já conferiu')
    && sql(`select conferido_por from rs_conferencias where chave = 'com-2'`) === 'Outra Pessoa');

  // ---- Celular ----
  await p.setViewportSize({ width: 390, height: 844 }); await p.reload(); await item('Bia Conferida').waitFor(); await item('Bia Conferida').locator('[data-ajustar]').click();
  const largura = await p.evaluate(() => document.documentElement.scrollWidth);
  ok('celular: sem rolagem para o lado e campo com letra de 16px (o iPhone não dá zoom)', largura <= 390
    && (await item('Bia Conferida').locator('textarea').evaluate((e) => getComputedStyle(e).fontSize)) === '16px', String(largura));
  await p.screenshot({ path: out + 'conferir_celular.png' });
  ok('outra empresa não recebe nada', sql('select count(*) from rs_conferencias', process.env.OUTRA_DATABASE_URL) === '0');
  ok('sem erro de página', !erros.length, erros.join(' | '));
  await b.close();

  // ---- Limpeza ----
  sql(`update api_chaves set ativa = false where nome in ('conferir teste', 'conferir le');
       update empresas set modulos = '${antes.modulos}' where id = 'teste'; update painel_vinculos set permissoes = '${antes.perms}' where ${AMANDA};
       delete from rs_conferencias where conta_id like '%:conta-conferir'; delete from rs_mensagens where conta_id like '%:conta-conferir';
       delete from rs_conversas where conta_id like '%:conta-conferir'; delete from rs_contas where id like '%:conta-conferir'`);
  console.log(res.join('\n'));
  const falhas = res.filter((x) => x.startsWith('FALHA')).length;
  console.log(`\n${res.length - falhas}/${res.length} ok`);
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error(res.join('\n')); console.error(e); process.exit(1); });
