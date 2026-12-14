'use client';

import { useActionState } from 'react';
import { pedirNovaSenha, type EstadoEsqueci } from './acoes';
import e from './entrar.module.css';

export function FormEsqueci() {
  const [estado, acao, enviando] = useActionState<EstadoEsqueci, FormData>(pedirNovaSenha, { erro: null, email: '', enviado: false });
  if (estado.enviado) {
    return <p className={e.ok} role="status" data-esqueci-enviado>Se {estado.email} estiver cadastrado no painel, chega em alguns minutos um link para criar a senha nova. Olhe também a caixa de spam.</p>;
  }
  return (
    <form action={acao} className={e.form} noValidate>
      <label className={e.campo}>
        <span>E-mail</span>
        <input id="email" name="email" type="email" autoComplete="username" required defaultValue={estado.email} autoFocus />
      </label>
      {estado.erro && <p className={e.erro} role="alert">{estado.erro}</p>}
      <button type="submit" className={e.botao} disabled={enviando}>{enviando ? 'Enviando…' : 'Enviar o link'}</button>
    </form>
  );
}
