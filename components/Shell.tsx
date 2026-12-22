import Link from 'next/link';
import type { Usuario } from '@/lib/sessao';
import { NOME_NIVEL } from '@/lib/permissoes';
import { telasDe } from '@/lib/telas';
import { bancoConfigurado } from '@/lib/db';
import { sair } from '@/app/entrar/acoes';
import { AlternarTema } from './AlternarTema';
import { Icone } from './Icone';
import { TrocarEmpresa } from './TrocarEmpresa';
import { SairDaEmpresa } from './SairDaEmpresa';
import { Faixa } from './planee/Faixa';
import { Antecipar } from './Antecipar';
import { ContadorComprovantes } from './comprovantes/ContadorComprovantes';
import { ContadorConferir } from './conferir/ContadorConferir';
import { MenuCelular } from './MenuCelular';
import s from './shell.module.css';

export function Shell({ atual, usuario, largo, children }: {
  atual: string; usuario: Usuario; largo?: boolean; children: React.ReactNode;
}) {
  const telas = telasDe(usuario);
  const escolhe = !usuario.empresaFixa && (usuario.master || usuario.empresas.length > 1);
  const dentro = usuario.master && !usuario.empresaFixa && usuario.empresa;
  const banco = bancoConfigurado();
  const sub = usuario.empresa ? usuario.empresa.nome : usuario.master ? 'Planee — visão geral' : 'Nenhuma empresa';
  return (
    <div className={s.app} data-largo={largo ? 'true' : undefined}>
      <MenuCelular titulo={telas.find((t) => t.id === atual)?.nome ?? 'Painel Planee'} sub={sub}>
        <div className={s.marca}>
          <span className={s.logo}>P</span>
          <div>
            <div className={s.marcaNome}>Painel Planee</div>
            <div className={s.marcaSub}>{sub}</div>
          </div>
        </div>
        {escolhe && <TrocarEmpresa atual={usuario.empresa?.id ?? null} empresas={usuario.empresas} master={usuario.master} />}
        <nav className={s.nav} aria-label="Telas">
          {telas.map((t) => (
            // prefetch completo só da Inbox e do CRM: essas páginas não trazem dados (vêm pelas leituras GET), então
            // buscá-las antes é leve e a troca de tela fica imediata (09/10). As outras seguem o padrão do Next.
            <Link key={t.id} href={`/${t.id}`} prefetch={t.id === 'inbox' || t.id === 'crm' ? true : null} className={s.itemNav} aria-current={t.id === atual ? 'page' : undefined}>
              <Icone nome={t.icone} />
              <span>{t.nome}</span>
              {t.id === 'comprovantes' && usuario.empresa && <ContadorComprovantes key={usuario.empresa.id} classe={s.contadorNav} />}
              {t.id === 'conferir' && usuario.empresa && <ContadorConferir key={usuario.empresa.id} classe={s.contadorNav} />}
            </Link>
          ))}
        </nav>
        <div className={s.rodape}>
          <div className={s.usuario}>
            <span className={s.avatar} aria-hidden="true">{usuario.nome.trim().slice(0, 1).toUpperCase()}</span>
            <span className={s.usuarioTexto}>
              <span className={s.usuarioNome}>{usuario.nome}</span>
              <span className={s.usuarioPapel}>{NOME_NIVEL[usuario.nivel]}</span>
            </span>
            <form action={sair}>
              <button type="submit" className={s.sair} aria-label="Sair do painel" title="Sair">
                <Icone nome="sair" />
              </button>
            </form>
          </div>
          <AlternarTema />
          <div className={s.status}>
            <span className={banco ? s.pontoOk : s.pontoOff} aria-hidden="true" />
            {banco ? 'Banco conectado' : 'Banco não configurado'}
          </div>
        </div>
      </MenuCelular>
      <main className={largo ? s.conteudoLargo : s.conteudo}>
        {dentro && <SairDaEmpresa nome={usuario.empresa!.nome} />}
        {usuario.empresa && <Faixa largo={largo} />}
        {usuario.empresa && <Antecipar empresaId={usuario.empresa.id} telas={telas.map((t) => t.id)} />}
        {children}
      </main>
    </div>
  );
}
