import type { Metadata } from 'next';
import Link from 'next/link';
import { FormEsqueci } from '../FormEsqueci';
import { nomeDoEndereco } from '@/lib/empresa';
import e from '../entrar.module.css';

export const metadata: Metadata = { title: 'Esqueci minha senha · Painel Planee' };
export const dynamic = 'force-dynamic';

export default async function Esqueci() {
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
        <h1 id="titulo" className={e.titulo}>Esqueci minha senha</h1>
        <p className={e.sub}>Digite o e-mail que você usa para entrar. Vamos mandar um link para você criar uma senha nova.</p>
        <FormEsqueci />
        <Link href="/entrar" className={e.link}>Voltar para entrar</Link>
      </section>
    </main>
  );
}
