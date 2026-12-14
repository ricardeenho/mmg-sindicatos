import { useState, useEffect, useMemo } from "react";
import { BlocoConvocacoes } from "./Convocacao.jsx";
import { textoQuadro } from "./Requisicao.jsx";

/* 16/09/2026 — ESCALA POR QUINZENA E NATUREZA.
   O rascunho nasce de uma quinzena (pelo corte dos Critérios) e tem
   natureza: rodízio, inicial ou aditivo. O rascunho mostra as
   requisições da quinzena — pedido por função e quantos ativos — e a
   escala inicial pode ser gerada de uma vez a partir dos ativos. O
   limite do bloco (dias por mês) vem dos Critérios e só vale para
   rodízio. */

const dataBR = (d) => {
  if (!d) return "";
  const [a, m, dia] = String(d).slice(0, 10).split("-");
  return a && m && dia ? `${dia}/${m}/${a}` : "";
};
const diaMes = (d) => dataBR(d).slice(0, 5);
const horaBR = (d) => (d ? new Date(d).toLocaleString("pt-BR") : "");
const iso = (d) => d.toISOString().slice(0, 10);
/* o dia de HOJE aqui, não em UTC (que vira o dia às 21h de Brasília) */
const hojeLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const periodoBR = (a, b) =>
  String(a).slice(0, 10) === String(b).slice(0, 10) ? dataBR(a) : `${dataBR(a)} a ${dataBR(b)}`;
const numEscala = (numero, ano) => `${String(numero).padStart(3, "0")}/${ano}`;

function proximaSegunda() {
  const d = new Date();
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  return d;
}
function somaDias(texto, n) {
  const d = new Date(texto + "T12:00:00");
  d.setDate(d.getDate() + n);
  return iso(d);
}
function diasEntre(a, b) {
  return Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000) + 1;
}
const rotuloQuinzena = (q) =>
  `${q.numero === 1 ? "1ª" : "2ª"} quinzena · ${diaMes(q.quinzena_inicio)} a ${dataBR(q.quinzena_fim)}`;

/* comparação sem acento e sem maiúscula: "ceu azul" acha "Céu Azul" */
const liso = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

const NATUREZAS = {
  rodizio: { rotulo: "Rodízio", cor: "bg-teal-50 text-teal-700",
             ajuda: "Quem sai da unidade-base, em blocos de segunda a sexta, na ordem da fila." },
  inicial: { rotulo: "Inicial", cor: "bg-slate-100 text-slate-700",
             ajuda: "Linha de base: quem está ativo em cada unidade com requisição, onde está, a quinzena inteira. Não é rodízio, e o documento diz isso." },
  /* 14/12/2026 — no banco continua "aditivo"; na tela e no papel é ESCALA ADICIONAL */
  aditivo: { rotulo: "Adicional", cor: "bg-sky-50 text-sky-700",
             ajuda: "Reforço ou mudança no meio de uma quinzena já publicada. Só vale para frente, tem motivo, e a escala original fica intacta." },
};

/* 16/09/2026 — IMPRESSÃO. Os dados do sindicato ficam aqui por
   enquanto; quando houver mais de um sindicato no sistema, saem da
   tabela `sindicatos`. */
const SINDICATO = {
  nome: "MMG · Movimentação de Mercadorias em Geral",
  cnpj: "75.527.028/0001-80",
  endereco: "Rua Elis Regina, 205 · Cascavel/PR",
};

/* Na impressão só o documento aparece: tudo o mais fica invisível. */
const ESTILO_IMPRESSAO = `
@media print {
  @page { size: A4; margin: 14mm 14mm 16mm; }
  body * { visibility: hidden !important; }
  #doc-escala, #doc-escala * { visibility: visible !important; }
  #doc-escala { display: block !important; position: absolute; left: 0; top: 0; width: 100%; }
  #doc-escala table { page-break-inside: auto; }
  #doc-escala tr { page-break-inside: avoid; }
  #doc-escala .quebra { page-break-before: always; }
}`;

const Selo = ({ status }) => {
  const cor =
    status === "publicada" ? "bg-emerald-50 text-emerald-700"
    : status === "rascunho" ? "bg-amber-50 text-amber-700"
    : "bg-slate-100 text-slate-500";
  return <span className={`text-[11px] px-2 py-1 rounded ${cor}`}>{status}</span>;
};
const SeloNatureza = ({ natureza }) => {
  const n = NATUREZAS[natureza] || NATUREZAS.rodizio;
  return <span className={`text-[11px] px-2 py-1 rounded ${n.cor}`}>{n.rotulo}</span>;
};

/* ================================================================== */
export default function Escalas({ token, podeEditar, ehAdmin, pedir, gravar }) {
  const [lista, setLista] = useState(null);
  /* quem vem da aba Requisições ("Atender com escala adicional") já cai no rascunho */
  const [aberta, setAberta] = useState(() => {
    try {
      const v = sessionStorage.getItem("mmg_abrir_escala");
      if (v) sessionStorage.removeItem("mmg_abrir_escala");
      return v || null;
    } catch (_e) { return null; }
  });
  const [erro, setErro] = useState("");

  async function carregarLista() {
    try { setLista(await pedir("/escalas", token)); }
    catch (e) { setErro(e.message); }
  }
  useEffect(() => { carregarLista(); }, [token]);

  if (aberta) {
    return (
      <Detalhe token={token} id={aberta} podeEditar={podeEditar} ehAdmin={ehAdmin}
        pedir={pedir} gravar={gravar}
        aoVoltar={() => { setAberta(null); carregarLista(); }} />
    );
  }

  return (
    <div className="space-y-4">
      <Nova token={token} podeEditar={podeEditar} pedir={pedir} gravar={gravar}
        aoCriar={(e) => { carregarLista(); setAberta(e.id); }} />

      {erro && <p className="text-[13px] text-rose-600">{erro}</p>}
      {!lista && <p className="text-sm text-slate-400">Carregando…</p>}

      {lista && lista.length === 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-center">
          <p className="text-[13px] text-slate-500">
            Nenhuma escala ainda. A primeira publicada vira a Escala 001 do ano.
          </p>
        </div>
      )}

      <div className="space-y-2">
        {(lista || []).map((e) => (
          <button key={e.id} onClick={() => setAberta(e.id)}
            className="w-full text-left bg-white rounded-xl border border-slate-200 p-4 hover:border-slate-400">
            <div className="flex items-start gap-3 flex-wrap">
              <div className="flex-1 min-w-[200px]">
                <p className="text-[14px] font-semibold">
                  {e.numero ? `Escala ${String(e.numero).padStart(3, "0")}/${e.ano}` : "Rascunho sem número"}
                  {e.titulo && <span className="font-normal text-slate-600"> · {e.titulo}</span>}
                </p>
                <p className="text-[12px] text-slate-600 mt-0.5">
                  {dataBR(e.periodo_inicio)} a {dataBR(e.periodo_fim)} ·{" "}
                  {e.pessoas} {e.pessoas === 1 ? "pessoa" : "pessoas"} · {e.dias_pessoa} dias-pessoa
                  {e.destinos > 0 && ` · ${e.destinos} destinos`}
                </p>
                {e.publicada_em && (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    publicada em {horaBR(e.publicada_em)} por {e.publicada_por}
                  </p>
                )}
                {e.retifica_numero && (
                  <p className="text-[11px] text-sky-700 mt-0.5">
                    retifica a Escala {String(e.retifica_numero).padStart(3, "0")}/{e.retifica_ano}
                  </p>
                )}
                {e.natureza === "aditivo" && (e.complementa_numero || e.motivo) && (
                  <p className="text-[11px] text-sky-700 mt-0.5">
                    {e.complementa_numero ? `complementa a Escala ${numEscala(e.complementa_numero, e.complementa_ano)}` : ""}
                    {e.complementa_numero && e.motivo ? " · " : ""}{e.motivo || ""}
                  </p>
                )}
                {e.retificacoes > 0 && (
                  <p className="text-[11px] text-amber-700 mt-0.5">
                    esta escala foi retificada {e.retificacoes === 1 ? "uma vez" : `${e.retificacoes} vezes`}
                  </p>
                )}
                {e.motivo_cancelamento && (
                  <p className="text-[11px] text-slate-500 mt-0.5 italic">"{e.motivo_cancelamento}"</p>
                )}
              </div>
              <div className="flex gap-1.5">
                <SeloNatureza natureza={e.natureza} />
                <Selo status={e.status} />
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ================================================================== */
function Nova({ token, podeEditar, pedir, gravar, aoCriar }) {
  const seg = proximaSegunda();
  const [aberto, setAberto] = useState(false);
  const [quinzenas, setQuinzenas] = useState([]);
  const [modo, setModo] = useState("quinzena");     // quinzena | bloco
  const [quinzena, setQuinzena] = useState(null);
  const [natureza, setNatureza] = useState("rodizio");
  const [inicio, setInicio] = useState(iso(seg));
  const [fim, setFim] = useState(somaDias(iso(seg), 4));
  const [titulo, setTitulo] = useState("");
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const [criando, setCriando] = useState(false);
  const adicional = natureza === "aditivo";

  function escolherNatureza(k) {
    setNatureza(k);
    /* a adicional é de datas livres e começa hoje ou depois */
    if (k === "aditivo") {
      const am = somaDias(hojeLocal(), 1);
      setModo("bloco"); setInicio(am); setFim(am);
    }
  }

  useEffect(() => {
    if (!aberto) return;
    pedir("/escalas/quinzenas", token).then((q) => {
      setQuinzenas(q);
      const prox = q.find((x) => x.posicao === "proxima") || q[0];
      setQuinzena(prox || null);
    }).catch(() => setQuinzenas([]));
  }, [aberto, token]);

  if (!podeEditar) return null;

  async function criar() {
    setCriando(true); setErro("");
    try {
      const corpo = modo === "quinzena" && quinzena
        ? { periodo_inicio: String(quinzena.quinzena_inicio).slice(0, 10),
            periodo_fim: String(quinzena.quinzena_fim).slice(0, 10) }
        : { periodo_inicio: inicio, periodo_fim: fim };
      const e = await gravar("/escalas", token, { ...corpo, titulo, natureza, motivo: adicional ? motivo.trim() : undefined }, "POST");
      setAberto(false); setTitulo(""); setMotivo(""); aoCriar(e);
    } catch (e) { setErro(e.message); } finally { setCriando(false); }
  }

  if (!aberto) {
    return (
      <button onClick={() => setAberto(true)}
        className="w-full bg-slate-900 text-white rounded-xl py-3 text-[14px] font-medium">
        Nova escala
      </button>
    );
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
      <div>
        <p className="text-[13px] font-medium mb-2">Qual a natureza?</p>
        <div className="grid sm:grid-cols-3 gap-2">
          {Object.entries(NATUREZAS).map(([k, v]) => (
            <button key={k} onClick={() => escolherNatureza(k)}
              className={`text-left rounded-lg border p-3 ${
                natureza === k ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200"}`}>
              <p className="text-[13px] font-medium">{v.rotulo}</p>
              <p className={`text-[11px] mt-0.5 leading-snug ${natureza === k ? "text-slate-300" : "text-slate-500"}`}>{v.ajuda}</p>
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-[13px] font-medium mb-2">Qual o período?</p>
        <div className="flex gap-2 mb-2">
          {[["quinzena", "Uma quinzena"], ["bloco", "Datas livres"]].map(([v, r]) => (
            <button key={v} onClick={() => setModo(v)}
              className={`px-3 py-2 rounded-lg text-[13px] border ${
                modo === v ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-slate-200"}`}>{r}</button>
          ))}
        </div>

        {modo === "quinzena" && (
          <div className="grid sm:grid-cols-3 gap-2">
            {quinzenas.map((q) => {
              const marcada = quinzena?.quinzena_inicio === q.quinzena_inicio;
              return (
                <button key={q.quinzena_inicio} onClick={() => setQuinzena(q)}
                  className={`text-left rounded-lg border p-3 ${
                    marcada ? "border-teal-500 bg-teal-50" : "border-slate-200"}`}>
                  <p className="text-[10.5px] uppercase tracking-wide text-slate-400">{q.posicao}</p>
                  <p className="text-[13px] font-medium">{rotuloQuinzena(q)}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {q.pedidos} {q.pedidos === 1 ? "pedido" : "pedidos"} · {q.unidades} unidades · {q.pessoas} pessoas
                  </p>
                  <p className="text-[10.5px] text-slate-400 mt-0.5">
                    corte {dataBR(q.corte)} · publicar até {dataBR(somaDias(String(q.quinzena_inicio).slice(0, 10), -2))}
                  </p>
                  {q.escalas?.length > 0 && (
                    <p className="text-[10.5px] text-sky-700 mt-0.5">
                      já tem {q.escalas.length} {q.escalas.length === 1 ? "escala" : "escalas"} nesta quinzena
                    </p>
                  )}
                </button>
              );
            })}
            {quinzenas.length === 0 && <p className="text-[12px] text-slate-400">Carregando as quinzenas…</p>}
          </div>
        )}

        {modo === "bloco" && (
          <div className="grid sm:grid-cols-2 gap-2">
            <div>
              <p className="text-[11px] text-slate-500 mb-1">Começa</p>
              <input type="date" value={inicio} min={adicional ? hojeLocal() : undefined}
                onChange={(e) => { setInicio(e.target.value); setFim(adicional ? e.target.value : somaDias(e.target.value, 4)); }}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[13px]" />
            </div>
            <div>
              <p className="text-[11px] text-slate-500 mb-1">Termina</p>
              <input type="date" value={fim} min={inicio} onChange={(e) => setFim(e.target.value)}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[13px]" />
            </div>
          </div>
        )}
      </div>

      {adicional && (
        <div className="bg-sky-50 border border-sky-200 rounded-xl p-3">
          <p className="text-[13px] font-medium text-sky-900">Motivo da escala adicional</p>
          <p className="text-[11px] text-sky-800 mt-0.5 mb-2 leading-relaxed">
            Fica no documento. Se ela nasce de um pedido da unidade, prefira abrir pela aba Requisições,
            no botão "Atender com escala adicional": unidade, datas e motivo já vêm prontos.
          </p>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300}
            placeholder="Ex.: reforço pedido pela unidade 376; substituição por falta; rodízio no meio da quinzena"
            className="w-full border border-sky-200 rounded-lg px-3 py-2 text-[13px] bg-white" />
        </div>
      )}

      <div>
        <p className="text-[11px] text-slate-500 mb-1">Título (opcional)</p>
        <input value={titulo} onChange={(e) => setTitulo(e.target.value)}
          placeholder="Ex.: outubro, primeira quinzena"
          className="w-full sm:w-80 border border-slate-200 rounded-lg px-3 py-2 text-[13px]" />
      </div>

      <p className="text-[11px] text-slate-500">
        O rascunho não recebe número — ele só vira documento na publicação.
      </p>
      {erro && <p className="text-[12px] text-rose-600">{erro}</p>}
      <div className="flex gap-2">
        <button onClick={criar}
          disabled={criando || (modo === "quinzena" && !quinzena) || (adicional && motivo.trim().length < 5)}
          className="bg-teal-600 text-white rounded-lg px-4 py-2 text-[13px] font-medium disabled:opacity-50">
          {criando ? "Abrindo…" : "Abrir rascunho"}
        </button>
        <button onClick={() => setAberto(false)}
          className="border border-slate-200 rounded-lg px-4 py-2 text-[13px] text-slate-600">
          Cancelar
        </button>
      </div>
    </div>
  );
}

/* ================================================================== */
function Detalhe({ token, id, podeEditar, ehAdmin, pedir, gravar, aoVoltar }) {
  const [e, setE] = useState(null);
  const [erro, setErro] = useState("");
  const [candidatos, setCandidatos] = useState(null);
  const [busca, setBusca] = useState("");
  const [escolhido, setEscolhido] = useState(null);
  const [confirmar, setConfirmar] = useState(false);
  const [motivoCancelar, setMotivoCancelar] = useState("");
  const [cancelando, setCancelando] = useState(false);
  const [gerando, setGerando] = useState(false);
  /* 24/11/2026 — montagem destravada: filtros da fila, busca fora da fila
     e filtros das requisições */
  const [fCidade, setFCidade] = useState("");
  const [fLocal, setFLocal] = useState("");
  const [fora, setFora] = useState([]);
  const [buscandoFora, setBuscandoFora] = useState(false);
  const [rBusca, setRBusca] = useState("");
  const [rEmpresa, setREmpresa] = useState("");
  const [rSituacao, setRSituacao] = useState("");
  const [rAberto, setRAberto] = useState(true);
  const [motivoNovo, setMotivoNovo] = useState("");
  const [salvandoMotivo, setSalvandoMotivo] = useState(false);

  async function salvarMotivo() {
    setSalvandoMotivo(true); setErro("");
    try {
      await gravar(`/escalas/${id}/motivo`, token, { motivo: motivoNovo.trim() }, "PATCH");
      setMotivoNovo(""); await carregar();
    } catch (err) { setErro(err.message); } finally { setSalvandoMotivo(false); }
  }

  async function carregar() {
    try { setE(await pedir(`/escalas/${id}`, token)); }
    catch (err) { setErro(err.message); }
  }
  useEffect(() => { carregar(); }, [id, token]);

  useEffect(() => {
    if (e?.status === "rascunho" && e?.natureza !== "inicial" && !candidatos) {
      pedir("/escalas/candidatos", token).then(setCandidatos).catch(() => setCandidatos([]));
    }
  }, [e, candidatos, token]);

  const jaNaEscala = useMemo(
    () => new Set((e?.itens || []).map((i) => i.trabalhador_codigo)), [e]);

  const naFila = useMemo(
    () => (candidatos || []).filter((c) => !jaNaEscala.has(c.codigo)), [candidatos, jaNaEscala]);
  const cidadesFila = useMemo(
    () => [...new Set(naFila.map((c) => c.cidade).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")), [naFila]);
  const locaisFila = useMemo(
    () => [...new Set(naFila.filter((c) => !fCidade || c.cidade === fCidade).map((c) => c.local_base).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "pt-BR")), [naFila, fCidade]);

  const casados = useMemo(() => {
    const t = liso(busca);
    return naFila
      .filter((c) => !fCidade || c.cidade === fCidade)
      .filter((c) => !fLocal || c.local_base === fLocal)
      .filter((c) => !t || liso(c.nome).includes(t) || String(c.codigo).includes(t));
  }, [naFila, busca, fCidade, fLocal]);
  const filtrados = useMemo(() => casados.slice(0, 60), [casados]);

  /* quem não está na fila: a busca vai à API (qualquer colaborador) */
  useEffect(() => {
    const t = busca.trim();
    if (t.length < 2 || !e || e.status !== "rascunho" || e.natureza === "inicial") { setFora([]); return; }
    let vivo = true;
    setBuscandoFora(true);
    const h = setTimeout(() => {
      pedir(`/escalas/pessoas?busca=${encodeURIComponent(t)}`, token)
        .then((r) => { if (vivo) setFora(r); })
        .catch(() => { if (vivo) setFora([]); })
        .finally(() => { if (vivo) setBuscandoFora(false); });
    }, 300);
    return () => { vivo = false; clearTimeout(h); };
  }, [busca, e?.status, e?.natureza, token]);

  const foraDaFila = useMemo(() => {
    const naLista = new Set((candidatos || []).map((c) => String(c.codigo)));
    return fora.filter((c) => !naLista.has(String(c.codigo)) && !jaNaEscala.has(String(c.codigo)));
  }, [fora, candidatos, jaNaEscala]);

  /* requisições: filtro por texto, empresa e situação */
  const empresasReq = useMemo(
    () => [...new Set((e?.requisicoes || []).map((r) => r.empresa_nome).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")),
    [e]);
  const reqFiltradas = useMemo(() => {
    const t = liso(rBusca);
    return (e?.requisicoes || []).filter((r) => {
      const dif = (r.ativos || 0) - (r.quantidade || 0);
      if (rEmpresa && r.empresa_nome !== rEmpresa) return false;
      if (rSituacao === "faltam" && !(dif < 0)) return false;
      if (rSituacao === "sobram" && !(dif > 0)) return false;
      if (rSituacao === "bate" && dif !== 0) return false;
      if (!t) return true;
      return liso(`${r.unidade_codigo} ${r.unidade_nome} ${r.local_nome || ""} ${r.local_cidade || ""} ${r.empresa_nome || ""}`).includes(t);
    });
  }, [e, rBusca, rEmpresa, rSituacao]);

  async function remover(itemId) {
    setErro("");
    try { await gravar(`/escalas/${id}/itens/${itemId}`, token, {}, "DELETE"); await carregar(); }
    catch (err) { setErro(err.message); }
  }

  async function gerarInicial() {
    setGerando(true); setErro("");
    try { await gravar(`/escalas/${id}/gerar-inicial`, token, {}, "POST"); await carregar(); }
    catch (err) { setErro(err.message); } finally { setGerando(false); }
  }

  async function publicar() {
    setErro("");
    try { await gravar(`/escalas/${id}/publicar`, token, {}, "POST"); setConfirmar(false); await carregar(); }
    catch (err) { setErro(err.message); setConfirmar(false); }
  }

  async function cancelar() {
    setCancelando(true); setErro("");
    try {
      await gravar(`/escalas/${id}/cancelar`, token, { motivo: motivoCancelar }, "POST");
      setMotivoCancelar(""); await carregar();
    } catch (err) { setErro(err.message); } finally { setCancelando(false); }
  }

  async function descartar() {
    setErro("");
    try { await gravar(`/escalas/${id}`, token, {}, "DELETE"); aoVoltar(); }
    catch (err) { setErro(err.message); }
  }

  if (!e) return <p className="text-sm text-slate-400">Carregando…</p>;

  const rascunho = e.status === "rascunho";
  const inicial = e.natureza === "inicial";
  const adicional = e.natureza === "aditivo";
  const pedido = e.pedido || null;
  const semMotivo = adicional && String(e.motivo || "").trim().length < 5;
  const diaDeHoje = e.hoje || hojeLocal();
  const linhasVelhas = adicional && rascunho
    ? (e.itens || []).filter((i) => String(i.data_inicio).slice(0, 10) < diaDeHoje) : [];
  const titulo = e.numero
    ? `Escala ${adicional ? "adicional " : ""}${String(e.numero).padStart(3, "0")}/${e.ano}`
    : adicional ? "Rascunho de escala adicional" : "Rascunho";

  /* ---------- escala adicional: de onde ela vem ---------- */
  const blocoAdicional = adicional && (
    <div className="bg-white rounded-xl border border-sky-200 overflow-hidden">
      <div className="bg-sky-50 px-4 py-3 border-b border-sky-100">
        <p className="text-[13px] font-medium text-sky-900">
          Escala adicional
          {e.complementa_numero ? ` · complementa a Escala ${numEscala(e.complementa_numero, e.complementa_ano)}` : ""}
        </p>
        <p className="text-[11px] text-sky-800 mt-0.5 leading-relaxed">
          Só vale para frente: nenhuma linha começa antes do dia da publicação. A escala da quinzena
          continua intacta; nos dias que esta cobre, vale o que está aqui.
        </p>
      </div>
      <div className="px-4 py-3 space-y-2">
        {!semMotivo ? (
          <p className="text-[12.5px] text-slate-700"><span className="text-slate-500">Motivo</span> · {e.motivo}</p>
        ) : rascunho && podeEditar ? (
          <div>
            <p className="text-[12.5px] text-amber-800 font-medium">Falta o motivo — sem ele a escala adicional não publica.</p>
            <div className="flex gap-2 mt-1.5 flex-wrap">
              <input value={motivoNovo} onChange={(ev) => setMotivoNovo(ev.target.value)} maxLength={300}
                placeholder="Ex.: reforço pedido pela unidade; substituição por falta"
                className="flex-1 min-w-[220px] border border-slate-300 rounded-lg px-3 py-2 text-[13px]" />
              <button onClick={salvarMotivo} disabled={salvandoMotivo || motivoNovo.trim().length < 5}
                className="bg-slate-900 text-white rounded-lg px-4 py-2 text-[13px] font-medium disabled:opacity-40">
                {salvandoMotivo ? "Gravando…" : "Gravar motivo"}
              </button>
            </div>
          </div>
        ) : (
          <p className="text-[12.5px] text-slate-500">Sem motivo registrado (publicada antes de 14/12/2026).</p>
        )}

        {pedido && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2.5">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <p className="text-[10.5px] uppercase tracking-wide text-slate-500 font-semibold">Pedido que originou</p>
                <p className="text-[13px] font-semibold mt-0.5">
                  {pedido.quantidade} {pedido.quantidade === 1 ? "pessoa" : "pessoas"}{pedido.adicional ? " a mais" : ""} · {pedido.unidade_codigo} {pedido.local_nome || pedido.unidade_nome}
                </p>
                <p className="text-[11.5px] text-slate-600">
                  {pedido.unidade_nome}{pedido.local_cidade ? ` · ${pedido.local_cidade}` : ""}
                </p>
                <p className="text-[11.5px] text-slate-500 mt-0.5">
                  REQ {pedido.protocolo} · pedido em {horaBR(pedido.criado_em)} por {pedido.solicitante_nome}
                  {" · para "}{pedido.previsao_fim ? periodoBR(pedido.previsao_inicio, pedido.previsao_fim) : `${dataBR(pedido.previsao_inicio)} em diante`}
                </p>
                {(pedido.funcoes || []).length > 0 && (
                  <p className="text-[11.5px] text-slate-700 mt-0.5">
                    {pedido.funcoes.map((f) => `${f.quantidade} × ${f.nome}`).join(" · ")}
                  </p>
                )}
                {pedido.quadro && (
                  <p className="text-[12px] text-slate-800 mt-1.5">
                    <span className="text-slate-500">Quadro da unidade a partir de {diaMes(pedido.previsao_inicio)}:</span>{" "}
                    <b>{textoQuadro(pedido.quadro)}</b>
                  </p>
                )}
                {pedido.adicional && pedido.encerramento && (
                  <p className="text-[11.5px] text-slate-500 mt-0.5">
                    Período apurado {diaMes(pedido.quinzena_inicio)} a {dataBR(pedido.quinzena_fim)} · encerramento da requisição{" "}
                    <b className="text-slate-700">{dataBR(pedido.encerramento)}</b>
                  </p>
                )}
              </div>
              <div className="text-right">
                <p className={`text-[20px] font-semibold tabular-nums leading-none ${
                  (e.itens?.length || 0) >= pedido.quantidade ? "text-emerald-700" : "text-slate-900"}`}>
                  {e.itens?.length || 0}<span className="text-slate-400 text-[14px]"> / {pedido.quantidade}</span>
                </p>
                <p className="text-[10.5px] text-slate-500 mt-1">escalados / pedidos</p>
              </div>
            </div>
            <p className={`text-[11.5px] mt-2 ${pedido.assinada ? "text-emerald-700" : "text-amber-800"}`}>
              {pedido.assinada
                ? "Pedido assinado pelo gerente da unidade."
                : rascunho
                ? "Pedido ainda sem a assinatura do gerente da unidade. A escala publica assim mesmo, mas peça a assinatura na aba Requisições: é ela que prova que o reforço foi pedido pela tomadora."
                : "Pedido ainda sem a assinatura do gerente da unidade. Peça na aba Requisições: é ela que prova que o reforço foi pedido pela tomadora."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
  const totalPedido = (e.requisicoes || []).reduce((a, r) => a + (r.quantidade || 0), 0);
  const totalAtivos = (e.requisicoes || []).reduce((a, r) => a + (r.ativos || 0), 0);
  const publicarAte = somaDias(String(e.periodo_inicio).slice(0, 10), -(e.antecedencia_divulgacao ?? 2));

  /* ---------- requisições da quinzena (só no rascunho) ----------
     Na escala inicial ficam em cima (é delas que a escala nasce); no rodízio
     e no aditivo ficam depois da montagem, para a busca vir primeiro. */
  const blocoRequisicoes = rascunho && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <button onClick={() => setRAberto(!rAberto)} className="text-[13px] font-medium text-left">
                {rAberto ? "▾" : "▸"} {adicional ? "Pedidos abertos neste período" : "Requisições desta quinzena"} · {(e.requisicoes || []).length}
              </button>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Pedido pelas unidades: {totalPedido} pessoas · ativos hoje nessas unidades: {totalAtivos}
                {adicional ? "" : ` · publicar até ${dataBR(publicarAte)}`}
              </p>
            </div>
            {inicial && podeEditar && (
              <button onClick={gerarInicial} disabled={gerando || !(e.requisicoes || []).length}
                className="bg-teal-600 text-white rounded-lg px-4 py-2 text-[13px] font-medium disabled:opacity-40">
                {gerando ? "Gerando…" : "Gerar com os ativos das unidades"}
              </button>
            )}
          </div>
          {rAberto && (e.requisicoes || []).length > 0 && (
            <div className="px-4 py-2.5 border-b border-slate-100 flex gap-2 flex-wrap items-center bg-slate-50/60">
              <input value={rBusca} onChange={(ev) => setRBusca(ev.target.value)}
                placeholder="Filtrar por unidade, código ou cidade…"
                className="flex-1 min-w-[200px] border border-slate-200 rounded-lg px-3 py-1.5 text-[12.5px] bg-white" />
              {empresasReq.length > 0 && (
                <select value={rEmpresa} onChange={(ev) => setREmpresa(ev.target.value)}
                  className="border border-slate-200 rounded-lg px-2 py-1.5 text-[12.5px] bg-white max-w-[220px]">
                  <option value="">Todas as empresas</option>
                  {empresasReq.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              )}
              <select value={rSituacao} onChange={(ev) => setRSituacao(ev.target.value)}
                className="border border-slate-200 rounded-lg px-2 py-1.5 text-[12.5px] bg-white">
                <option value="">Toda situação</option>
                <option value="faltam">Faltam pessoas</option>
                <option value="sobram">Têm a mais</option>
                <option value="bate">Bate</option>
              </select>
              {(rBusca || rEmpresa || rSituacao) && (
                <button onClick={() => { setRBusca(""); setREmpresa(""); setRSituacao(""); }}
                  className="text-[12px] text-teal-700 font-medium">Limpar</button>
              )}
              <span className="text-[11px] text-slate-500 ml-auto">mostrando {reqFiltradas.length} de {e.requisicoes.length}</span>
            </div>
          )}
          {!rAberto ? null : (e.requisicoes || []).length === 0 ? (
            <p className="px-4 py-5 text-[13px] text-slate-500 text-center">
              Nenhuma requisição viva cobre este período. A escala precisa de um pedido por trás.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="text-left px-3 py-2">Unidade</th>
                    <th className="text-left px-3 py-2">Pedido</th>
                    <th className="text-right px-3 py-2">Pessoas</th>
                    <th className="text-right px-3 py-2">Ativos</th>
                    <th className="text-left px-3 py-2">Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {reqFiltradas.map((r) => {
                    const dif = (r.ativos || 0) - (r.quantidade || 0);
                    return (
                      <tr key={r.id} className="border-t border-slate-50 align-top">
                        <td className="px-3 py-2">
                          <b>{r.unidade_codigo}</b> {r.unidade_nome}
                          <span className="block text-slate-500">{r.local_cidade || "—"}{r.empresa_nome ? ` · ${r.empresa_nome}` : ""}</span>
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {(r.funcoes || []).length
                            ? r.funcoes.map((f) => `${f.quantidade} × ${f.nome}`).join(" · ")
                            : "sem função informada"}
                          {r.tipo === "avulsa" && (
                            <span className="block text-slate-400">avulsa · {dataBR(r.previsao_inicio)} a {dataBR(r.previsao_fim)}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.quantidade}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.ativos}</td>
                        <td className="px-3 py-2">
                          <span className={`text-[11px] ${dif < 0 ? "text-amber-700" : dif > 0 ? "text-sky-700" : "text-emerald-700"}`}>
                            {dif < 0 ? `faltam ${-dif}` : dif > 0 ? `${dif} a mais` : "bate"}
                          </span>
                          {r.fora_do_prazo && <span className="block text-[10.5px] text-amber-700">fora do prazo</span>}
                        </td>
                      </tr>
                    );
                  })}
                  {reqFiltradas.length === 0 && (
                    <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-500">Nenhuma requisição com esse filtro.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      );

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <button onClick={aoVoltar} className="text-[13px] text-slate-600 underline">← Escalas</button>
        <span className="text-sm font-medium">{titulo}</span>
        <SeloNatureza natureza={e.natureza} />
        <Selo status={e.status} />
        <span className="text-[12px] text-slate-500">
          {periodoBR(e.periodo_inicio, e.periodo_fim)}
        </span>
        {e.itens?.length > 0 && (
          <button onClick={() => window.print()}
            className="ml-auto bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-[12.5px] text-slate-700 hover:border-slate-500">
            Imprimir
          </button>
        )}
      </div>

      <DocumentoImpresso e={e} titulo={titulo} />

      {erro && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
          <p className="text-[13px] text-rose-700">{erro}</p>
        </div>
      )}

      {/* ---------- cabeçalho do documento publicado ---------- */}
      {!rascunho && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-[13px] font-medium">
            {titulo}{e.titulo ? ` · ${e.titulo}` : ""}{adicional ? "" : ` · ${NATUREZAS[e.natureza]?.rotulo || "Rodízio"}`}
          </p>
          <p className="text-[12px] text-slate-600 mt-1">
            {e.pessoas} {e.pessoas === 1 ? "pessoa" : "pessoas"} · {e.dias_pessoa} dias-pessoa ·{" "}
            {e.destinos} {e.destinos === 1 ? "destino" : "destinos"}
          </p>
          {inicial && (
            <p className="text-[12px] text-slate-700 mt-1">
              Escala inicial — linha de base, sem rodízio. Registra onde cada trabalhador ativo estava
              nesta quinzena; o rodízio começa nas escalas seguintes.
            </p>
          )}
          {e.publicada_em && (
            <p className="text-[12px] text-slate-600 mt-1">
              Publicada em <b>{horaBR(e.publicada_em)}</b> por <b>{e.publicada_por}</b>
            </p>
          )}
          {e.hash_publicacao && (
            <p className="text-[10.5px] text-slate-400 mt-1 break-all">impressão digital {e.hash_publicacao}</p>
          )}
          {e.status === "cancelada" && (
            <p className="text-[12px] text-rose-700 mt-2">
              Cancelada em {horaBR(e.cancelada_em)} por {e.cancelada_por} — "{e.motivo_cancelamento}"
            </p>
          )}
          <p className="text-[11px] text-slate-500 mt-3 leading-relaxed">
            Escala publicada não se altera. Se algo precisar mudar, publique uma escala adicional ou uma
            retificação: uma escala nova apontando para esta. As duas ficam no arquivo.
          </p>
        </div>
      )}

      {inicial && blocoRequisicoes}
      {blocoAdicional}

      {/* ---------- montagem (rodízio e adicional) ---------- */}
      {rascunho && podeEditar && !inicial && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-[13px] font-medium">
            {adicional
              ? pedido ? `Quem vai para ${pedido.unidade_codigo} ${pedido.local_nome || ""}` : "Quem entra nesta escala adicional"
              : "Fila de quem precisa rodar"}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 mb-3">
            {adicional
              ? "Comece pela fila: quem está há mais tempo sem sair da unidade-base tem a preferência, e é isso que mostra o rodízio também no reforço. A busca acha qualquer colaborador; quem já está na escala da quinzena pode entrar, e a linha registra de onde ele sai."
              : "A fila vem na ordem de quem está há mais tempo sem sair da unidade-base. Este é o primeiro critério, e é ele que sustenta a escala perante o fiscal. A busca também acha quem está fora da fila."}
          </p>
          <div className="flex gap-2 flex-wrap items-center mb-3">
            <input value={busca} onChange={(ev) => setBusca(ev.target.value)} autoFocus
              placeholder="Buscar colaborador por nome ou código…"
              className="flex-1 min-w-[220px] border border-slate-300 rounded-lg px-3 py-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500" />
            <select value={fCidade} onChange={(ev) => { setFCidade(ev.target.value); setFLocal(""); }}
              className="border border-slate-200 rounded-lg px-2 py-2 text-[12.5px] bg-white max-w-[200px]">
              <option value="">Todas as cidades</option>
              {cidadesFila.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={fLocal} onChange={(ev) => setFLocal(ev.target.value)}
              className="border border-slate-200 rounded-lg px-2 py-2 text-[12.5px] bg-white max-w-[240px]">
              <option value="">Todas as unidades-base</option>
              {locaisFila.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            {(busca || fCidade || fLocal) && (
              <button onClick={() => { setBusca(""); setFCidade(""); setFLocal(""); }}
                className="text-[12px] text-teal-700 font-medium">Limpar</button>
            )}
          </div>

          {!candidatos && <p className="text-[13px] text-slate-400">Carregando a fila…</p>}
          {candidatos && (
            <p className="text-[11px] text-slate-500 mb-2">
              {casados.length} na fila{casados.length > filtrados.length ? ` · mostrando os ${filtrados.length} primeiros; refine a busca para ver os demais` : ""}
            </p>
          )}

          <div className="space-y-1.5 max-h-[460px] overflow-y-auto">
            {filtrados.map((c) => (
              <div key={c.codigo}>
                <button onClick={() => setEscolhido(escolhido?.codigo === c.codigo ? null : c)}
                  className={`w-full text-left rounded-lg border p-2.5 ${
                    escolhido?.codigo === c.codigo ? "border-teal-500 bg-teal-50" : "border-slate-200 hover:border-slate-400"}`}>
                  <div className="flex items-start gap-2 flex-wrap">
                    <div className="flex-1 min-w-[180px]">
                      <p className="text-[13px]">
                        <b>{c.codigo}</b> {c.nome || <span className="text-amber-700">sem cadastro no MMG+</span>}
                      </p>
                      <p className="text-[11px] text-slate-500">{c.local_base} {c.cidade && `· ${c.cidade}`}</p>
                    </div>
                    <div className="text-right text-[11px] text-slate-500">
                      <p>saiu {c.dias_fora} dias em 12 meses</p>
                      <p className="text-amber-700">faltam {c.falta}</p>
                    </div>
                  </div>
                  {c.ja_escalado_em && (
                    <p className="text-[10.5px] text-rose-600 mt-1">
                      já está numa escala publicada a partir de {dataBR(c.ja_escalado_em)}
                    </p>
                  )}
                </button>

                {escolhido?.codigo === c.codigo && (
                  <Destinos token={token} escala={e} candidato={c} pedido={pedido} hoje={diaDeHoje}
                    pedir={pedir} gravar={gravar}
                    aoIncluir={async () => { setEscolhido(null); await carregar(); }} />
                )}
              </div>
            ))}

            {candidatos && filtrados.length === 0 && foraDaFila.length === 0 && !buscandoFora && (
              <p className="text-[12.5px] text-slate-500 py-3 text-center">
                {busca.trim().length >= 2 ? "Ninguém com esse nome ou código." : "Ninguém na fila com esse filtro."}
              </p>
            )}

            {busca.trim().length >= 2 && (foraDaFila.length > 0 || buscandoFora) && (
              <div className="pt-2">
                <p className="text-[10.5px] uppercase tracking-wide text-slate-500 font-semibold mb-1.5">
                  Fora da fila {buscandoFora ? "· procurando…" : `· ${foraDaFila.length}`}
                </p>
                <div className="space-y-1.5">
                  {foraDaFila.map((c) => (
                    <div key={c.codigo}>
                      <button onClick={() => setEscolhido(escolhido?.codigo === c.codigo ? null : c)}
                        className={`w-full text-left rounded-lg border p-2.5 ${
                          escolhido?.codigo === c.codigo ? "border-teal-500 bg-teal-50" : "border-dashed border-slate-300 hover:border-slate-500"}`}>
                        <div className="flex items-start gap-2 flex-wrap">
                          <div className="flex-1 min-w-[180px]">
                            <p className="text-[13px]">
                              <b>{c.codigo}</b> {c.nome || <span className="text-amber-700">sem cadastro no MMG+</span>}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {c.local_base || "sem unidade-base conhecida"} {c.cidade && `· ${c.cidade}`}
                            </p>
                          </div>
                          <div className="text-right text-[11px]">
                            <span className="inline-block rounded-md px-2 py-0.5 bg-slate-100 text-slate-600 font-medium">
                              {!c.ativo ? "sem movimento recente" : c.falta > 0 ? `faltam ${c.falta}` : c.perfil === "isento" ? "isento" : "em dia"}
                            </span>
                          </div>
                        </div>
                      </button>

                      {escolhido?.codigo === c.codigo && (
                        <Destinos token={token} escala={e} candidato={c} pedido={pedido} hoje={diaDeHoje}
                          pedir={pedir} gravar={gravar}
                          aoIncluir={async () => { setEscolhido(null); setBusca(""); await carregar(); }} />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------- as linhas ---------- */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <p className="text-[13px] font-medium">
            {inicial ? "Quem está escalado" : adicional ? "Quem está nesta escala adicional" : "Quem vai rodar"} · {e.itens?.length || 0}
          </p>
          {rascunho && <p className="text-[11px] text-slate-500">{e.dias_pessoa} dias-pessoa</p>}
        </div>

        {(!e.itens || e.itens.length === 0) ? (
          <p className="px-4 py-6 text-[13px] text-slate-500 text-center">
            {inicial ? "Nenhuma pessoa ainda. Gere a partir dos ativos das unidades com requisição."
                     : "Nenhuma pessoa ainda. Escolha na busca acima."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2">Código</th>
                  <th className="text-left px-3 py-2">Nome</th>
                  <th className="text-left px-3 py-2">{inicial ? "Unidade" : "Sai de"}</th>
                  {!inicial && <th className="text-left px-3 py-2">Vai para</th>}
                  <th className="text-left px-3 py-2">Movimento</th>
                  <th className="text-left px-3 py-2">Período</th>
                  <th className="text-right px-3 py-2">Dias</th>
                  {rascunho && podeEditar && <th className="px-3 py-2"></th>}
                </tr>
              </thead>
              <tbody>
                {e.itens.map((i) => (
                  <tr key={i.id} className="border-t border-slate-50">
                    <td className="px-3 py-2 font-medium">{i.trabalhador_codigo}</td>
                    <td className="px-3 py-2">{i.trabalhador_nome || "—"}</td>
                    {inicial ? (
                      <td className="px-3 py-2 text-slate-600">
                        <b>{i.destino_codigo}</b> {i.destino_local || i.destino_nome}
                        <span className="block text-slate-500">{i.destino_nome}</span>
                      </td>
                    ) : (
                      <>
                        <td className="px-3 py-2 text-slate-600">
                          {i.sai_de_codigo ? (
                            <>
                              <b>{i.sai_de_codigo}</b> {i.sai_de_local || i.sai_de_nome}
                              <span className="block text-[11px] text-sky-700">
                                estava na Escala {numEscala(i.sai_de_escala_numero, i.sai_de_escala_ano)}
                              </span>
                            </>
                          ) : (
                            <>
                              {i.origem_local || "—"}
                              {i.origem_cidade && <span className="text-slate-400"> · {i.origem_cidade}</span>}
                              {adicional && <span className="block text-[11px] text-slate-400">não estava em escala nesses dias</span>}
                            </>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          <b>{i.destino_codigo}</b> {i.destino_local || i.destino_nome}
                          <span className="block text-slate-500">{i.destino_nome}</span>
                          {i.destino_cidade && <span className="text-slate-400 block">{i.destino_cidade}</span>}
                        </td>
                      </>
                    )}
                    <td className="px-3 py-2">
                      {inicial ? (
                        <span className="text-[11px] text-slate-500">permanece</span>
                      ) : (
                        <span className={`text-[11px] ${
                          i.tipo_movimento === "outro setor, mesmo local" ? "text-teal-700"
                          : i.tipo_movimento === "outro local, mesma cidade" ? "text-sky-700"
                          : "text-amber-700"}`}>{i.tipo_movimento}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {dataBR(i.data_inicio)} a {dataBR(i.data_fim)}
                      {adicional && rascunho && String(i.data_inicio).slice(0, 10) < diaDeHoje && (
                        <span className="block text-[11px] text-rose-600">começa antes de hoje — tire e inclua de novo</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{i.dias}</td>
                    {rascunho && podeEditar && (
                      <td className="px-3 py-2 text-right">
                        <button onClick={() => remover(i.id)} className="text-[11px] text-rose-600 underline">tirar</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* a adicional aberta de um pedido já mostra o pedido no quadro azul */}
      {!inicial && !(adicional && pedido) && blocoRequisicoes}

      {/* ---------- publicar ---------- */}
      {rascunho && podeEditar && !adicional && !ehAdmin && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-[13px] font-medium">Publicação com o administrador</p>
          <p className="text-[12px] text-slate-600 mt-1 leading-relaxed">
            Esta escala só o administrador publica. Deixe o rascunho pronto e avise-o. A escala
            adicional (reforço no meio da quinzena) você mesmo publica.
          </p>
          <button onClick={descartar}
            className="mt-3 border border-slate-300 rounded-lg px-4 py-2 text-[13px] text-slate-600">
            Descartar rascunho
          </button>
        </div>
      )}
      {rascunho && podeEditar && (adicional || ehAdmin) && (
        <div className="bg-slate-900 text-white rounded-xl p-4">
          {!confirmar ? (
            <>
              <p className="text-[13px] font-medium text-teal-300">Publicar</p>
              <p className="text-[12px] text-slate-300 mt-1 leading-relaxed">
                {adicional
                  ? "A publicação dá número à escala adicional, grava a hora e o seu nome e gera as convocações na mesma hora. Ela tem que sair ANTES de o trabalho começar — depois de publicada não pode mais ser alterada."
                  : `A publicação dá número à escala e grava a hora e o seu nome. Depois disso ela não pode mais ser alterada. Pelos Critérios, esta escala deveria estar publicada até ${dataBR(publicarAte)}.`}
              </p>
              {semMotivo && (
                <p className="text-[12px] text-amber-300 mt-2">Grave o motivo, no quadro azul acima, antes de publicar.</p>
              )}
              {linhasVelhas.length > 0 && (
                <p className="text-[12px] text-amber-300 mt-2">
                  {linhasVelhas.length === 1 ? "Há 1 linha que começa" : `Há ${linhasVelhas.length} linhas que começam`} antes
                  de hoje. Escala adicional só vale para frente: tire e inclua de novo a partir de hoje.
                </p>
              )}
              <div className="flex gap-2 mt-3 flex-wrap">
                <button onClick={() => setConfirmar(true)} disabled={!e.itens?.length || semMotivo || linhasVelhas.length > 0}
                  className="bg-teal-600 rounded-lg px-4 py-2 text-[13px] font-medium disabled:opacity-40">
                  Publicar escala
                </button>
                <button onClick={descartar}
                  className="border border-slate-700 rounded-lg px-4 py-2 text-[13px] text-slate-300">
                  Descartar rascunho
                </button>
              </div>
              {!e.itens?.length && (
                <p className="text-[11px] text-slate-400 mt-2">Inclua ao menos uma pessoa antes de publicar.</p>
              )}
            </>
          ) : (
            <>
              <p className="text-[13px] font-medium text-amber-300">Confirma?</p>
              <p className="text-[12px] text-slate-300 mt-1 leading-relaxed">
                Vai publicar {e.itens.length} {e.itens.length === 1 ? "pessoa" : "pessoas"} de{" "}
                {dataBR(e.periodo_inicio)} a {dataBR(e.periodo_fim)}
                {inicial ? ", como escala inicial — sem rodízio, e o documento vai dizer isso" : ""}
                {adicional ? `, como escala adicional${pedido ? ` para ${pedido.unidade_codigo}` : ""}. As convocações saem agora, para você enviar aos trabalhadores` : ""}.
                Depois de publicada, correção só por nova escala adicional ou retificação.
              </p>
              <div className="flex gap-2 mt-3">
                <button onClick={publicar} className="bg-teal-600 rounded-lg px-4 py-2 text-[13px] font-medium">
                  Sim, publicar
                </button>
                <button onClick={() => setConfirmar(false)}
                  className="border border-slate-700 rounded-lg px-4 py-2 text-[13px] text-slate-300">
                  Voltar
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* ---------- convocação ---------- */}
      {e.status === "publicada" && (
        <BlocoConvocacoes token={token} escalaId={e.id} podeEditar={podeEditar}
                          pedir={pedir} gravar={gravar} />
      )}

      {/* ---------- cancelar publicada ---------- */}
      {e.status === "publicada" && podeEditar && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-[13px] font-medium">Cancelar esta escala</p>
          <p className="text-[11px] text-slate-500 mt-1 mb-2">
            O cancelamento não apaga nada: a escala continua no arquivo, marcada como cancelada,
            com o motivo e o seu nome.
          </p>
          <div className="flex gap-2 flex-wrap">
            <input value={motivoCancelar} onChange={(ev) => setMotivoCancelar(ev.target.value)}
              placeholder="Motivo do cancelamento"
              className="flex-1 min-w-[220px] border border-slate-200 rounded-lg px-3 py-2 text-[13px]" />
            <button onClick={cancelar} disabled={motivoCancelar.trim().length < 5 || cancelando}
              className="border border-rose-200 text-rose-700 rounded-lg px-4 py-2 text-[13px] disabled:opacity-40">
              {cancelando ? "…" : "Cancelar escala"}
            </button>
          </div>
        </div>
      )}

      {/* ---------- trilha ---------- */}
      {e.eventos?.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-[13px] font-medium mb-2">O que aconteceu com esta escala</p>
          <div className="space-y-1">
            {e.eventos.map((ev, n) => (
              <p key={n} className="text-[11.5px] text-slate-600">
                <span className="text-slate-400">{horaBR(ev.quando)}</span> · {ev.descricao || ev.tipo}
                {ev.quem && <span className="text-slate-400"> · {ev.quem}</span>}
              </p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ==================================================================
 * O documento que vai para o papel. Fica escondido na tela e só
 * aparece na impressão (ver ESTILO_IMPRESSAO).
 * ================================================================ */
function DocumentoImpresso({ e, titulo }) {
  const inicial = e.natureza === "inicial";
  const rascunho = e.status === "rascunho";
  const adicional = e.natureza === "aditivo";
  const nat = adicional ? "Escala adicional" : NATUREZAS[e.natureza]?.rotulo || "Rodízio";

  const grupos = useMemo(() => {
    const m = new Map();
    (e.itens || []).forEach((i) => {
      const k = i.destino_codigo || "—";
      if (!m.has(k)) m.set(k, { codigo: k, nome: i.destino_nome, local: i.destino_local, cidade: i.destino_cidade, itens: [] });
      m.get(k).itens.push(i);
    });
    return [...m.values()].sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true }));
  }, [e.itens]);

  return (
    <div id="doc-escala" className="hidden text-slate-900" style={{ fontSize: "11px" }}>
      <style>{ESTILO_IMPRESSAO}</style>

      <div className="flex items-start justify-between gap-6 border-b-2 border-slate-900 pb-3">
        <div>
          <p className="text-[15px] font-semibold">{SINDICATO.nome}</p>
          <p>CNPJ {SINDICATO.cnpj} · {SINDICATO.endereco}</p>
          <p className="mt-1">Escala de trabalho de trabalhadores avulsos · Lei 12.023/2009, art. 4º e art. 5º, I</p>
        </div>
        <div className="text-right">
          <p className="text-[17px] font-semibold">{titulo}</p>
          {!adicional && <p className="font-medium">{nat}{inicial ? " · linha de base, sem rodízio" : ""}</p>}
          <p>{periodoBR(e.periodo_inicio, e.periodo_fim)}</p>
          {rascunho && <p className="mt-1 inline-block border border-slate-900 px-2 py-0.5 font-semibold uppercase tracking-wide">Rascunho · sem valor de documento</p>}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 py-3 border-b border-slate-300">
        <div>
          <p className="text-slate-500">Pessoas · dias-pessoa · unidades</p>
          <p className="font-medium">{e.itens?.length || 0} · {e.dias_pessoa} · {grupos.length}</p>
        </div>
        <div>
          <p className="text-slate-500">Publicação</p>
          <p className="font-medium">
            {e.publicada_em ? `${horaBR(e.publicada_em)} por ${e.publicada_por}` : "não publicada"}
          </p>
        </div>
        <div>
          <p className="text-slate-500">Impressão digital</p>
          <p className="font-mono break-all" style={{ fontSize: "9px" }}>{e.hash_publicacao || "—"}</p>
        </div>
      </div>

      {inicial && (
        <p className="py-2 text-slate-700">
          Escala inicial: registra onde cada trabalhador ativo estava nesta quinzena, na unidade
          requisitada. Não configura rodízio; o rodízio é praticado nas escalas seguintes.
        </p>
      )}

      {adicional && (
        <div className="py-2 border-b border-slate-300 text-slate-800">
          <p>
            <b>Escala adicional</b>
            {e.complementa_numero ? ` — complementa a Escala ${numEscala(e.complementa_numero, e.complementa_ano)}, que permanece inalterada` : ""}.
            Vale para os dias e as pessoas abaixo, a partir da publicação.
          </p>
          {e.motivo && <p className="mt-0.5"><b>Motivo:</b> {e.motivo}</p>}
          {e.pedido && (
            <p className="mt-0.5">
              <b>Requisição:</b> REQ {e.pedido.protocolo}, de {horaBR(e.pedido.criado_em)}, por {e.pedido.solicitante_nome} —{" "}
              {e.pedido.quantidade} {e.pedido.quantidade === 1 ? "trabalhador" : "trabalhadores"}{e.pedido.adicional ? " a mais" : ""} para {e.pedido.unidade_codigo} {e.pedido.unidade_nome}
              {e.pedido.assinada ? " · assinada pelo gerente da unidade" : ""}.
            </p>
          )}
          {e.pedido?.quadro && (
            <p className="mt-0.5">
              <b>Quadro da unidade a partir de {dataBR(e.pedido.previsao_inicio)}:</b> {textoQuadro(e.pedido.quadro)}.
              {e.pedido.adicional && e.pedido.encerramento
                ? ` Período apurado: ${dataBR(e.pedido.quinzena_inicio)} a ${dataBR(e.pedido.quinzena_fim)}. Encerramento da requisição: ${dataBR(e.pedido.encerramento)}.` : ""}
            </p>
          )}
        </div>
      )}

      {grupos.map((g) => (
        <div key={g.codigo} className="mt-3">
          <div className="flex items-baseline justify-between bg-slate-100 px-2 py-1 border-t border-slate-400">
            <p className="font-semibold">{g.codigo} · {g.local || g.nome}{g.cidade ? ` · ${g.cidade}` : ""}</p>
            <p>{g.nome !== (g.local || g.nome) ? g.nome + " · " : ""}{g.itens.length} {g.itens.length === 1 ? "pessoa" : "pessoas"}</p>
          </div>
          <table className="w-full" style={{ borderCollapse: "collapse" }}>
            <thead>
              <tr className="text-slate-500 text-left">
                <th className="px-2 py-0.5 font-medium w-16">Código</th>
                <th className="px-2 py-0.5 font-medium">Nome</th>
                {!inicial && <th className="px-2 py-0.5 font-medium">Sai de</th>}
                {!inicial && <th className="px-2 py-0.5 font-medium">Movimento</th>}
                <th className="px-2 py-0.5 font-medium w-36">Período</th>
                <th className="px-2 py-0.5 font-medium text-right w-10">Dias</th>
              </tr>
            </thead>
            <tbody>
              {g.itens.map((i) => (
                <tr key={i.id} className="border-t border-slate-200">
                  <td className="px-2 py-0.5 tabular-nums">{i.trabalhador_codigo}</td>
                  <td className="px-2 py-0.5">{i.trabalhador_nome || "sem cadastro no MMG+"}</td>
                  {!inicial && <td className="px-2 py-0.5">{i.sai_de_codigo ? `${i.sai_de_codigo} ${i.sai_de_local || i.sai_de_nome || ""} (Escala ${numEscala(i.sai_de_escala_numero, i.sai_de_escala_ano)})` : i.origem_local || "—"}</td>}
                  {!inicial && <td className="px-2 py-0.5">{i.tipo_movimento}</td>}
                  <td className="px-2 py-0.5">{dataBR(i.data_inicio)} a {dataBR(i.data_fim)}</td>
                  <td className="px-2 py-0.5 text-right tabular-nums">{i.dias}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <div className="mt-6 pt-3 border-t-2 border-slate-900 grid grid-cols-3 gap-6">
        <div>
          <p className="text-slate-500 mb-6">Divulgada em ____/____/______ · mural · aplicativo · fiscal</p>
          <div className="border-t border-slate-900 pt-1">Responsável pela divulgação</div>
        </div>
        <div>
          <p className="text-slate-500 mb-6">&nbsp;</p>
          <div className="border-t border-slate-900 pt-1">{e.publicada_por || "Gestor do sindicato"}</div>
        </div>
        <div>
          <p className="text-slate-500 mb-6">&nbsp;</p>
          <div className="border-t border-slate-900 pt-1">Tomador do serviço · ciência</div>
        </div>
      </div>
      <p className="mt-3 text-slate-500" style={{ fontSize: "9px" }}>
        Documento gerado pelo MMG Sindicatos em {new Date().toLocaleString("pt-BR")}. Escala publicada não se altera;
        correções são feitas por escala adicional ou retificação, que apontam para este documento.
        {e.hash_publicacao ? " A impressão digital acima permite conferir a integridade no sistema." : ""}
      </p>
    </div>
  );
}

/* ================================================================== */
function Destinos({ token, escala, candidato, pedido, hoje, pedir, gravar, aoIncluir }) {
  const adicional = escala.natureza === "aditivo";
  /* escala adicional aberta a partir de um pedido: o destino é a unidade que pediu */
  const fixo = adicional && pedido && pedido.unidade_id
    ? { id: pedido.unidade_id, codigo: pedido.unidade_codigo, local: pedido.local_nome,
        nome_completo: pedido.unidade_nome, setor: pedido.unidade_setor, cidade: pedido.local_cidade }
    : null;
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState("");
  const [destino, setDestino] = useState(fixo);
  const inicioDaEscala = String(escala.periodo_inicio).slice(0, 10);
  /* a adicional só vale para frente */
  const inicioPadrao = adicional && hoje && inicioDaEscala < hoje ? hoje : inicioDaEscala;
  const limite = escala.natureza === "rodizio" ? (escala.dias_por_mes || 5) : 999;
  const [inicio, setInicio] = useState(inicioPadrao);
  const [fim, setFim] = useState(escala.natureza === "rodizio"
    ? somaDias(inicioPadrao, Math.min((escala.dias_por_mes || 5) - 1, diasEntre(inicioPadrao, String(escala.periodo_fim).slice(0, 10)) - 1))
    : String(escala.periodo_fim).slice(0, 10));
  const [salvando, setSalvando] = useState(false);
  /* 24/11/2026 — qualquer unidade ativa serve de destino, não só as sugeridas */
  const [buscaU, setBuscaU] = useState("");
  const [achadas, setAchadas] = useState([]);
  const [buscandoU, setBuscandoU] = useState(false);

  useEffect(() => {
    const termo = buscaU.trim();
    if (termo.length < 2) { setAchadas([]); return; }
    let vivo = true;
    setBuscandoU(true);
    const h = setTimeout(() => {
      pedir(`/escalas/unidades?busca=${encodeURIComponent(termo)}${candidato.local_base_id ? `&base=${candidato.local_base_id}` : ""}`, token)
        .then((r) => { if (vivo) setAchadas(r); })
        .catch(() => { if (vivo) setAchadas([]); })
        .finally(() => { if (vivo) setBuscandoU(false); });
    }, 300);
    return () => { vivo = false; clearTimeout(h); };
  }, [buscaU, candidato.local_base_id, token]);

  useEffect(() => {
    if (fixo || !candidato.local_base_id) { setLista([]); return; }
    pedir(`/escalas/destinos/${candidato.local_base_id}`, token)
      .then(setLista).catch((e) => { setErro(e.message); setLista([]); });
  }, [candidato.local_base_id, token]);

  const dias = diasEntre(inicio, fim);

  async function incluir() {
    setSalvando(true); setErro("");
    try {
      await gravar(`/escalas/${escala.id}/itens`, token, {
        trabalhador_id: candidato.trabalhador_id,
        origem_local_id: candidato.local_base_id,
        destino_unidade_id: destino.id,
        data_inicio: inicio,
        data_fim: fim,
      }, "POST");
      await aoIncluir();
    } catch (e) { setErro(e.message); } finally { setSalvando(false); }
  }

  const porNivel = { 1: [], 2: [], 3: [] };
  (lista || []).forEach((d) => porNivel[d.nivel]?.push(d));
  const rotulos = {
    1: "No mesmo local, outro setor — sem deslocamento",
    2: "Outro local, mesma cidade",
    3: "Outra cidade — exige transporte",
  };

  return (
    <div className="mt-1.5 ml-2 border-l-2 border-teal-200 pl-3 pb-2">
      {!fixo && !lista && <p className="text-[12px] text-slate-400">Procurando destinos…</p>}
      {!fixo && lista && lista.length === 0 && (
        <p className="text-[12px] text-amber-700">
          {candidato.local_base_id
            ? "Nenhuma unidade com movimento recente foi sugerida. Procure o destino na busca abaixo."
            : "Esta pessoa não tem unidade-base conhecida, então não há sugestão. Procure o destino na busca abaixo."}
        </p>
      )}

      {[1, 2, 3].map((n) => porNivel[n].length > 0 && (
        <div key={n} className="mb-2">
          <p className="text-[10.5px] text-slate-500 uppercase tracking-wide mb-1">{rotulos[n]}</p>
          <div className="flex flex-wrap gap-1.5">
            {porNivel[n].slice(0, 12).map((d) => (
              <button key={d.id} onClick={() => setDestino(d)}
                className={`text-left rounded-lg border px-2.5 py-1.5 text-[11.5px] min-w-[210px] max-w-[300px] ${
                  destino?.id === d.id ? "bg-teal-600 text-white border-teal-600" : "bg-white border-slate-200 hover:border-slate-400"}`}>
                <span className="block"><b>{d.codigo}</b> {d.local || d.nome_completo}</span>
                <span className={`block text-[10.5px] ${destino?.id === d.id ? "text-teal-50" : "text-slate-600"}`}>{d.setor || "—"}</span>
                <span className={`block text-[10px] ${destino?.id === d.id ? "text-teal-100" : "text-slate-500"}`}>
                  {d.cidade || "—"}
                  {d.km != null && ` · ${Math.round(d.km)} km${d.km_aproximado ? " aprox." : ""}`}
                  {d.gente_no_mes > 0 && ` · ${d.gente_no_mes} pessoas no mês`}
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}

      {!fixo && (
      <div className="mb-2 mt-1">
        <p className="text-[10.5px] text-slate-500 uppercase tracking-wide mb-1">Buscar outra unidade</p>
        <input value={buscaU} onChange={(ev) => setBuscaU(ev.target.value)}
          placeholder="Código, nome, setor ou cidade de qualquer unidade…"
          className="w-full sm:w-96 border border-slate-300 rounded-lg px-3 py-1.5 text-[12.5px] focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500" />
        {buscaU.trim().length >= 2 && (
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {buscandoU && achadas.length === 0 && <p className="text-[12px] text-slate-400">Procurando…</p>}
            {!buscandoU && achadas.length === 0 && <p className="text-[12px] text-slate-500">Nenhuma unidade ativa com isso.</p>}
            {achadas.map((d) => (
              <button key={d.id} onClick={() => setDestino(d)}
                className={`text-left rounded-lg border px-2.5 py-1.5 text-[11.5px] min-w-[210px] max-w-[300px] ${
                  destino?.id === d.id ? "bg-teal-600 text-white border-teal-600" : "bg-white border-slate-200 hover:border-slate-400"}`}>
                <span className="block"><b>{d.codigo}</b> {d.local || d.nome_completo}</span>
                <span className={`block text-[10.5px] ${destino?.id === d.id ? "text-teal-50" : "text-slate-600"}`}>{d.setor || "—"} · {d.tipo_movimento}</span>
                <span className={`block text-[10px] ${destino?.id === d.id ? "text-teal-100" : "text-slate-500"}`}>
                  {d.cidade || "sem cidade"}
                  {d.km != null && ` · ${Math.round(d.km)} km${d.km_aproximado ? " aprox." : ""}`}
                  {d.gente_no_mes > 0 ? ` · ${d.gente_no_mes} pessoas no mês` : ""}
                  {!d.viva && " · sem movimento recente"}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      )}

      {destino && (
        <div className="mt-2 bg-slate-50 rounded-lg p-3">
          <p className="text-[11.5px] text-slate-600 mb-2">
            Destino: <b>{destino.codigo}</b> {destino.local || destino.nome_completo}{destino.setor ? ` · ${destino.setor}` : ""}
          </p>
          <div className="flex gap-2 flex-wrap items-end">
            <div>
              <p className="text-[10.5px] text-slate-500 mb-1">De</p>
              <input type="date" value={inicio} min={adicional ? hoje : undefined}
                onChange={(e) => { setInicio(e.target.value); if (fim < e.target.value) setFim(e.target.value); }}
                className="border border-slate-200 rounded-lg px-2 py-1.5 text-[12px]" />
            </div>
            <div>
              <p className="text-[10.5px] text-slate-500 mb-1">Até</p>
              <input type="date" value={fim} min={inicio} onChange={(e) => setFim(e.target.value)}
                className="border border-slate-200 rounded-lg px-2 py-1.5 text-[12px]" />
            </div>
            <button onClick={incluir} disabled={salvando || dias < 1 || dias > limite || (adicional && hoje && inicio < hoje)}
              className="bg-teal-600 text-white rounded-lg px-4 py-2 text-[12.5px] font-medium disabled:opacity-40">
              {salvando ? "…" : `Incluir · ${dias} ${dias === 1 ? "dia" : "dias"}`}
            </button>
          </div>
          {dias > limite && (
            <p className="text-[11px] text-rose-600 mt-1.5">
              O bloco de rodízio vai de segunda a sexta, no máximo {limite} dias. Este tem {dias}.
            </p>
          )}
        </div>
      )}

      {erro && <p className="text-[11.5px] text-rose-600 mt-1.5">{erro}</p>}
    </div>
  );
}