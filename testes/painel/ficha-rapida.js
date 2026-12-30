// Ficha da API em poucas idas ao banco (30/12, lib/lote.ts). Roda pelo rodar.sh, na empresa de teste (dados fictícios).
// Confere: a ficha completa de um contato com tudo (nomes com aspas e barra, redes, serviço, pagamento, envio, origem),
// uma tabela que falta não derruba o resto, e telefone com texto estranho é recusado.
const crypto = require('crypto');
const { execSync } = require('child_process');
const sql = (q) => execSync('psql -qAt -v ON_ERROR_STOP=1 "$DATABASE_URL"', { input: q, env: process.env }).toString().trim();
const B = process.env.BASE_URL || 'http://localhost:3100';
const res = []; const ok = (n, c, extra = '') => res.push((c ? 'OK   ' : 'FALHA') + ' ' + n + (extra ? ' — ' + extra : ''));
const TEL = '5500990000301';

(async () => {
  const chave = 'teste-ficha-' + crypto.randomBytes(8).toString('hex');
  sql(`insert into api_chaves (nome, hash, escopos) values ('Ficha rapida teste', '${crypto.createHash('sha256').update(chave).digest('hex')}', array['leitura','crm'])`);
  const api = (caminho) => fetch(B + caminho, { headers: { authorization: 'Bearer ' + chave } }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

  const c = sql(`insert into contatos (nome, telefone, protocolo) values (E'Ficha d\\'Água \\\\ "Fictícia"', '${TEL}', 'em_acompanhamento') returning id`).split('\n')[0];
  const a = sql(`insert into atendimentos (contato_id, topico_id, resumo, aberto_por) values ('${c}', 'receita', 'Pedido; com ponto e vírgula', 'IA') returning id`).split('\n')[0];
  sql(`insert into notas (alvo_tipo, alvo_id, texto, autor) values ('contatos', '${c}', 'Nota do contato', 'IA'), ('atendimentos', '${a}', 'Nota do cartão', 'IA');
       insert into oportunidades (contato_id, interesse, etapa_id) select '${c}', 'Consulta (fictício)', id from crm_etapas where tipo = 'aberta' and not arquivado order by ordem limit 1;
       insert into servicos (contato_id, tipo, descricao, inicio, valor, situacao, criado_por) values ('${c}', 'consulta', 'Consulta fictícia', now() + interval '2 days', 100.5, 'agendado', 'teste');
       insert into contato_origens (contato_id, origem, canal, quem_registrou, quando, referencia) values ('${c}', 'indicacao', 'whatsapp', 'teste', now() - interval '3 days', 'ficha-rapida-1');
       insert into rs_contas (id, rede, conta_externa, usuario) values ('ficha-rapida', 'instagram', 'ficha-rapida-ext', 'clinica_ficticia');
       insert into rs_conversas (conta_id, pessoa_id, usuario, contato_id, ultima_em) values ('ficha-rapida', 'p1', 'pessoa_ficticia', '${c}', now());
       insert into rs_mensagens (conta_id, pessoa_id, mid, direcao, origem, texto, enviada_em) values ('ficha-rapida', 'p1', 'fr-1', 'entrada', 'contato', 'Oi do direct', now() - interval '1 minute'), ('ficha-rapida', 'p1', 'fr-2', 'saida', 'ia', 'Olá!', now())`);

  const inteira = (j) => j?.encontrado === true && j.contatos.length === 1 && j.contatos[0].nome === 'Ficha d\'Água \\ "Fictícia"'
    && j.atendimentos_abertos.length === 1 && j.atendimentos_abertos[0].resumo === 'Pedido; com ponto e vírgula' && j.notas.length === 2
    && j.oportunidades.length === 1 && j.servicos.length === 1 && j.servicos[0].valor === 100.5 && /T.*Z$/.test(j.servicos[0].inicio) && j.etapas_funil.length > 3;
  const redes = (j) => j.redes.length === 1 && j.redes[0].mensagens.map((m) => `${m.de}:${m.texto}`).join('|') === 'pessoa:Oi do direct|ia:Olá!';

  let r = await api(`/api/v1/ficha?telefone=${TEL}`);
  ok('ficha completa: contato, cartão, notas, oportunidade, serviço e etapas', r.status === 200 && inteira(r.json), JSON.stringify(r.json).slice(0, 200));
  ok('ficha completa: direct em ordem, origem e protocolo', redes(r.json) && r.json.contatos[0].origem?.origem === 'indicacao' && r.json.contatos[0].protocolo?.situacao === 'em_acompanhamento', JSON.stringify(r.json?.contatos?.[0]).slice(0, 300));
  if (process.env.SALVAR_FICHA) require('fs').writeFileSync(process.env.SALVAR_FICHA, JSON.stringify(r.json, null, 1));

  sql('alter table contato_origens rename to contato_origens_fora');
  try {
    r = await api(`/api/v1/ficha?telefone=${TEL}`);
    ok('tabela que falta: o resto da ficha vem inteiro', r.status === 200 && inteira(r.json) && redes(r.json) && r.json.contatos[0].origem === null, JSON.stringify(r.json).slice(0, 200));
  } finally { sql('alter table contato_origens_fora rename to contato_origens'); }

  r = await api(`/api/v1/ficha?telefone=${encodeURIComponent("55' or 1=1; drop table notas; --")}`);
  ok('telefone com SQL no meio: recusado ou não encontrado', (r.status === 400 || r.json?.encontrado === false) && sql(`select to_regclass('notas') is not null`) === 't', String(r.status));
  const varias = await Promise.all(Array.from({ length: 8 }, () => api(`/api/v1/ficha?telefone=${TEL}`)));
  ok('oito fichas ao mesmo tempo: todas inteiras', varias.every((x) => x.status === 200 && inteira(x.json) && redes(x.json)));

  sql(`delete from rs_mensagens where conta_id = 'ficha-rapida'; delete from rs_conversas where conta_id = 'ficha-rapida'; delete from rs_contas where id = 'ficha-rapida';
       update contatos set arquivado = true where id = '${c}'; update atendimentos set arquivado = true where id = '${a}'; update oportunidades set arquivado = true where contato_id = '${c}';
       update servicos set arquivado = true where contato_id = '${c}'; update contato_origens set arquivado = true where contato_id = '${c}'`);
  console.log(res.join('\n'));
  process.exit(res.some((x) => x.startsWith('FALHA')) ? 1 : 0);
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(1); });
