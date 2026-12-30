import { NextResponse, type NextRequest } from 'next/server';
import { bancoDaEmpresa, ErroApi, registrarErro } from '@/lib/db';
import { autenticar, chaveDoCabecalho } from '@/lib/api/auth';
import { empresaDoDominio, hostDeCabecalhos } from '@/lib/empresa';
import { conferirEmpresaEsperada, empresaDaApi, modeloDoCrm, type EmpresaDaApi } from '@/lib/api/empresa-api';
import { ligadosDoEndereco } from '@/lib/modulos-servidor';
import { catalogo } from '@/lib/api/recursos';
import * as s from '@/lib/api/servico';
import * as auto from '@/lib/api/automaticas';
import * as redes from '@/lib/api/redes';
import * as conferencias from '@/lib/api/conferencias';
import * as agenda from '@/lib/api/agenda';
import { carregarPessoas } from '@/lib/api/pessoas';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ caminho?: string[] }> };

function erro(e: unknown, empresa: EmpresaDaApi | null) {
  const h = cabecalhoEmpresa(empresa);
  if (e instanceof ErroApi) return NextResponse.json({ erro: e.message, detalhe: e.detalhe }, { status: e.status, headers: h });
  registrarErro('api', e);
  return NextResponse.json({ erro: 'Erro interno.' }, { status: 500, headers: h });
}

// X-Painel-Empresa em toda resposta: quem chama vê de qual empresa veio, mesmo num erro (23/10).
const cabecalhoEmpresa = (e: EmpresaDaApi | null): Record<string, string> => (e?.slug ? { 'x-painel-empresa': e.slug } : {});

// Respostas de leitura que dizem a empresa no topo: catálogo, ficha e config.
const comEmpresa = (empresa: EmpresaDaApi, r: unknown) =>
  r && typeof r === 'object' && !Array.isArray(r) ? { empresa, ...(r as Record<string, unknown>) } : { empresa, valor: r };

async function corpo(req: NextRequest) {
  try { return await req.json(); } catch { throw new ErroApi(400, 'Corpo precisa ser JSON.'); }
}

async function tratar(req: NextRequest, ctx: Ctx) {
  let empresa: EmpresaDaApi | null = null;
  try {
    const partes = (await ctx.params).caminho ?? [];
    const host = hostDeCabecalhos(req.headers);
    // Lida uma vez só e passada adiante; se a leitura falhar, cada função tenta de novo e trata o erro como sempre.
    const doEndereco = await empresaDoDominio(host).catch(() => undefined);
    empresa = await empresaDaApi(host, doEndereco);
    // X-Empresa: <slug> (23/10): se o endereço for de outra empresa, recusa antes de tocar no banco.
    conferirEmpresaEsperada(req.headers.get('x-empresa'), empresa);
    const json = (r: unknown, init?: { status?: number }) => NextResponse.json(r, { ...init, headers: cabecalhoEmpresa(empresa) });
    // Catálogo sem chave: lista os recursos dos módulos ligados na empresa deste endereço (docs/modulos.md),
    // no modelo do CRM dela (fora da clínica, sem agendamento, protocolo nem "paciente").
    if (partes.length === 0 && req.method === 'GET') {
      const doDominio = await empresaDoDominio(host);
      const modelo = await modeloDoCrm(bancoDaEmpresa(doDominio));
      return json(catalogo(await ligadosDoEndereco(host), modelo, empresa, await agenda.agendaLigada(doDominio)));
    }
    const chave = await autenticar(chaveDoCabecalho(req.headers.get('authorization')), host, `${req.method} /api/v1/${partes.join('/')}`.slice(0, 200), doEndereco);
    const [rec, id, ...resto] = partes;
    // Arquivo do comprovante: GET /api/v1/pagamentos/{id}/arquivo (escopo leitura).
    if (rec === 'pagamentos' && id && resto.length === 1 && resto[0] === 'arquivo') {
      if (req.method !== 'GET') throw new ErroApi(405, 'Use GET.');
      const a = await s.arquivoDoPagamento(chave, id);
      return new NextResponse(new Uint8Array(a.dados), { headers: {
        'content-type': a.mime, 'content-disposition': `inline; filename="${encodeURIComponent(a.nome)}"`, 'cache-control': 'private, no-store',
      } });
    }
    // Agenda própria (migração 035): horários livres e agendamentos (o cadastro é pelos recursos agenda_*).
    if (rec === 'agenda') {
      const q = req.nextUrl.searchParams;
      if (!id) { if (req.method !== 'GET') throw new ErroApi(405, 'Use GET /api/v1/agenda.'); return json(await agenda.resumoAgenda(chave)); }
      if (id === 'horarios') { if (req.method !== 'GET') throw new ErroApi(405, 'Use GET /api/v1/agenda/horarios.'); return json(await agenda.listarHorarios(chave, q)); }
      if (id === 'agendamentos') {
        const [alvo, acao, ...mais] = resto;
        if (mais.length) throw new ErroApi(404, 'Rota não existe. Veja GET /api/v1.');
        if (!alvo) {
          if (req.method === 'GET') return json(await agenda.listarAgendamentos(chave, q));
          if (req.method === 'POST') return json(await agenda.criarAgendamento(chave, await corpo(req)));
          throw new ErroApi(405, 'Use GET ou POST /api/v1/agenda/agendamentos.');
        }
        if (acao === 'cancelar' && req.method === 'POST') return json(await agenda.cancelarAgendamento(chave, alvo, await corpo(req).catch(() => ({}))));
        if (!acao && req.method === 'PATCH') return json(await agenda.alterarAgendamento(chave, alvo, await corpo(req)));
        throw new ErroApi(405, 'Use PATCH /api/v1/agenda/agendamentos/{id} ou POST .../{id}/cancelar.');
      }
      throw new ErroApi(404, 'Rota não existe. Veja GET /api/v1.');
    }
    // Origem do lead (migração 038): GET/POST /api/v1/contatos/{id}/origens.
    if (rec === 'contatos' && id && resto.length === 1 && resto[0] === 'origens') {
      if (req.method === 'GET') return json(await s.origensDoContato(chave, id));
      if (req.method === 'POST') {
        const r = await s.gravarOrigemDoContato(chave, id, await corpo(req));
        return json(r, { status: (r as { repetido?: boolean }).repetido ? 200 : 201 });
      }
      throw new ErroApi(405, 'Use GET ou POST /api/v1/contatos/{id}/origens.');
    }
    if (!rec || resto.length) throw new ErroApi(404, 'Rota não existe. Veja GET /api/v1.');
    if (rec === 'servicos' && id === 'registrar') {
      if (req.method !== 'POST') throw new ErroApi(405, 'Use POST /api/v1/servicos/registrar.');
      return json(await s.registrarServico(chave, await corpo(req)));
    }

    // Atalhos para o agente de IA (docs/api.md, "Para a IA").
    if (rec === 'ficha' && !id) {
      if (req.method !== 'GET') throw new ErroApi(405, 'Use GET /api/v1/ficha?telefone=55...');
      // "+351..." sem codificar chega com espaço no lugar do "+": o sinal volta antes de ler.
      const telefone = req.nextUrl.searchParams.get('telefone');
      return json(comEmpresa(empresa, await s.ficha(chave, telefone && /[?&]telefone=\+/.test(req.url) ? '+' + telefone.trim() : telefone)));
    }
    // Mensagens automáticas da IA (migração 017): recusa do contato e registro de cada envio.
    if (rec === 'automaticas' && (id === 'recusa' || id === 'envios')) {
      if (req.method !== 'POST') throw new ErroApi(405, `Use POST /api/v1/automaticas/${id}.`);
      return json(id === 'recusa' ? await auto.recusaAutomaticas(chave, await corpo(req)) : await auto.registrarEnvioAutomatico(chave, await corpo(req)));
    }
    // Conferir as respostas da IA nas redes (migração 039): o n8n grava cada decisão e lê o que foi marcado.
    if (rec === 'redes' && id === 'conferencias') {
      if (req.method === 'GET') return json(await conferencias.listarConferencias(chave, req.nextUrl.searchParams));
      if (req.method === 'POST') return json(await conferencias.gravarConferencia(chave, await corpo(req)));
      throw new ErroApi(405, 'Use GET ou POST /api/v1/redes/conferencias.');
    }
    // Redes sociais (migração 034): o n8n grava directs, comentários e contas conectadas.
    if (rec === 'redes' && (id === 'contas' || id === 'mensagens' || id === 'comentarios' || id === 'ligar' || id === 'codigo')) {
      if (id === 'contas' && req.method === 'GET') return json(await redes.listarContas(chave));
      if (req.method !== 'POST') throw new ErroApi(405, `Use POST /api/v1/redes/${id}.`);
      const d = await corpo(req);
      if (id === 'ligar') return json(await redes.ligarContato(chave, d));
      if (id === 'codigo') return json(await redes.codigoDaConversa(chave, d));
      return json(id === 'contas' ? await redes.salvarConta(chave, d) : id === 'mensagens' ? await redes.gravarMensagem(chave, d) : await redes.gravarComentario(chave, d));
    }
    // Várias pessoas no mesmo número (migração 024): carga do "Quem é quem" da IA, até 500 por chamada.
    if (rec === 'pessoas' && id === 'lote') {
      if (req.method !== 'POST') throw new ErroApi(405, 'Use POST /api/v1/pessoas/lote.');
      return json(await carregarPessoas(chave, await corpo(req)));
    }
    if (rec === 'funil' && !id) {
      if (req.method !== 'POST') throw new ErroApi(405, 'Use POST /api/v1/funil com {"telefone", "etapa_id"}.');
      return json(await s.moverNoFunil(chave, await corpo(req)));
    }

    if (rec === 'config') {
      if (req.method === 'GET') return json(comEmpresa(empresa, await s.lerConfig(chave, id)));
      if (req.method === 'PUT' && id) return json(await s.definirConfig(chave, id, (await corpo(req))?.valor));
      throw new ErroApi(405, 'Use GET /api/v1/config[/{chave}] ou PUT /api/v1/config/{chave}.');
    }

    if (!id) {
      if (req.method === 'GET') {
        const q = Object.fromEntries(req.nextUrl.searchParams);
        const { limite, deslocamento, ...filtros } = q;
        return json(await s.listar(chave, rec, filtros, Number(limite), Number(deslocamento)));
      }
      if (req.method === 'POST') {
        const r = await s.criar(chave, rec, await corpo(req));
        return json(r, { status: (r as { repetido?: boolean })?.repetido ? 200 : 201 });
      }
    } else {
      if (req.method === 'GET') return json(await s.obter(chave, rec, id));
      if (req.method === 'PATCH') return json(await s.atualizar(chave, rec, id, await corpo(req)));
      if (req.method === 'DELETE') return json(await s.arquivar(chave, rec, id));
    }
    throw new ErroApi(405, 'Método não permitido nesta rota.');
  } catch (e) {
    return erro(e, empresa);
  }
}

export { tratar as GET, tratar as POST, tratar as PATCH, tratar as PUT, tratar as DELETE };
