import 'server-only';
import { situacaoIntegracoes, type SituacaoIntegracoes } from '@/lib/integracoes';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { central, ErroApi, transacao } from '@/lib/db';
import { cifrar, cifraConfigurada } from '@/lib/cifra';
import { limparPermissoes, type Nivel, type Permissao } from '@/lib/permissoes';
import type { EstadoModulo } from '@/lib/modulos';
import { estadosDosModulos } from '@/lib/modulos-servidor';
import type { Usuario } from '@/lib/sessao';
import { listarNumeros, type NumeroWhats } from './numeros';

// Cadastros do banco central (decisão 26): empresas, domínios, pessoas e permissões.
// Master: tudo. Admin: só a equipe da própria empresa, e só com permissões que a empresa tem.

const ID_EMPRESA = /^[a-z0-9][a-z0-9-]{1,39}$/;
const DOMINIO = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Domínio do próprio painel da Planee: tem rota fixa na stack, não pode ser de empresa.
const hostAdm = () => (process.env.PAINEL_HOST_ADM || 'adm.planeelabia.com').toLowerCase();

function exigirMaster(u: Usuario) {
  if (u.nivel !== 'master') throw new ErroApi(403, 'Só a Planee (master) faz isso.');
}

function exigirGestorDaEmpresa(u: Usuario): string {
  if (!u.empresa) throw new ErroApi(400, 'Escolha uma empresa primeiro.');
  if (u.nivel !== 'master' && u.nivel !== 'admin') throw new ErroApi(403, 'Só o admin da empresa ou a Planee cuidam da equipe.');
  return u.empresa.id;
}

// Também usado pela inbox (acesso do master a conversa), fora de transação: aceita o pool do banco central.
export async function auditar(c: Pool | PoolClient, u: Usuario, empresa: string | null, acao: string, alvo: string | null, detalhe: unknown) {
  await c.query(
    'insert into central_auditoria (usuario_id, empresa_id, acao, alvo, detalhe) values ($1,$2,$3,$4,$5)',
    [u.id, empresa, acao, alvo, detalhe === undefined ? null : JSON.stringify(detalhe)],
  );
}

const nomeValido = (n: unknown, campo: string) => {
  const s = String(n ?? '').trim().replace(/\s+/g, ' ');
  if (s.length < 2 || s.length > 80) throw new ErroApi(400, `${campo}: use de 2 a 80 caracteres.`);
  return s;
};

// ---- Código de primeiro acesso (auditoria 01/10, S2) ----
// Quem cadastra a pessoa recebe um código de 8 letras/números, válido por 7 dias, e envia para ela.
// Só o hash fica no banco. Sem o código, ninguém cria a senha de um e-mail que não é seu.
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O, 1/I
export const DIAS_CONVITE = 7;
export const normalizarCodigo = (c: unknown) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const hashCodigo = (c: string) => createHash('sha256').update('convite:' + normalizarCodigo(c)).digest('hex');

async function gerarConvite(c: PoolClient, usuarioId: string): Promise<string> {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALFABETO[randomInt(ALFABETO.length)];
  const codigo = `${s.slice(0, 4)}-${s.slice(4)}`;
  await c.query(
    `update painel_usuarios set convite_hash = $2, convite_expira = now() + make_interval(days => $3) where id = $1`,
    [usuarioId, hashCodigo(codigo), DIAS_CONVITE]);
  return codigo;
}

// ---- Empresas (master) ----

export type LinhaEmpresa = {
  id: string; nome: string; ativo: boolean; modulos: Permissao[]; banco_proprio: boolean;
  demonstracao: boolean; // migração 036: dados fictícios, a Planee usa como um usuário
  dominios: string[]; pessoas: number; admins: string[]; numeros: NumeroWhats[];
  // Módulos (docs/modulos.md): situação de cada módulo do código nesta empresa e, se houver, o problema do banco
  // (sem_027, banco_de_outra_empresa, banco_indisponivel).
  modulos_estado: Record<string, EstadoModulo>; modulos_erro: string | null;
  integracoes: SituacaoIntegracoes;
};

export async function listarEmpresas(u: Usuario): Promise<LinhaEmpresa[]> {
  exigirMaster(u);
  const r = await central().query(`
    select e.id, e.nome, e.ativo, e.modulos, e.banco_url_cifrado, e.banco_url_cifrado is not null as banco_proprio,
           coalesce((to_jsonb(e) ->> 'demonstracao')::boolean, false) as demonstracao,
           coalesce((select array_agg(d.dominio order by d.dominio) from empresa_dominios d where d.empresa_id = e.id), '{}') as dominios,
           (select count(*)::int from painel_vinculos v join painel_usuarios p on p.id = v.usuario_id
             where v.empresa_id = e.id and v.ativo and p.ativo) as pessoas,
           coalesce((select array_agg(p.email order by p.email) from painel_vinculos v join painel_usuarios p on p.id = v.usuario_id
             where v.empresa_id = e.id and v.ativo and p.ativo and v.nivel = 'admin'), '{}') as admins
      from empresas e order by e.ativo desc, e.nome`);
  const [numeros, estados, integracoes] = await Promise.all([
    listarNumeros(u),
    // Só lê o banco de quem tem módulo marcado; banco que não abre fica como "sem migração", com o motivo.
    Promise.all(r.rows.map((x) => estadosDosModulos({ id: x.id, banco_url_cifrado: x.banco_url_cifrado, modulos: x.modulos })
      .catch(() => Object.assign(new Map<string, EstadoModulo>(), { erro: 'banco_indisponivel' })))),
    Promise.all(r.rows.map((x) => situacaoIntegracoes(x.id))),
  ]);
  return r.rows.map(({ banco_url_cifrado: _url, ...x }, i) => ({
    ...x, modulos: limparPermissoes(x.modulos), numeros: numeros.filter((n) => n.empresa_id === x.id),
    modulos_estado: Object.fromEntries(estados[i]), modulos_erro: estados[i].erro ?? null, integracoes: integracoes[i],
  }));
}

// Registro (Planee) das integrações coladas na tela: só o que mudou, nunca o token nem o segredo.
export async function registrarIntegracao(u: Usuario, empresa: string, acao: string, detalhe: unknown) {
  exigirMaster(u);
  await auditar(central(), u, empresa, acao, null, detalhe).catch(() => undefined);
}

export async function criarEmpresa(u: Usuario, dados: { id: unknown; nome: unknown; modulos: unknown }) {
  exigirMaster(u);
  const id = String(dados.id ?? '').trim().toLowerCase();
  if (!ID_EMPRESA.test(id)) throw new ErroApi(400, 'Identificador: letras minúsculas, números e hífen (2 a 40), ex.: "clinica-amilton".');
  const nome = nomeValido(dados.nome, 'Nome');
  const modulos = limparPermissoes(dados.modulos);
  try {
    await transacao(async (c) => {
      await c.query('insert into empresas (id, nome, modulos) values ($1,$2,$3)', [id, nome, modulos]);
      await auditar(c, u, id, 'criar_empresa', id, { nome, modulos });
    }, central());
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ErroApi(409, `Já existe uma empresa com o identificador "${id}".`);
    throw e;
  }
}

export async function atualizarEmpresa(u: Usuario, id: string, dados: { nome?: unknown; ativo?: unknown; modulos?: unknown; demonstracao?: unknown }) {
  exigirMaster(u);
  const sets: string[] = []; const vals: unknown[] = [id]; const det: Record<string, unknown> = {};
  if (dados.nome !== undefined) { const n = nomeValido(dados.nome, 'Nome'); vals.push(n); sets.push(`nome = $${vals.length}`); det.nome = n; }
  if (dados.ativo !== undefined) { vals.push(Boolean(dados.ativo)); sets.push(`ativo = $${vals.length}`); det.ativo = Boolean(dados.ativo); }
  if (dados.modulos !== undefined) { const m = limparPermissoes(dados.modulos); vals.push(m); sets.push(`modulos = $${vals.length}`); det.modulos = m; }
  if (dados.demonstracao !== undefined) { vals.push(Boolean(dados.demonstracao)); sets.push(`demonstracao = $${vals.length}`); det.demonstracao = Boolean(dados.demonstracao); }
  if (!sets.length) return;
  await transacao(async (c) => {
    const r = await c.query(`update empresas set ${sets.join(', ')}, atualizado_em = now() where id = $1`, vals)
      .catch((e) => { if ((e as { code?: string }).code === '42703') throw new ErroApi(503, 'Falta rodar a migração 036 (empresa de demonstração) no banco central.'); throw e; });
    if (!r.rowCount) throw new ErroApi(404, 'Empresa não encontrada.');
    await auditar(c, u, id, 'atualizar_empresa', id, det);
  }, central());
}

// Endereço do banco de dados da empresa (connection string). Vazio = volta para o banco padrão do deploy.
export async function definirBancoEmpresa(u: Usuario, id: string, url: unknown) {
  exigirMaster(u);
  const texto = String(url ?? '').trim();
  if (texto && !/^postgres(ql)?:\/\/\S+$/.test(texto)) throw new ErroApi(400, 'Use a connection string do Postgres (postgresql://...).');
  if (texto && !cifraConfigurada()) throw new ErroApi(503, 'Falta PAINEL_CHAVE_CIFRA no servidor para guardar o banco da empresa.');
  await transacao(async (c) => {
    const r = await c.query('update empresas set banco_url_cifrado = $2, atualizado_em = now() where id = $1', [id, texto ? cifrar(texto) : null]);
    if (!r.rowCount) throw new ErroApi(404, 'Empresa não encontrada.');
    await auditar(c, u, id, texto ? 'definir_banco' : 'banco_padrao', id, null); // o endereço nunca vai para a auditoria
  }, central());
}

export async function adicionarDominio(u: Usuario, empresa: string, dominio: unknown) {
  exigirMaster(u);
  const d = String(dominio ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
  if (!DOMINIO.test(d) || d.length > 253) throw new ErroApi(400, 'Domínio inválido. Ex.: painel.clinica.com.br');
  if (d === hostAdm()) throw new ErroApi(400, 'Esse é o endereço do painel da Planee; não pode ser de uma empresa.');
  try {
    await transacao(async (c) => {
      await c.query('insert into empresa_dominios (dominio, empresa_id) values ($1,$2)', [d, empresa]);
      await auditar(c, u, empresa, 'adicionar_dominio', d, null);
    }, central());
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === '23505') throw new ErroApi(409, `O domínio ${d} já está cadastrado.`);
    if (code === '23503') throw new ErroApi(404, 'Empresa não encontrada.');
    throw e;
  }
}

export async function removerDominio(u: Usuario, dominio: string) {
  exigirMaster(u);
  await transacao(async (c) => {
    const r = await c.query('delete from empresa_dominios where dominio = $1 returning empresa_id', [dominio]);
    if (!r.rowCount) throw new ErroApi(404, 'Domínio não encontrado.');
    await auditar(c, u, r.rows[0].empresa_id, 'remover_dominio', dominio, null);
  }, central());
}

// ---- Equipe da empresa escolhida (admin e master) ----

export type Pessoa = {
  id: string; nome: string; email: string; nivel: 'admin' | 'membro'; permissoes: Permissao[];
  ativo: boolean; ja_entrou: boolean;
  assuntos_aviso: string[] | null; // avisos do CRM só destes assuntos (migração 022); null = todos
};

export async function listarEquipe(u: Usuario): Promise<Pessoa[]> {
  const empresa = exigirGestorDaEmpresa(u);
  const r = await central().query(`
    select p.id, p.nome, p.email, v.nivel, v.permissoes, (v.ativo and p.ativo) as ativo, p.auth_id is not null as ja_entrou,
           to_jsonb(v) -> 'assuntos_aviso' as assuntos_aviso
      from painel_vinculos v join painel_usuarios p on p.id = v.usuario_id
     where v.empresa_id = $1
     order by (v.ativo and p.ativo) desc, v.nivel, p.nome`, [empresa]);
  return r.rows.map((x) => ({ ...x, permissoes: limparPermissoes(x.permissoes), assuntos_aviso: Array.isArray(x.assuntos_aviso) ? x.assuntos_aviso.map(String) : null }));
}

// De quais assuntos do quadro a pessoa recebe aviso (11/10). A própria pessoa escolhe os dela (no CRM); o admin
// escolhe os da equipe (tela Equipe), com as mesmas regras de quem pode mexer em quem. null = todos os assuntos.
const ID_ASSUNTO = /^[a-z0-9][a-z0-9_-]{0,59}$/;
export function limparAssuntos(lista: unknown): string[] | null {
  if (lista === null || lista === undefined) return null;
  if (!Array.isArray(lista)) throw new ErroApi(400, 'Lista de assuntos inválida.');
  const ok = [...new Set(lista.map(String))];
  if (ok.length > 50 || ok.some((x) => !ID_ASSUNTO.test(x))) throw new ErroApi(400, 'Lista de assuntos inválida.');
  return ok;
}

export async function definirAssuntosAviso(u: Usuario, usuarioId: string, lista: unknown) {
  if (!u.empresa) throw new ErroApi(400, 'Escolha uma empresa primeiro.');
  if (!/^[0-9a-f-]{36}$/i.test(usuarioId)) throw new ErroApi(400, 'Pessoa inválida.');
  const assuntos = limparAssuntos(lista);
  const eu = usuarioId === u.id;
  if (!eu) exigirGestorDaEmpresa(u);
  await transacao(async (c) => {
    const atual = await c.query('select nivel from painel_vinculos where usuario_id = $1 and empresa_id = $2 for update', [usuarioId, u.empresa!.id]);
    if (!atual.rowCount) throw new ErroApi(404, eu ? 'Você não está na equipe desta empresa (a Planee recebe todos os avisos).' : 'Essa pessoa não é da equipe desta empresa.');
    if (!eu && atual.rows[0].nivel === 'admin' && u.nivel !== 'master') throw new ErroApi(403, 'Só a Planee muda um admin.');
    await c.query('update painel_vinculos set assuntos_aviso = $3, atualizado_em = now() where usuario_id = $1 and empresa_id = $2', [usuarioId, u.empresa!.id, assuntos]);
    await auditar(c, u, u.empresa!.id, 'avisos_crm', usuarioId, { assuntos });
  }, central());
  return assuntos;
}

function nivelPermitido(u: Usuario, nivel: unknown): 'admin' | 'membro' {
  if (nivel !== 'admin' && nivel !== 'membro') throw new ErroApi(400, 'Nível inválido.');
  if (nivel === 'admin' && u.nivel !== 'master') throw new ErroApi(403, 'Só a Planee cadastra admins.');
  return nivel;
}

// Admin só distribui o que a empresa tem; o que vier a mais é recusado (não é cortado em silêncio).
function permissoesPermitidas(u: Usuario, lista: unknown): Permissao[] {
  const pedidas = limparPermissoes(lista);
  const daEmpresa = new Set(u.empresa?.modulos ?? []);
  const fora = pedidas.filter((p) => !daEmpresa.has(p));
  if (fora.length) throw new ErroApi(403, `A empresa não tem estas permissões liberadas: ${fora.join(', ')}.`);
  return pedidas;
}

// Devolve o código de primeiro acesso quando a pessoa ainda não tem senha (null se ela já entra no painel).
export async function adicionarPessoa(u: Usuario, dados: { nome: unknown; email: unknown; nivel: unknown; permissoes: unknown }): Promise<string | null> {
  const empresa = exigirGestorDaEmpresa(u);
  const nome = nomeValido(dados.nome, 'Nome');
  const email = String(dados.email ?? '').trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 200) throw new ErroApi(400, 'E-mail inválido.');
  const nivel = nivelPermitido(u, dados.nivel);
  const permissoes = nivel === 'admin' ? [] : permissoesPermitidas(u, dados.permissoes);
  return transacao(async (c) => {
    const p = await c.query(
      `insert into painel_usuarios (email, nome) values ($1, $2)
       on conflict (email) do update set nome = painel_usuarios.nome
       returning id, master, auth_id`, [email, nome]);
    const { id, master, auth_id } = p.rows[0];
    if (master) throw new ErroApi(409, 'Esse e-mail é da Planee (master) e já vê todas as empresas.');
    const v = await c.query(
      `insert into painel_vinculos (usuario_id, empresa_id, nivel, permissoes) values ($1,$2,$3,$4)
       on conflict (usuario_id, empresa_id) do nothing`, [id, empresa, nivel, permissoes]);
    if (!v.rowCount) throw new ErroApi(409, 'Essa pessoa já está na equipe desta empresa.');
    await auditar(c, u, empresa, 'adicionar_pessoa', email, { nivel, permissoes });
    return auth_id ? null : gerarConvite(c, id);
  }, central());
}

export async function atualizarPessoa(u: Usuario, usuarioId: string, dados: { nivel?: unknown; permissoes?: unknown; ativo?: unknown }) {
  const empresa = exigirGestorDaEmpresa(u);
  if (!/^[0-9a-f-]{36}$/i.test(usuarioId)) throw new ErroApi(400, 'Pessoa inválida.');
  if (usuarioId === u.id) throw new ErroApi(400, 'Você não pode mudar o próprio acesso. Peça a outro admin ou à Planee.');
  await transacao(async (c) => {
    const atual = await c.query('select nivel from painel_vinculos where usuario_id = $1 and empresa_id = $2 for update', [usuarioId, empresa]);
    if (!atual.rowCount) throw new ErroApi(404, 'Essa pessoa não é da equipe desta empresa.');
    const nivelAtual = atual.rows[0].nivel as 'admin' | 'membro';
    if (nivelAtual === 'admin' && u.nivel !== 'master') throw new ErroApi(403, 'Só a Planee muda um admin.');
    const sets: string[] = []; const vals: unknown[] = [usuarioId, empresa]; const det: Record<string, unknown> = {};
    let nivel: Nivel = nivelAtual;
    if (dados.nivel !== undefined) { nivel = nivelPermitido(u, dados.nivel); vals.push(nivel); sets.push(`nivel = $${vals.length}`); det.nivel = nivel; }
    if (dados.permissoes !== undefined) {
      const perms = nivel === 'admin' ? [] : permissoesPermitidas(u, dados.permissoes);
      vals.push(perms); sets.push(`permissoes = $${vals.length}`); det.permissoes = perms;
    }
    if (dados.ativo !== undefined) { vals.push(Boolean(dados.ativo)); sets.push(`ativo = $${vals.length}`); det.ativo = Boolean(dados.ativo); }
    if (!sets.length) return;
    await c.query(`update painel_vinculos set ${sets.join(', ')}, atualizado_em = now() where usuario_id = $1 and empresa_id = $2`, vals);
    await auditar(c, u, empresa, 'atualizar_pessoa', usuarioId, det);
  }, central());
}

// Código novo para quem ainda não criou a senha (perdeu ou venceu). Mesmas regras de quem pode mexer na pessoa.
export async function novoConvite(u: Usuario, usuarioId: string): Promise<string> {
  const empresa = exigirGestorDaEmpresa(u);
  if (!/^[0-9a-f-]{36}$/i.test(usuarioId)) throw new ErroApi(400, 'Pessoa inválida.');
  return transacao(async (c) => {
    const r = await c.query(
      `select v.nivel, p.auth_id, p.email from painel_vinculos v join painel_usuarios p on p.id = v.usuario_id
        where v.usuario_id = $1 and v.empresa_id = $2 and v.ativo and p.ativo`, [usuarioId, empresa]);
    if (!r.rowCount) throw new ErroApi(404, 'Essa pessoa não está ativa na equipe desta empresa.');
    if (r.rows[0].nivel === 'admin' && u.nivel !== 'master') throw new ErroApi(403, 'Só a Planee gera o código de um admin.');
    if (r.rows[0].auth_id) throw new ErroApi(409, 'Essa pessoa já criou a senha e entra normalmente.');
    const codigo = await gerarConvite(c, usuarioId);
    await auditar(c, u, empresa, 'novo_convite', r.rows[0].email, null);
    return codigo;
  }, central());
}

// ---- Link de convite de uso único (09/10) ----
// O admin gera o link e manda para a pessoa; ela mesma põe nome, e-mail e senha e entra como membro, com o
// acesso escolhido no link (padrão: nenhum, o admin libera depois). Só o hash do link fica no banco.
export const DIAS_LINK = 7;
const TOKEN_LINK = /^[A-Za-z0-9_-]{32}$/;
export const tokenLinkValido = (t: unknown): t is string => typeof t === 'string' && TOKEN_LINK.test(t);
const hashLink = (t: string) => createHash('sha256').update('link:' + t).digest('hex');
const HOST_CRU = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/;
const local = (h: string) => /^(localhost|127\.0\.0\.1)(:|$)|\.localhost(:|$)/.test(h);

export type LinkConvite = { id: string; criado_em: string; expira_em: string; permissoes: Permissao[]; criado_por: string | null };

export async function listarLinksConvite(u: Usuario): Promise<LinkConvite[]> {
  const empresa = exigirGestorDaEmpresa(u);
  const r = await central().query(`
    select l.id, l.criado_em, l.expira_em, l.permissoes, p.nome as criado_por
      from convites_link l left join painel_usuarios p on p.id = l.criado_por
     where l.empresa_id = $1 and l.usado_em is null and not l.cancelado and l.expira_em > now()
     order by l.criado_em desc limit 50`, [empresa]);
  return r.rows.map((x) => ({ ...x, permissoes: limparPermissoes(x.permissoes) }));
}

// hostAtual: o endereço que o admin está usando (com porta, como veio no cabeçalho). O link vai para o domínio
// da empresa quando ela tem um; senão, para o endereço atual.
export async function gerarLinkConvite(u: Usuario, dados: { permissoes: unknown }, hostAtual: string | null): Promise<{ url: string; links: LinkConvite[] }> {
  const empresa = exigirGestorDaEmpresa(u);
  const permissoes = permissoesPermitidas(u, dados.permissoes);
  const token = randomBytes(24).toString('base64url');
  const host = await transacao(async (c) => {
    await c.query(
      `insert into convites_link (token_hash, empresa_id, permissoes, criado_por, expira_em)
       values ($1,$2,$3,$4, now() + make_interval(days => $5))`,
      [hashLink(token), empresa, permissoes, u.id, DIAS_LINK]);
    await auditar(c, u, empresa, 'gerar_link_convite', null, { permissoes });
    const d = await c.query('select dominio from empresa_dominios where empresa_id = $1 order by dominio', [empresa]);
    const atual = (hostAtual ?? '').toLowerCase();
    const dominios = d.rows.map((x) => x.dominio as string);
    if (HOST_CRU.test(atual) && (!dominios.length || dominios.includes(atual.replace(/:\d+$/, '')))) return atual;
    return dominios[0] ?? (HOST_CRU.test(atual) ? atual : hostAdm());
  }, central());
  return { url: `${local(host) ? 'http' : 'https'}://${host}/entrar/convite/${token}`, links: await listarLinksConvite(u) };
}

export async function cancelarLinkConvite(u: Usuario, id: string): Promise<LinkConvite[]> {
  const empresa = exigirGestorDaEmpresa(u);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ErroApi(400, 'Link inválido.');
  await transacao(async (c) => {
    const r = await c.query(
      'update convites_link set cancelado = true where id = $1 and empresa_id = $2 and usado_em is null and not cancelado', [id, empresa]);
    if (!r.rowCount) throw new ErroApi(404, 'Esse link não está mais ativo.');
    await auditar(c, u, empresa, 'cancelar_link_convite', id, null);
  }, central());
  return listarLinksConvite(u);
}

// Página pública do link: a empresa e se o link ainda vale. Nada além do nome da empresa sai daqui.
export async function lerLinkConvite(token: unknown): Promise<{ empresa_id: string; empresa: string } | null> {
  if (!tokenLinkValido(token)) return null;
  const r = await central().query(
    `select e.id as empresa_id, e.nome as empresa from convites_link l join empresas e on e.id = l.empresa_id
      where l.token_hash = $1 and l.usado_em is null and not l.cancelado and l.expira_em > now() and e.ativo`, [hashLink(token)]);
  return r.rowCount ? r.rows[0] : null;
}

// Situação de um e-mail diante do link, antes de criar a conta (não gasta o link).
export async function situacaoNoLink(empresa: string, email: string): Promise<'novo' | 'tem_senha' | 'ja_esta' | 'bloqueado'> {
  const r = await central().query(
    `select p.master, p.ativo, p.auth_id is not null as tem_senha,
            exists (select 1 from painel_vinculos v where v.usuario_id = p.id and v.empresa_id = $2) as ja_esta
       from painel_usuarios p where lower(p.email) = $1`, [email, empresa]);
  if (!r.rowCount) return 'novo';
  const x = r.rows[0];
  if (x.master || !x.ativo) return 'bloqueado';
  if (x.ja_esta) return 'ja_esta';
  return x.tem_senha ? 'tem_senha' : 'novo';
}

// Gasta o link e coloca a pessoa na equipe (membro, com as permissões do link). Tudo numa transação:
// dois cadastros ao mesmo tempo com o mesmo link, só um entra.
export async function usarLinkConvite(token: string, dados: { nome: string; email: string }): Promise<boolean> {
  return transacao(async (c) => {
    const l = await c.query(
      `select l.id, l.empresa_id, l.permissoes from convites_link l join empresas e on e.id = l.empresa_id
        where l.token_hash = $1 and l.usado_em is null and not l.cancelado and l.expira_em > now() and e.ativo
        for update of l`, [hashLink(token)]);
    if (!l.rowCount) return false;
    const { id: linkId, empresa_id: empresa, permissoes } = l.rows[0];
    const p = await c.query(
      `insert into painel_usuarios (email, nome) values ($1, $2)
       on conflict (email) do update set nome = painel_usuarios.nome
       returning id, master, ativo`, [dados.email, dados.nome]);
    const { id, master, ativo } = p.rows[0];
    if (master || !ativo) return false;
    const v = await c.query(
      `insert into painel_vinculos (usuario_id, empresa_id, nivel, permissoes) values ($1,$2,'membro',$3)
       on conflict (usuario_id, empresa_id) do nothing`, [id, empresa, limparPermissoes(permissoes)]);
    if (!v.rowCount) return false;
    await c.query('update convites_link set usado_em = now(), usado_por = $2 where id = $1', [linkId, id]);
    await c.query(
      'insert into central_auditoria (usuario_id, empresa_id, acao, alvo, detalhe) values ($1,$2,$3,$4,$5)',
      [id, empresa, 'entrar_por_link', dados.email, JSON.stringify({ link: linkId, permissoes })]);
    return true;
  }, central());
}
