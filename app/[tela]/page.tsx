import { notFound, redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { Shell } from '@/components/Shell';
import { CrmTela } from '@/components/crm/CrmTela';
import { InboxCanais } from '@/components/inbox/InboxCanais';
import { Resultados } from '@/components/resultados/Resultados';
import { Agenda } from '@/components/agenda/Agenda';
import { AgendaPropria } from '@/components/agenda/AgendaPropria';
import { Comprovantes } from '@/components/comprovantes/Comprovantes';
import { ConferirRedes } from '@/components/conferir/ConferirRedes';
import { Empresas } from '@/components/gestao/Empresas';
import { Equipe } from '@/components/gestao/Equipe';
import { Registro } from '@/components/registro/Registro';
import { exigirUsuario, pode, podeArquivar } from '@/lib/sessao';
import { hostDeCabecalhos } from '@/lib/empresa';
import { assuntosParaAvisos, lerConfigCrm } from '@/lib/painel/crm';
import { ConfigCrm } from '@/components/crm/ConfigCrm';
import { ProtocolosTela } from '@/components/crm/Protocolo';
import { Duvidas } from '@/components/duvidas/Duvidas';
import { inicioDuvidas } from '@/lib/painel/duvidas';
import { tiposDeRelatorio } from '@/lib/painel/relatorios';
import { fuso } from '@/lib/painel/crm';
import { Interno } from '@/components/planee/Interno';
import { PlaneeEmpresa } from '@/components/planee/PlaneeEmpresa';
import { lerAgente } from '@/lib/painel/inbox';
import { listarEmpresas, listarEquipe, listarLinksConvite } from '@/lib/painel/gestao';
import { sufixoDominio } from '@/lib/painel/nova-empresa';
import { appDaMeta } from '@/lib/painel/numeros';
import { IDS_TELAS, telasDe } from '@/lib/telas';
import { ErroApi } from '@/lib/db';
import p from '../pagina.module.css';

export const dynamic = 'force-dynamic';

export default async function PaginaTela({ params }: { params: Promise<{ tela: string }> }) {
  const { tela } = await params;
  const usuario = await exigirUsuario();
  const telas = telasDe(usuario);
  const atual = telas.find((t) => t.id === tela);
  if (!atual) {
    // Tela que existe mas não é desta pessoa (ou desta empresa): volta para a primeira que ela pode ver.
    if (IDS_TELAS.includes(tela)) redirect(telas.length ? `/${telas[0].id}` : '/entrar?motivo=semtelas');
    notFound();
  }

  // Empresa sem banco configurado (ou banco fora do ar): mensagem clara em vez da página de erro genérica.
  const aviso = (texto: string) => (
    <Shell atual={atual.id} usuario={usuario}>
      <p className={p.rotulo}>{usuario.empresa?.nome ?? 'Planee'}</p>
      <h1 className={p.titulo}>{atual.nome}</h1>
      <div className={p.cartao} role="alert"><p className={p.texto}>{texto}</p></div>
    </Shell>
  );
  const tentar = async <T,>(fn: () => Promise<T>): Promise<T | { erro: string }> => {
    try { return await fn(); } catch (e) { if (e instanceof ErroApi) return { erro: e.message }; throw e; }
  };

  // Inbox e CRM abrem sem esperar o banco (09/10): o servidor manda a tela na hora e os dados chegam pela leitura GET
  // (ou da memória da aba, quando a pessoa volta). O banco da clínica fica em outra região; esperar aqui segurava a
  // troca de tela por 1 a 2 s. Empresa sem banco: o erro aparece na própria tela, com o mesmo texto de antes.
  if (atual.id === 'inbox' && usuario.empresa) {
    return (
      <Shell atual={atual.id} usuario={usuario} largo>
        <InboxCanais key={usuario.empresa.id} empresaId={usuario.empresa.id} mascarado={usuario.visaoPlanee} podeResponder={pode(usuario, 'inbox.responder')} podeFinalizar={pode(usuario, 'crm.editar') && pode(usuario, 'crm.ver')} podeVerCrm={pode(usuario, 'crm.ver')} podeProtocolo={pode(usuario, 'protocolos.ver')} nome={usuario.nome}
          verWhats={pode(usuario, 'inbox.ver')} verRedes={pode(usuario, 'redes.ver')} podeResponderRedes={pode(usuario, 'redes.responder')} />
      </Shell>
    );
  }

  if (atual.id === 'crm' && usuario.empresa) {
    return (
      <Shell atual={atual.id} usuario={usuario} largo>
        <CrmTela key={usuario.empresa.id} empresaId={usuario.empresa.id} podeArquivar={podeArquivar(usuario)} podeEditar={pode(usuario, 'crm.editar')}
          podeConfig={usuario.nivel === 'master'} podeConferir={pode(usuario, 'pagamentos.conferir')} podeProtocolo={pode(usuario, 'protocolos.ver')} mascarado={usuario.visaoPlanee} nome={usuario.nome} />
      </Shell>
    );
  }

  // Acompanhamento de protocolo (15/10): tela própria no menu; a lista chega pela leitura GET (lib/painel/protocolo.ts).
  if (atual.id === 'protocolos' && usuario.empresa) {
    return (
      <Shell atual={atual.id} usuario={usuario} largo>
        <ProtocolosTela key={usuario.empresa.id} fuso={fuso()} podeEditar={pode(usuario, 'crm.editar')} />
      </Shell>
    );
  }

  // Dúvidas (módulo duvidas, 03/11): chat com o agente da empresa; cada pessoa vê só as conversas dela (17/12).
  if (atual.id === 'duvidas' && usuario.empresa) {
    const inicial = await tentar(() => inicioDuvidas(usuario));
    if ('erro' in inicial) return aviso(inicial.erro);
    // Sub-aba Relatórios (16/12): só com a configuração "relatorios" da empresa. Falha ao ler: a aba segue sem ela.
    const tiposRelatorio = await tiposDeRelatorio(usuario).catch(() => null);
    return (
      <Shell atual={atual.id} usuario={usuario}>
        <Duvidas key={usuario.empresa.id} empresa={usuario.empresa.nome} inicial={inicial} valores={pode(usuario, 'm.duvidas.valores')} tiposRelatorio={tiposRelatorio} />
      </Shell>
    );
  }

  // Agenda (23/11): com a agenda própria ligada (agenda.ver), a tela é ela; senão, o espelho da Feegow de 09/10
  // (agendamentos da Sara, pela leitura GET de lib/painel/agenda.ts).
  if (atual.id === 'agenda' && usuario.empresa) {
    return (
      <Shell atual={atual.id} usuario={usuario}>
        {pode(usuario, 'agenda.ver') ? <AgendaPropria key={usuario.empresa.id} /> : <Agenda key={usuario.empresa.id} empresaId={usuario.empresa.id} master={usuario.master} />}
      </Shell>
    );
  }

  // Conferir redes (039, 23/12): respostas da IA nos directs e comentários (lib/painel/conferencias.ts).
  if (atual.id === 'conferir' && usuario.empresa) {
    return (
      <Shell atual={atual.id} usuario={usuario}>
        <ConferirRedes key={usuario.empresa.id} />
      </Shell>
    );
  }

  // Comprovantes a conferir (22/10): a fila chega pela leitura GET (lib/painel/servicos.ts, filaComprovantes).
  if (atual.id === 'comprovantes' && usuario.empresa) {
    return (
      <Shell atual={atual.id} usuario={usuario}>
        <Comprovantes key={usuario.empresa.id} fuso={fuso()} />
      </Shell>
    );
  }

  // Resultados da empresa (fase 1.3): os números chegam pela leitura GET (lib/painel/resultados.ts).
  if (atual.id === 'resultados' && usuario.empresa) {
    return (
      <Shell atual={atual.id} usuario={usuario}>
        <Resultados key={usuario.empresa.id} empresaId={usuario.empresa.id} empresaNome={usuario.empresa.nome} />
      </Shell>
    );
  }

  // Registro (11/10; só a Planee desde 13/10): a tela confere de novo na leitura. Os dados chegam pela leitura GET.
  if (atual.id === 'registro' && usuario.empresa) {
    return (
      <Shell atual={atual.id} usuario={usuario}>
        <Registro key={usuario.empresa.id} empresaNome={usuario.empresa.nome} />
      </Shell>
    );
  }

  if (atual.id === 'equipe' && usuario.empresa) {
    // Assuntos do quadro, para escolher de quais cada pessoa recebe aviso. Empresa sem banco: lista vazia.
    const [pessoas, links, assuntos] = await Promise.all([listarEquipe(usuario), listarLinksConvite(usuario).catch(() => []),
      assuntosParaAvisos(usuario).catch(() => [])]);
    const endereco = hostDeCabecalhos(await headers()) ?? 'o endereço do painel';
    return (
      <Shell atual={atual.id} usuario={usuario}>
        <Equipe key={usuario.empresa.id} inicial={pessoas} souMaster={usuario.nivel === 'master'} meuId={usuario.id} endereco={endereco} links={links} assuntos={assuntos}
          empresa={{ id: usuario.empresa.id, nome: usuario.empresa.nome, modulos: usuario.empresa.modulos }} />
      </Shell>
    );
  }

  if (atual.id === 'configuracoes' && usuario.empresa && usuario.nivel === 'master') {
    const config = await tentar(() => lerConfigCrm(usuario));
    if ('erro' in config) return aviso(config.erro);
    return (
      <Shell atual={atual.id} usuario={usuario} largo>
        <ConfigCrm key={usuario.empresa.id} inicial={config} funilLiberado={usuario.nivel === 'master' && !usuario.empresaFixa} />
      </Shell>
    );
  }

  // Interno Planee (master): fila de avisos, saúde, novidades e integrações. Os dados vêm pelas leituras GET.
  if (atual.id === 'interno') {
    return (
      <Shell atual={atual.id} usuario={usuario}>
        <Interno empresas={usuario.empresas} nome={usuario.nome} />
      </Shell>
    );
  }

  // Tela "Planee" da empresa: avisos que a equipe mandou, respostas, novidades e manutenção.
  if (atual.id === 'planee' && usuario.empresa) {
    return (
      <Shell atual={atual.id} usuario={usuario}>
        <PlaneeEmpresa key={usuario.empresa.id} empresa={usuario.empresa.nome} agente={(await lerAgente(usuario)).nome} semAcesso={usuario.nivel === 'membro' && !usuario.permissoes.length} />
      </Shell>
    );
  }

  if (atual.id === 'empresas') {
    return (
      <Shell atual={atual.id} usuario={usuario}>
        <Empresas inicial={await listarEmpresas(usuario)} sufixo={sufixoDominio()} meta={appDaMeta()} />
      </Shell>
    );
  }

  return (
    <Shell atual={atual.id} usuario={usuario}>
      <p className={p.rotulo}>{usuario.empresa?.nome ?? 'Planee'}</p>
      <h1 className={p.titulo}>{atual.nome}</h1>
      <div className={p.cartao}>
        <p className={p.texto}>{atual.descricao}</p>
        <p className={p.dica}>Esta tela ainda está em construção. A inbox e o CRM já funcionam.</p>
      </div>
    </Shell>
  );
}
