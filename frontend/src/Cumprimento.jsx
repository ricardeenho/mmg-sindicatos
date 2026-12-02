import { useState, useEffect, useMemo } from "react";

/* 02/12/2026 — CUMPRIMENTO DO RODÍZIO
   O que foi proposto (linha de rodízio de escala publicada) ao lado do que
   aconteceu (Ponto importado). Só leitura. Serve para o dia a dia do gestor
   e como comprovação do rodízio perante a fiscalização. */

const SITUACOES = {
  cumpriu:     { t: "Cumpriu",            cor: "bg-teal-50 text-teal-700 border-teal-200",     ponto: "bg-teal-500",   d: "Trabalhou no destino todos os dias previstos." },
  parcial:     { t: "Cumpriu em parte",   cor: "bg-amber-50 text-amber-700 border-amber-200",   ponto: "bg-amber-500",  d: "Trabalhou no destino, mas menos dias que o previsto." },
  nao_cumpriu: { t: "Não cumpriu",        cor: "bg-rose-50 text-rose-700 border-rose-200",      ponto: "bg-rose-500",   d: "Nenhum dia no destino dentro do período." },
  recusou:     { t: "Recusou",            cor: "bg-slate-100 text-slate-700 border-slate-300",  ponto: "bg-slate-500",  d: "Recusou a convocação e não foi ao destino." },
  andamento:   { t: "Em andamento",       cor: "bg-sky-50 text-sky-700 border-sky-200",         ponto: "bg-sky-500",    d: "O período ainda não terminou no Ponto importado." },
  aguardando:  { t: "Aguardando o Ponto", cor: "bg-white text-slate-500 border-slate-200",      ponto: "bg-slate-300",  d: "O Ponto desses dias ainda não foi importado." },
};
const ORDEM = ["cumpriu", "parcial", "nao_cumpriu", "recusou", "andamento", "aguardando"];
const RESPOSTAS = { aceita: "Aceitou", recusada: "Recusou", vista: "Viu, não respondeu", enviada: "Não abriu", pendente: "Não abriu" };

const liso = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const cap = (s) => String(s || "").toLowerCase().replace(/(^|[\s./-])\S/g, (c) => c.toUpperCase());
const dataBR = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");
const dataBRa = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "");

/* a quinzena a que a linha pertence, pelo primeiro dia do período */
function quinzenaDe(d) {
  const [a, m, dia] = d.split("-").map(Number);
  const q = dia <= 15 ? 1 : 2;
  const fim = q === 1 ? 15 : new Date(a, m, 0).getDate();
  return {
    k: `${a}-${String(m).padStart(2, "0")}-${q}`,
    t: `${q}ª quinzena · ${String(q === 1 ? 1 : 16).padStart(2, "0")}/${String(m).padStart(2, "0")} a ${fim}/${String(m).padStart(2, "0")}/${a}`,
  };
}

function baixarCsv(nome, linhas) {
  const esc = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
  const cab = ["Escala", "Código", "Colaborador", "Origem", "Destino", "Setor", "Cidade do destino", "Início", "Fim",
    "Resposta", "Motivo da recusa", "Dias previstos", "Dias no destino", "Outro setor do mesmo local", "Onde mais trabalhou", "Situação", "Gestor MMG"];
  const corpo = linhas.map((r) => [
    r.numero ? `${String(r.numero).padStart(3, "0")}/${r.ano}` : "", r.codigo, r.nome,
    [r.origem_codigo, r.origem_nome].filter(Boolean).join(" "), `${r.destino_codigo} ${r.destino_nome || ""}`, r.destino_setor, r.destino_cidade,
    dataBRa(r.data_inicio), dataBRa(r.data_fim), RESPOSTAS[r.resposta] || "Sem convocação", r.motivo_recusa,
    r.previstos, r.dias_destino, r.dias_mesmo_local, (r.outros || []).map((o) => `${o.codigo} (${o.dias}d)`).join(" | "),
    SITUACOES[r.situacao]?.t, r.gestor,
  ].map(esc).join(";"));
  const blob = new Blob(["﻿" + [cab.map(esc).join(";"), ...corpo].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const campo = "border border-slate-200 rounded-lg px-2.5 py-2 text-[12.5px] bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500";

export default function Cumprimento({ token, pedir }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState("");
  const [quinzena, setQuinzena] = useState("");
  const [situacao, setSituacao] = useState("");
  const [busca, setBusca] = useState("");
  const [destino, setDestino] = useState("");
  const [gestor, setGestor] = useState("");
  const [aberta, setAberta] = useState(null);

  useEffect(() => {
    let vivo = true;
    pedir("/cumprimento", token)
      .then((r) => { if (vivo) setDados(r); })
      .catch((e) => { if (vivo) setErro(e.message); });
    return () => { vivo = false; };
  }, [token, pedir]);

  const itens = dados?.itens || [];

  const quinzenas = useMemo(() => {
    const m = new Map();
    for (const r of itens) { const q = quinzenaDe(r.data_inicio); if (!m.has(q.k)) m.set(q.k, q.t); }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [itens]);

  /* abre na quinzena mais recente que o Ponto já alcançou; senão, na mais recente */
  useEffect(() => {
    if (quinzena || !quinzenas.length) return;
    const comPonto = quinzenas.find(([k]) => itens.some((r) => quinzenaDe(r.data_inicio).k === k && r.situacao !== "aguardando"));
    setQuinzena((comPonto || quinzenas[0])[0]);
  }, [quinzenas, itens, quinzena]);

  const daQuinzena = useMemo(
    () => itens.filter((r) => quinzena === "todas" || quinzenaDe(r.data_inicio).k === quinzena), [itens, quinzena]);

  const destinos = useMemo(() => {
    const m = new Map();
    for (const r of daQuinzena) m.set(r.destino_codigo, `${r.destino_codigo} · ${cap(r.destino_nome)}`);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "pt-BR", { numeric: true }));
  }, [daQuinzena]);
  const gestores = useMemo(
    () => [...new Set(daQuinzena.map((r) => r.gestor).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")), [daQuinzena]);

  const semSituacao = useMemo(() => {
    const t = liso(busca);
    return daQuinzena.filter((r) =>
      (!destino || r.destino_codigo === destino) &&
      (!gestor || r.gestor === gestor) &&
      (!t || liso(r.nome).includes(t) || String(r.codigo).includes(t)));
  }, [daQuinzena, busca, destino, gestor]);

  const contagem = useMemo(() => {
    const c = Object.fromEntries(ORDEM.map((k) => [k, 0]));
    for (const r of semSituacao) c[r.situacao] = (c[r.situacao] || 0) + 1;
    return c;
  }, [semSituacao]);

  const visiveis = useMemo(() => semSituacao.filter((r) => !situacao || r.situacao === situacao), [semSituacao, situacao]);

  const apurados = contagem.cumpriu + contagem.parcial + contagem.nao_cumpriu + contagem.recusou;
  const taxa = apurados ? Math.round((contagem.cumpriu / apurados) * 100) : null;
  const filtrando = busca || destino || gestor || situacao;

  if (erro) return <div className="bg-white rounded-xl border border-rose-200 p-6 text-[13px] text-rose-700">{erro}</div>;
  if (!dados) return <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-[13px] text-slate-400">Carregando o cumprimento do rodízio…</div>;

  return (
    <div className="space-y-4">
      {/* cabeçalho */}
      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="flex items-start gap-3 flex-wrap">
          <div className="flex-1 min-w-[260px]">
            <p className="text-[15px] font-semibold">Cumprimento do rodízio</p>
            <p className="text-[12px] text-slate-500 mt-1 max-w-[640px]">
              Cada linha é um rodízio proposto numa escala publicada. Ao lado, o que o Ponto registrou:
              quantos dias a pessoa trabalhou no destino dentro do período.
            </p>
          </div>
          <div className="text-right">
            <p className="text-[10.5px] uppercase tracking-wider text-slate-500">Ponto importado até</p>
            <p className="text-[15px] font-semibold tabular-nums">{dados.ponto_ate ? dataBRa(dados.ponto_ate) : "—"}</p>
          </div>
        </div>

        <div className="flex gap-2 flex-wrap items-center mt-4">
          <select value={quinzena} onChange={(e) => { setQuinzena(e.target.value); setDestino(""); setGestor(""); }} className={`${campo} font-medium`}>
            {quinzenas.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            <option value="todas">Todas as quinzenas carregadas</option>
          </select>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Colaborador ou código…" className={`${campo} flex-1 min-w-[180px]`} />
          <select value={destino} onChange={(e) => setDestino(e.target.value)} className={`${campo} max-w-[230px]`}>
            <option value="">Todos os destinos</option>
            {destinos.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
          {gestores.length > 0 && (
            <select value={gestor} onChange={(e) => setGestor(e.target.value)} className={`${campo} max-w-[200px]`}>
              <option value="">Todos os gestores</option>
              {gestores.map((g) => <option key={g} value={g}>{cap(g)}</option>)}
            </select>
          )}
          {filtrando && (
            <button onClick={() => { setBusca(""); setDestino(""); setGestor(""); setSituacao(""); }} className="text-[12px] text-teal-700 font-semibold">Limpar</button>
          )}
          <button onClick={() => baixarCsv(`cumprimento-rodizio-${quinzena || "todas"}.csv`, visiveis)} disabled={!visiveis.length}
            className="ml-auto border border-slate-300 rounded-lg px-3 py-2 text-[12.5px] font-semibold bg-white hover:border-slate-400 disabled:opacity-40">
            Baixar planilha
          </button>
        </div>
      </div>

      {/* resumo: cada cartão também filtra */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {ORDEM.map((k) => {
          const s = SITUACOES[k]; const ativo = situacao === k;
          return (
            <button key={k} onClick={() => setSituacao(ativo ? "" : k)} title={s.d}
              className={`text-left rounded-xl border p-3 transition bg-white ${ativo ? "border-slate-900 ring-1 ring-slate-900" : "border-slate-200 hover:border-slate-400"}`}>
              <span className="flex items-center gap-1.5 text-[11px] text-slate-600">
                <span className={`w-2 h-2 rounded-full ${s.ponto}`} />{s.t}
              </span>
              <span className="block text-[22px] font-semibold tabular-nums leading-tight mt-1">{contagem[k]}</span>
            </button>
          );
        })}
      </div>

      {taxa != null && (
        <p className="text-[12px] text-slate-600 px-1">
          Dos <b>{apurados}</b> rodízios já apurados pelo Ponto, <b>{contagem.cumpriu}</b> foram cumpridos por inteiro (<b>{taxa}%</b>).
          {contagem.andamento + contagem.aguardando > 0 && <> Outros {contagem.andamento + contagem.aguardando} ainda dependem do Ponto.</>}
        </p>
      )}

      {/* a lista */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        {itens.length === 0 ? (
          <p className="p-10 text-center text-[13px] text-slate-500">
            Ainda não há rodízio proposto em escala publicada neste período.
          </p>
        ) : visiveis.length === 0 ? (
          <p className="p-10 text-center text-[13px] text-slate-500">Nenhum rodízio com esse filtro.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead>
                <tr className="text-left text-[10.5px] uppercase tracking-wider text-slate-500 border-b border-slate-200 bg-slate-50/70">
                  <th className="px-4 py-2.5 font-semibold">Colaborador</th>
                  <th className="px-3 py-2.5 font-semibold">De onde · para onde</th>
                  <th className="px-3 py-2.5 font-semibold">Período</th>
                  <th className="px-3 py-2.5 font-semibold">Resposta</th>
                  <th className="px-3 py-2.5 font-semibold">No destino</th>
                  <th className="px-4 py-2.5 font-semibold">Situação</th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map((r) => {
                  const s = SITUACOES[r.situacao]; const ab = aberta === r.id;
                  const semPonto = r.situacao === "aguardando";
                  return [
                    <tr key={r.id} onClick={() => setAberta(ab ? null : r.id)}
                      className={`border-b border-slate-100 cursor-pointer ${ab ? "bg-slate-50" : "hover:bg-slate-50/60"}`}>
                      <td className="px-4 py-2.5">
                        <span className="font-semibold">{cap(r.nome) || "Sem nome"}</span>
                        <span className="block text-[11px] text-slate-500 tabular-nums">{r.codigo}</span>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="text-slate-500">{r.origem_codigo ? `${r.origem_codigo} ` : ""}{cap(r.origem_nome) || "—"}</span>
                        <span className="block"><span className="text-slate-400">→ </span><b>{r.destino_codigo}</b> {cap(r.destino_nome)}{r.destino_setor ? ` · ${cap(r.destino_setor)}` : ""}</span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">{dataBR(r.data_inicio)} a {dataBR(r.data_fim)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{RESPOSTAS[r.resposta] || "Sem convocação"}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                        {semPonto ? <span className="text-slate-400">—</span> : <><b>{r.dias_destino}</b> de {r.previstos} {r.previstos === 1 ? "dia" : "dias"}</>}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${s.cor}`}>{s.t}</span>
                      </td>
                    </tr>,
                    ab && (
                      <tr key={`${r.id}-d`} className="border-b border-slate-100 bg-slate-50">
                        <td colSpan={6} className="px-4 pb-3.5 pt-0.5">
                          <div className="grid sm:grid-cols-3 gap-x-6 gap-y-2 text-[12px]">
                            <div>
                              <p className="text-[10.5px] uppercase tracking-wider text-slate-500">Proposto em</p>
                              <p>
                                {r.numero ? <>Escala <b>{String(r.numero).padStart(3, "0")}/{r.ano}</b>{r.natureza === "aditivo" ? " (aditivo)" : ""}</> : "Escala sem número"}
                                {r.publicada_em && <span className="text-slate-500"> · publicada em {dataBRa(r.publicada_em.slice(0, 10))} às {r.publicada_em.slice(11, 16)}</span>}
                              </p>
                              {r.gestor && <p className="text-slate-500">Gestor MMG: {cap(r.gestor)}</p>}
                            </div>
                            <div>
                              <p className="text-[10.5px] uppercase tracking-wider text-slate-500">O que o Ponto mostra</p>
                              {semPonto ? (
                                <p className="text-slate-500">O Ponto desses dias ainda não foi importado.</p>
                              ) : (
                                <>
                                  <p><b>{r.dias_destino}</b> {r.dias_destino === 1 ? "dia" : "dias"} na {r.destino_codigo}, de {r.previstos} {r.previstos === 1 ? "previsto" : "previstos"} (segunda a sexta).</p>
                                  {r.dias_mesmo_local > 0 && <p className="text-amber-700">{r.dias_mesmo_local} {r.dias_mesmo_local === 1 ? "dia" : "dias"} em outro setor do mesmo local.</p>}
                                  {r.situacao === "andamento" && <p className="text-slate-500">Contado só até {dataBRa(dados.ponto_ate)}.</p>}
                                </>
                              )}
                            </div>
                            <div>
                              <p className="text-[10.5px] uppercase tracking-wider text-slate-500">Onde mais trabalhou no período</p>
                              {(r.outros || []).length === 0
                                ? <p className="text-slate-500">{semPonto ? "—" : "Em nenhuma outra unidade."}</p>
                                : r.outros.map((o) => <p key={o.codigo}><b>{o.codigo}</b> {cap(o.nome)} · {o.dias} {o.dias === 1 ? "dia" : "dias"}</p>)}
                              {r.motivo_recusa && <p className="text-slate-500 mt-1">Motivo da recusa: {r.motivo_recusa}</p>}
                            </div>
                          </div>
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-[11px] text-slate-500 px-1">
        Mostrando {visiveis.length} de {daQuinzena.length} rodízios propostos. Clique numa linha para ver o detalhe.
        “Cumpriu” exige presença no destino em todos os dias previstos, de segunda a sexta; feriado no período aparece como “em parte”.
      </p>
    </div>
  );
}
