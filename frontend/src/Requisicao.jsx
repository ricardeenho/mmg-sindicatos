import { useState, useEffect, useRef, useMemo } from "react";
import { LinhaDoTempoRequisicao } from "./Profissional.jsx";

const API = import.meta.env.VITE_API_URL || "http://localhost:3001";

const TURNOS = [
  ["manha", "Manhã"], ["tarde", "Tarde"], ["noite", "Noite"], ["integral", "Dia inteiro"],
];

/* 14/09/2026 — motivos do cancelamento. Lista fechada, os mesmos
   códigos do backend. */
const MOTIVOS_CANCELAMENTO = [
  ["engano", "Foi engano — não era para ter pedido"],
  ["duplicado", "Duplicado — já havia esse pedido"],
  ["nao_precisa", "Não precisa mais"],
  ["outro_caminho", "Resolvido por outro caminho"],
  ["outro", "Outro"],
];

/* 16/09/2026 — REQUISIÇÃO POR QUINZENA.
   A unidade escolhe a quinzena (1 a 15 ou 16 ao fim) e diz quantas
   pessoas por função. O sistema calcula o corte, o encerramento da
   requisição e avisa quando o pedido chega depois do corte. Pedido
   avulso, com início e fim, continua existindo — e o sistema diz em
   qual escala ele cai. */

/* O recado da MMG sobre o prazo, no RECIBO de pedido fora do prazo. */
const RECADO_PRAZO = (corte) => [
  `Olá! Lembramos que, conforme nosso acordo, os pedidos para esta quinzena deveriam entrar até ${corte}. Esse prazo é o que permite montar as escalas de rodízio, conferir documentação, treinamentos e exames, e divulgar a escala aos trabalhadores com antecedência.`,
  "Como o pedido chegou depois do corte, ele foi registrado como fora do prazo e já estamos trabalhando para viabilizar o atendimento, sujeito à disponibilidade de trabalhadores aptos.",
  "Agradecemos a compreensão e contamos com a observância do prazo nos próximos pedidos.",
  "MMG.",
];

/* O dia de HOJE aqui, não em UTC (que vira o dia às 21h de Brasília). */
const paraISO = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hoje = () => paraISO(new Date());
const somaDia = (texto, n) => {
  const d = new Date(texto + "T12:00:00");
  d.setDate(d.getDate() + n);
  return paraISO(d);
};
const dataBR = (d) => {
  if (!d) return "";
  const [ano, mes, dia] = String(d).slice(0, 10).split("-");
  return ano && mes && dia ? `${dia}/${mes}/${ano}` : "";
};
const diaMes = (d) => dataBR(d).slice(0, 5);
const rotuloQuinzena = (q) =>
  q ? `${q.quinzena_numero === 1 || q.numero === 1 ? "1ª" : "2ª"} quinzena · ${diaMes(q.quinzena_inicio)} a ${dataBR(q.quinzena_fim)}` : "";

/* 14/12/2026 — o quadro que passa a valer na unidade depois do pedido adicional:
   pedido vigente (ou quem já está escalado) + reforços anteriores + este reforço. */
export const textoQuadro = (q) => {
  if (!q) return "";
  const partes = [`${q.base} ${q.origem_base === "pedido" ? "do pedido da quinzena" : q.base === 1 ? "já escalada" : "já escaladas"}`];
  if (q.reforcos_anteriores > 0) partes.push(`${q.reforcos_anteriores} de reforço anterior`);
  partes.push(`${q.reforco} deste reforço`);
  return `${q.total} ${q.total === 1 ? "pessoa" : "pessoas"} (${partes.join(" + ")})`;
};

const protocoloPainel = (r) => {
  const ano = r?.criado_em ? new Date(r.criado_em).getFullYear() : new Date().getFullYear();
  return `REQ-${ano}-${String(r?.id || "").replace(/-/g, "").slice(0, 8).toUpperCase()}`;
};

function statusVisual(r) {
  const assinaturas = r?.assinaturas || [];
  const assinatura = assinaturas[0];

  if (r.encerra_pedido && r.status !== "cancelada") return "Pedido encerrado";
  if (r.status === "cancelada") return "Cancelada";
  if (r.status === "atendida") return "Concluída";
  if (assinatura?.status === "assinada") return "Assinada";
  if (assinatura?.status === "pendente") return "Aguardando assinatura";
  if (assinatura?.status === "expirada") return "Link de assinatura expirado";
  if (r.status === "em_atendimento") return "Em atendimento";
  return "Aguardando atendimento";
}

/* Fica FORA do componente de propósito: declarada dentro, seria uma
   função nova a cada tecla e o campo perderia o foco. */
function Moldura({ children }) {
  return (
    <div className="min-h-screen bg-slate-100 px-4 py-6">
      <div className="max-w-lg mx-auto">
        <div className="mb-5">
          <img src="/logo-mmg.png" alt="MMG · Movimentação de Mercadorias em Geral"
               className="h-11 w-auto mb-3" />
          <h1 className="font-semibold text-slate-900 leading-tight">Pedido de trabalhadores</h1>
          <p className="text-[12px] text-slate-500 leading-tight">Sindicato · módulo Rodízio</p>
        </div>
        {children}
      </div>
    </div>
  );
}

const Contador = ({ valor, aoMudar, max = 200 }) => (
  <div className="flex items-center gap-2">
    <button onClick={() => aoMudar(Math.max(0, valor - 1))}
      className="w-10 h-10 rounded-lg border border-slate-300 text-lg">−</button>
    <input type="number" min="0" max={max} value={valor}
      onChange={(e) => aoMudar(Math.min(max, Math.max(0, parseInt(e.target.value || 0, 10))))}
      className="w-14 text-center border border-slate-300 rounded-lg py-2 text-[17px] font-semibold tabular-nums" />
    <button onClick={() => aoMudar(Math.min(max, valor + 1))}
      className="w-10 h-10 rounded-lg border border-slate-300 text-lg">+</button>
  </div>
);

/* ==================================================================
 * TELA PÚBLICA — quem abre o link não tem login
 * ================================================================ */
export default function Requisicao({ token, unidadeParam }) {
  const [estado, setEstado] = useState("carregando"); // carregando | erro | formulario | pronto
  const [erro, setErro] = useState("");
  const [atividades, setAtividades] = useState([]);
  const [funcoesRef, setFuncoesRef] = useState([]);
  const [quinzenas, setQuinzenas] = useState([]);
  const [unidade, setUnidade] = useState(null);
  const [travada, setTravada] = useState(false);

  const [busca, setBusca] = useState("");
  const [achados, setAchados] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const debounce = useRef(null);

  const [funcoes, setFuncoes] = useState({});      // { codigo: quantidade }
  const [modo, setModo] = useState("quinzena");    // quinzena | adicional | avulsa
  const [motivoAd, setMotivoAd] = useState("");    // 14/12/2026 — motivo do pedido adicional
  const [quinzena, setQuinzena] = useState(null);  // objeto da lista
  const [inicio, setInicio] = useState("");
  const [fim, setFim] = useState("");
  const [nome, setNome] = useState("");
  const [fone, setFone] = useState("");
  const [tipoSolic, setTipoSolic] = useState("unidade");

  const [detalhado, setDetalhado] = useState(false);
  const [turno, setTurno] = useState("");
  const [horaInicio, setHoraInicio] = useState("");
  const [horaFim, setHoraFim] = useState("");
  const [escolhidas, setEscolhidas] = useState([]);
  const [observacoes, setObservacoes] = useState("");

  const [enviando, setEnviando] = useState(false);
  const [recibo, setRecibo] = useState(null);

  useEffect(() => {
    fetch(`${API}/requisicoes/publico/${token}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Link inválido");
        setAtividades(d.atividades || []);
        setFuncoesRef(d.funcoes || []);
        setQuinzenas(d.quinzenas || []);
        // a próxima quinzena com corte aberto é a sugestão; senão a próxima
        const abertas = (d.quinzenas || []).filter((q) => q.posicao !== "atual");
        setQuinzena(abertas.find((q) => !q.corte_passou) || abertas[0] || null);
        if (d.unidade) { setUnidade(d.unidade); setTravada(false); }
        setEstado("formulario");
      })
      .catch((e) => { setErro(e.message); setEstado("erro"); });
  }, [token]);

  useEffect(() => {
    if (unidade || busca.trim().length < 2) { setAchados([]); return; }
    clearTimeout(debounce.current);
    debounce.current = setTimeout(async () => {
      setBuscando(true);
      try {
        const r = await fetch(
          `${API}/requisicoes/publico/${token}/unidades?q=${encodeURIComponent(busca.trim())}`);
        setAchados(r.ok ? await r.json() : []);
      } catch (e) { setAchados([]); } finally { setBuscando(false); }
    }, 300);
    return () => clearTimeout(debounce.current);
  }, [busca, unidade, token]);

  const total = useMemo(() => Object.values(funcoes).reduce((a, v) => a + (v || 0), 0), [funcoes]);

  /* Em qual quinzena cai o pedido avulso, para avisar antes do envio */
  const quinzenaDoAvulso = useMemo(() => {
    if (modo === "quinzena" || !inicio) return null;
    return quinzenas.find((q) =>
      String(q.quinzena_inicio).slice(0, 10) <= inicio && String(q.quinzena_fim).slice(0, 10) >= inicio) || null;
  }, [modo, inicio, quinzenas]);

  const adicional = modo === "adicional";
  /* pedido adicional nasce depois do corte por natureza: não é atraso */
  const foraDoPrazo = adicional ? false
    : modo === "quinzena" ? !!quinzena?.corte_passou : !!quinzenaDoAvulso?.corte_passou;

  function escolherModo(v) {
    setModo(v);
    if (v === "adicional") {
      const amanha = somaDia(hoje(), 1);
      if (!inicio || inicio < hoje()) { setInicio(amanha); setFim(amanha); }
    }
  }
  const fimDaQuinzena = quinzenaDoAvulso ? String(quinzenaDoAvulso.quinzena_fim).slice(0, 10) : "";

  async function enviar() {
    setEnviando(true); setErro("");
    try {
      const r = await fetch(`${API}/requisicoes/publico/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          unidade_id: unidade?.id,
          tipo: modo === "quinzena" ? "quinzena" : "avulsa",
          adicional,
          motivo_adicional: adicional ? motivoAd.trim() : null,
          quinzena_inicio: modo === "quinzena" ? String(quinzena?.quinzena_inicio).slice(0, 10) : null,
          previsao_inicio: modo !== "quinzena" ? inicio : null,
          previsao_fim: modo !== "quinzena" ? fim : null,
          funcoes: Object.entries(funcoes).filter(([, q]) => q > 0).map(([funcao, quantidade]) => ({ funcao, quantidade })),
          turno: turno || null,
          hora_inicio: horaInicio || null,
          hora_fim: horaFim || null,
          atividades: escolhidas,
          observacoes,
          solicitante_nome: nome,
          solicitante_fone: fone,
          solicitante_tipo: tipoSolic,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Não consegui enviar");
      setRecibo(d); setEstado("pronto");
    } catch (e) { setErro(e.message); } finally { setEnviando(false); }
  }

  function outroPedido() {
    setRecibo(null); setEstado("formulario");
    if (!travada) { setUnidade(null); setBusca(""); }
    setFuncoes({}); setInicio(""); setFim(""); setTurno(""); setMotivoAd(""); setModo("quinzena");
    setHoraInicio(""); setHoraFim(""); setEscolhidas([]); setObservacoes("");
    setDetalhado(false); setErro("");
  }

  /* o reforço fica dentro de um período apurado: não atravessa a quinzena */
  const passaDaQuinzena = adicional && !!fimDaQuinzena && !!fim && fim > fimDaQuinzena;
  const datasOk = modo === "quinzena" ? !!quinzena : (inicio && fim && fim >= inicio && !passaDaQuinzena);
  const motivoOk = !adicional || motivoAd.trim().length >= 5;
  const podeEnviar = unidade && total >= 1 && datasOk && motivoOk && nome.trim().length >= 3;

  if (estado === "carregando") {
    return <Moldura><p className="text-sm text-slate-400">Abrindo…</p></Moldura>;
  }

  if (estado === "erro") {
    return (
      <Moldura>
        <div className="bg-white rounded-2xl p-6">
          <p className="text-[15px] font-medium text-rose-700 mb-2">Este link não está funcionando</p>
          <p className="text-[13px] text-slate-600 leading-relaxed">
            {erro}. Peça um link novo ao sindicato, ou ligue para fazer o pedido por telefone.
          </p>
        </div>
      </Moldura>
    );
  }

  if (estado === "pronto") {
    return (
      <Moldura>
        <div className="bg-white rounded-2xl p-6">
          <div className="text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-100 grid place-items-center mx-auto mb-4">
              <span className="text-emerald-700 text-2xl">✓</span>
            </div>
            <p className="text-[16px] font-semibold text-slate-900">
              {recibo.adicional ? "Pedido adicional recebido" : "Pedido recebido"}
            </p>
            <p className="text-[13px] text-slate-600 mt-1">
              Protocolo <b className="tabular-nums">{recibo.protocolo}</b>
            </p>
          </div>

          <div className="mt-4 bg-slate-50 rounded-xl p-4 text-[12.5px] text-slate-700 space-y-1">
            <p><span className="text-slate-500">Unidade</span> · {unidade?.codigo} {unidade?.nome}</p>
            <p><span className="text-slate-500">Pessoas</span> · {recibo.quantidade} {recibo.adicional ? "a mais" : "no total"}</p>
            {(recibo.funcoes || []).map((f) => (
              <p key={f.funcao} className="pl-3">{f.quantidade} × {f.nome}</p>
            ))}
            {recibo.adicional ? (
              <>
                <p><span className="text-slate-500">Reforço</span> · {inicio === fim ? dataBR(inicio) : `${dataBR(inicio)} a ${dataBR(fim)}`}</p>
                {recibo.quadro && (
                  <p><span className="text-slate-500">Quadro da unidade a partir de {diaMes(inicio)}</span> · {textoQuadro(recibo.quadro)}</p>
                )}
                <p><span className="text-slate-500">Motivo</span> · {motivoAd.trim()}</p>
                <p><span className="text-slate-500">Período apurado</span> · {rotuloQuinzena(recibo)}</p>
              </>
            ) : recibo.tipo === "avulsa" ? (
              <p><span className="text-slate-500">Período</span> · {dataBR(inicio)} a {dataBR(fim)} · entra na escala da {rotuloQuinzena(recibo)}</p>
            ) : (
              <p><span className="text-slate-500">Período apurado</span> · {rotuloQuinzena(recibo)}</p>
            )}
            <p><span className="text-slate-500">Encerramento da requisição</span> · {dataBR(recibo.encerramento)}</p>
            {recibo.aditivo && !recibo.adicional && (
              <p className="text-sky-800">A escala desta quinzena já foi publicada: o pedido será atendido por escala adicional.</p>
            )}
          </div>

          {recibo.adicional && (
            <div className="mt-4 bg-sky-50 border border-sky-200 rounded-xl p-4">
              <p className="text-[12.5px] text-sky-900 leading-relaxed">
                O sindicato vai publicar uma <b>escala adicional</b> com os nomes e avisar os
                trabalhadores <b>antes do início do trabalho</b>. O atendimento depende de haver
                trabalhadores aptos disponíveis — se faltar gente, avisamos por telefone.
              </p>
            </div>
          )}
          {!recibo.fora_do_prazo && !recibo.adicional && (
            <p className="text-[13px] text-slate-600 mt-4 leading-relaxed text-center">
              O sindicato vai montar a escala e divulgar aos trabalhadores antes do início da quinzena.
            </p>
          )}
          {recibo.fora_do_prazo && (
            <div className="mt-4 bg-amber-50 border border-amber-200 rounded-xl p-4">
              {RECADO_PRAZO(dataBR(recibo.corte)).map((p, i) => (
                <p key={i} className={`text-[12.5px] text-amber-900 leading-relaxed ${i ? "mt-2.5" : ""}`}>{p}</p>
              ))}
            </div>
          )}
          <button onClick={outroPedido}
            className="mt-5 w-full bg-slate-900 text-white rounded-xl py-3 text-[14px] font-medium">
            Fazer outro pedido
          </button>
        </div>
      </Moldura>
    );
  }

  const quinzenasOferecidas = quinzenas.filter((q) => q.posicao !== "atual");

  return (
    <Moldura>
      <div className="space-y-3">

        {/* ---- unidade ---- */}
        <div className="bg-white rounded-2xl p-4">
          <p className="text-[13px] font-medium text-slate-900 mb-2">Para qual unidade?</p>
          {unidade ? (
            <div className="flex items-start gap-3 bg-teal-50 border border-teal-200 rounded-xl p-3">
              <div className="flex-1 min-w-0">
                <p className="text-[14px] font-semibold text-teal-900">{unidade.codigo}</p>
                <p className="text-[12.5px] text-teal-800 leading-tight">{unidade.nome || unidade.nome_completo}</p>
                {(unidade.cidade || unidade.local) && (
                  <p className="text-[11.5px] text-teal-700 mt-0.5">
                    {unidade.local}{unidade.cidade ? ` · ${unidade.cidade}` : ""}
                  </p>
                )}
              </div>
              {!travada && (
                <button onClick={() => { setUnidade(null); setBusca(""); }}
                  className="text-[12px] text-teal-700 underline shrink-0">trocar</button>
              )}
            </div>
          ) : (
            <>
              <input value={busca} onChange={(e) => setBusca(e.target.value)}
                placeholder="Digite o número, ex.: 376"
                inputMode="text" autoComplete="off"
                className="w-full border border-slate-300 rounded-xl px-4 py-3 text-[15px]" />
              <p className="text-[11.5px] text-slate-500 mt-1.5">
                Pode digitar o número da unidade ou parte do nome.
              </p>
              {buscando && <p className="text-[12px] text-slate-400 mt-2">procurando…</p>}
              {achados.length > 0 && (
                <div className="mt-2 border border-slate-200 rounded-xl overflow-hidden">
                  {achados.map((u) => (
                    <button key={u.id}
                      onClick={() => { setUnidade({ ...u, nome: u.nome_completo }); setAchados([]); }}
                      className="w-full text-left px-3 py-2.5 border-b border-slate-100 last:border-0 hover:bg-slate-50">
                      <p className="text-[13.5px]">
                        <b className="tabular-nums">{u.codigo}</b> · {u.nome_completo}
                      </p>
                      <p className="text-[11.5px] text-slate-500">
                        {u.cidade || "—"}
                        {!u.viva && <span className="text-amber-700"> · sem movimento recente</span>}
                      </p>
                    </button>
                  ))}
                </div>
              )}
              {!buscando && busca.trim().length >= 2 && achados.length === 0 && (
                <p className="text-[12px] text-slate-500 mt-2">
                  Não achei nenhuma unidade com isso. Tente só o número.
                </p>
              )}
            </>
          )}
        </div>

        {/* ---- quando ---- */}
        <div className="bg-white rounded-2xl p-4">
          <p className="text-[13px] font-medium text-slate-900 mb-1">Para quando?</p>
          <div className="flex gap-2 mb-3">
            {[["quinzena", "Uma quinzena"], ["adicional", "Reforço agora"], ["avulsa", "Datas avulsas"]].map(([v, r]) => (
              <button key={v} onClick={() => escolherModo(v)}
                className={`flex-1 px-2 py-2.5 rounded-xl text-[12.5px] leading-tight border ${
                  modo === v ? "bg-slate-900 text-white border-slate-900"
                             : "bg-white text-slate-600 border-slate-300"}`}>{r}</button>
            ))}
          </div>

          {modo === "quinzena" && (
            <div className="space-y-2">
              {quinzenasOferecidas.map((q) => {
                const marcada = quinzena?.quinzena_inicio === q.quinzena_inicio;
                return (
                  <button key={q.quinzena_inicio} onClick={() => setQuinzena(q)}
                    className={`w-full text-left rounded-xl border p-3 ${
                      marcada ? "border-teal-500 bg-teal-50" : "border-slate-200"}`}>
                    <p className="text-[14px] font-medium text-slate-900">{rotuloQuinzena(q)}</p>
                    <p className={`text-[11.5px] mt-0.5 ${q.corte_passou ? "text-amber-700" : "text-slate-500"}`}>
                      {q.corte_passou
                        ? `o prazo para pedir era ${dataBR(q.corte)} — entra como fora do prazo`
                        : `pedidos até ${dataBR(q.corte)} · escala divulgada antes de ${diaMes(q.quinzena_inicio)}`}
                    </p>
                  </button>
                );
              })}
              {quinzenasOferecidas.length === 0 && (
                <p className="text-[12px] text-rose-600">Não consegui calcular as quinzenas. Use datas avulsas.</p>
              )}
            </div>
          )}

          {adicional && (
            <div className="space-y-3">
              <div className="bg-sky-50 border border-sky-200 rounded-xl p-3">
                <p className="text-[12px] text-sky-900 leading-relaxed">
                  <b>Pedido adicional.</b> Use quando precisar de gente a mais no meio da quinzena —
                  pode pedir hoje para começar amanhã. O sindicato publica uma escala adicional
                  antes de o trabalho começar.
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 mb-1">Começa</p>
                <div className="flex gap-2 mb-2">
                  {[["Hoje", hoje()], ["Amanhã", somaDia(hoje(), 1)]].map(([rotulo, dia]) => (
                    <button key={rotulo} type="button"
                      onClick={() => { setInicio(dia); if (!fim || fim < dia) setFim(dia); }}
                      className={`flex-1 px-3 py-2.5 rounded-xl text-[13px] border ${
                        inicio === dia ? "bg-teal-600 text-white border-teal-600"
                                       : "bg-white text-slate-600 border-slate-300"}`}>
                      {rotulo} · {diaMes(dia)}
                    </button>
                  ))}
                </div>
                <input type="date" value={inicio} min={hoje()}
                  onChange={(e) => { setInicio(e.target.value); if (!fim || fim < e.target.value) setFim(e.target.value); }}
                  className="w-full border border-slate-300 rounded-xl px-3 py-3 text-[15px]" />
              </div>
              <div>
                <p className="text-[11px] text-slate-500 mb-1">Até quando</p>
                <div className="flex gap-2 mb-2">
                  <button type="button" onClick={() => setFim(inicio)} disabled={!inicio}
                    className={`flex-1 px-3 py-2.5 rounded-xl text-[13px] border disabled:opacity-40 ${
                      inicio && fim === inicio ? "bg-teal-600 text-white border-teal-600"
                                               : "bg-white text-slate-600 border-slate-300"}`}>
                    Só esse dia
                  </button>
                  {fimDaQuinzena && fimDaQuinzena > inicio && (
                    <button type="button" onClick={() => setFim(fimDaQuinzena)}
                      className={`flex-1 px-3 py-2.5 rounded-xl text-[13px] border ${
                        fim === fimDaQuinzena ? "bg-teal-600 text-white border-teal-600"
                                              : "bg-white text-slate-600 border-slate-300"}`}>
                      Até o fim da quinzena · {diaMes(fimDaQuinzena)}
                    </button>
                  )}
                </div>
                <input type="date" value={fim} min={inicio || hoje()} max={fimDaQuinzena || undefined}
                  onChange={(e) => setFim(e.target.value)}
                  className="w-full border border-slate-300 rounded-xl px-3 py-3 text-[15px]" />
                {passaDaQuinzena && (
                  <p className="text-[11.5px] text-amber-700 mt-1">
                    O reforço vai até o fim da quinzena ({diaMes(fimDaQuinzena)}). Para os dias seguintes,
                    o pedido entra na requisição da próxima quinzena.
                  </p>
                )}
                {quinzenaDoAvulso && !passaDaQuinzena && (
                  <p className="text-[11.5px] text-slate-600 mt-1.5 leading-relaxed">
                    Período apurado: {rotuloQuinzena(quinzenaDoAvulso)}.
                    {quinzenaDoAvulso.encerramento && <> Encerramento da requisição: <b>{dataBR(quinzenaDoAvulso.encerramento)}</b>, como os demais pedidos da quinzena.</>}
                  </p>
                )}
              </div>
              <div>
                <p className="text-[11px] text-slate-500 mb-1">Por que precisa do reforço?</p>
                <textarea value={motivoAd} onChange={(e) => setMotivoAd(e.target.value)} rows={2} maxLength={500}
                  placeholder="Ex.: chegada de carga extra, falta de pessoal, recebimento acima do previsto"
                  className="w-full border border-slate-300 rounded-xl px-3 py-3 text-[14px]" />
                {!motivoOk && motivoAd.length > 0 && (
                  <p className="text-[11.5px] text-amber-700 mt-1">Escreva um pouco mais — o motivo fica registrado no pedido.</p>
                )}
              </div>
            </div>
          )}

          {modo === "avulsa" && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="text-[11px] text-slate-500 mb-1">Começa</p>
                <input type="date" value={inicio} min={hoje()}
                  onChange={(e) => { setInicio(e.target.value); if (!fim || fim < e.target.value) setFim(e.target.value); }}
                  className="w-full border border-slate-300 rounded-xl px-3 py-3 text-[15px]" />
              </div>
              <div>
                <p className="text-[11px] text-slate-500 mb-1">Termina</p>
                <input type="date" value={fim} min={inicio || hoje()} onChange={(e) => setFim(e.target.value)}
                  className="w-full border border-slate-300 rounded-xl px-3 py-3 text-[15px]" />
              </div>
              {quinzenaDoAvulso && (
                <p className="col-span-2 text-[11.5px] text-slate-600">
                  Entra na escala da {rotuloQuinzena(quinzenaDoAvulso)}
                  {quinzenaDoAvulso.corte_passou && <span className="text-amber-700"> · fora do prazo (corte era {dataBR(quinzenaDoAvulso.corte)})</span>}.
                  A requisição se encerra no último dia trabalhado.
                </p>
              )}
            </div>
          )}

          {foraDoPrazo && (
            <div className="mt-2 bg-amber-50 border border-amber-200 rounded-xl p-3">
              <p className="text-[12px] text-amber-900 leading-relaxed">
                <b>Depois do corte.</b> O pedido entra, mas fica registrado como fora do prazo. A escala
                dessa quinzena pode já estar montada — o sindicato faz o possível, e avisa por telefone
                também se puder.
              </p>
            </div>
          )}
        </div>

        {/* ---- quantas pessoas, por função ---- */}
        <div className="bg-white rounded-2xl p-4">
          <p className="text-[13px] font-medium text-slate-900 mb-1">
            {adicional ? "Quantas pessoas a mais, por função?" : "Quantas pessoas, por função?"}
          </p>
          <p className="text-[11.5px] text-slate-500 mb-3">
            {adicional
              ? "Só o reforço — não conte quem já está trabalhando na unidade."
              : "Contando as que já estão na unidade — é o quadro completo que você quer para o período."}
          </p>
          <div className="space-y-2">
            {funcoesRef.map((f) => (
              <div key={f.codigo} className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 ${
                funcoes[f.codigo] > 0 ? "border-teal-300 bg-teal-50/40" : "border-slate-200"}`}>
                <div className="min-w-0">
                  <p className="text-[13px] text-slate-900 leading-tight">{f.nome}</p>
                  <p className="text-[10.5px] text-slate-500">Lei 12.023, art. 2º, inc. {f.inciso}</p>
                </div>
                <Contador valor={funcoes[f.codigo] || 0}
                  aoMudar={(v) => setFuncoes({ ...funcoes, [f.codigo]: v })} />
              </div>
            ))}
          </div>
          <p className="text-[13px] text-slate-700 mt-3 text-right">
            {adicional ? "Reforço" : "Total"}: <b className="tabular-nums">{total}</b> {total === 1 ? "pessoa" : "pessoas"}{adicional ? " a mais" : ""}
          </p>
        </div>

        {/* ---- quem está pedindo ---- */}
        <div className="bg-white rounded-2xl p-4">
          <p className="text-[13px] font-medium text-slate-900 mb-2">Quem está pedindo?</p>
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Seu nome"
            className="w-full border border-slate-300 rounded-xl px-4 py-3 text-[15px] mb-2" />
          <input value={fone} onChange={(e) => setFone(e.target.value)} placeholder="Telefone com DDD"
            inputMode="tel"
            className="w-full border border-slate-300 rounded-xl px-4 py-3 text-[15px] mb-2" />
          <div className="flex gap-2">
            {[["unidade", "Sou da unidade"], ["mmg", "Sou da MMG"]].map(([v, r]) => (
              <button key={v} onClick={() => setTipoSolic(v)}
                className={`flex-1 px-3 py-2.5 rounded-xl text-[13px] border ${
                  tipoSolic === v ? "bg-slate-900 text-white border-slate-900"
                                  : "bg-white text-slate-600 border-slate-300"}`}>{r}</button>
            ))}
          </div>
        </div>

        {/* ---- detalhes, escondidos ---- */}
        <div className="bg-white rounded-2xl p-4">
          <button onClick={() => setDetalhado((v) => !v)}
            className="w-full flex items-center justify-between">
            <span className="text-[13px] font-medium text-slate-900">Detalhar o pedido</span>
            <span className="text-[12px] text-slate-500">{detalhado ? "esconder" : "opcional"}</span>
          </button>

          {detalhado && (
            <div className="mt-4 space-y-4">
              <div>
                <p className="text-[12px] text-slate-500 mb-1.5">Turno</p>
                <div className="grid grid-cols-2 gap-2">
                  {TURNOS.map(([v, r]) => (
                    <button key={v} onClick={() => setTurno(turno === v ? "" : v)}
                      className={`px-3 py-2.5 rounded-xl text-[13px] border ${
                        turno === v ? "bg-slate-900 text-white border-slate-900"
                                    : "bg-white text-slate-600 border-slate-300"}`}>{r}</button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-[12px] text-slate-500 mb-1.5">Entrada</p>
                  <input type="time" value={horaInicio} onChange={(e) => setHoraInicio(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2.5 text-[14px]" />
                </div>
                <div>
                  <p className="text-[12px] text-slate-500 mb-1.5">Saída</p>
                  <input type="time" value={horaFim} onChange={(e) => setHoraFim(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2.5 text-[14px]" />
                </div>
              </div>

              <div>
                <p className="text-[12px] text-slate-500 mb-1.5">O que vão fazer</p>
                <div className="flex flex-wrap gap-2">
                  {atividades.map((a) => {
                    const marcada = escolhidas.includes(a.codigo);
                    return (
                      <button key={a.codigo}
                        onClick={() => setEscolhidas((v) =>
                          marcada ? v.filter((x) => x !== a.codigo) : [...v, a.codigo])}
                        className={`px-3 py-2 rounded-xl text-[13px] border text-left ${
                          marcada ? "bg-teal-600 text-white border-teal-600"
                                  : "bg-white text-slate-600 border-slate-300"}`}>
                        {a.nome}
                        {a.exige_nr && (
                          <span className={`block text-[10px] ${marcada ? "text-teal-100" : "text-amber-700"}`}>
                            exige {a.exige_nr}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="text-[12px] text-slate-500 mb-1.5">Alguma observação</p>
                <textarea value={observacoes} onChange={(e) => setObservacoes(e.target.value)} rows={3}
                  placeholder="Ex.: precisa de gente com experiência em moega"
                  className="w-full border border-slate-300 rounded-xl px-4 py-2.5 text-[14px]" />
              </div>
            </div>
          )}
        </div>

        {erro && (
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
            <p className="text-[13px] text-rose-700">{erro}</p>
          </div>
        )}

        <button onClick={enviar} disabled={!podeEnviar || enviando}
          className="w-full bg-teal-600 text-white rounded-xl py-4 text-[15px] font-semibold disabled:opacity-40">
          {enviando ? "Enviando…" : adicional ? "Enviar pedido adicional" : "Enviar pedido"}
        </button>

        {!podeEnviar && (
          <p className="text-[12px] text-slate-500 text-center">
            {adicional
              ? "Falta escolher a unidade, as datas, o motivo do reforço, ao menos uma função e escrever seu nome."
              : "Falta escolher a unidade, o período, ao menos uma função e escrever seu nome."}
          </p>
        )}
        <div className="h-6" />
      </div>
    </Moldura>
  );
}

/* ==================================================================
 * ABA DO PAINEL — quem já está logado
 * ================================================================ */
export function Requisicoes({ token, podeEditar, pedir, gravar, aoAbrirEscala }) {
  const [linhas, setLinhas] = useState(null);
  const [links, setLinks] = useState([]);
  const [quinzenas, setQuinzenas] = useState([]);
  const [filtro, setFiltro] = useState("aberta");
  const [quinzenaFiltro, setQuinzenaFiltro] = useState("");
  const [erro, setErro] = useState("");
  const [copiado, setCopiado] = useState("");
  const [assinaturaPara, setAssinaturaPara] = useState(null);
  const [gerandoAssinatura, setGerandoAssinatura] = useState(false);
  const [assinaturaGerada, setAssinaturaGerada] = useState(null);
  const [qrAssinatura, setQrAssinatura] = useState("");

  const [buscaTexto, setBuscaTexto] = useState(() => {
    const valor = sessionStorage.getItem("mmg_busca_requisicoes") || "";
    sessionStorage.removeItem("mmg_busca_requisicoes");
    return valor;
  });
  const [dataDe, setDataDe] = useState("");
  const [dataAte, setDataAte] = useState("");
  const [assinaturaFiltro, setAssinaturaFiltro] = useState("");
  const [timelineId, setTimelineId] = useState(null);
  const [visualizacao, setVisualizacao] = useState(
    () => localStorage.getItem("mmg_req_visualizacao") === "tabela" ? "tabela" : "cards"
  );

  useEffect(() => {
    localStorage.setItem("mmg_req_visualizacao", visualizacao);
  }, [visualizacao]);

  const [cancelando, setCancelando] = useState(null);
  const [motivo, setMotivo] = useState("");
  const [observacao, setObservacao] = useState("");
  const [salvandoCancel, setSalvandoCancel] = useState(false);

  async function carregar() {
    try {
      const params = new URLSearchParams();
      if (filtro) params.set("status", filtro);
      if (quinzenaFiltro) params.set("quinzena", quinzenaFiltro);
      if (buscaTexto.trim()) params.set("q", buscaTexto.trim());
      if (dataDe) params.set("de", dataDe);
      if (dataAte) params.set("ate", dataAte);
      if (assinaturaFiltro) params.set("assinatura", assinaturaFiltro);
      const qs = params.toString();

      const [r, l, q] = await Promise.all([
        pedir(`/requisicoes${qs ? `?${qs}` : ""}`, token),
        pedir("/requisicoes/links/lista", token).catch(() => []),
        pedir("/requisicoes/quinzenas", token).catch(() => []),
      ]);
      setLinhas(r); setLinks(l); setQuinzenas(q);
    } catch (e) { setErro(e.message); }
  }

  useEffect(() => {
    const t = setTimeout(() => { setLinhas(null); carregar(); }, 220);
    return () => clearTimeout(t);
  }, [filtro, quinzenaFiltro, buscaTexto, dataDe, dataAte, assinaturaFiltro, token]);

  async function mudar(id, status) {
    setErro("");
    try {
      await gravar(`/requisicoes/${id}`, token, { status }, "PATCH");
      await carregar();
    } catch (e) { setErro(e.message); }
  }

  /* 14/12/2026 — do pedido direto para o rascunho da escala adicional */
  const [abrindoAdicional, setAbrindoAdicional] = useState(null);
  function irParaEscala(escalaId) {
    sessionStorage.setItem("mmg_abrir_escala", escalaId);
    if (aoAbrirEscala) aoAbrirEscala();
  }
  async function atenderComAdicional(r) {
    setAbrindoAdicional(r.id); setErro("");
    try {
      const d = await gravar(`/escalas/adicional/${r.id}`, token, {}, "POST");
      irParaEscala(d.id);
    } catch (e) { setErro(e.message); } finally { setAbrindoAdicional(null); }
  }

  /* 15/12/2026 — ENCERRAR O PEDIDO DA UNIDADE: grava a requisição de zero
     pessoas que, no MMG+, encerra o pedido que vinha valendo. */
  const [encerrando, setEncerrando] = useState(null);     // a requisição de onde o botão foi apertado
  const [previa, setPrevia] = useState(null);
  const [dataEnc, setDataEnc] = useState("");
  const [motivoEnc, setMotivoEnc] = useState("");
  const [salvandoEnc, setSalvandoEnc] = useState(false);
  const [erroEnc, setErroEnc] = useState("");
  const [encerradoOk, setEncerradoOk] = useState(null);

  function abrirEncerramento(r) {
    setEncerrando(r); setPrevia(null); setDataEnc(hoje()); setMotivoEnc(""); setErroEnc(""); setEncerradoOk(null);
  }
  function fecharEncerramento() { setEncerrando(null); setPrevia(null); setErroEnc(""); setEncerradoOk(null); }

  useEffect(() => {
    if (!encerrando || !dataEnc || encerradoOk) return;
    let vivo = true;
    pedir(`/requisicoes/encerrar/previa?unidade_id=${encerrando.unidade_id}&data=${dataEnc}`, token)
      .then((d) => { if (vivo) setPrevia(d); })
      .catch((e) => { if (vivo) setErroEnc(e.message); });
    return () => { vivo = false; };
  }, [encerrando, dataEnc, encerradoOk, token]);

  async function confirmarEncerramento() {
    if (!encerrando) return;
    setSalvandoEnc(true); setErroEnc("");
    try {
      const d = await gravar("/requisicoes/encerrar", token,
        { unidade_id: encerrando.unidade_id, data: dataEnc, motivo: motivoEnc.trim() }, "POST");
      setEncerradoOk(d);
      await carregar();
    } catch (e) { setErroEnc(e.message); } finally { setSalvandoEnc(false); }
  }

  function abrirCancelamento(id) { setCancelando(id); setMotivo(""); setObservacao(""); setErro(""); }
  function fecharCancelamento() { setCancelando(null); setMotivo(""); setObservacao(""); }

  async function confirmarCancelamento(id) {
    setSalvandoCancel(true); setErro("");
    try {
      await gravar(`/requisicoes/${id}`, token, { status: "cancelada", motivo, observacao }, "PATCH");
      fecharCancelamento();
      await carregar();
    } catch (e) { setErro(e.message); } finally { setSalvandoCancel(false); }
  }

  function abrirAssinatura(requisicao) {
    setAssinaturaPara(requisicao);
    setAssinaturaGerada(null);
    if (qrAssinatura) URL.revokeObjectURL(qrAssinatura);
    setQrAssinatura("");
    setErro("");
  }

  function fecharAssinatura() {
    if (qrAssinatura) URL.revokeObjectURL(qrAssinatura);
    setQrAssinatura("");
    setAssinaturaGerada(null);
    setAssinaturaPara(null);
  }

  async function gerarAssinatura() {
    if (!assinaturaPara || !assinaturaPara.gerente_usuario_id) return;
    setGerandoAssinatura(true); setErro("");
    try {
      const d = await gravar(`/assinaturas/requisicao/${assinaturaPara.id}`, token, {}, "POST");
      const r = await fetch(`${API}/assinaturas/${d.assinaturaId}/qr`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ token: d.token }),
      });
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        throw new Error(e.error || "Não consegui gerar o QR da assinatura");
      }
      const url = URL.createObjectURL(await r.blob());
      if (qrAssinatura) URL.revokeObjectURL(qrAssinatura);
      setQrAssinatura(url);
      setAssinaturaGerada(d);
      await carregar();
    } catch (e) { setErro(e.message); } finally { setGerandoAssinatura(false); }
  }

  function copiarAssinatura() {
    if (!assinaturaGerada?.signingUrl) return;
    navigator.clipboard?.writeText(assinaturaGerada.signingUrl);
    setCopiado("assinatura");
    setTimeout(() => setCopiado(""), 2000);
  }

  const universal = links.find((l) => !l.unidade_codigo);
  const enderecoDoLink = universal ? `${window.location.origin}/?r=${universal.token}` : "";

  function copiar() {
    navigator.clipboard?.writeText(enderecoDoLink);
    setCopiado("copiado"); setTimeout(() => setCopiado(""), 2000);
  }

  return (
    <div className="space-y-4">
      {universal && (
        <div className="bg-slate-900 text-white rounded-xl p-4">
          <p className="text-[13px] font-medium text-teal-300">Link do pedido</p>
          <p className="text-[12px] text-slate-300 mt-1 leading-relaxed">
            É este endereço que vai para os gestores das unidades. Ele serve para todas —
            quem abre escolhe a unidade pelo número, a quinzena e as funções.
          </p>
          <div className="mt-3 flex gap-2 items-center flex-wrap">
            <code className="flex-1 min-w-[200px] text-[11.5px] bg-slate-800 rounded-lg px-3 py-2 break-all">
              {enderecoDoLink}
            </code>
            <button onClick={copiar}
              className="bg-teal-600 rounded-lg px-4 py-2 text-[12.5px] font-medium">
              {copiado || "Copiar"}
            </button>
          </div>
        </div>
      )}

      {/* ---- as quinzenas de referência ---- */}
      {quinzenas.length > 0 && (
        <div className="grid sm:grid-cols-3 gap-2">
          {quinzenas.map((q) => {
            const ativa = quinzenaFiltro === String(q.quinzena_inicio).slice(0, 10);
            return (
              <button key={q.quinzena_inicio}
                onClick={() => setQuinzenaFiltro(ativa ? "" : String(q.quinzena_inicio).slice(0, 10))}
                className={`text-left rounded-xl border p-3 ${
                  ativa ? "border-slate-900 bg-slate-900 text-white" : "bg-white border-slate-200"}`}>
                <p className="text-[10.5px] uppercase tracking-wide opacity-70">{q.posicao}</p>
                <p className="text-[13px] font-medium">{rotuloQuinzena(q)}</p>
                <p className={`text-[11px] mt-0.5 ${ativa ? "text-slate-300" : "text-slate-500"}`}>
                  {q.pedidos} {q.pedidos === 1 ? "pedido" : "pedidos"} · {q.unidades} unidades · {q.pessoas} pessoas
                </p>
                <p className={`text-[10.5px] mt-0.5 ${ativa ? "text-slate-400" : q.corte_passou ? "text-amber-700" : "text-slate-400"}`}>
                  corte {dataBR(q.corte)}{q.corte_passou ? " · passou" : ""} · encerra {dataBR(q.encerramento)}
                </p>
              </button>
            );
          })}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="grid md:grid-cols-5 gap-2">
          <input
            value={buscaTexto}
            onChange={(e) => setBuscaTexto(e.target.value)}
            placeholder="Protocolo, unidade, cidade ou solicitante…"
            className="md:col-span-2 border border-slate-200 rounded-lg px-3 py-2 text-[12.5px]"
          />
          <input
            type="date"
            value={dataDe}
            onChange={(e) => setDataDe(e.target.value)}
            title="Criadas a partir de"
            className="border border-slate-200 rounded-lg px-3 py-2 text-[12px]"
          />
          <input
            type="date"
            value={dataAte}
            onChange={(e) => setDataAte(e.target.value)}
            title="Criadas até"
            className="border border-slate-200 rounded-lg px-3 py-2 text-[12px]"
          />
          <select
            value={assinaturaFiltro}
            onChange={(e) => setAssinaturaFiltro(e.target.value)}
            className="border border-slate-200 rounded-lg px-3 py-2 text-[12px]"
          >
            <option value="">Qualquer assinatura</option>
            <option value="pendente">Aguardando assinatura</option>
            <option value="assinada">Assinadas</option>
            <option value="expirada">Link expirado</option>
            <option value="sem_assinatura">Sem assinatura solicitada</option>
          </select>
        </div>

        {(buscaTexto || dataDe || dataAte || assinaturaFiltro) && (
          <button
            onClick={() => { setBuscaTexto(""); setDataDe(""); setDataAte(""); setAssinaturaFiltro(""); }}
            className="mt-2 text-[10.5px] text-slate-500 underline"
          >
            Limpar filtros adicionais
          </button>
        )}
      </div>

      <div className="flex gap-1.5 flex-wrap">
        {[["aberta", "Abertas"], ["em_atendimento", "Em atendimento"],
          ["atendida", "Atendidas"], ["cancelada", "Canceladas"], ["", "Todas"]].map(([k, r]) => (
          <button key={k || "todas"} onClick={() => setFiltro(k)}
            className={`px-3 py-2 rounded-lg text-[13px] border ${
              filtro === k ? "bg-slate-900 text-white border-slate-900"
                           : "bg-white text-slate-600 border-slate-200"}`}>{r}</button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[11px] text-slate-500">
          {linhas ? `${linhas.length} ${linhas.length === 1 ? "requisição" : "requisições"}` : "Carregando…"}
        </p>
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setVisualizacao("cards")}
            className={`px-3 py-1.5 rounded-md text-[11px] font-medium ${
              visualizacao === "cards" ? "bg-slate-900 text-white" : "text-slate-500"
            }`}
          >
            Cards
          </button>
          <button
            type="button"
            onClick={() => setVisualizacao("tabela")}
            className={`px-3 py-1.5 rounded-md text-[11px] font-medium ${
              visualizacao === "tabela" ? "bg-slate-900 text-white" : "text-slate-500"
            }`}
          >
            Tabela
          </button>
        </div>
      </div>

      {erro && <p className="text-[13px] text-rose-600">{erro}</p>}
      {!linhas && <p className="text-sm text-slate-400">Carregando…</p>}

      {linhas && linhas.length === 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-center">
          <p className="text-[13px] font-medium text-slate-700">Nenhuma requisição encontrada</p><p className="text-[11px] text-slate-400 mt-1">Tente mudar os filtros acima.</p>
        </div>
      )}

      {visualizacao === "tabela" && linhas && linhas.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1050px] text-[11.5px]">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2.5">Protocolo</th>
                  <th className="text-left px-3 py-2.5">Unidade</th>
                  <th className="text-left px-3 py-2.5">Solicitante</th>
                  <th className="text-right px-3 py-2.5">Pessoas</th>
                  <th className="text-left px-3 py-2.5">Status</th>
                  <th className="text-left px-3 py-2.5">Assinatura</th>
                  <th className="text-left px-3 py-2.5">Gerente</th>
                  <th className="text-left px-3 py-2.5">Criada em</th>
                  <th className="text-right px-3 py-2.5">Ação</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((r) => {
                  const ass = (r.assinaturas || [])[0];
                  return (
                    <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50/70 align-top">
                      <td className="px-3 py-3">
                        <code className="text-[10px] font-semibold text-teal-700">{protocoloPainel(r)}</code>
                        {r.fora_do_prazo && <span className="block mt-1 text-[9.5px] text-rose-600">fora do prazo</span>}
                        {r.adicional && <span className="block mt-1 text-[9.5px] text-sky-700 font-semibold">adicional</span>}
                        {r.encerra_pedido && <span className="block mt-1 text-[9.5px] text-slate-700 font-semibold">encerramento</span>}
                      </td>
                      <td className="px-3 py-3 max-w-[260px]">
                        <p className="font-semibold text-slate-800">{r.unidade_codigo}</p>
                        <p className="text-[10.5px] text-slate-500 truncate">{r.unidade_nome}</p>
                      </td>
                      <td className="px-3 py-3">
                        <p className="text-slate-700">{r.solicitante_nome || "—"}</p>
                        <p className="text-[10px] text-slate-400">{r.solicitante_fone || ""}</p>
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums">{r.encerra_pedido ? "—" : r.quantidade}</td>
                      <td className="px-3 py-3">
                        <span className="inline-flex rounded-full bg-slate-100 text-slate-700 px-2 py-1 text-[10px]">
                          {statusVisual(r)}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        {ass ? (
                          <span className={`inline-flex rounded-full px-2 py-1 text-[10px] ${
                            ass.status === "assinada"
                              ? "bg-emerald-50 text-emerald-700"
                              : ass.status === "expirada"
                              ? "bg-rose-50 text-rose-700"
                              : "bg-violet-50 text-violet-700"
                          }`}>
                            {ass.status}
                          </span>
                        ) : <span className="text-slate-400">não solicitada</span>}
                      </td>
                      <td className="px-3 py-3">
                        <p className="text-slate-700">{r.gerente_nome || "—"}</p>
                        {r.gerente_usuario && <p className="text-[10px] text-slate-400">@{r.gerente_usuario}</p>}
                      </td>
                      <td className="px-3 py-3 text-slate-500">{dataBR(r.criado_em)}</td>
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setTimelineId(r.id)}
                          className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-[10.5px] text-slate-600 hover:border-slate-400"
                        >
                          Histórico
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {visualizacao === "cards" && (
        <div className="space-y-2">
          {(linhas || []).map((r) => (
            <div key={r.id} className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="flex items-start gap-3 flex-wrap">
                <div className="flex-1 min-w-[200px]">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <code className="text-[10px] font-semibold text-teal-700 bg-teal-50 rounded px-1.5 py-0.5">
                      {protocoloPainel(r)}
                    </code>
                    <span className="text-[10px] text-slate-400">{dataBR(r.criado_em)}</span>
                  </div>
                  <p className="text-[14px] font-semibold">
                    {r.encerra_pedido
                      ? <>Pedido encerrado · {r.unidade_codigo}</>
                      : <>{r.quantidade} {r.quantidade === 1 ? "pessoa" : "pessoas"} · {r.unidade_codigo}</>}
                    {r.encerra_pedido && (
                      <span className="ml-2 text-[10.5px] bg-slate-800 text-white rounded px-1.5 py-0.5 align-middle">encerramento</span>
                    )}
                    {r.fora_do_prazo && !r.encerra_pedido && (
                      <span className="ml-2 text-[10.5px] bg-amber-100 text-amber-800 rounded px-1.5 py-0.5 align-middle">fora do prazo</span>
                    )}
                    {r.adicional && (
                      <span className="ml-2 text-[10.5px] bg-sky-600 text-white rounded px-1.5 py-0.5 align-middle">adicional</span>
                    )}
                    {r.aditivo && !r.adicional && (
                      <span className="ml-2 text-[10.5px] bg-sky-100 text-sky-800 rounded px-1.5 py-0.5 align-middle">escala já publicada</span>
                    )}
                    {r.tipo === "avulsa" && !r.adicional && !r.encerra_pedido && (
                      <span className="ml-2 text-[10.5px] bg-slate-100 text-slate-700 rounded px-1.5 py-0.5 align-middle">avulsa</span>
                    )}
                    {r.urgente && !r.fora_do_prazo && !r.encerra_pedido && (
                      <span className="ml-2 text-[10.5px] bg-rose-100 text-rose-700 rounded px-1.5 py-0.5 align-middle">urgente</span>
                    )}
                  </p>
                  <p className="text-[12.5px] text-slate-600">{r.unidade_nome}</p>
                  <p className="text-[11.5px] text-slate-500 mt-0.5">
                    {r.local_cidade || "—"}
                    {r.encerra_pedido
                      ? ` · a unidade fica sem pedido a partir de ${dataBR(r.previsao_inicio)}`
                      : r.adicional
                      ? ` · reforço ${String(r.previsao_inicio).slice(0, 10) === String(r.previsao_fim).slice(0, 10)
                          ? `em ${dataBR(r.previsao_inicio)}` : `de ${dataBR(r.previsao_inicio)} a ${dataBR(r.previsao_fim)}`}${r.quinzena_inicio ? ` · período apurado ${rotuloQuinzena(r)}` : ""}`
                      : <>
                          {r.quinzena_inicio && ` · ${rotuloQuinzena(r)}`}
                          {r.tipo === "avulsa" && ` · ${dataBR(r.previsao_inicio)} a ${dataBR(r.previsao_fim)}`}
                        </>}
                    {r.encerramento && !r.encerra_pedido && ` · encerra ${dataBR(r.encerramento)}`}
                    {r.turno ? ` · ${r.turno}` : ""}
                  </p>
                  {(r.funcoes || []).length > 0 && (
                    <p className="text-[11.5px] text-slate-700 mt-1">
                      {r.funcoes.map((f) => `${f.quantidade} × ${f.nome}`).join(" · ")}
                    </p>
                  )}
                  <p className="text-[11.5px] text-slate-500 mt-1">
                    {r.solicitante_nome}
                    {r.solicitante_fone ? ` · ${r.solicitante_fone}` : ""}
                    {r.solicitante_tipo === "mmg" && <span className="text-sky-700"> · da MMG</span>}
                    {r.dias_antecedencia != null && !r.encerra_pedido && ` · pedido com ${r.dias_antecedencia} ${
                      r.dias_antecedencia === 1 ? "dia" : "dias"} de antecedência`}
                  </p>
                  {(r.atividades_nomes || r.atividades)?.length > 0 && (
                    <p className="text-[11.5px] text-slate-600 mt-1">
                      {(r.atividades_nomes || r.atividades).join(", ")}
                      {r.atividades_de_risco > 0 && <span className="text-amber-700"> · exige NR em dia</span>}
                    </p>
                  )}
                  {r.adicional && r.quadro && (
                    <p className="text-[12px] text-slate-800 mt-1.5">
                      <span className="text-slate-500">Quadro da unidade a partir de {diaMes(r.previsao_inicio)}:</span>{" "}
                      <b>{textoQuadro(r.quadro)}</b>
                    </p>
                  )}
                  {r.adicional && r.motivo_adicional && (
                    <p className="text-[12px] text-sky-900 mt-1.5">
                      <span className="text-sky-700 font-medium">Motivo do reforço:</span> {r.motivo_adicional}
                    </p>
                  )}
                  {(r.escalas_adicionais || []).length > 0 && (
                    <div className="mt-2 flex gap-1.5 flex-wrap">
                      {r.escalas_adicionais.map((ea) => (
                        <button key={ea.id} type="button" onClick={() => irParaEscala(ea.id)}
                          className={`text-[11px] rounded-lg px-2.5 py-1 border ${
                            ea.status === "publicada" ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                                                      : "bg-amber-50 border-amber-200 text-amber-800"}`}>
                          {ea.numero
                            ? `Escala adicional ${String(ea.numero).padStart(3, "0")}/${ea.ano} · publicada`
                            : "Escala adicional em rascunho · abrir"}
                        </button>
                      ))}
                    </div>
                  )}
                  {r.observacoes && (
                    <p className="text-[12px] text-slate-600 mt-1.5 italic">"{r.observacoes}"</p>
                  )}
                  {(r.status === "cancelada" || r.status === "atendida") && r.atendida_obs && (
                    <p className="text-[11.5px] text-slate-500 mt-1.5">
                      <span className="text-slate-400">Motivo:</span> {r.atendida_obs}
                    </p>
                  )}
  
                  {r.encerra_pedido && (
                    <p className="mt-3 text-[11.5px] text-slate-500 leading-relaxed">
                      O encerramento não pede assinatura da unidade. Para reabrir, basta registrar uma requisição nova.
                    </p>
                  )}
                  {!r.encerra_pedido && <div className={`mt-3 rounded-xl border px-3 py-2.5 ${
                    r.gerente_usuario_id ? "bg-violet-50 border-violet-200" : "bg-amber-50 border-amber-200"}`}>
                    <p className={`text-[10.5px] uppercase tracking-wide font-semibold ${
                      r.gerente_usuario_id ? "text-violet-700" : "text-amber-700"}`}>
                      Responsável pela assinatura
                    </p>
                    {r.gerente_usuario_id ? (
                      <>
                        <p className="text-[13px] font-semibold text-slate-900 mt-0.5">{r.gerente_nome}</p>
                        <p className="text-[11px] text-slate-500">@{r.gerente_usuario} · gerente da unidade</p>
                      </>
                    ) : (
                      <p className="text-[12px] text-amber-800 mt-0.5">Nenhum gerente vinculado a esta unidade. Configure em Acessos.</p>
                    )}
                  </div>}
  
                  {(r.assinaturas || []).length > 0 && (
                    <div className="mt-3 space-y-2">
                      {(r.assinaturas || []).map((a) => (
                        <div key={a.id} className={`rounded-xl border px-3 py-2.5 ${
                          a.status === "assinada" ? "bg-emerald-50 border-emerald-200"
                          : a.status === "expirada" ? "bg-rose-50 border-rose-200"
                          : "bg-violet-50 border-violet-200"}`}>
                          <p className={`text-[10.5px] uppercase tracking-wide font-semibold ${
                            a.status === "assinada" ? "text-emerald-700"
                            : a.status === "expirada" ? "text-rose-700"
                            : "text-violet-700"}`}>
                            {a.status === "assinada" ? "Assinado por" : a.status === "expirada" ? "Assinatura expirada" : "Quem vai assinar"}
                          </p>
                          <div className="flex items-center justify-between gap-3 mt-0.5 flex-wrap">
                            <div>
                              <p className="text-[13px] font-semibold text-slate-900">{a.assinante_nome}</p>
                              {a.assinante_usuario && <p className="text-[11px] text-slate-500">@{a.assinante_usuario}</p>}
                            </div>
                            <span className={`text-[10.5px] rounded-full px-2 py-1 ${
                              a.status === "assinada" ? "bg-emerald-100 text-emerald-800"
                              : a.status === "expirada" ? "bg-rose-100 text-rose-700"
                              : "bg-violet-100 text-violet-800"}`}>
                              {a.status}
                            </span>
                          </div>
                          {a.status === "assinada" && a.assinada_em && (
                            <p className="text-[10.5px] text-slate-500 mt-1">Assinada em {new Date(a.assinada_em).toLocaleString("pt-BR")}</p>
                          )}
                          {a.status === "pendente" && a.expira_em && (
                            <p className="text-[10.5px] text-slate-500 mt-1">Aguardando assinatura · expira em {new Date(a.expira_em).toLocaleString("pt-BR")}</p>
                          )}
                          {a.status === "assinada" && a.validation_code && (
                            <div className="mt-2 flex items-center gap-3 flex-wrap">
                              <a href={`/?validar=${encodeURIComponent(a.validation_code)}`}
                                className="text-[11px] text-teal-700 underline font-medium">Validar assinatura</a>
                              <a href={`/?validar=${encodeURIComponent(a.validation_code)}`}
                                title={`Validar assinatura de ${a.assinante_nome}`}>
                                <img src={`${API}/assinaturas/validar/${encodeURIComponent(a.validation_code)}/qr`}
                                  alt={`QR de validação de ${a.assinante_nome}`}
                                  className="w-16 h-16 bg-white border border-slate-200 rounded-lg p-1" />
                              </a>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
  
                <div className="text-right shrink-0">
                  <span className={`text-[11px] px-2 py-1 rounded ${
                    r.encerra_pedido && r.status !== "cancelada" ? "bg-slate-800 text-white"
                    : r.status === "aberta" ? "bg-amber-50 text-amber-700"
                    : r.status === "em_atendimento" ? "bg-sky-50 text-sky-700"
                    : r.status === "atendida" ? "bg-emerald-50 text-emerald-700"
                    : "bg-slate-100 text-slate-500"}`}>
                    {statusVisual(r)}
                  </span>
                  {r.atendida_por && (
                    <p className="text-[10.5px] text-slate-400 mt-1">por {r.atendida_por}</p>
                  )}
                </div>
              </div>
  
              <div className="flex gap-2 mt-3 flex-wrap">
                <button
                  onClick={() => setTimelineId(r.id)}
                  className="px-3 py-1.5 rounded-lg text-[12px] border border-slate-200 text-slate-600 hover:border-slate-400"
                >
                  Histórico
                </button>
                {podeEditar && r.unidade_id && !r.encerra_pedido && !r.adicional && r.status !== "cancelada" && (
                  <button
                    onClick={() => abrirEncerramento(r)}
                    className="px-3 py-1.5 rounded-lg text-[12px] border border-slate-300 text-slate-700 hover:border-slate-500"
                  >
                    Encerrar pedido da unidade
                  </button>
                )}
              </div>
  
              {podeEditar && r.status !== "atendida" && r.status !== "cancelada" && cancelando !== r.id && (
                <div className="flex gap-2 mt-3 flex-wrap">
                  {(r.adicional || r.aditivo) && (
                    <button onClick={() => atenderComAdicional(r)} disabled={abrindoAdicional === r.id}
                      className="px-3 py-1.5 rounded-lg text-[12px] bg-slate-900 text-white font-medium disabled:opacity-50">
                      {abrindoAdicional === r.id ? "Abrindo…"
                        : (r.escalas_adicionais || []).some((ea) => ea.status === "rascunho")
                        ? "Continuar a escala adicional" : "Atender com escala adicional"}
                    </button>
                  )}
                  {r.status === "aberta" && (
                    <button onClick={() => mudar(r.id, "em_atendimento")}
                      className="px-3 py-1.5 rounded-lg text-[12px] bg-sky-600 text-white">Assumir</button>
                  )}
                  <button onClick={() => mudar(r.id, "atendida")}
                    className="px-3 py-1.5 rounded-lg text-[12px] bg-emerald-600 text-white">Marcar atendida</button>
                  <button onClick={() => abrirAssinatura(r)}
                    className="px-3 py-1.5 rounded-lg text-[12px] bg-violet-600 text-white">Solicitar assinatura do gerente</button>
                  <button onClick={() => abrirCancelamento(r.id)}
                    className="px-3 py-1.5 rounded-lg text-[12px] border border-slate-200 text-slate-600">Cancelar</button>
                </div>
              )}
  
              {podeEditar && cancelando === r.id && (
                <div className="mt-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <p className="text-[12.5px] font-medium text-slate-800">Por que está cancelando?</p>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    O pedido não é apagado: ele fica no arquivo com o motivo. Engano e duplicado ficam
                    de fora da estatística; "não precisa mais" continua contando.
                  </p>
                  <div className="mt-2.5 space-y-1.5">
                    {MOTIVOS_CANCELAMENTO.map(([codigo, rotulo]) => (
                      <button key={codigo} onClick={() => setMotivo(codigo)}
                        className={`w-full text-left px-3 py-2 rounded-lg text-[12.5px] border ${
                          motivo === codigo ? "bg-slate-900 text-white border-slate-900"
                                            : "bg-white text-slate-600 border-slate-200"}`}>{rotulo}</button>
                    ))}
                  </div>
                  {motivo && (
                    <textarea value={observacao} onChange={(e) => setObservacao(e.target.value)} rows={2}
                      placeholder={motivo === "outro" ? "Escreva o motivo (obrigatório)" : "Quer acrescentar alguma coisa? (opcional)"}
                      className="mt-2.5 w-full border border-slate-200 rounded-lg px-3 py-2 text-[12.5px]" />
                  )}
                  <div className="flex gap-2 mt-2.5 flex-wrap">
                    <button onClick={() => confirmarCancelamento(r.id)}
                      disabled={!motivo || salvandoCancel || (motivo === "outro" && observacao.trim().length < 5)}
                      className="px-3 py-1.5 rounded-lg text-[12px] bg-slate-900 text-white disabled:opacity-40">
                      {salvandoCancel ? "Cancelando…" : "Confirmar cancelamento"}
                    </button>
                    <button onClick={fecharCancelamento}
                      className="px-3 py-1.5 rounded-lg text-[12px] border border-slate-200 text-slate-600">Voltar</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
  
        )}

      {assinaturaPara && (
        <div className="fixed inset-0 z-40 bg-slate-900/55 p-4 overflow-y-auto" onClick={fecharAssinatura}>
          <div className="bg-white rounded-2xl max-w-lg mx-auto mt-10 p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <div className="flex-1">
                <p className="text-[11px] uppercase tracking-wide text-violet-700 font-semibold">Assinatura da requisição</p>
                <p className="text-[16px] font-semibold mt-1">{assinaturaPara.unidade_codigo} · {assinaturaPara.unidade_nome}</p>
                <p className="text-[12px] text-slate-500">O responsável é definido automaticamente pela unidade.</p>
              </div>
              <button onClick={fecharAssinatura} className="text-slate-400 text-xl">×</button>
            </div>

            {!assinaturaGerada && (
              <div className="mt-4">
                {assinaturaPara.gerente_usuario_id ? (
                  <div className="bg-violet-50 border border-violet-200 rounded-xl p-3">
                    <p className="text-[10.5px] uppercase tracking-wide text-violet-700 font-semibold">Quem vai assinar</p>
                    <p className="text-[14px] font-semibold text-slate-900 mt-0.5">{assinaturaPara.gerente_nome}</p>
                    <p className="text-[11px] text-slate-500">@{assinaturaPara.gerente_usuario} · gerente responsável por esta unidade</p>
                    <p className="text-[11px] text-violet-700 mt-2">Não é possível trocar o assinante aqui. Para mudar, altere o vínculo da unidade em Acessos.</p>
                  </div>
                ) : (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                    <p className="text-[12px] font-semibold text-amber-900">Esta unidade ainda não tem gerente responsável.</p>
                    <p className="text-[11px] text-amber-800 mt-1">Vá em Acessos, abra o gerente e vincule esta unidade antes de gerar o QR.</p>
                  </div>
                )}

                <button onClick={gerarAssinatura}
                  disabled={!assinaturaPara.gerente_usuario_id || gerandoAssinatura}
                  className="w-full mt-3 bg-violet-600 text-white rounded-xl py-3 text-[13px] font-semibold disabled:opacity-40">
                  {gerandoAssinatura ? "Gerando…" : assinaturaPara.gerente_usuario_id
                    ? `Gerar QR para ${assinaturaPara.gerente_nome}`
                    : "Vincule um gerente primeiro"}
                </button>
              </div>
            )}

            {assinaturaGerada && (
              <div className="mt-4 space-y-3">
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                  <p className="text-[12px] font-medium text-amber-900">Este token é mostrado somente agora</p>
                  <p className="text-[11px] text-amber-800 mt-0.5">Apresente o QR ao usuário ou copie o link antes de fechar.</p>
                </div>
                {qrAssinatura && (
                  <img src={qrAssinatura} alt="QR para assinar" className="w-64 h-64 mx-auto rounded-xl border border-slate-200 p-2" />
                )}
                <div className="bg-slate-50 rounded-xl p-3">
                  <p className="text-[11px] text-slate-500">Destinatário</p>
                  <p className="text-[13px] font-medium">{assinaturaGerada.usuario?.nome}</p>
                  <p className="text-[11px] text-slate-500 mt-2">Token</p>
                  <code className="block text-[11px] break-all bg-white border border-slate-200 rounded p-2 mt-1">{assinaturaGerada.token}</code>
                  <p className="text-[11px] text-slate-500 mt-2">Expira em {new Date(assinaturaGerada.expiraEm).toLocaleString("pt-BR")}</p>
                </div>
                <button onClick={copiarAssinatura}
                  className="w-full border border-slate-200 rounded-xl py-2.5 text-[12px] font-medium text-slate-700">
                  {copiado === "assinatura" ? "Link copiado" : "Copiar link de assinatura"}
                </button>
              </div>
            )}

            {erro && <p className="text-[12px] text-rose-600 mt-3">{erro}</p>}
          </div>
        </div>
      )}

      {encerrando && (
        <div className="fixed inset-0 z-40 bg-slate-900/55 p-4 overflow-y-auto" onClick={fecharEncerramento}>
          <div className="bg-white rounded-2xl max-w-lg mx-auto mt-10 p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <div className="flex-1">
                <p className="text-[11px] uppercase tracking-wide text-slate-500 font-semibold">Encerrar pedido da unidade</p>
                <p className="text-[16px] font-semibold mt-1">{encerrando.unidade_codigo} · {encerrando.unidade_nome}</p>
                <p className="text-[12px] text-slate-500 leading-relaxed mt-0.5">
                  A requisição vale até a próxima. Encerrar registra que, a partir da data, a unidade não pede mais ninguém.
                </p>
              </div>
              <button onClick={fecharEncerramento} className="text-slate-400 text-xl" aria-label="Fechar">×</button>
            </div>

            {encerradoOk ? (
              <div className="mt-4">
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                  <p className="text-[13px] font-semibold text-emerald-900">Pedido encerrado em {dataBR(encerradoOk.data)}</p>
                  <p className="text-[11.5px] text-emerald-800 mt-1 leading-relaxed">
                    {encerradoOk.concluidos > 0
                      ? `${encerradoOk.concluidos} ${encerradoOk.concluidos === 1 ? "pedido em aberto foi concluído" : "pedidos em aberto foram concluídos"} junto. `
                      : ""}
                    O MMG+ passa a mostrar a unidade sem pedido na próxima leitura (de hora em hora).
                  </p>
                </div>
                <button onClick={fecharEncerramento}
                  className="w-full mt-3 bg-slate-900 text-white rounded-xl py-3 text-[13px] font-semibold">Fechar</button>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {!previa && !erroEnc && <p className="text-[12px] text-slate-400">Conferindo a unidade…</p>}

                {previa && previa.ja_encerrado && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                    <p className="text-[12.5px] font-semibold text-amber-900">O pedido desta unidade já está encerrado nessa data.</p>
                    <p className="text-[11.5px] text-amber-800 mt-0.5">Para reabrir, registre uma requisição nova.</p>
                  </div>
                )}

                {previa && !previa.ja_encerrado && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                    <p className="text-[10.5px] uppercase tracking-wide text-slate-500 font-semibold">O que vai acontecer</p>
                    <p className="text-[12.5px] text-slate-800">
                      {previa.pedido_que_vale
                        ? <>Hoje vale o pedido de <b>{previa.pedido_que_vale.quantidade} {previa.pedido_que_vale.quantidade === 1 ? "pessoa" : "pessoas"}</b>, iniciado em {dataBR(previa.pedido_que_vale.previsao_inicio)}. Ele deixa de valer em {dataBR(dataEnc)}.</>
                        : <>Não achei pedido valendo nessa data. O encerramento fica registrado mesmo assim.</>}
                    </p>
                    {previa.vivos.length > 0 && (
                      <p className="text-[12px] text-slate-600">
                        {previa.vivos.length} {previa.vivos.length === 1 ? "pedido em aberto desta unidade será marcado como concluído" : "pedidos em aberto desta unidade serão marcados como concluídos"}, para a unidade sair da próxima escala.
                      </p>
                    )}
                    {previa.pedidos_futuros > 0 && (
                      <p className="text-[12px] text-amber-800">
                        Atenção: há {previa.pedidos_futuros} {previa.pedidos_futuros === 1 ? "pedido com início" : "pedidos com início"} depois dessa data. Quando {previa.pedidos_futuros === 1 ? "ele começar" : "eles começarem"}, a unidade volta a ter pedido.
                      </p>
                    )}
                    <p className="text-[11.5px] text-slate-500">Nada é apagado. Não é pedida assinatura da unidade.</p>
                  </div>
                )}

                <label className="block">
                  <span className="text-[11.5px] text-slate-600">Encerrar a partir de</span>
                  <input type="date" value={dataEnc}
                    min={previa?.data_minima} max={previa?.data_maxima}
                    onChange={(e) => { setPrevia(null); setErroEnc(""); setDataEnc(e.target.value); }}
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-[13px]" />
                </label>

                <label className="block">
                  <span className="text-[11.5px] text-slate-600">Por que está encerrando?</span>
                  <textarea value={motivoEnc} onChange={(e) => setMotivoEnc(e.target.value)} rows={2} maxLength={500}
                    placeholder="Ex.: fim da safra na unidade; contrato encerrado"
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-[12.5px]" />
                </label>

                {erroEnc && <p className="text-[12px] text-rose-600">{erroEnc}</p>}

                <div className="flex gap-2 flex-wrap">
                  <button onClick={confirmarEncerramento}
                    disabled={salvandoEnc || !previa || previa.ja_encerrado || !dataEnc || motivoEnc.trim().length < 5}
                    className="flex-1 bg-slate-900 text-white rounded-xl py-3 text-[13px] font-semibold disabled:opacity-40">
                    {salvandoEnc ? "Encerrando…" : "Confirmar encerramento"}
                  </button>
                  <button onClick={fecharEncerramento}
                    className="px-4 rounded-xl border border-slate-200 text-[13px] text-slate-600">Voltar</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {timelineId && (
        <LinhaDoTempoRequisicao
          id={timelineId}
          token={token}
          pedir={pedir}
          aoFechar={() => setTimelineId(null)}
        />
      )}

      <p className="text-[11px] text-slate-400">
        Fora do prazo é o pedido que chegou depois do corte da quinzena — a data está nos Critérios.
        O encerramento é a data em que a requisição se encerra para faturamento; o período apurado é o
        que a escala e a folha cobrem.
      </p>
    </div>
  );
}

