/* 14/12/2026 — QUADRO DA UNIDADE depois de um pedido adicional.
   A unidade pede "2 a mais"; a requisicao adicional registra o reforco (2)
   e o sistema mostra o quadro que passa a valer a partir daquela data:
   o pedido vigente da unidade (ex.: 10) + reforcos anteriores ainda em
   vigor + este reforco = 12. Quando nao ha pedido vigente, a base e quem
   esta escalado la em escala publicada.

   sqlQuadro('rq') devolve tres colunas calculadas para uma linha de
   requisicoes com o alias dado; montarQuadro() junta tudo para a tela. */
const sqlQuadro = (a) => `
  case when ${a}.adicional then (
    select b.quantidade from requisicoes b
     where b.unidade_id = ${a}.unidade_id and not b.adicional and b.status <> 'cancelada'
       and b.previsao_inicio <= ${a}.previsao_inicio
       and coalesce(b.previsao_fim, date '9999-12-31') >= ${a}.previsao_inicio
     order by b.criado_em desc limit 1) end as quadro_pedido_vigente,
  case when ${a}.adicional then (
    select coalesce(sum(o.quantidade), 0)::int from requisicoes o
     where o.unidade_id = ${a}.unidade_id and o.adicional and o.status <> 'cancelada'
       and o.id <> ${a}.id and o.criado_em < ${a}.criado_em
       and o.previsao_inicio <= ${a}.previsao_inicio
       and coalesce(o.previsao_fim, o.previsao_inicio) >= ${a}.previsao_inicio) end as quadro_reforcos_anteriores,
  case when ${a}.adicional then (
    select count(distinct i.trabalhador_id)::int
      from escala_itens i join escalas x on x.id = i.escala_id
     where x.status = 'publicada' and x.natureza <> 'aditivo'
       and i.destino_unidade_id = ${a}.unidade_id
       and i.data_inicio <= ${a}.previsao_inicio and i.data_fim >= ${a}.previsao_inicio) end as quadro_escalados`;

function montarQuadro(r) {
  if (!r || !r.adicional) return null;
  const temPedido = r.quadro_pedido_vigente != null;
  const base = temPedido ? Number(r.quadro_pedido_vigente) : Number(r.quadro_escalados || 0);
  const anteriores = Number(r.quadro_reforcos_anteriores || 0);
  const reforco = Number(r.quantidade || 0);
  return {
    base,
    origem_base: temPedido ? 'pedido' : 'escala',   // de onde veio a base
    reforcos_anteriores: anteriores,
    reforco,
    total: base + anteriores + reforco,
  };
}

module.exports = { sqlQuadro, montarQuadro };
