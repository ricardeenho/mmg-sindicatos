const express = require('express');
const { consulta } = require('../db');
const { autenticar, autorizar } = require('../middlewares/auth');

const { sqlQuadro, montarQuadro } = require('../lib/quadro');

const router = express.Router();
router.use(autenticar);

/* 16/09/2026 — ESCALA POR QUINZENA E NATUREZA.
   As constantes (14, 5, 5) sairam daqui e sao lidas dos Criterios.
   A escala ganhou NATUREZA: rodizio (bloco de segunda a sexta, fila
   de quem esta ha mais tempo sem sair), inicial (a de outubro: quem
   esta ativo em cada unidade com requisicao, na unidade em que esta,
   a quinzena inteira) ou aditivo (correcao de quinzena em curso).
   A escala nasce das requisicoes da quinzena: o rascunho mostra, por
   unidade, o que foi pedido por funcao e quantos estao ativos. */

const ANC = '(select max(data) from apuracao_dia)';
const n = (x) => Math.trunc(Number(x)) || 0;
/* Data do banco chega como Date com fuso; para o SQL vai so o dia, em texto */
const soData = (d) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

async function criterios() {
  const { rows: [p] } = await consulta('select * from v_janela limit 1');
  if (!p) throw new Error('Criterios do sindicato nao encontrados');
  return p;
}

const podeEscrever = autorizar('admin', 'gestor');

/* 14/12/2026 — ESCALA ADICIONAL (no banco, natureza 'aditivo').
   Reforco ou mudanca no meio de uma quinzena ja publicada: a unidade
   pede hoje, o sindicato publica antes de o trabalho comecar. Tres
   regras, as duas primeiras tambem gravadas no banco (32_escala_adicional.sql):
     1. so vale PARA FRENTE — nenhuma linha comeca antes do dia da publicacao;
     2. tem MOTIVO e aponta a escala da quinzena que complementa;
     3. pode incluir quem ja esta na escala da quinzena: a linha registra
        de onde a pessoa sai. So nao pode a mesma pessoa em duas adicionais
        nos mesmos dias.
   O dia de hoje e o de Brasilia, nao o do servidor (que roda em UTC e
   viraria o dia as 21h). */
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const dataBR = (d) => { const t = soData(d); return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`; };
const protocolo = (id) => String(id).replace(/-/g, '').slice(0, 8).toUpperCase();
const ehRegraDoBanco = (e) => !!(e && e.message && (
  e.message.includes('ja esta na escala') || e.message.includes('so vale para frente')
  || e.message.includes('exige motivo')));

/* A escala da quinzena (nao adicional) publicada que cobre um dia */
async function escalaQueCobre(dia) {
  const { rows: [c] } = await consulta(`
    select id, numero, ano from escalas
     where status = 'publicada' and natureza <> 'aditivo'
       and periodo_inicio <= $1::date and periodo_fim >= $1::date
     order by publicada_em desc limit 1
  `, [dia]);
  return c || null;
}

/* O pedido que originou a escala adicional, com o que a tela precisa */
async function pedidoDaEscala(requisicaoId) {
  if (!requisicaoId) return null;
  const { rows: [r] } = await consulta(`
    select r.id, r.unidade_id, r.unidade_codigo, r.unidade_nome, r.local_nome, r.local_cidade,
           r.quantidade, r.funcoes, r.previsao_inicio, r.previsao_fim, r.status,
           r.solicitante_nome, r.criado_em, r.turno, r.hora_inicio, r.hora_fim,
           rq.adicional, rq.motivo_adicional, r.encerramento, r.quinzena_numero,
           r.quinzena_inicio, r.quinzena_fim, ${sqlQuadro('rq')},
           un.local_id as unidade_local_id, un.setor as unidade_setor,
           exists (select 1 from requisicao_assinaturas a
                    where a.requisicao_id = r.id and a.status = 'assinada') as assinada
      from v_requisicoes r
      join requisicoes rq on rq.id = r.id
      left join unidades un on un.id = r.unidade_id
     where r.id = $1
  `, [requisicaoId]);
  return r ? { ...r, protocolo: protocolo(r.id), quadro: montarQuadro(r) } : null;
}
const quem = (req) => req.usuario.nome || req.usuario.usuario;

async function registrar(escalaId, tipo, descricao, autor) {
  await consulta(
    'insert into escala_eventos (escala_id, tipo, descricao, quem) values ($1,$2,$3,$4)',
    [escalaId, tipo, descricao, autor]
  );
}

/* Requisicoes vivas de uma quinzena, por unidade, com quantos estao
   ativos la (movimento nos ultimos dias_ativo contados do ultimo dia
   apurado). E o que sustenta a escala: pedido x gente. */
async function requisicoesDaQuinzena(inicio, fim, p) {
  const { rows } = await consulta(`
    with anc as (select max(data) as fim from apuracao_dia),
    ativos as (
      select distinct on (a.trabalhador_id) a.trabalhador_id, a.unidade_id
        from apuracao_dia a
       where a.data > (select fim from anc) - ${n(p.dias_ativo)}
       group by a.trabalhador_id, a.unidade_id
       order by a.trabalhador_id, count(*) desc, max(a.data) desc
    ),
    por_unidade as (
      select unidade_id, count(*)::int as ativos from ativos group by unidade_id
    )
    select r.id, r.unidade_id, r.unidade_codigo, r.unidade_nome, r.local_nome, r.local_cidade,
           r.quantidade, r.funcoes, r.tipo, r.status, r.fora_do_prazo, r.aditivo,
           r.previsao_inicio, r.previsao_fim, r.encerramento, r.solicitante_nome,
           coalesce(pu.ativos, 0) as ativos,
           em.id as empresa_id, em.nome as empresa_nome
      from v_requisicoes r
      left join por_unidade pu on pu.unidade_id = r.unidade_id
      left join unidades un on un.id = r.unidade_id
      left join empresas em on em.id = un.empresa_id
     where r.status in ('aberta', 'em_atendimento')
       and r.previsao_inicio <= $2::date and coalesce(r.previsao_fim, date '9999-12-31') >= $1::date
     order by r.unidade_codigo, r.criado_em desc
  `, [inicio, fim]);
  return rows;
}

/* ------------------------------------------------------------------
 * GET /escalas — lista
 * ---------------------------------------------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await consulta(`
      select e.id, e.ano, e.numero, e.titulo, e.periodo_inicio, e.periodo_fim,
             e.status, e.criado_por, e.criado_em, e.publicada_em, e.publicada_por,
             e.cancelada_em, e.cancelada_por, e.motivo_cancelamento,
             e.retifica_id, e.hash_publicacao,
             e.pessoas, e.destinos, e.dias_pessoa, e.retificacoes,
             es.natureza, es.motivo, es.requisicao_id,
             c.numero as complementa_numero, c.ano as complementa_ano,
             r.numero as retifica_numero, r.ano as retifica_ano
        from v_escalas e
        join escalas es on es.id = e.id
        left join escalas r on r.id = e.retifica_id
        left join escalas c on c.id = es.complementa_id
       order by (e.status = 'rascunho') desc, e.periodo_inicio desc, e.criado_em desc
       limit 200
    `);
    res.json(rows);
  } catch (e) { next(e); }
});

/* ------------------------------------------------------------------
 * GET /escalas/quinzenas — as tres quinzenas de referencia (atual,
 * proxima, seguinte), com quantas requisicoes e se ja ha escala.
 * ---------------------------------------------------------------- */
router.get('/quinzenas', async (req, res, next) => {
  try {
    const p = await criterios();
    const { rows } = await consulta(`
      with q1 as (select * from calc_quinzena(current_date, $1)),
           q2 as (select * from calc_quinzena((select quinzena_fim from q1) + 1, $1)),
           q3 as (select * from calc_quinzena((select quinzena_fim from q2) + 1, $1))
      select * from q1 union all select * from q2 union all select * from q3
    `, [p.sindicato_id]);
    const hoje = new Date().toISOString().slice(0, 10);
    for (const [i, q] of rows.entries()) {
      q.posicao = i === 0 ? 'atual' : i === 1 ? 'proxima' : 'seguinte';
      q.corte_passou = soData(q.corte) < hoje;
      const { rows: [c] } = await consulta(`
        select count(*)::int as pedidos, count(distinct unidade_id)::int as unidades,
               coalesce(sum(quantidade),0)::int as pessoas
          from requisicoes
         where quinzena_inicio = $1::date and status in ('aberta','em_atendimento')
      `, [q.quinzena_inicio]);
      Object.assign(q, c);
      const { rows: esc } = await consulta(`
        select id, numero, ano, status, natureza from escalas
         where periodo_inicio = $1::date and periodo_fim = $2::date and status <> 'cancelada'
         order by criado_em
      `, [q.quinzena_inicio, q.quinzena_fim]);
      q.escalas = esc;
    }
    res.json(rows);
  } catch (e) { next(e); }
});

/* ------------------------------------------------------------------
 * GET /escalas/candidatos — a fila, na ordem de quem esta ha mais
 * tempo sem sair. Primeiro criterio, sempre.
 * ---------------------------------------------------------------- */
router.get('/candidatos', async (req, res, next) => {
  try {
    const p = await criterios();
    const { rows } = await consulta(`
      with anc as (select max(data) as fim from apuracao_dia),
      ult_unidade as (
        select u.id, u.local_id, max(a.data) as ultimo
          from unidades u
          left join apuracao_dia a on a.unidade_id = u.id
         group by u.id, u.local_id
      ),
      setores_vivos as (
        select local_id, count(*)::int as n from ult_unidade
         where ultimo > (select fim from anc) - ${n(p.dias_unidade_ativa)}
         group by local_id
      ),
      ja_escalado as (
        select i.trabalhador_id, min(i.data_inicio) as proxima
          from escala_itens i
          join escalas e on e.id = i.escala_id
         where e.status = 'publicada' and e.natureza = 'rodizio'
           and i.data_fim >= (select fim from anc)
         group by i.trabalhador_id
      )
      select f.trabalhador_id, f.codigo, f.nome, f.local_base, f.local_base_id,
             f.dias, f.dias_entressafra, f.dias_fora, f.meta, f.falta,
             round(f.pct_no_local_base)::int as pct_no_local_base,
             f.setores_no_local,
             coalesce(sv.n, 0)::int          as setores_vivos,
             l.cidade                        as cidade,
             ceil(f.falta::numeric / ${n(p.dias_por_mes)})::int as semanas,
             ja.proxima                      as ja_escalado_em
        from v_fila_fixos f
        left join locais        l  on l.id = f.local_base_id
        left join setores_vivos sv on sv.local_id = f.local_base_id
        left join ja_escalado   ja on ja.trabalhador_id = f.trabalhador_id
       order by f.dias_fora asc, f.falta desc, f.dias desc
       limit 300
    `);
    res.json(rows);
  } catch (e) { next(e); }
});

/* ------------------------------------------------------------------
 * GET /escalas/destinos/:localId — para onde esta pessoa pode ir,
 * do mais barato ao mais caro. So unidade VIVA.
 * ---------------------------------------------------------------- */
router.get('/destinos/:localId', async (req, res, next) => {
  try {
    const p = await criterios();
    const { rows } = await consulta(`
      with anc as (select max(data) as fim from apuracao_dia),
      viva as (
        select u.id, u.codigo, u.nome_completo, u.setor, u.local_id,
               max(a.data) as ultimo
          from unidades u
          left join apuracao_dia a on a.unidade_id = u.id
         group by u.id
        having max(a.data) > (select fim from anc) - ${n(p.dias_unidade_ativa)}
      ),
      base as (select id, cidade from locais where id = $1)
      select v.id, v.codigo, v.nome_completo, v.setor,
             l.nome as local, l.cidade,
             (select count(distinct a.trabalhador_id)
                from apuracao_dia a
               where a.unidade_id = v.id
                 and a.data > (select fim from anc) - 30)::int as gente_no_mes,
             jo.dias_bloco,
             case
               when v.local_id = (select id from base)                            then 1
               when l.cidade is not distinct from (select cidade from base)        then 2
               else 3
             end as nivel,
             case
               when v.local_id = (select id from base)                     then 'outro setor, mesmo local'
               when l.cidade is not distinct from (select cidade from base) then 'outro local, mesma cidade'
               else 'outra cidade'
             end as tipo_movimento,
             d.km, d.km_aproximado
        from viva v
        left join locais l on l.id = v.local_id
        left join v_local_jornada jo on jo.local_id = v.local_id
        left join v_local_distancia d
               on d.local_id = $1 and d.destino_id = v.local_id
       order by nivel, d.km nulls last, v.codigo
       limit 60
    `, [req.params.localId]);
    res.json(rows);
  } catch (e) { next(e); }
});

/* 24/11/2026 — MONTAGEM DESTRAVADA.
   A fila continua sendo o primeiro criterio e aparece primeiro. Mas o
   aditivo corrige a quinzena em curso, e a correcao nem sempre esta na
   fila nem nos destinos sugeridos: quem monta precisa achar QUALQUER
   colaborador e QUALQUER unidade ativa. As duas buscas abaixo fazem isso;
   a tela marca o que veio de fora da fila ou de fora das sugestoes. */
const SEM_ACENTO_DE = 'áàâãäéèêëíìîïóòôõöúùûüç';
const SEM_ACENTO_PARA = 'aaaaaeeeeiiiiooooouuuuc';
const liso = (col) => `translate(lower(coalesce(${col}, '')), '${SEM_ACENTO_DE}', '${SEM_ACENTO_PARA}')`;
const termoLiso = (s) => String(s || '').trim().toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[%_\\]/g, '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* GET /escalas/pessoas?busca= — qualquer colaborador, por nome ou codigo */
router.get('/pessoas', async (req, res, next) => {
  try {
    const termo = termoLiso(req.query.busca);
    if (termo.length < 2) return res.json([]);
    const { rows } = await consulta(`
      select t.id as trabalhador_id, t.codigo::text as codigo, t.nome,
             s.local_base_id, l.nome as local_base, l.cidade,
             coalesce(s.dias_fora, 0)::int as dias_fora,
             coalesce(s.falta, 0)::int     as falta,
             coalesce(s.perfil, 'isento')  as perfil,
             coalesce(s.ativo, false)      as ativo
        from trabalhadores t
        left join v_situacao s on s.trabalhador_id = t.id
        left join locais l on l.id = s.local_base_id
       where ${liso('t.nome')} like $1 or t.codigo::text like $2
       order by coalesce(s.ativo, false) desc, t.nome
       limit 40
    `, [`%${termo}%`, `${termo}%`]);
    res.json(rows);
  } catch (e) { next(e); }
});

/* GET /escalas/unidades?busca=&base=<local> — qualquer unidade ativa.
   Com a base informada, diz o tipo de movimento e a distancia. */
router.get('/unidades', async (req, res, next) => {
  try {
    const p = await criterios();
    const termo = termoLiso(req.query.busca);
    if (termo.length < 2) return res.json([]);
    const base = UUID.test(String(req.query.base || '')) ? req.query.base : null;
    const { rows } = await consulta(`
      with anc as (select max(data) as fim from apuracao_dia),
      base as (select id, cidade from locais where id = $2::uuid)
      select u.id, u.codigo, u.nome_completo, u.setor,
             l.nome as local, l.cidade,
             (select count(distinct a.trabalhador_id) from apuracao_dia a
               where a.unidade_id = u.id and a.data > (select fim from anc) - 30)::int as gente_no_mes,
             coalesce((select max(a.data) from apuracao_dia a where a.unidade_id = u.id)
                      > (select fim from anc) - ${n(p.dias_unidade_ativa)}, false) as viva,
             case
               when $2::uuid is null                                         then 3
               when u.local_id = $2::uuid                                    then 1
               when l.cidade is not null
                and l.cidade = (select cidade from base)                     then 2
               else 3
             end as nivel,
             case
               when $2::uuid is null                                         then 'outra unidade'
               when u.local_id = $2::uuid                                    then 'outro setor, mesmo local'
               when l.cidade is not null
                and l.cidade = (select cidade from base)                     then 'outro local, mesma cidade'
               else 'outra cidade'
             end as tipo_movimento,
             d.km, d.km_aproximado
        from unidades u
        left join locais l on l.id = u.local_id
        left join v_local_distancia d on d.local_id = $2::uuid and d.destino_id = u.local_id
       where u.situacao = 'ativa'
         and (u.codigo::text like $3
              or ${liso('u.nome_completo')} like $1 or ${liso('l.nome')} like $1
              or ${liso('l.cidade')} like $1 or ${liso('u.setor')} like $1)
       order by (u.codigo::text = $4) desc, nivel, u.codigo
       limit 25
    `, [`%${termo}%`, base, `${termo}%`, termo]);
    res.json(rows);
  } catch (e) { next(e); }
});

/* ------------------------------------------------------------------
 * GET /escalas/:id — a escala com as linhas, a trilha e, se for
 * rascunho, as requisicoes da quinzena que ela cobre.
 * ---------------------------------------------------------------- */
router.get('/:id', async (req, res, next) => {
  try {
    const p = await criterios();
    const { rows: [e] } = await consulta(`
      select e.*, es.natureza, es.motivo, es.requisicao_id, es.complementa_id,
             c.numero as complementa_numero, c.ano as complementa_ano,
             r.numero as retifica_numero, r.ano as retifica_ano
        from v_escalas e
        join escalas es on es.id = e.id
        left join escalas r on r.id = e.retifica_id
        left join escalas c on c.id = es.complementa_id
       where e.id = $1
    `, [req.params.id]);
    if (!e) return res.status(404).json({ error: 'Escala nao encontrada' });

    const { rows: itens } = await consulta(
      'select * from v_escala_itens where escala_id = $1 order by ordem nulls last, trabalhador_nome',
      [req.params.id]);
    const { rows: eventos } = await consulta(
      'select tipo, descricao, quem, quando from escala_eventos where escala_id = $1 order by quando',
      [req.params.id]);

    const requisicoes = e.status === 'rascunho'
      ? await requisicoesDaQuinzena(soData(e.periodo_inicio), soData(e.periodo_fim), p)
      : [];

    /* escala adicional: de onde cada pessoa sai, e o pedido que a originou */
    if (e.natureza === 'aditivo') {
      const { rows: saidas } = await consulta(`
        select i.id, u.codigo as sai_de_codigo, u.nome_completo as sai_de_nome,
               l.nome as sai_de_local, e2.numero as sai_de_escala_numero, e2.ano as sai_de_escala_ano
          from escala_itens i
          join escala_itens s on s.id = i.sai_de_item_id
          join unidades u on u.id = s.destino_unidade_id
          left join locais l on l.id = u.local_id
          join escalas e2 on e2.id = s.escala_id
         where i.escala_id = $1
      `, [req.params.id]);
      const porId = new Map(saidas.map((s) => [s.id, s]));
      for (const i of itens) Object.assign(i, porId.get(i.id) || {});
    }
    const pedido = await pedidoDaEscala(e.requisicao_id);

    res.json({
      ...e, itens, eventos, requisicoes, pedido, hoje: hojeSP(),
      dias_por_mes: n(p.dias_por_mes),
      antecedencia_divulgacao: n(p.antecedencia_divulgacao),
    });
  } catch (e) { next(e); }
});

/* ------------------------------------------------------------------
 * POST /escalas — abre um rascunho (ainda sem numero)
 * ---------------------------------------------------------------- */
router.post('/', podeEscrever, async (req, res, next) => {
  const { periodo_inicio, periodo_fim, titulo, retifica_id } = req.body || {};
  const motivo = String((req.body || {}).motivo || '').trim();
  const natureza = ['rodizio', 'inicial', 'aditivo'].includes(req.body?.natureza)
    ? req.body.natureza : 'rodizio';
  if (!periodo_inicio || !periodo_fim) {
    return res.status(400).json({ error: 'Informe o periodo da escala' });
  }
  if (periodo_fim < periodo_inicio) {
    return res.status(400).json({ error: 'O fim do periodo vem antes do inicio' });
  }
  if (natureza === 'aditivo') {
    if (motivo.length < 5) {
      return res.status(400).json({ error: 'Escreva o motivo da escala adicional' });
    }
    if (periodo_fim < hojeSP()) {
      return res.status(400).json({ error: 'Escala adicional so vale para frente: o periodo ja terminou' });
    }
  }
  try {
    const complementa = natureza === 'aditivo'
      ? await escalaQueCobre(periodo_inicio < hojeSP() ? hojeSP() : periodo_inicio) : null;
    const { rows: [e] } = await consulta(`
      insert into escalas (sindicato_id, ano, periodo_inicio, periodo_fim,
                           titulo, retifica_id, criado_por, natureza, motivo, complementa_id)
      values ((select id from sindicatos order by criado_em limit 1),
              extract(year from $1::date)::int, $1, $2, $3, $4, $5, $6, $7, $8)
      returning id, ano, periodo_inicio, periodo_fim, titulo, status, retifica_id, natureza
    `, [periodo_inicio, periodo_fim, titulo || null, retifica_id || null, quem(req), natureza,
        natureza === 'aditivo' ? motivo : null, complementa ? complementa.id : null]);

    const nomes = { rodizio: 'Rascunho de escala de rodizio aberto',
                    inicial: 'Rascunho de escala inicial aberto (sem rodizio, linha de base)',
                    aditivo: `Rascunho de escala adicional aberto — motivo: ${motivo}` };
    await registrar(e.id, 'criada',
      retifica_id ? 'Rascunho aberto como retificacao' : nomes[natureza], quem(req));
    res.status(201).json(e);
  } catch (e) { next(e); }
});

/* ------------------------------------------------------------------
 * POST /escalas/adicional/:requisicaoId — 14/12/2026
 * Abre o rascunho da escala adicional A PARTIR DO PEDIDO: unidade,
 * datas e motivo ja vem amarrados; quem atende so escolhe as pessoas.
 * Se ja existe rascunho para este pedido, devolve o mesmo.
 * ---------------------------------------------------------------- */
router.post('/adicional/:requisicaoId', podeEscrever, async (req, res, next) => {
  try {
    if (!UUID.test(req.params.requisicaoId)) return res.status(400).json({ error: 'Pedido invalido' });
    const r = await pedidoDaEscala(req.params.requisicaoId);
    if (!r) return res.status(404).json({ error: 'Requisicao nao encontrada' });
    if (r.status === 'cancelada' || r.status === 'atendida') {
      return res.status(409).json({ error: 'Este pedido ja foi encerrado. Reabra o pedido ou faca um novo.' });
    }

    const { rows: [ja] } = await consulta(
      "select id from escalas where requisicao_id = $1 and natureza = 'aditivo' and status = 'rascunho' order by criado_em desc limit 1",
      [r.id]);
    if (ja) return res.json({ id: ja.id, existente: true });

    const hoje = hojeSP();
    const pedidoInicio = soData(r.previsao_inicio);
    const inicio = pedidoInicio < hoje ? hoje : pedidoInicio;
    let fim = r.previsao_fim ? soData(r.previsao_fim) : null;
    if (!fim || (!r.adicional && fim > inicio)) {
      /* pedido sem fim, ou pedido de quinzena inteira: a adicional cobre ate o fim da quinzena do inicio */
      const { rows: [q] } = await consulta(
        'select quinzena_fim from calc_quinzena($1::date, (select id from sindicatos order by criado_em limit 1))', [inicio]);
      const fimQ = q ? soData(q.quinzena_fim) : inicio;
      fim = !fim || fim > fimQ ? fimQ : fim;
    }
    if (fim < inicio) {
      return res.status(409).json({ error: `O periodo deste pedido terminou em ${dataBR(fim)}. Escala adicional so vale para frente.` });
    }

    const motivo = (r.adicional
      ? `Reforço pedido pela unidade${r.motivo_adicional ? ': ' + r.motivo_adicional : ''}`
      : 'Pedido da unidade recebido com a escala da quinzena já publicada')
      + ` (pedido ${r.protocolo}, de ${r.solicitante_nome})`;
    const complementa = await escalaQueCobre(inicio);

    const { rows: [e] } = await consulta(`
      insert into escalas (sindicato_id, ano, periodo_inicio, periodo_fim, titulo,
                           criado_por, natureza, motivo, requisicao_id, complementa_id)
      values ((select id from sindicatos order by criado_em limit 1),
              extract(year from $1::date)::int, $1, $2, $3, $4, 'aditivo', $5, $6, $7)
      returning id
    `, [inicio, fim, `Reforço · ${r.unidade_codigo}`, quem(req), motivo, r.id,
        complementa ? complementa.id : null]);

    await registrar(e.id, 'criada',
      `Rascunho de escala adicional aberto a partir do pedido ${r.protocolo} (${r.quantidade} pessoa(s) para ${r.unidade_codigo})`,
      quem(req));
    if (r.status === 'aberta') {
      await consulta("update requisicoes set status = 'em_atendimento' where id = $1 and status = 'aberta'", [r.id]);
    }
    res.status(201).json({ id: e.id, existente: false });
  } catch (e) { next(e); }
});

/* PATCH /escalas/:id/motivo — so rascunho de escala adicional */
router.patch('/:id/motivo', podeEscrever, async (req, res, next) => {
  const motivo = String((req.body || {}).motivo || '').trim();
  if (motivo.length < 5) return res.status(400).json({ error: 'Escreva o motivo da escala adicional' });
  try {
    const { rows: [e] } = await consulta(`
      update escalas set motivo = $2
       where id = $1 and status = 'rascunho' and natureza = 'aditivo'
      returning id
    `, [req.params.id, motivo]);
    if (!e) return res.status(409).json({ error: 'So o rascunho de escala adicional aceita motivo' });
    /* a trilha nao pode impedir a gravacao do motivo */
    await registrar(e.id, 'motivo', `Motivo registrado: ${motivo}`, quem(req)).catch(() => {});
    res.json({ id: e.id, motivo });
  } catch (e) { next(e); }
});

/* ------------------------------------------------------------------
 * POST /escalas/:id/gerar-inicial
 * Escala inicial: para cada unidade com requisicao viva na quinzena,
 * inclui quem esta ativo la, na propria unidade, a quinzena inteira.
 * Nao e rodizio — e o retrato de onde cada um esta, publicado com
 * data e autor. Quem ja esta na escala nao entra de novo.
 * ---------------------------------------------------------------- */
router.post('/:id/gerar-inicial', podeEscrever, async (req, res, next) => {
  try {
    const p = await criterios();
    const { rows: [e] } = await consulta(
      'select id, status, natureza, periodo_inicio, periodo_fim from escalas where id = $1',
      [req.params.id]);
    if (!e) return res.status(404).json({ error: 'Escala nao encontrada' });
    if (e.status !== 'rascunho') return res.status(409).json({ error: 'Esta escala nao e mais um rascunho' });
    if (e.natureza !== 'inicial') {
      return res.status(400).json({ error: 'So a escala inicial e gerada a partir dos ativos' });
    }

    const { rows: [c] } = await consulta(`
      with anc as (select max(data) as fim from apuracao_dia),
      ativos as (
        select distinct on (a.trabalhador_id) a.trabalhador_id, a.unidade_id
          from apuracao_dia a
         where a.data > (select fim from anc) - ${n(p.dias_ativo)}
         group by a.trabalhador_id, a.unidade_id
         order by a.trabalhador_id, count(*) desc, max(a.data) desc
      ),
      req as (
        select distinct on (r.unidade_id) r.id, r.unidade_id
          from requisicoes r
         where r.status in ('aberta','em_atendimento')
           and r.previsao_inicio <= $3::date and coalesce(r.previsao_fim, date '9999-12-31') >= $2::date
         order by r.unidade_id, r.criado_em desc
      ),
      inserido as (
        insert into escala_itens
          (escala_id, trabalhador_id, origem_local_id, destino_unidade_id,
           data_inicio, data_fim, requisicao_id, motivo, ordem)
        select $1, at.trabalhador_id, u.local_id, at.unidade_id, $2::date, $3::date, rq.id,
               'escala inicial: permanece na unidade onde esta ativo',
               row_number() over (order by u.codigo, at.trabalhador_id)
                 + (select coalesce(max(ordem),0) from escala_itens where escala_id = $1)
          from ativos at
          join unidades u on u.id = at.unidade_id
          join req rq on rq.unidade_id = at.unidade_id
         where not exists (select 1 from escala_itens i
                            where i.escala_id = $1 and i.trabalhador_id = at.trabalhador_id)
        returning 1
      )
      select count(*)::int as n from inserido
    `, [e.id, soData(e.periodo_inicio), soData(e.periodo_fim)]);

    await registrar(e.id, 'gerada',
      `Escala inicial gerada com ${c.n} pessoas ativas nas unidades com requisicao`, quem(req));
    res.json({ incluidos: c.n });
  } catch (e) {
    if (e && e.message && e.message.includes('ja esta na escala')) {
      return res.status(409).json({ error: e.message });
    }
    next(e);
  }
});

/* ------------------------------------------------------------------
 * POST /escalas/:id/itens — inclui uma pessoa
 * ---------------------------------------------------------------- */
router.post('/:id/itens', podeEscrever, async (req, res, next) => {
  const { trabalhador_id, destino_unidade_id, data_inicio, data_fim,
          origem_local_id, requisicao_id, motivo, observacoes } = req.body || {};
  if (!trabalhador_id || !destino_unidade_id || !data_inicio || !data_fim) {
    return res.status(400).json({ error: 'Faltam a pessoa, o destino ou as datas' });
  }
  try {
    const p = await criterios();
    const { rows: [e] } = await consulta(
      'select status, natureza, requisicao_id from escalas where id = $1', [req.params.id]);
    if (!e) return res.status(404).json({ error: 'Escala nao encontrada' });
    if (e.status !== 'rascunho') {
      return res.status(409).json({ error: 'Esta escala nao e mais um rascunho' });
    }

    const dias = Math.round(
      (new Date(data_fim) - new Date(data_inicio)) / 86400000) + 1;
    if (dias < 1) return res.status(400).json({ error: 'As datas estao invertidas' });
    const limite = n(p.dias_por_mes);
    if (e.natureza === 'rodizio' && dias > limite) {
      return res.status(400).json({
        error: `O bloco de rodizio vai de segunda a sexta, no maximo ${limite} dias. Este tem ${dias}.`,
      });
    }

    /* escala adicional: so para frente, e a linha diz de onde a pessoa sai */
    let saiDe = null;
    if (e.natureza === 'aditivo') {
      const hoje = hojeSP();
      if (String(data_inicio).slice(0, 10) < hoje) {
        return res.status(400).json({
          error: `Escala adicional so vale para frente: o inicio (${dataBR(data_inicio)}) e anterior a hoje (${dataBR(hoje)}).`,
        });
      }
      const { rows: [s] } = await consulta(`
        select i.id, i.destino_unidade_id, u.local_id, u.codigo, x.numero, x.ano,
               i.data_inicio, i.data_fim
          from escala_itens i
          join escalas x on x.id = i.escala_id
          join unidades u on u.id = i.destino_unidade_id
         where i.trabalhador_id = $1 and x.status = 'publicada' and x.natureza <> 'aditivo'
           and i.data_inicio <= $3::date and i.data_fim >= $2::date
         order by x.publicada_em desc, i.data_inicio desc
         limit 1
      `, [trabalhador_id, data_inicio, data_fim]);
      saiDe = s || null;
      if (saiDe && saiDe.destino_unidade_id === destino_unidade_id
          && soData(saiDe.data_inicio) <= String(data_inicio).slice(0, 10)
          && soData(saiDe.data_fim) >= String(data_fim).slice(0, 10)) {
        return res.status(409).json({
          error: `Esta pessoa ja esta escalada nesta mesma unidade nesses dias (Escala ${saiDe.numero}/${saiDe.ano}). Reforco e gente a mais: escolha outra pessoa.`,
        });
      }
    }

    const { rows: [i] } = await consulta(`
      insert into escala_itens
        (escala_id, trabalhador_id, origem_local_id, destino_unidade_id,
         data_inicio, data_fim, requisicao_id, motivo, observacoes, ordem, sai_de_item_id)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,
              (select coalesce(max(ordem),0)+1 from escala_itens where escala_id = $1), $10)
      returning id
    `, [req.params.id, trabalhador_id, (saiDe ? saiDe.local_id : null) || origem_local_id || null,
        destino_unidade_id, data_inicio, data_fim,
        requisicao_id || e.requisicao_id || null, motivo || null, observacoes || null,
        saiDe ? saiDe.id : null]);

    const { rows: [linha] } = await consulta(
      'select * from v_escala_itens where id = $1', [i.id]);
    await registrar(req.params.id, 'item-incluido',
      `${linha.trabalhador_nome || linha.trabalhador_codigo} para ${linha.destino_codigo}`, quem(req));
    res.status(201).json(linha);
  } catch (e) {
    if (e && e.message && e.message.includes('ja esta na escala')) {
      return res.status(409).json({ error: e.message });
    }
    next(e);
  }
});

/* DELETE /escalas/:id/itens/:itemId */
router.delete('/:id/itens/:itemId', podeEscrever, async (req, res, next) => {
  try {
    const { rows: [linha] } = await consulta(
      'select * from v_escala_itens where id = $1 and escala_id = $2',
      [req.params.itemId, req.params.id]);
    if (!linha) return res.status(404).json({ error: 'Linha nao encontrada' });

    await consulta('delete from escala_itens where id = $1', [req.params.itemId]);
    await registrar(req.params.id, 'item-removido',
      `${linha.trabalhador_nome || linha.trabalhador_codigo} retirado`, quem(req));
    res.json({ removido: true });
  } catch (e) {
    if (e && e.message && e.message.includes('ja foi publicada')) {
      return res.status(409).json({ error: e.message });
    }
    next(e);
  }
});

/* ------------------------------------------------------------------
 * POST /escalas/:id/publicar — o rascunho vira documento
 * ---------------------------------------------------------------- */
router.post('/:id/publicar', podeEscrever, async (req, res, next) => {
  try {
    const { rows: [e] } = await consulta(
      'select id, sindicato_id, ano, status, natureza, motivo, requisicao_id, complementa_id, periodo_inicio from escalas where id = $1',
      [req.params.id]);
    if (!e) return res.status(404).json({ error: 'Escala nao encontrada' });
    if (e.status !== 'rascunho') {
      return res.status(409).json({ error: 'So rascunho pode ser publicado' });
    }
    /* 14/12/2026 — a escala comum (rodizio, inicial) so o administrador publica,
       como ja e na escala da quinzena. A adicional o Gestor MMG publica: e para
       amanha, e nao pode depender de uma pessoa so. */
    if (e.natureza !== 'aditivo' && req.usuario.perfil !== 'admin') {
      return res.status(403).json({
        error: 'So o administrador publica esta escala. O Gestor MMG publica a escala adicional.',
      });
    }

    const { rows: [c] } = await consulta(
      'select count(*)::int as n from escala_itens where escala_id = $1', [e.id]);
    if (c.n === 0) {
      return res.status(400).json({ error: 'Escala vazia. Inclua ao menos uma pessoa antes de publicar.' });
    }

    /* 14/12/2026 — escala adicional: motivo, so para frente, e ninguem em
       duas adicionais no mesmo dia. O banco repete as duas primeiras. */
    if (e.natureza === 'aditivo') {
      const hoje = hojeSP();
      if (String(e.motivo || '').trim().length < 5) {
        return res.status(400).json({ error: 'Escreva o motivo da escala adicional antes de publicar.' });
      }
      const { rows: velhas } = await consulta(`
        select coalesce(t.nome, t.codigo::text) as quem, i.data_inicio
          from escala_itens i join trabalhadores t on t.id = i.trabalhador_id
         where i.escala_id = $1 and i.data_inicio < $2::date
         order by i.data_inicio limit 5
      `, [e.id, hoje]);
      if (velhas.length) {
        return res.status(400).json({
          error: `Escala adicional so vale para frente. Hoje e ${dataBR(hoje)} e ha linha comecando antes: `
            + velhas.map((v) => `${v.quem} (${dataBR(v.data_inicio)})`).join(', ')
            + '. Tire a linha e inclua de novo a partir de hoje.',
        });
      }
      const { rows: choques } = await consulta(`
        select coalesce(t.nome, t.codigo::text) as quem, x.numero, x.ano
          from escala_itens i
          join trabalhadores t on t.id = i.trabalhador_id
          join escala_itens o on o.trabalhador_id = i.trabalhador_id and o.escala_id <> i.escala_id
                             and o.data_inicio <= i.data_fim and o.data_fim >= i.data_inicio
          join escalas x on x.id = o.escala_id and x.status = 'publicada' and x.natureza = 'aditivo'
         where i.escala_id = $1
         limit 5
      `, [e.id]);
      if (choques.length) {
        return res.status(409).json({
          error: 'Ha gente ja publicada em outra escala adicional nos mesmos dias: '
            + choques.map((v) => `${v.quem} (Escala ${v.numero}/${v.ano})`).join(', ')
            + '. Uma pessoa nao pode ficar em dois lugares no mesmo dia.',
        });
      }
      if (!e.complementa_id) {
        const cobre = await escalaQueCobre(soData(e.periodo_inicio) < hoje ? hoje : soData(e.periodo_inicio));
        if (cobre) await consulta('update escalas set complementa_id = $2 where id = $1', [e.id, cobre.id]);
      }
    }

    const { rows: [pub] } = await consulta(`
      update escalas set
        numero          = proximo_numero_escala(sindicato_id, ano),
        status          = 'publicada',
        publicada_em    = now(),
        publicada_por   = $2,
        hash_publicacao = hash_da_escala($1)
       where id = $1
      returning id, ano, numero, publicada_em, publicada_por, hash_publicacao
    `, [e.id, quem(req)]);

    const nat = { rodizio: 'de rodizio', inicial: 'inicial (linha de base, sem rodizio)', aditivo: 'adicional' }[e.natureza] || '';
    await registrar(e.id, 'publicada',
      `Escala ${pub.numero}/${pub.ano} ${nat} publicada com ${c.n} pessoas`
      + (e.natureza === 'aditivo' ? ` — motivo: ${e.motivo}` : ''), quem(req));

    /* a adicional e para amanha: as convocacoes saem junto com a publicacao.
       Se falhar, a escala continua publicada e o botao da tela gera depois. */
    let convocacoes = null;
    if (e.natureza === 'aditivo') {
      try {
        const { rows: [g] } = await consulta(
          'select gerar_convocacoes($1, $2) as criadas', [e.id, quem(req)]);
        convocacoes = g ? g.criadas : null;
        if (convocacoes > 0) {
          await registrar(e.id, 'convocacao', `${convocacoes} convocações geradas na publicação`, quem(req));
        }
      } catch (erroConv) {
        console.error('Convocacoes da escala adicional nao geradas:', erroConv.message);
      }
    }
    res.json({ ...pub, convocacoes });
  } catch (e) {
    if (ehRegraDoBanco(e)) return res.status(400).json({ error: e.message });
    next(e);
  }
});

/* ------------------------------------------------------------------
 * POST /escalas/:id/cancelar — unica mudanca possivel depois de publicada
 * ---------------------------------------------------------------- */
router.post('/:id/cancelar', podeEscrever, async (req, res, next) => {
  const motivo = String((req.body || {}).motivo || '').trim();
  if (motivo.length < 5) {
    return res.status(400).json({ error: 'Escreva o motivo do cancelamento' });
  }
  try {
    const { rows: [e] } = await consulta(`
      update escalas set status = 'cancelada', cancelada_em = now(),
                         cancelada_por = $2, motivo_cancelamento = $3
       where id = $1 and status in ('rascunho','publicada')
      returning id, status, numero, ano
    `, [req.params.id, quem(req), motivo]);
    if (!e) return res.status(404).json({ error: 'Escala nao encontrada ou ja cancelada' });

    await registrar(e.id, 'cancelada', motivo, quem(req));
    res.json(e);
  } catch (e) { next(e); }
});

/* DELETE /escalas/:id — so rascunho, e some sem deixar numero */
router.delete('/:id', podeEscrever, async (req, res, next) => {
  try {
    const { rows: [e] } = await consulta(
      'select status from escalas where id = $1', [req.params.id]);
    if (!e) return res.status(404).json({ error: 'Escala nao encontrada' });
    if (e.status !== 'rascunho') {
      return res.status(409).json({ error: 'So rascunho pode ser descartado. Publicada, cancele com motivo.' });
    }
    await consulta('delete from escalas where id = $1', [req.params.id]);
    res.json({ descartado: true });
  } catch (e) { next(e); }
});

/* ------------------------------------------------------------------
 * GET /escalas/:id/conferir — o hash ainda bate?
 * ---------------------------------------------------------------- */
router.get('/:id/conferir', async (req, res, next) => {
  try {
    const { rows: [e] } = await consulta(`
      select numero, ano, status, hash_publicacao,
             hash_da_escala(id) as hash_agora
        from escalas where id = $1
    `, [req.params.id]);
    if (!e) return res.status(404).json({ error: 'Escala nao encontrada' });
    res.json({ ...e, integra: e.hash_publicacao === e.hash_agora });
  } catch (e) { next(e); }
});

module.exports = router;