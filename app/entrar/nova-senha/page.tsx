import type { Metadata } from 'next';
import Link from 'next/link';
import { FormNovaSenha } from '../FormNovaSenha';
import { nomeDoEndereco } from '@/lib/empresa';
import e from '../entrar.module.css';

export const metadata: Metadata = { title: 'Senha nova · Painel Planee' };
export const dynamic = 'force-dynamic';

export default async function NovaSenha() {
  const empresa = await nomeDoEndereco();
  return (
    <main className={e.pagina}>
      <section className={e.caixa} aria-labelledby="titulo">
        <div className={e.marca}>
          <span className={e.logo}>P</span>
          <div>
            <div className={e.marcaNome}>Painel Planee</div>
            {empresa && <div className={e.marcaSub}>{empresa}</div>}
          </div>
        </div>
        <h1 id="titulo" className={e.titulo}>Criar senha nova</h1>
        <FormNovaSenha />
        <Link href="/entrar" className={e.link}>Voltar para entrar</Link>
      </section>
    </main>
  );
}
