// Catálogo do que a API deixa criar e editar (decisão 25).
// Acrescentar um recurso novo é acrescentar uma entrada aqui (e a tabela na migração).
// Recurso de módulo (16/10, docs/modulos.md) fica em lib/modulos-servidor.ts e só aparece com o módulo ligado.
import { modulosComParte, parteDoModulo, recursoDeModulo } from '@/lib/modulos-servidor';

export type Escopo = 'leitura' | 'crm' | 'config';

export type Recurso = {
  nome: string;
  tabela: string;
  descricao: string;
  chave: 'id';
  idTipo: 'texto' | 'uuid';
  idObrigatorioNaCriacao: boolean; // true quando o id é escolhido por quem cria (ex.: "receita")
  escrita: Escopo;
  campos: Record<string, string>; // campo editável -> descrição
  filtros: string[];
  ordem: string;
  modulo?: string; // id do módulo dono (lib/modulos.ts); a API confere se está ligado na empresa
};

export const RECURSOS: Record<string, Recurso> = {
  etapas: {
    nome: 'etapas', tabela: 'crm_etapas', chave: 'id', idTipo: 'texto', idObrigatorioNaCriacao: true, escrita: 'config',
    descricao: 'Etapas do funil comercial. Precisa existir ao menos uma de cada tipo (aberta, ganho, perdido).',
    campos: {
      ordem: 'número da posição no funil',
      nome: 'nome exibido',
      tipo: 'aberta | ganho | perdido',
      gatilho: 'evento que move o cartão para cá, ou "Manual (equipe)"',
    },
    filtros: ['tipo', 'arquivado'], ordem: 'ordem, nome',
  },
  topicos: {
    nome: 'topicos', tabela: 'crm_topicos', chave: 'id', idTipo: 'texto', idObrigatorioNaCriacao: true, escrita: 'config',
    descricao: 'Assuntos do quadro de atendimento (colunas): ícone, nome e, se quiser, uma cor de fundo leve da coluna.',
    campos: {
      ordem: 'número da posição',
      nome: 'nome exibido',
      icone: 'receita | doc | exame | valor | agenda | os | garantia | caixa | recibo | pessoa | predio | outros',
      palavras: 'palavras que a IA usa para classificar, separadas por vírgula',
      cor: 'fundo da coluna: cinza | azul | ciano | verde | amarelo | laranja | vermelho | rosa | roxo (vazio = sem cor)',
      exige_lembrete: 'true | false (migração 037): true = ao abrir ou editar um cartão deste assunto pela tela, "Lembrar em" (data) e "Responsável" são obrigatórios; o cartão mostra o selo da data',
    },
    filtros: ['arquivado'], ordem: 'ordem, nome',
  },
  etiquetas: {
    nome: 'etiquetas', tabela: 'crm_etiquetas', chave: 'id', idTipo: 'texto', idObrigatorioNaCriacao: true, escrita: 'config',
    descricao: 'Etiquetas coloridas dos cartões do quadro (migração 032). Com pelo menos uma etiqueta, o cartão troca Finalizar/Passar pelo botão "Etiqueta": clicar põe ou tira a etiqueta e, se ela tiver topico_destino, leva o cartão para essa coluna.',
    campos: {
      ordem: 'número da posição no botão Etiqueta',
      nome: 'nome exibido',
      cor: 'cor do Trello: green | yellow | orange | red | purple | blue | sky | lime | pink | black, com _light ou _dark (ex.: green_light, red_dark); vazio = cinza',
      topico_destino: 'id da coluna (assunto) para onde o cartão vai quando a etiqueta é posta; vazio = só marca',
      mover_de: 'lista de ids das colunas de onde a etiqueta move o cartão; vazio = de qualquer coluna',
      mostrar: 'true | false: aparece no botão Etiqueta (false = só nos cartões que já têm)',
    },
    filtros: ['arquivado'], ordem: 'ordem, nome',
  },
  contatos: {
    nome: 'contatos', tabela: 'contatos', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'crm',
    descricao: 'Pacientes ou clientes. Telefone no formato 55 + DDD + número, só dígitos.',
    campos: {
      nome: 'nome da pessoa',
      telefone: 'só dígitos, com 55; de fora do Brasil, o código do país no lugar do 55',
      documento: 'CPF ou CNPJ, só dígitos',
      tipo_documento: 'cpf | cnpj',
      empresa: 'empresa, quando for cliente PJ',
      protocolo: 'acompanhamento de protocolo (migração 025): em_analise | em_protocolo | em_acompanhamento | encerrado (vazio = fora de protocolo). Mudar grava protocolo_em sozinho',
      protocolo_obs: 'observação do protocolo, até 500 caracteres',
      protocolo_por: 'quem marcou o protocolo (o painel preenche com o nome de quem clicou; a IA manda "IA")',
    },
    filtros: ['telefone', 'documento', 'protocolo', 'arquivado'], ordem: 'criado_em desc',
  },
  oportunidades: {
    nome: 'oportunidades', tabela: 'oportunidades', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'crm',
    descricao: 'Cartões do funil comercial. Mover de etapa = atualizar etapa_id.',
    campos: {
      contato_id: 'id do contato',
      interesse: 'o que a pessoa quer',
      etapa_id: 'id de uma etapa existente',
      valor: 'valor estimado em reais',
    },
    filtros: ['contato_id', 'etapa_id', 'arquivado'], ordem: 'atualizado_em desc',
  },
  atendimentos: {
    nome: 'atendimentos', tabela: 'atendimentos', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'crm',
    descricao: 'Solicitações do quadro de atendimento. Mover = atualizar etapa; finalizar = etapa "finalizado".',
    campos: {
      contato_id: 'id do contato',
      topico_id: 'id de um assunto existente',
      etapa: 'aguardando | em_atendimento | pendente | finalizado',
      resumo: 'o que foi pedido',
      aberto_por: 'IA ou nome de quem abriu',
      responsavel: 'nome de quem está atendendo',
      oportunidade_id: 'id da oportunidade ligada, se houver',
      etiquetas: 'lista de ids de etiquetas do cartão (migração 032), na ordem em que foram postas. Pela API não move o cartão; quem move é o clique no painel',
      lembrar_em: 'dia para lembrar o responsável, AAAA-MM-DD (migração 037; vazio = sem lembrete). A tela exige nos assuntos com exige_lembrete; o n8n lê para mandar o aviso',
    },
    filtros: ['contato_id', 'topico_id', 'etapa', 'responsavel', 'arquivado'], ordem: 'atualizado_em desc',
  },
  origens: {
    nome: 'origens', tabela: 'contato_origens', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'crm',
    descricao: 'De onde o lead veio (migração 038). Cada linha é um toque: uma vez que a pessoa chegou por algum caminho. A origem do lead é o toque mais antigo (whatsapp_direto só vale sem outro; campanha nunca é origem) e aparece na ficha em contatos[].origem. Toque novo não apaga o primeiro; para corrigir um errado, arquive-o. O painel grava sozinho o anúncio "Clique para o WhatsApp" (referral da Meta) e a conversa de rede social ligada. Atalho: GET/POST /api/v1/contatos/{id}/origens.',
    campos: {
      contato_id: 'id do contato',
      origem: 'anuncio_meta | instagram | facebook | tiktok | youtube | google | site | indicacao | indicacao_profissional | campanha | equipe | whatsapp_direto | outro, mais as da empresa em crm_config "origens" ([{"id","nome"}], que também renomeia)',
      canal: 'por onde chegou: whatsapp | instagram | facebook | tiktok | youtube | site | telefone | presencial | outro (vazio = não sabe)',
      detalhe: 'texto curto: título do anúncio, quem indicou, texto pronto do link (até 300)',
      dados: 'objeto livre, ex.: {"confianca": 0.8, "texto": "Olá! Gostaria de..."}',
      quem_registrou: 'quem descobriu: o painel preenche com o nome da chave (ex.: Sara) ou da pessoa; retroativo da IA = "IA retroativo"',
      quando: 'quando o toque aconteceu, data e hora ISO (vazio = agora). Retroativo: a hora da primeira mensagem',
    },
    filtros: ['contato_id', 'origem', 'canal', 'quem_registrou', 'arquivado'], ordem: 'quando, criado_em',
  },
  notas: {
    nome: 'notas', tabela: 'notas', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'crm',
    descricao: 'Notas internas em contatos, oportunidades ou atendimentos.',
    campos: {
      alvo_tipo: 'contatos | oportunidades | atendimentos',
      alvo_id: 'id do registro',
      texto: 'conteúdo da nota',
      autor: 'quem escreveu',
    },
    filtros: ['alvo_tipo', 'alvo_id', 'arquivado'], ordem: 'criado_em desc',
  },
};

// Serviços e pagamentos (migração 013). Pagamento com arquivo e análise passa por funções próprias
// (lib/api/servico.ts: criarPagamento e atualizarPagamento), que abrem o alerta de comprovante suspeito.
Object.assign(RECURSOS, {
  servicos: {
    nome: 'servicos', tabela: 'servicos', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'crm',
    descricao: 'O que está sendo pago: na clínica, cada agendamento (Feegow). Para criar ou atualizar pelo código do sistema, use POST /api/v1/servicos/registrar.',
    campos: {
      contato_id: 'id do contato',
      tipo: 'Consulta, Retorno, Exame, OS…',
      descricao: 'detalhe do serviço',
      inicio: 'data e hora (ISO)',
      profissional: 'quem atende',
      local: 'onde (ou "Online")',
      valor: 'valor em reais',
      situacao: 'agendado | confirmado | realizado | cancelado | faltou',
      sistema: 'de onde vem o código (ex.: feegow)',
      codigo_externo: 'id no sistema da empresa',
      detalhes: 'objeto livre com o resto (aparece no painel)',
      atendimento_id: 'cartão do quadro ligado, se houver',
      criado_por: 'IA ou nome de quem registrou',
    },
    filtros: ['contato_id', 'situacao', 'sistema', 'codigo_externo', 'arquivado'], ordem: 'inicio desc nulls last, criado_em desc',
  },
  pagamentos: {
    nome: 'pagamentos', tabela: 'pagamentos', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'crm',
    descricao: 'Comprovantes de pagamento de um serviço (ou só do contato). O arquivo vai em "arquivo" {nome, mime, base64} e sai em GET /api/v1/pagamentos/{id}/arquivo. "analise" {resultado: ok|suspeito, motivos[]} com suspeito abre um cartão de alerta no quadro. "comprovante" {pagador, banco, id_pix, recebedor, recebedor_documento, emitido_em} guarda o que está escrito nele (migração 014); o mesmo id_pix em outro contato ou agendamento marca suspeito sozinho.',
    campos: {
      contato_id: 'id do contato (ou mande "telefone")',
      servico_id: 'id do serviço (ou mande "servico": {sistema, codigo_externo})',
      atendimento_id: 'cartão do quadro ligado, se houver',
      valor: 'valor pago em reais',
      pago_em: 'data e hora do pagamento (ISO)',
      forma: 'pix | cartao | boleto | dinheiro | outro',
      descricao: 'a que se refere (ex.: sinal do pedido de 14/10)',
      wamid: 'mensagem do WhatsApp em que veio',
      comprovante: '{pagador, banco, id_pix, recebedor, recebedor_documento, emitido_em}: o que está escrito no comprovante (migração 014)',
      criado_por: 'IA ou nome de quem anexou',
    },
    filtros: ['contato_id', 'servico_id', 'analise', 'arquivado'], ordem: 'criado_em desc',
  },
  // Várias pessoas no mesmo número (migração 024). A carga em lote é POST /api/v1/pessoas/lote.
  contato_telefones: {
    nome: 'contato_telefones', tabela: 'contato_telefones', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'crm',
    descricao: 'Liga uma pessoa (contato) a um número de WhatsApp, com o papel dela nesse número. O dono do número é o contato com esse telefone; dependente e familiar são contatos sem telefone ligados aqui. A ficha por telefone devolve todas as pessoas do número. Para carregar muitos de uma vez, use POST /api/v1/pessoas/lote.',
    campos: {
      contato_id: 'id do contato (a pessoa)',
      telefone: '55 + DDD + número, só dígitos',
      papel: 'proprio | dependente | familiar | mesmo_numero | equipe_fornecedor',
      origem: 'de onde veio (ex.: quem_e_quem)',
    },
    filtros: ['contato_id', 'telefone', 'papel', 'arquivado'], ordem: 'criado_em desc',
  },
  // Agenda própria (migração 035, 23/11): cadastro. Horários livres e agendamentos ficam em /api/v1/agenda/...
  agenda_profissionais: {
    nome: 'agenda_profissionais', tabela: 'ag_profissionais', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'config',
    descricao: 'Quem atende na agenda própria (profissional, técnico, sala de atendimento...).',
    campos: { nome: 'nome exibido', descricao: 'especialidade ou cargo', cor: 'cor na agenda (#rrggbb)', email: 'e-mail (Google Agenda)', ordem: 'posição na lista' },
    filtros: ['arquivado'], ordem: 'ordem, nome',
  },
  agenda_salas: {
    nome: 'agenda_salas', tabela: 'ag_salas', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'config',
    descricao: 'Salas ou locais de atendimento da agenda própria.',
    campos: { nome: 'nome exibido', descricao: 'detalhe' },
    filtros: ['arquivado'], ordem: 'nome',
  },
  agenda_tipos: {
    nome: 'agenda_tipos', tabela: 'ag_tipos', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'config',
    descricao: 'Tipos de atendimento da agenda própria, com duração e valor.',
    campos: {
      nome: 'nome exibido (ex.: Avaliação inicial)', duracao_min: 'duração em minutos (5 a 720)', valor: 'valor em reais',
      cor: 'cor na agenda (#rrggbb)', modalidade: 'presencial | online | domicilio', descricao: 'texto para o link público',
      profissionais: 'lista de ids de quem atende este tipo; vazio = todos', publico: 'true | false: aparece no link público', ordem: 'posição na lista',
    },
    filtros: ['modalidade', 'arquivado'], ordem: 'ordem, nome',
  },
  agenda_grade: {
    nome: 'agenda_grade', tabela: 'ag_grade', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'config',
    descricao: 'Grade semanal: em que dias e horários cada profissional atende (horário local da empresa).',
    campos: {
      profissional_id: 'id do profissional', dia_semana: '0 = domingo, 1 = segunda ... 6 = sábado',
      inicio: 'hora de início (HH:MM)', fim: 'hora de fim (HH:MM)', sala_id: 'id da sala (opcional)',
    },
    filtros: ['profissional_id', 'dia_semana', 'arquivado'], ordem: 'dia_semana, inicio',
  },
  agenda_bloqueios: {
    nome: 'agenda_bloqueios', tabela: 'ag_bloqueios', chave: 'id', idTipo: 'uuid', idObrigatorioNaCriacao: false, escrita: 'config',
    descricao: 'Períodos sem atendimento (férias, feriado, compromisso). Sem profissional_id vale para todos.',
    campos: { profissional_id: 'id do profissional (vazio = todos)', inicio: 'data e hora ISO', fim: 'data e hora ISO', motivo: 'motivo' },
    filtros: ['profissional_id', 'arquivado'], ordem: 'inicio desc',
  },
} satisfies Record<string, Recurso>);

export function recurso(nome: string): Recurso | undefined {
  return Object.prototype.hasOwnProperty.call(RECURSOS, nome) ? RECURSOS[nome] : recursoDeModulo(nome);
}

// O que só existe no CRM de clínica (crm_config "modelo" = "clinica"): agendamentos da Feegow, protocolo e o
// "paciente" da carga em lote. Em outro modelo (ex.: "empresa", SSA) nada disso aparece no catálogo (23/10).
const SO_CLINICA_RECURSOS = new Set(['servicos']);
const SO_CLINICA_CAMPOS: Record<string, string[]> = { contatos: ['protocolo', 'protocolo_obs', 'protocolo_por'] };

function paraOModelo(r: Recurso, clinica: boolean): Recurso {
  if (clinica) return r;
  const tirar = SO_CLINICA_CAMPOS[r.nome];
  const campos = tirar ? Object.fromEntries(Object.entries(r.campos).filter(([k]) => !tirar.includes(k))) : r.campos;
  const filtros = tirar ? r.filtros.filter((f) => !tirar.includes(f)) : r.filtros;
  const descricao = r.nome === 'contatos' ? 'Clientes. Telefone no formato 55 + DDD + número, só dígitos.' : semClinica(r.descricao);
  return { ...r, campos, filtros, descricao };
}

// "agendamento" é palavra da clínica; fora dela, o mesmo registro é um "serviço".
const semClinica = (t: string) => t.replace(/agendamentos?/g, (m) => (m.endsWith('s') ? 'serviços' : 'serviço'));

export type EmpresaDoCatalogo = { slug: string | null; nome: string | null; dominio: string | null };

// Descrição para quem usa a API (pessoa ou IA). ligados = módulos ligados na empresa do endereço chamado: os
// recursos dos outros módulos não aparecem. empresa vem no topo, para quem chama conferir antes de gravar.
export function catalogo(ligados: ReadonlySet<string> = new Set(), modelo = 'clinica', empresa: EmpresaDoCatalogo | null = null, agenda = true) {
  const clinica = modelo === 'clinica';
  const deModulos = modulosComParte().filter((m) => ligados.has(m.id));
  const recursos = [...Object.values(RECURSOS), ...deModulos.flatMap((m) => Object.values(parteDoModulo(m.id)!.recursos))]
    .filter((r) => clinica || !SO_CLINICA_RECURSOS.has(r.nome))
    .filter((r) => agenda || !r.nome.startsWith('agenda_'))
    .map((r) => paraOModelo(r, clinica));
  return {
    empresa,
    modelo,
    api: 'Painel Planee — API do CRM',
    versao: 'v1',
    autenticacao: 'Cabeçalho Authorization: Bearer <chave>. Escopos: leitura, crm, config. A chave só vale no endereço da empresa dela. Mande também X-Empresa: <slug> para a API recusar (409 empresa_divergente) se o endereço for de outra empresa.',
    regras: [
      'Nada é apagado de vez: "arquivar" marca arquivado = true.',
      'Mensagens de WhatsApp não são enviadas por esta API (passam pelo n8n).',
      'Toda escrita fica registrada em painel_auditoria.',
      'POST em atendimentos, notas, oportunidades e /funil aceita "chave" (até 200 caracteres): a mesma chave devolve o que já existe, com repetido = true, em vez de criar outro.',
    ],
    para_a_ia: [
      'GET /api/v1/ficha?telefone=55... — ficha completa do telefone (contatos, atendimentos, notas, oportunidades, etapas do funil). "contatos" traz todas as pessoas do número, com papel, dono_do_numero e cpf_final. "redes" traz as conversas de rede social ligadas a ele (ex.: direct do Instagram: @usuario, desde quando e as últimas 20 mensagens). Escopo leitura.',
      'POST /api/v1/redes/ligar {"rede","conta_id","pessoa_id","telefone","nome"?} — liga a conversa da rede social (ex.: direct do Instagram) ao contato do telefone (acha ou cria); a partir daí a ficha do telefone traz essa conversa. Escopo crm.',
      ...(clinica ? ['POST /api/v1/pessoas/lote {"origem"?,"itens":[{"telefone","papel":"proprio|dependente|familiar|mesmo_numero|equipe_fornecedor","paciente":{"sistema":"feegow","codigo"},"nome"?,"cpf"?,"remover"?}]} — liga as pessoas aos números (até 500 por chamada, idempotente). Dependente que estava no contato do dono do número ganha contato próprio e leva os agendamentos dele. CPF só em contato sem CPF; nunca volta na resposta. Escopo crm.'] : [
        'POST /api/v1/pessoas/lote {"origem"?,"itens":[{"telefone","papel":"proprio|dependente|familiar|mesmo_numero|equipe_fornecedor","nome"?,"cpf"?,"remover"?}]} — liga as pessoas aos números (até 500 por chamada, idempotente). CPF ou CNPJ só em contato sem documento; nunca volta na resposta. Escopo crm.']),
      'POST /api/v1/funil {"telefone","etapa_id","interesse"?,"valor"?,"nome"?,"chave"?} — move a oportunidade em aberto do telefone para a etapa (ou cria). Escopo crm.',
      ...(clinica ? ['POST /api/v1/servicos/registrar {"telefone","tipo","inicio","sistema","codigo_externo",...} — cria ou atualiza o agendamento pelo código do sistema. Escopo crm.'] : []),
      ...(agenda ? [
        'GET /api/v1/agenda — quem atende, tipos de atendimento (duração, valor) e o fuso. GET /api/v1/agenda/horarios?tipo=<id>&profissional=<id>?&de=AAAA-MM-DD&ate=AAAA-MM-DD — horários livres (até 62 dias). Escopo leitura.',
        'POST /api/v1/agenda/agendamentos {"tipo","inicio","profissional"?,"telefone","nome"?,"observacao"?,"chave"?} — marca na agenda própria (sem profissional, escolhe quem está livre); 409 com detalhe.codigo ocupado | fora_da_grade | bloqueado. GET /api/v1/agenda/agendamentos?telefone=&de=&ate= lista; PATCH /api/v1/agenda/agendamentos/{id} {"inicio"?,"profissional"?,"status"?} remarca ou muda o status; POST /api/v1/agenda/agendamentos/{id}/cancelar {"motivo"?}. Escopo crm.',
      ] : []),
      `POST /api/v1/pagamentos {"telefone",${clinica ? '"servico"?:{sistema,codigo_externo},' : ''}"valor","pago_em","arquivo":{nome,mime,base64},"wamid"?,"analise"?,"comprovante"?:{pagador,banco,id_pix,recebedor,recebedor_documento,emitido_em}} — anexa o comprovante. Mesmo wamid (ou mesmo id_pix para o mesmo contato e agendamento) devolve o que já existe com repetido=true. id_pix já usado por outro contato ou agendamento marca suspeito e abre o alerta. Escopo crm.`,
      'PATCH /api/v1/pagamentos/{id} {"analise":{"resultado":"ok|suspeito","motivos":[...]}} — resultado da análise; suspeito abre o alerta. Escopo crm.',
      'POST /api/v1/automaticas/recusa {"telefone" | "contato_id","parar":true|false,"motivo"?} — para ou libera as mensagens automáticas da pessoa (todos os cadastros do telefone). Marcar de novo mantém a data original. A ficha traz automaticas.permitidas. Escopo crm.',
      'POST /api/v1/automaticas/envios {"telefone","tipo","situacao":"enviado|falhou|cancelado","chave","quando"?,"texto"?,"wamid"?,"motivo"?,"servico"?:{sistema,codigo_externo}} — registra o envio automático na linha do tempo do contato; mesma chave atualiza (repetido=true). Escopo crm.',
      ...deModulos.flatMap((m) => parteDoModulo(m.id)!.paraIa ?? []),
    ].map((t) => (clinica ? t : semClinica(t))),
    modulos: deModulos.map((m) => ({ id: m.id, nome: m.nome, descricao: m.descricao })),
    recursos: recursos.map((r) => ({
      nome: r.nome,
      descricao: r.descricao,
      escopo_escrita: r.escrita,
      id: r.idObrigatorioNaCriacao ? 'texto escolhido na criação (ex.: "receita")' : 'uuid gerado',
      campos: r.campos,
      filtros: r.filtros,
      rotas: [
        `GET /api/v1/${r.nome}`,
        `POST /api/v1/${r.nome}`,
        `GET /api/v1/${r.nome}/{id}`,
        `PATCH /api/v1/${r.nome}/{id}`,
        `DELETE /api/v1/${r.nome}/{id} (arquiva)`,
      ],
    })),
    config: {
      descricao: 'Configuração livre do CRM (chave -> valor JSON). Ex.: termo_contato, etapas_atendimento, campos_cartao.',
      rotas: ['GET /api/v1/config', 'GET /api/v1/config/{chave}', 'PUT /api/v1/config/{chave} (corpo: {"valor": ...})'],
      escopo_escrita: 'config',
    },
  };
}
