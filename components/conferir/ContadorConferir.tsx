'use client';

import { useEffect, useState } from 'react';
import { carregarConferencias } from '@/lib/painel/leitura-cliente';

// Contador do menu (23/12): quantas respostas das redes esperam conferência. Lê só o total a cada minuto; a tela
// Conferir redes avisa na hora quando o total muda. Zero: o contador some.
const EVENTO = 'painel:conferir-total';
const ATUALIZA_MS = 60_000;

export function avisarTotalConferir(total: number) {
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: total }));
}

export function ContadorConferir({ classe }: { classe?: string }) {
  const [total, setTotal] = useState(0);
  useEffect(() => {
    let vivo = true;
    const ler = async () => {
      const r = await carregarConferencias({ contar: true });
      if (vivo && r.ok) setTotal(r.dados.total);
    };
    const t0 = window.setTimeout(() => void ler(), 900);
    const t = window.setInterval(() => { if (!document.hidden) void ler(); }, ATUALIZA_MS);
    const ouvir = (e: Event) => setTotal(Number((e as CustomEvent).detail) || 0);
    window.addEventListener(EVENTO, ouvir);
    return () => { vivo = false; window.clearTimeout(t0); window.clearInterval(t); window.removeEventListener(EVENTO, ouvir); };
  }, []);
  if (!total) return null;
  return <span className={classe} data-contador-conferir={total} aria-label={`${total} para conferir`}>{total > 99 ? '99+' : total}</span>;
}
