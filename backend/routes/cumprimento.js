const express = require('express');
const { consulta } = require('../db');
const { autenticar } = require('../middlewares/auth');

/* 02/12/2026 — CUMPRIMENTO DO RODÍZIO.
   Uma tela só de leitura que põe lado a lado o que foi PROPOSTO (a linha de
   rodízio de uma escala publicada) e o que ACONTECEU (o Ponto importado).
   É a comprovação que a fiscalização cobrou: não basta escalar, é preciso
   mostrar que o rodízio se realizou — ou por que não.

   Proposto  = escala_itens de escala publicada, de rodízio ou aditivo, cuja
               linha manda a pessoa para outra unidade (tipo 'rodizio').
   Aconteceu = apuracao_dia da mesma pessoa, no mesmo período:
               dias na unidade de destino, dias em outro setor do mesmo local
               e dias em qualquer outra unidade (para explicar o que houve).

   Dias previstos = segundas a sextas do período. O Ponto só responde até o
   último dia importado; o que passa disso fica "aguardando o Ponto". */

const router = express.Router();
router.use(autenticar);

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const hojeBrasilia = () => new Date(Date.now() - 3 * 3600 * 1000);
const iso = (d) => d.toISOString().slice(0, 10);

function situacaoDe(r, pontoAte) {
  const previstos = Math.max(r.previstos, 1);
  if (pontoAte && pontoAte >= r.data_fim && r.dias_destino >= previstos) return 'cumpriu';
  if (r.resposta === 'recusada' && r.dias_destino === 0) return 'recusou';
  if (!pontoAte || pontoAte < r.data_inicio) return 'aguardando';
  if (pontoAte < r.data_fim) return 'andamento';
  if (r.dias_destino > 0) return 'parcial';
  return 'nao_cumpriu';
}

/* GET /cumprimento?de=AAAA-MM-DD&ate=AAAA-MM-DD
   Sem datas: dos últimos 75 dias até 20 dias à frente. */
router.get('/', async (req, res, next) => {
  try {
    const hoje = hojeBrasilia();
    const de = DATA.test(req.query.de || '') ? req.query.de : iso(new Date(hoje.getTime() - 75 * 86400000));
    const ate = DATA.test(req.query.ate || '') ? req.query.ate : iso(new Date(hoje.getTime() + 20 * 86400000));
    if (ate < de) return res.status(400).json({ error: 'A data final vem antes da inicial.' });

    const { rows: [p] } = await consulta(
      "select to_char(max(data), 'YYYY-MM-DD') as ate from apuracao_dia");
    const pontoAte = (p && p.ate) || null;

    const { rows } = await consulta(`
      with itens as (
        select i.id, i.escala_id, i.trabalhador_id, i.destino_unidade_id, i.origem_local_id,
               i.data_inicio, i.data_fim, i.troca_id,
               e.numero, e.ano, e.natureza, e.publicada_em,
               coalesce(c.status, cp.status) as resposta,
               coalesce(c.motivo_recusa, cp.motivo_recusa) as motivo_recusa_cod,
               case when tr.id is null then null
                    when tr.a_trabalhador_id = i.trabalhador_id then tr.a_unidade_id
                    else tr.b_unidade_id end as origem_unidade_id
          from escala_itens i
          join escalas e on e.id = i.escala_id
          left join lateral (
            select c1.status, c1.motivo_recusa from convocacoes c1
             where c1.escala_item_id = i.id order by c1.criado_em desc limit 1) c on true
          left join convocacoes cp on cp.id = i.convocacao_previa_id
          left join rodizio_trocas tr on tr.id = i.troca_id
         where e.status = 'publicada'
           and e.natureza <> 'inicial'
           and coalesce(i.tipo, 'rodizio') = 'rodizio'
           and i.data_fim >= $1::date and i.data_inicio <= $2::date
      )
      select it.id, it.escala_id, it.numero, it.ano, it.natureza,
             to_char(it.publicada_em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI') as publicada_em,
             to_char(it.data_inicio, 'YYYY-MM-DD') as data_inicio,
             to_char(it.data_fim, 'YYYY-MM-DD')    as data_fim,
             t.codigo::text as codigo, t.nome,
             u.codigo::text as destino_codigo, u.setor as destino_setor,
             coalesce(l.nome, u.nome_completo) as destino_nome,
             coalesce(l.cidade, u.cidade)      as destino_cidade,
             uo.codigo::text as origem_codigo,
             coalesce(lo.nome, lou.nome, uo.nome_completo) as origem_nome,
             coalesce(lo.cidade, lou.cidade, uo.cidade)    as origem_cidade,
             g.nome as gestor,
             it.resposta, mr.nome as motivo_recusa,
             (select count(*) from generate_series(it.data_inicio, it.data_fim, interval '1 day') d
               where extract(isodow from d) < 6)::int as previstos,
             (select count(distinct a.data) from apuracao_dia a
               where a.trabalhador_id = it.trabalhador_id and a.unidade_id = it.destino_unidade_id
                 and a.data between it.data_inicio and it.data_fim)::int as dias_destino,
             (select count(distinct a.data) from apuracao_dia a
                join unidades ux on ux.id = a.unidade_id
               where a.trabalhador_id = it.trabalhador_id and a.unidade_id <> it.destino_unidade_id
                 and u.local_id is not null and ux.local_id = u.local_id
                 and a.data between it.data_inicio and it.data_fim)::int as dias_mesmo_local,
             coalesce((select json_agg(json_build_object('codigo', x.codigo, 'nome', x.nome, 'dias', x.dias)
                                       order by x.dias desc, x.codigo)
                from (select ux.codigo::text as codigo, coalesce(lx.nome, ux.nome_completo) as nome,
                             count(distinct a.data)::int as dias
                        from apuracao_dia a
                        join unidades ux on ux.id = a.unidade_id
                        left join locais lx on lx.id = ux.local_id
                       where a.trabalhador_id = it.trabalhador_id and a.unidade_id <> it.destino_unidade_id
                         and a.data between it.data_inicio and it.data_fim
                       group by ux.codigo, coalesce(lx.nome, ux.nome_completo)) x), '[]'::json) as outros
        from itens it
        join trabalhadores t on t.id = it.trabalhador_id
        join unidades u on u.id = it.destino_unidade_id
        left join locais l on l.id = u.local_id
        left join locais lo on lo.id = it.origem_local_id
        left join unidades uo on uo.id = it.origem_unidade_id
        left join locais lou on lou.id = uo.local_id
        left join unidade_gestor_mmg ug on ug.unidade_id = it.origem_unidade_id
        left join usuarios g on g.id = ug.usuario_id
        left join motivos_recusa mr on mr.codigo = it.motivo_recusa_cod
       order by it.data_inicio desc, u.codigo, t.nome
       limit 4000
    `, [de, ate]);

    const itens = rows.map((r) => ({ ...r, situacao: situacaoDe(r, pontoAte) }));
    res.json({ de, ate, ponto_ate: pontoAte, itens });
  } catch (e) { next(e); }
});

module.exports = router;
module.exports.situacaoDe = situacaoDe;
