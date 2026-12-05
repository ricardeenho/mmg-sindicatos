import { useState, useEffect } from "react";

/* 05/12/2026 — INSTALAR COMO APLICATIVO
   O navegador (Chrome, Edge) avisa quando o sistema pode ser instalado.
   O aviso chega cedo, antes do login, então é guardado aqui no módulo e o
   botão só aparece enquanto a instalação está disponível. Depois de
   instalado, ou em navegador que não oferece, o botão não aparece. */

let convite = null;
const ouvintes = new Set();
const avisar = () => ouvintes.forEach((f) => f(convite));

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); convite = e; avisar(); });
  window.addEventListener("appinstalled", () => { convite = null; avisar(); });
}

export default function InstalarApp({ recolhida }) {
  const [pode, setPode] = useState(!!convite);

  useEffect(() => {
    const f = (c) => setPode(!!c);
    ouvintes.add(f);
    return () => { ouvintes.delete(f); };
  }, []);

  if (!pode) return null;

  async function instalar() {
    const c = convite;
    if (!c) return;
    c.prompt();
    try { await c.userChoice; } catch (_) { /* fechou a janela */ }
    convite = null; avisar();
  }

  return (
    <button type="button" onClick={instalar} title="Instalar como aplicativo" aria-label="Instalar como aplicativo"
      className={`w-full flex items-center rounded-lg py-2 mt-1 text-teal-300 hover:text-white hover:bg-slate-900 transition ${recolhida ? "lg:justify-center lg:px-0 lg:gap-0" : "gap-3 px-2.5"}`}>
      <span className="w-8 h-8 rounded-lg bg-slate-900 grid place-items-center">
        <svg viewBox="0 0 24 24" className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 4v10m0 0-4-4m4 4 4-4M5 18h14" />
        </svg>
      </span>
      <span className={`${recolhida ? "lg:hidden" : ""} text-[11.5px] font-medium`}>Instalar aplicativo</span>
    </button>
  );
}
