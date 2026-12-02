// Direct do Instagram ligado ao contato do WhatsApp (02/12). Roda pelo rodar.sh, na empresa de teste. Tudo fictício.
// Confere: POST /redes/ligar acha o contato pelo telefone (com e sem o 9) ou cria; repetir não muda; outro telefone troca;
// conversa que não existe dá 404; telefone inválido dá 400; escopo leitura não grava; a ficha do telefone traz "redes"
// com as últimas mensagens na ordem; ficha de outro telefone não traz; outra empresa não recebe nada.
const crypto = require('crypto');
const { execSync } = require('child_process');
const sql = (q, url = process.env.DATABASE_URL) => execSync(`psql -qAt -v ON_ERROR_STOP=1 "${url}"`, { input: q, env: process.env }).toString().trim();
const B = process.env.BASE_URL || 'http://localhost:3100';
const res = []; const ok = (n, c, extra = '') => res.push((c ? 'OK   ' : 'FALHA') + ' ' + n + (extra ? ' — ' + extra : ''));

(async () => {
  const nova = (escopos) => {
    const k = 'teste-ligar-' + crypto.randomBytes(8).toString('hex');
    sql(`insert into api_chaves (nome, hash, escopos) values ('ligar teste', '${crypto.createHash('sha256').update(k).digest('hex')}', array[${escopos.map((e) => `'${e}'`).join(',')}])`);
    return k;
  };
  const chave = nova(['leitura', 'crm']); const soLeitura = nova(['leitura']);
  const api = async (caminho, corpo, metodo = 'POST', k = chave) => {
    const r = await fetch(B + '/api/v1/' + caminho, { method: metodo, headers: { authorization: 'Bearer ' + k, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
    return { s: r.status, j: await r.json().catch(() => null) };
  };
  const base = { rede: 'instagram', conta_id: 'conta-ligar-teste' };
  const pessoa = { id: 'mc:900001', usuario: 'bia.ficticia', nome: 'Bia Fictícia' };
  const t0 = Date.now() - 60000;
  for (let i = 0; i < 23; i++) {
    const entrada = i % 2 === 0;
    await api('redes/mensagens', { ...base, pessoa, mid: `lig-${i}`, direcao: entrada ? 'entrada' : 'saida', origem: entrada ? 'contato' : 'ia',
      texto: `msg ${i}`, enviada_em: new Date(t0 + i * 1000).toISOString() });
  }
  await api('redes/mensagens', { ...base, pessoa, mid: 'lig-foto', direcao: 'entrada', tipo: 'imagem', enviada_em: new Date(t0 + 30000).toISOString() });

  // Contato que já existe, gravado SEM o 9; a ligação vem COM o 9.
  sql(`insert into contatos (telefone, nome) values ('554733330001', 'Bia Já Cadastrada')`);
  const l1 = await api('redes/ligar', { ...base, pessoa_id: 'mc:900001', telefone: '(47) 93333-0001' });
  const idBia = sql(`select id from contatos where telefone = '554733330001'`);
  ok('ligar: acha o contato pelo telefone (com e sem o 9)', l1.s === 200 && l1.j?.contato_id === idBia && l1.j?.ja_estava === false, JSON.stringify(l1));
  ok('ligar: grava na conversa e na auditoria', sql(`select contato_id from rs_conversas where pessoa_id = 'mc:900001'`) === idBia
    && sql(`select count(*) from painel_auditoria where acao = 'ligar' and recurso = 'redes_conversas'`) === '1');
  const l2 = await api('redes/ligar', { ...base, pessoa_id: 'mc:900001', telefone: '5547933330001' });
  ok('ligar: repetir não muda nada (ja_estava)', l2.s === 200 && l2.j?.ja_estava === true && sql(`select count(*) from painel_auditoria where acao = 'ligar' and recurso = 'redes_conversas'`) === '1');

  const f = await api('ficha?telefone=5547933330001', null, 'GET');
  const r0 = f.j?.redes?.[0];
  ok('ficha: traz a conversa do Instagram ligada', f.s === 200 && f.j?.redes?.length === 1 && r0?.rede === 'instagram' && r0?.usuario === 'bia.ficticia' && r0?.contato_id === idBia, JSON.stringify(f.j?.redes)?.slice(0, 300));
  const ms = r0?.mensagens ?? [];
  ok('ficha: só as últimas 20, da mais antiga para a mais nova', ms.length === 20 && ms[0].texto === 'msg 4' && ms[18].texto === 'msg 22' && ms[19].texto === '[foto]', ms.map((x) => x.texto).join(','));
  ok('ficha: quem falou (pessoa / ia)', ms[0].de === 'pessoa' && ms[1].de === 'ia');
  ok('ficha: desde = primeira mensagem', r0 && new Date(r0.desde).getTime() === t0);

  // Pessoa nova no Instagram, telefone que o CRM não conhece: cria o contato com o nome do Instagram.
  await api('redes/mensagens', { ...base, pessoa: { id: 'mc:900002', nome: 'Caio Fictício' }, mid: 'lig-caio', direcao: 'entrada', texto: 'oi' });
  const l3 = await api('redes/ligar', { ...base, pessoa_id: 'mc:900002', telefone: '47944440002' });
  ok('ligar: telefone novo cria o contato com o nome do Instagram', l3.s === 200 && sql(`select nome from contatos where id = '${l3.j?.contato_id}'`) === 'Caio Fictício', JSON.stringify(l3));
  const fOutra = await api('ficha?telefone=5547933330001', null, 'GET');
  ok('ficha: conversa de outra pessoa não aparece', fOutra.j?.redes?.length === 1);

  // Trocar a ligação para outro telefone.
  const l4 = await api('redes/ligar', { ...base, pessoa_id: 'mc:900002', telefone: '5547933330001' });
  ok('ligar: outro telefone troca a ligação', l4.s === 200 && l4.j?.contato_id === idBia && l4.j?.ja_estava === false
    && (await api('ficha?telefone=5547944440002', null, 'GET')).j?.redes?.length === 0);

  const e1 = await api('redes/ligar', { ...base, pessoa_id: 'mc:naoexiste', telefone: '5547933330001' });
  const e2 = await api('redes/ligar', { ...base, pessoa_id: 'mc:900001', telefone: '123' });
  const e3 = await api('redes/ligar', { ...base, pessoa_id: 'mc:900001', telefone: '5547933330001' }, 'POST', soLeitura);
  const e4 = await api('redes/ligar', null, 'GET');
  ok('ligar: 404 sem conversa, 400 telefone inválido, 403 só leitura, 405 GET', e1.s === 404 && e2.s === 400 && e3.s === 403 && e4.s === 405, `${e1.s} ${e2.s} ${e3.s} ${e4.s}`);
  const fSem = await api('ficha?telefone=5547955550003', null, 'GET');
  ok('ficha: telefone sem contato continua igual (sem quebrar)', fSem.s === 200 && fSem.j?.encontrado === false);
  ok('outra empresa não recebe nada', sql('select count(*) from rs_conversas where contato_id is not null', process.env.OUTRA_DATABASE_URL) === '0');

  console.log(res.join('\n'));
  if (res.some((x) => x.startsWith('FALHA'))) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
