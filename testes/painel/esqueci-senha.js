// Esqueci minha senha (14/12). Roda pelo rodar.sh, com o Auth falso. Tudo fictício.
// Confere: link na tela de login; pedido com e-mail desconhecido responde igual e não manda nada; com e-mail da equipe
// o Auth recebe o pedido com a volta para /entrar/nova-senha do mesmo endereço; o link abre a tela, valida as senhas,
// grava a nova e já entra; a senha antiga para de valer; link vencido ou sem token mostra "pedir um link novo";
// limite de pedidos por e-mail; tudo na auditoria central.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const sql = (q) => execSync(`psql -qAt -v ON_ERROR_STOP=1 "${process.env.DATABASE_URL}"`, { input: q, env: process.env }).toString().trim();
const B = process.env.BASE_URL || 'http://localhost:3100';
const AUTH = process.env.SUPABASE_URL;
const lancar = () => chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const res = []; const ok = (n, c, extra = '') => res.push((c ? 'OK   ' : 'FALHA') + ' ' + n + (extra ? ' — ' + extra : ''));
const EMAIL = 'amanda@teste.local';
const auth = (caminho, corpo) => fetch(AUTH + caminho, { method: corpo ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });

async function entrar(p, email, senha) {
  await p.goto(B + '/entrar'); await p.fill('#email', email); await p.fill('#senha', senha);
  await Promise.all([p.waitForLoadState('networkidle'), p.click('button[type=submit]')]); await p.waitForTimeout(800);
}
async function pedir(p, email) {
  await p.goto(B + '/entrar/esqueci'); await p.fill('#email', email);
  await Promise.all([p.waitForLoadState('networkidle'), p.click('button[type=submit]')]); await p.waitForTimeout(800);
}

(async () => {
  const b = await lancar(); const erros = [];
  const novo = async () => { const c = await b.newContext(); const p = await c.newPage(); p.on('pageerror', (e) => erros.push(e.message.slice(0, 160))); return [c, p]; };
  let [ctx, p] = await novo();
  await entrar(p, EMAIL, 'senha123'); // garante o auth_id da Amanda gravado no painel
  await ctx.close();

  [ctx, p] = await novo();
  await p.goto(B + '/entrar');
  ok('tela de login tem "Esqueci minha senha"', (await p.locator('[data-esqueci]').count()) === 1);
  await p.click('[data-esqueci]'); await p.waitForURL(/\/entrar\/esqueci$/, { timeout: 5000 }).catch(() => {});
  ok('o link abre a tela de pedir senha nova', p.url().endsWith('/entrar/esqueci'), p.url());

  await pedir(p, 'ninguem@teste.local');
  ok('e-mail desconhecido: mesma resposta de "enviado"', (await p.locator('[data-esqueci-enviado]').count()) === 1);
  ok('e-mail desconhecido: o Auth não manda nada', (await auth('/__teste/recuperacao?email=ninguem@teste.local')).status === 404);

  await pedir(p, '  Amanda@Teste.Local ');
  const rec = await (await auth('/__teste/recuperacao?email=' + EMAIL)).json().catch(() => null);
  ok('e-mail da equipe: o Auth recebe o pedido com a volta para /entrar/nova-senha', (await p.locator('[data-esqueci-enviado]').count()) === 1
    && rec?.redirect_to === B + '/entrar/nova-senha', JSON.stringify(rec?.redirect_to));
  ok('pedido na auditoria central', sql(`select count(*) from central_auditoria where acao = 'pedir_nova_senha' and alvo = '${EMAIL}'`) === '1');
  await ctx.close();

  // ---- O link do e-mail ----
  [ctx, p] = await novo();
  await p.goto(rec.link); await p.waitForTimeout(800);
  ok('o link abre "Criar senha nova" e tira o token do endereço', (await p.locator('#senha').count()) === 1 && !p.url().includes('access_token'), p.url());
  const gravar = async (s1, s2) => { await p.fill('#senha', s1); await p.fill('#repete', s2); await p.click('button[type=submit]'); await p.waitForTimeout(1200); };
  await gravar('senhaNova987', 'outraCoisa1');
  ok('senhas diferentes: avisa', ((await p.textContent('main')) || '').includes('não são iguais'));
  await gravar('curta', 'curta');
  ok('senha curta: avisa', ((await p.textContent('main')) || '').includes('8 caracteres'));
  await gravar('senha123', 'senha123');
  ok('mesma senha de antes: avisa', ((await p.textContent('main')) || '').includes('diferente da antiga'));
  await gravar('senhaNova987', 'senhaNova987'); await p.waitForTimeout(1500);
  ok('senha nova gravada: já entra no painel', !p.url().includes('/entrar'), p.url());
  ok('troca na auditoria central', sql(`select count(*) from central_auditoria where acao = 'nova_senha' and alvo = '${EMAIL}'`) === '1');
  await ctx.close();

  [ctx, p] = await novo();
  await entrar(p, EMAIL, 'senha123');
  ok('a senha antiga não entra mais', p.url().includes('/entrar') && ((await p.textContent('main')) || '').includes('incorretos'));
  await entrar(p, EMAIL, 'senhaNova987');
  ok('a senha nova entra', !p.url().includes('/entrar'), p.url());
  await ctx.close();

  // ---- Link vencido, sem token e limite ----
  [ctx, p] = await novo();
  await p.goto(B + '/entrar/nova-senha#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  await p.waitForTimeout(800);
  ok('link vencido: "pedir um link novo"', (await p.locator('[data-link-invalido]').count()) === 1 && (await p.getByText('Pedir um link novo').count()) === 1);
  await p.goto(B + '/entrar/nova-senha'); await p.waitForTimeout(800);
  ok('sem token: não mostra o formulário', (await p.locator('#senha').count()) === 0 && (await p.locator('[data-link-invalido]').count()) === 1);
  for (let i = 0; i < 3; i++) await pedir(p, 'limite@teste.local');
  ok('3 pedidos do mesmo e-mail passam', (await p.locator('[data-esqueci-enviado]').count()) === 1);
  await pedir(p, 'limite@teste.local');
  ok('o 4º pedido em 15 min é barrado', ((await p.textContent('main')) || '').includes('Muitos pedidos'));
  await ctx.close();

  ok('sem erro de página', erros.length === 0, erros.join(' | '));
  await auth('/__teste/senha', { email: EMAIL, password: 'senha123' }); // os próximos testes usam a senha de sempre
  await b.close();
  console.log(res.join('\n'));
  if (res.some((x) => x.startsWith('FALHA'))) process.exit(1);
})().catch(async (e) => { console.error(e); await auth('/__teste/senha', { email: EMAIL, password: 'senha123' }).catch(() => {}); process.exit(1); });
