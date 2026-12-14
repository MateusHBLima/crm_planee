'use client';

import Link from 'next/link';
import { useActionState, useEffect, useState } from 'react';
import { salvarNovaSenha, type EstadoNovaSenha } from './acoes';
import e from './entrar.module.css';

// O link do e-mail (Supabase Auth) chega com #access_token=...&refresh_token=...&type=recovery. O "#" não vai para o
// servidor nem para o log; a tela lê, tira do endereço e manda junto com a senha nova.
type DadosLink = { acesso: string; renova: string; expira: string } | { erro: string } | null;

export function FormNovaSenha() {
  const [link, setLink] = useState<DadosLink>(null);
  const [estado, acao, enviando] = useActionState<EstadoNovaSenha, FormData>(salvarNovaSenha, { erro: null });
  useEffect(() => {
    const p = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (p.get('error') || p.get('error_code')) setLink({ erro: 'Este link venceu ou já foi usado.' });
    else if (p.get('access_token') && p.get('refresh_token')) {
      setLink({ acesso: p.get('access_token')!, renova: p.get('refresh_token')!, expira: p.get('expires_in') || '3600' });
      window.history.replaceState(null, '', window.location.pathname);
    } else setLink({ erro: 'Abra esta página pelo link que chegou no seu e-mail.' });
  }, []);
  useEffect(() => { if (estado.destino) window.location.assign(estado.destino); }, [estado.destino]);

  if (!link) return <p className={e.sub}>Carregando…</p>;
  if ('erro' in link) {
    return (
      <>
        <p className={e.erro} role="alert" data-link-invalido>{link.erro}</p>
        <Link href="/entrar/esqueci" className={e.botao}>Pedir um link novo</Link>
      </>
    );
  }
  return (
    <form action={acao} className={e.form} noValidate>
      <input type="hidden" name="acesso" value={link.acesso} />
      <input type="hidden" name="renova" value={link.renova} />
      <input type="hidden" name="expira" value={link.expira} />
      <label className={e.campo}>
        <span>Senha nova (mínimo 8 caracteres)</span>
        <input id="senha" name="senha" type="password" autoComplete="new-password" required minLength={8} autoFocus />
      </label>
      <label className={e.campo}>
        <span>Repita a senha</span>
        <input id="repete" name="repete" type="password" autoComplete="new-password" required minLength={8} />
      </label>
      {estado.erro && <p className={e.erro} role="alert">{estado.erro}</p>}
      <button type="submit" className={e.botao} disabled={enviando || Boolean(estado.destino)}>{enviando ? 'Gravando…' : 'Gravar senha e entrar'}</button>
    </form>
  );
}
