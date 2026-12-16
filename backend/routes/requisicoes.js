const express = require('express');
const { consulta, pool } = require('../db');
const { autenticar, autorizar } = require('../middlewares/auth');
const { registrarEvento, ipReq, navegadorReq, atorReq } = require('../lib/auditoria');
const { sqlQuadro, montarQuadro } = require('../lib/quadro');

const router = express.Router();

/* 16/09/2026 — REQUISICAO POR QUINZENA.
   A unidade pede para uma quinzena (1 a 15 ou 16 ao fim) ou faz um
   pedido avulso com inicio e fim. O banco calcula quinzena, corte,
   encerramento (a data que dispara o relogio do art. 6 da Lei
   12.023), fora_do_prazo e aditivo. A quantidade passou a ser por
   funcao (as sete da CCT, cada uma com o inciso do art. 2 ao lado);
   o total e a soma, mantida pelo banco. Os criterios (dias de corte,
   encerramento, unidade viva) vem de v_janela, nao de constantes. */

const ANC = '(select max(data) from apuracao_dia)';
const ACENTOS_DE = 'áàâãäéèêëíìîïóòôõöúùûüç';
const ACENTOS_PARA = 'aaaaaeeeeiiiiooooouuuuc';
const semAcento = (campo) => `translate(lower(${campo}), '${ACENTOS_DE}', '${ACENTOS_PARA}')`;
const n = (x) => Math.trunc(Number(x)) || 0;
/* 27/09/2026 — data do banco chega como objeto Date; para comparar e
   para o SQL vai so o dia, em texto (String(Date) daria "Thu Oct 01..."
   e a conferencia da quinzena nunca batia: pedido por quinzena era
   recusado com "Quinzena invalida"). */
const soData = (d) => (d instanceof Date ? d.toISOString() : String(d || '')).slice(0, 10);

async function criterios() {
  const { rows: [p] } = await consulta('select * from v_janela limit 1');
  if (!p) throw new Error('Criterios do sindicato nao encontrados');
  return p;
}

/* As tres quinzenas que interessam a quem pede: a atual (para pedido
   avulso ou aditivo), a proxima e a seguinte. Cada uma com corte,
   encerramento e se o corte ja passou. */
async function quinzenas(sindicatoId) {
  const { rows } = await consulta(`
    with q1 as (select * from calc_quinzena(current_date, $1)),
         q2 as (select * from calc_quinzena((select quinzena_fim from q1) + 1, $1)),
         q3 as (select * from calc_quinzena((select quinzena_fim from q2) + 1, $1))
    select * from q1 union all select * from q2 union all select * from q3
  `, [sindicatoId]);
  return rows.map((q, i) => ({
    ...q,
    posicao: i === 0 ? 'atual' : i === 1 ? 'proxima' : 'seguinte',
    corte_passou: !!q.corte && soData(q.corte) < new Date().toISOString().slice(0, 10),
  }));
}

async function funcoesRef() {
  const { rows } = await consulta(
    'select codigo, nome, inciso, base from funcoes_ref where ativa order by ordem, nome');
  return rows;
}

/* ------------------------------------------------------------------
 * MOTIVOS DE CANCELAMENTO (14/09/2026) — lista fechada de proposito.
 * ---------------------------------------------------------------- */
const MOTIVOS_CANCELAMENTO = {
  engano:        'Foi engano \u2014 n\u00e3o era para ter pedido',
  duplicado:     'Duplicado \u2014 j\u00e1 havia esse pedido',
  nao_precisa:   'N\u00e3o precisa mais',
  outro_caminho: 'Resolvido por outro caminho',
  outro:         'Outro',
};

/* Freio simples para o endereco publico — nao e seguranca, e so para
   um engano de dedo ou um robo bobo nao encher a tabela. */
const LIMITE_POR_HORA = Math.max(20, Math.min(5000, Number(process.env.REQUISICOES_LIMITE_POR_HORA || 200)));
const envios = new Map();

function passouDoLimite(chave) {
  const agora = Date.now();
  const umaHora = 60 * 60 * 1000;
  const lista = (envios.get(chave) || []).filter((t) => agora - t < umaHora);
  if (lista.length >= LIMITE_POR_HORA) return true;
  lista.push(agora);
  envios.set(chave, lista);
  if (envios.size > 5000) envios.clear();
  return false;
}

const ipDe = (req) =>
  (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
  req.socket?.remoteAddress || '';

const protocolo = (id) => String(id).replace(/-/g, '').slice(0, 8).toUpperCase();

/* ==================================================================
 * PARTE PUBLICA — sem login, so pelo token do link
 * ================================================================ */

async function acharLink(token) {
  const { rows: [l] } = await consulta(`
    select lp.id, lp.sindicato_id, lp.unidade_id, lp.ativo,
           u.codigo as unidade_codigo, u.nome_completo as unidade_nome,
           lo.nome as local_nome, lo.cidade as local_cidade
      from links_publicos lp
      left join unidades u  on u.id = lp.unidade_id
      left join locais   lo on lo.id = u.local_id
     where lp.token = $1 and lp.tipo = 'requisicao'
  `, [token]);
  return l;
}

/* GET /requisicoes/publico/:token */
router.get('/publico/:token', async (req, res, next) => {
  try {
    const l = await acharLink(req.params.token);
    if (!l || !l.ativo) return res.status(404).json({ error: 'Link invalido ou desativado' });

    const { rows: atividades } = await consulta(`
      select codigo, nome, exige_nr from atividades_ref
       where ativa order by ordem, nome
    `);

    res.json({
      valido: true,
      unidade: l.unidade_id
        ? { id: l.unidade_id, codigo: l.unidade_codigo, nome: l.unidade_nome,
            local: l.local_nome, cidade: l.local_cidade }
        : null,
      atividades,
      funcoes: await funcoesRef(),
      quinzenas: await quinzenas(l.sindicato_id),
    });
  } catch (e) { next(e); }
});

/* GET /requisicoes/publico/:token/unidades?q=376 */
router.get('/publico/:token/unidades', async (req, res, next) => {
  try {
    const l = await acharLink(req.params.token);
    if (!l || !l.ativo) return res.status(404).json({ error: 'Link invalido ou desativado' });

    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json([]);
    const p = await criterios();

    const { rows } = await consulta(`
      with achou as (
        select u.id, u.codigo, u.nome_completo, u.setor,
               lo.nome as local, lo.cidade,
               (u.codigo = $1) as exato
          from unidades u
          left join locais lo on lo.id = u.local_id
         where u.codigo like $1 || '%'
            or ${semAcento('u.nome_completo')} like '%' || ${semAcento('$1')} || '%'
            or ${semAcento('coalesce(lo.nome,\'\')')} like '%' || ${semAcento('$1')} || '%'
         order by exato desc, u.codigo
         limit 40
      )
      select a.*,
             coalesce((select max(x.data) from apuracao_dia x where x.unidade_id = a.id)
                      > ${ANC} - ${n(p.dias_unidade_ativa)}, false) as viva
        from achou a
    `, [q]);

    rows.sort((a, b) =>
      (b.viva - a.viva) || (b.exato - a.exato) || String(a.codigo).localeCompare(String(b.codigo)));
    res.json(rows.slice(0, 20));
  } catch (e) { next(e); }
});

/* POST /requisicoes/publico/:token — grava o pedido
 * corpo: { unidade_id, tipo: 'quinzena'|'avulsa',
 *          quinzena_inicio (se quinzena) | previsao_inicio + previsao_fim (se avulsa),
 *          funcoes: [{ funcao, quantidade }], atividades, observacoes, ... } */
router.post('/publico/:token', async (req, res, next) => {
  try {
    const l = await acharLink(req.params.token);
    if (!l || !l.ativo) return res.status(404).json({ error: 'Link invalido ou desativado' });

    const ip = ipDe(req);
    const chaveLimite = `${l.id}:${ip}`;
    if (passouDoLimite(chaveLimite)) {
      return res.status(429).json({
        error: 'Limite temporario atingido para este link. Tente novamente em alguns minutos ou fale com o sindicato.',
      });
    }

    const b = req.body || {};
    const unidadeId = l.unidade_id || b.unidade_id;
    if (!unidadeId) return res.status(400).json({ error: 'Escolha a unidade' });

    /* 14/12/2026 — PEDIDO ADICIONAL: reforco no meio da quinzena, pedido hoje
       para amanha. E um pedido avulso (tem inicio e fim) com motivo, e NAO
       conta como fora do prazo — o banco cuida disso (32_escala_adicional.sql). */
    const adicional = b.adicional === true;
    const tipo = adicional || b.tipo === 'avulsa' ? 'avulsa' : 'quinzena';
    const motivoAdicional = String(b.motivo_adicional || '').trim().slice(0, 500);
    if (adicional && motivoAdicional.length < 5) {
      return res.status(400).json({ error: 'Diga em poucas palavras o motivo do reforco' });
    }

    /* funcoes: lista fechada, quantidade inteira >= 1 */
    const ref = await funcoesRef();
    const validas = new Set(ref.map((f) => f.codigo));
    const funcoes = [];
    for (const f of Array.isArray(b.funcoes) ? b.funcoes : []) {
      const qtd = parseInt(f?.quantidade, 10);
      if (!validas.has(f?.funcao)) return res.status(400).json({ error: 'Funcao desconhecida' });
      if (!Number.isInteger(qtd) || qtd < 1 || qtd > 200) {
        return res.status(400).json({ error: 'Quantidade por funcao deve ser de 1 a 200' });
      }
      funcoes.push({ funcao: f.funcao, quantidade: qtd });
    }
    let quantidade = funcoes.reduce((a, f) => a + f.quantidade, 0);
    if (!funcoes.length) {
      quantidade = parseInt(b.quantidade, 10);
      if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 200) {
        return res.status(400).json({ error: 'Informe quantas pessoas por funcao' });
      }
    }
    if (quantidade > 400) return res.status(400).json({ error: 'Quantidade total acima do limite' });

    /* datas: por quinzena, o sistema fixa inicio e fim; avulsa, quem pede informa */
    let inicioTxt, fimTxt;
    if (tipo === 'quinzena') {
      if (!b.quinzena_inicio) return res.status(400).json({ error: 'Escolha a quinzena' });
      const { rows: [q] } = await consulta(
        'select * from calc_quinzena($1::date, $2)', [b.quinzena_inicio, l.sindicato_id]);
      if (!q || soData(q.quinzena_inicio) !== soData(b.quinzena_inicio)) {
        return res.status(400).json({ error: 'Quinzena invalida: use o primeiro dia dela' });
      }
      inicioTxt = soData(q.quinzena_inicio);
      fimTxt = soData(q.quinzena_fim);
    } else {
      if (!b.previsao_inicio || !b.previsao_fim) {
        return res.status(400).json({ error: adicional ? 'Informe de quando ate quando e o reforco' : 'Pedido avulso precisa de inicio e fim' });
      }
      inicioTxt = b.previsao_inicio; fimTxt = b.previsao_fim;
      if (fimTxt < inicioTxt) return res.status(400).json({ error: 'O fim vem antes do inicio' });
      /* o reforco fecha como os outros pedidos: fica dentro de UM periodo apurado
         (a quinzena) e se encerra na data de encerramento dela (22 / 7). */
      if (adicional) {
        const { rows: [qa] } = await consulta(
          'select * from calc_quinzena($1::date, $2)', [inicioTxt, l.sindicato_id]);
        if (qa && fimTxt > soData(qa.quinzena_fim)) {
          const f = soData(qa.quinzena_fim);
          return res.status(400).json({
            error: `O reforco vai ate o fim da quinzena (${f.slice(8, 10)}/${f.slice(5, 7)}). Para os dias seguintes, o pedido entra na requisicao da proxima quinzena.`,
          });
        }
      }
    }

    const inicio = new Date(inicioTxt + 'T12:00:00');
    if (Number.isNaN(inicio.getTime())) return res.status(400).json({ error: 'Data de inicio invalida' });
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const umAno = new Date(hoje); umAno.setFullYear(umAno.getFullYear() + 1);
    if (inicio < new Date(hoje.getTime() - 86400000)) {
      return res.status(400).json({ error: 'A data de inicio nao pode estar no passado' });
    }
    if (inicio > umAno) return res.status(400).json({ error: 'A data de inicio esta longe demais' });

    /* 14/09/2026 — a trava das 48 horas caiu: o pedido ENTRA, e o que
       chega depois do corte fica marcado como fora do prazo, para o
       registro se formar e a cobranca ser por escrito. */

    const nome = String(b.solicitante_nome || '').trim();
    if (nome.length < 3) return res.status(400).json({ error: 'Informe seu nome' });

    const atividades = Array.isArray(b.atividades) ? b.atividades : [];
    if (atividades.length) {
      const { rows: ok } = await consulta(
        'select codigo from atividades_ref where ativa and codigo = any($1::text[])', [atividades]);
      if (ok.length !== atividades.length) return res.status(400).json({ error: 'Atividade desconhecida' });
    }

    const { rows: [u] } = await consulta('select id from unidades where id = $1', [unidadeId]);
    if (!u) return res.status(400).json({ error: 'Unidade nao encontrada' });

    const { rows: [r] } = await consulta(`
      insert into requisicoes
        (sindicato_id, unidade_id, quantidade, previsao_inicio, previsao_fim,
         turno, hora_inicio, hora_fim, atividades, observacoes,
         solicitante_nome, solicitante_fone, solicitante_tipo,
         origem_link, ip, navegador, tipo, adicional, motivo_adicional)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
      returning id
    `, [
      l.sindicato_id, unidadeId, quantidade, inicioTxt, fimTxt,
      b.turno || null, b.hora_inicio || null, b.hora_fim || null,
      atividades, (b.observacoes || '').trim() || null,
      nome, (b.solicitante_fone || '').replace(/\D/g, '') || null,
      b.solicitante_tipo === 'mmg' ? 'mmg' : 'unidade',
      l.id, ip, (req.headers['user-agent'] || '').slice(0, 300), tipo,
      adicional, adicional ? motivoAdicional : null,
    ]);

    for (const f of funcoes) {
      await consulta(
        'insert into requisicao_funcoes (requisicao_id, funcao, quantidade) values ($1,$2,$3)',
        [r.id, f.funcao, f.quantidade]);
    }

    await consulta('update links_publicos set ultimo_uso_em = now() where id = $1', [l.id]);

    const { rows: [v] } = await consulta(`
      select r.quantidade, r.dias_antecedencia, r.urgente, r.tipo, r.quinzena_numero, r.quinzena_inicio,
             r.quinzena_fim, r.corte, r.encerramento, r.fora_do_prazo, r.aditivo, r.funcoes,
             rq.adicional, ${sqlQuadro('rq')}
        from v_requisicoes r join requisicoes rq on rq.id = r.id where r.id = $1`, [r.id]);

    await registrarEvento({
      tipo: 'requisicao_criada',
      titulo: adicional ? 'Requisição adicional criada' : 'Requisição criada',
      descricao: adicional
        ? `Pedido adicional de ${quantidade} pessoa(s) — motivo: ${motivoAdicional}`
        : `Pedido de ${quantidade} pessoa(s)`,
      ator: nome,
      requisicaoId: r.id,
      entidadeTipo: 'requisicao',
      entidadeId: r.id,
      unidadeId,
      ip,
      navegador: navegadorReq(req),
      dados: {
        quantidade,
        tipo,
        adicional,
        fora_do_prazo: !!v?.fora_do_prazo,
        quinzena_inicio: v?.quinzena_inicio || null,
      },
      chaveUnica: `requisicao_criada:${r.id}`,
    });

    res.status(201).json({ protocolo: protocolo(r.id), ...v, adicional, quadro: montarQuadro(v) });
  } catch (e) { next(e); }
});

/* ==================================================================
 * PARTE PRIVADA — painel
 * ================================================================ */

/* GET /requisicoes?status=aberta&quinzena=2026-10-01 */
router.get('/', autenticar, async (req, res, next) => {
  try {
    const status = req.query.status;
    const quinzena = String(req.query.quinzena || '').slice(0, 10);
    const q = String(req.query.q || '').trim();
    const de = String(req.query.de || '').slice(0, 10);
    const ate = String(req.query.ate || '').slice(0, 10);
    const assinatura = String(req.query.assinatura || '').trim();

    const onde = [];
    const params = [];
    if (['aberta', 'em_atendimento', 'atendida', 'cancelada'].includes(status)) {
      params.push(status); onde.push(`r.status = $${params.length}`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(quinzena)) {
      params.push(quinzena); onde.push(`r.quinzena_inicio = $${params.length}::date`);
    }
    if (q) {
      params.push(`%${q}%`);
      const p = `$${params.length}`;
      onde.push(`(
        r.id::text ilike ${p}
        or coalesce(r.unidade_codigo,'') ilike ${p}
        or coalesce(r.unidade_nome,'') ilike ${p}
        or coalesce(r.local_cidade,'') ilike ${p}
        or coalesce(r.solicitante_nome,'') ilike ${p}
      )`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(de)) {
      params.push(de); onde.push(`r.criado_em::date >= $${params.length}::date`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(ate)) {
      params.push(ate); onde.push(`r.criado_em::date <= $${params.length}::date`);
    }
    if (assinatura === 'pendente') {
      onde.push(`exists (
        select 1 from requisicao_assinaturas a
         where a.requisicao_id = r.id
           and a.status = 'pendente'
           and a.expira_em >= now()
      )`);
    } else if (assinatura === 'assinada') {
      onde.push(`exists (
        select 1 from requisicao_assinaturas a
         where a.requisicao_id = r.id and a.status = 'assinada'
      )`);
    } else if (assinatura === 'expirada') {
      onde.push(`exists (
        select 1 from requisicao_assinaturas a
         where a.requisicao_id = r.id
           and a.status = 'pendente'
           and a.expira_em < now()
      )`);
    } else if (assinatura === 'sem_assinatura') {
      onde.push(`not exists (
        select 1 from requisicao_assinaturas a
         where a.requisicao_id = r.id
      )`);
    }
    const { rows } = await consulta(`
      select r.id, r.quantidade, r.previsao_inicio, r.previsao_fim, r.turno,
             r.hora_inicio, r.hora_fim, r.atividades, r.observacoes,
             r.solicitante_nome, r.solicitante_fone, r.solicitante_tipo,
             r.dias_antecedencia, r.urgente, r.status,
             r.atendida_em, r.atendida_por, r.atendida_obs, r.criado_em,
             r.unidade_codigo, r.unidade_nome, r.unidade_setor,
             r.local_nome, r.local_cidade, r.atividades_de_risco,
             r.tipo, r.quinzena_numero, r.quinzena_inicio, r.quinzena_fim, r.corte,
             r.encerramento, r.fora_do_prazo, r.aditivo, r.funcoes,
             rq.adicional, rq.motivo_adicional, ${sqlQuadro('rq')},
             rq.unidade_id,
             coalesce((to_jsonb(rq)->>'encerra_pedido')::boolean, false) as encerra_pedido,
             coalesce((
               select json_agg(json_build_object(
                 'id', ea.id, 'numero', ea.numero, 'ano', ea.ano, 'status', ea.status,
                 'periodo_inicio', ea.periodo_inicio, 'periodo_fim', ea.periodo_fim
               ) order by ea.criado_em)
                 from escalas ea
                where ea.requisicao_id = r.id and ea.natureza = 'aditivo' and ea.status <> 'cancelada'
             ), '[]'::json) as escalas_adicionais,
             (select usr.id
                from unidade_gerentes ug
                join usuarios usr on usr.id = ug.usuario_id
               where ug.unidade_id = r.unidade_id and usr.ativo) as gerente_usuario_id,
             (select usr.nome
                from unidade_gerentes ug
                join usuarios usr on usr.id = ug.usuario_id
               where ug.unidade_id = r.unidade_id and usr.ativo) as gerente_nome,
             (select usr.usuario
                from unidade_gerentes ug
                join usuarios usr on usr.id = ug.usuario_id
               where ug.unidade_id = r.unidade_id and usr.ativo) as gerente_usuario,
             (select array_agg(ar.nome order by ar.ordem)
                from atividades_ref ar where ar.codigo = any(r.atividades)) as atividades_nomes,
             coalesce((
               select json_agg(json_build_object(
                 'id', a.id,
                 'usuario_id', a.usuario_id,
                 'assinante_nome', au.nome,
                 'assinante_usuario', au.usuario,
                 'status', case when a.status = 'pendente' and a.expira_em < now() then 'expirada' else a.status end,
                 'criado_em', a.criado_em,
                 'expira_em', a.expira_em,
                 'assinada_em', a.assinada_em,
                 'validation_code', a.validation_code
               ) order by a.criado_em desc)
                 from requisicao_assinaturas a
                 join usuarios au on au.id = a.usuario_id
                where a.requisicao_id = r.id
             ), '[]'::json) as assinaturas
        from v_requisicoes r
        join requisicoes rq on rq.id = r.id
        ${onde.length ? 'where ' + onde.join(' and ') : ''}
       order by (r.status = 'aberta') desc, r.fora_do_prazo desc, r.urgente desc,
                r.quinzena_inicio, r.previsao_inicio, r.criado_em desc
       limit 500
    `, params);
    for (const linha of rows) linha.quadro = montarQuadro(linha);
    res.json(rows);
  } catch (e) { next(e); }
});

/* GET /requisicoes/resumo — cartao do painel e selo na aba */
router.get('/resumo', autenticar, async (req, res, next) => {
  try {
    const { rows: [r] } = await consulta(`
      select count(*) filter (where status = 'aberta')::int                       as abertas,
             count(*) filter (where status = 'aberta' and urgente)::int           as urgentes,
             count(*) filter (where status = 'aberta' and fora_do_prazo)::int     as fora_do_prazo,
             coalesce(sum(quantidade) filter (where status = 'aberta'),0)::int    as vagas_abertas,
             count(*) filter (where criado_em > now() - interval '30 days')::int  as ultimos_30_dias,
             round(avg(dias_antecedencia) filter
                   (where criado_em > now() - interval '90 days'))::int           as antecedencia_media
        from requisicoes
    `);
    res.json(r);
  } catch (e) { next(e); }
});

/* GET /requisicoes/quinzenas — as tres quinzenas de referencia, com
 * quantas requisicoes abertas cada uma ja tem. Serve a tela de Escalas. */
router.get('/quinzenas', autenticar, async (req, res, next) => {
  try {
    const p = await criterios();
    const lista = await quinzenas(p.sindicato_id);
    for (const q of lista) {
      const { rows: [c] } = await consulta(`
        select count(*)::int as pedidos,
               count(distinct unidade_id)::int as unidades,
               coalesce(sum(quantidade),0)::int as pessoas
          from requisicoes
         where quinzena_inicio = $1::date and status in ('aberta','em_atendimento')
      `, [q.quinzena_inicio]);
      Object.assign(q, c);
    }
    res.json(lista);
  } catch (e) { next(e); }
});

/* GET /requisicoes/funcoes — a lista da CCT com o inciso da lei */
router.get('/funcoes', autenticar, async (req, res, next) => {
  try { res.json(await funcoesRef()); } catch (e) { next(e); }
});

/* GET /requisicoes/motivos */
router.get('/motivos', autenticar, async (req, res) => {
  res.json(Object.entries(MOTIVOS_CANCELAMENTO).map(([codigo, rotulo]) => ({ codigo, rotulo })));
});

/* ------------------------------------------------------------------
 * 15/12/2026 — ENCERRAR O PEDIDO DA UNIDADE.
 * No MMG+ a requisicao vale ate a proxima; quem encerra e uma
 * requisicao de ZERO pessoas. Ninguem digita zero no formulario: o
 * botao "Encerrar pedido da unidade" grava essa requisicao, com data,
 * motivo e quem encerrou. Ela ja nasce concluida (status atendida),
 * entao nao entra em escala nem na contagem de abertas, e nao pede
 * assinatura da unidade. Os pedidos ainda vivos da unidade, iniciados
 * ate a data, sao concluidos junto — senao continuariam puxando a
 * unidade para a escala do rodizio. Nada e apagado; para reabrir,
 * basta uma requisicao nova.
 * ---------------------------------------------------------------- */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const maisDias = (texto, dias) => {
  const d = new Date(texto + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};
const dataValida = (t) => /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(new Date(t + 'T12:00:00Z').getTime())
  && new Date(t + 'T12:00:00Z').toISOString().slice(0, 10) === t;
const brDeISO = (t) => `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`;
const DIAS_ENCERRAR_ATRAS = 60;
const DIAS_ENCERRAR_FRENTE = 60;

/* O que vale na unidade em uma data: o pedido mais recente ja iniciado,
   nao cancelado e que nao seja reforco — a mesma regra do MMG+. */
async function pedidoQueVale(executor, unidadeId, data) {
  const { rows: [r] } = await executor.query(`
    select r.id, r.quantidade, r.previsao_inicio, r.status,
           coalesce((to_jsonb(r)->>'encerra_pedido')::boolean, false) as encerra_pedido
      from requisicoes r
     where r.unidade_id = $1 and r.status <> 'cancelada' and not coalesce(r.adicional, false)
       and r.previsao_inicio <= $2::date
     order by r.previsao_inicio desc, r.criado_em desc
     limit 1
  `, [unidadeId, data]);
  return r || null;
}

/* GET /requisicoes/encerrar/previa?unidade_id=&data= — o que vai acontecer */
router.get('/encerrar/previa', autenticar, autorizar('admin', 'gestor'), async (req, res, next) => {
  try {
    const unidadeId = String(req.query.unidade_id || '');
    if (!UUID_RE.test(unidadeId)) return res.status(400).json({ error: 'Unidade invalida' });
    const hoje = hojeSP();
    const data = dataValida(String(req.query.data || '')) ? String(req.query.data) : hoje;

    const { rows: [u] } = await consulta(
      'select id, codigo, nome_completo from unidades where id = $1', [unidadeId]);
    if (!u) return res.status(404).json({ error: 'Unidade nao encontrada' });

    const vale = await pedidoQueVale(pool, unidadeId, data);
    const { rows: vivos } = await consulta(`
      select id, quantidade, previsao_inicio, previsao_fim, status
        from requisicoes
       where unidade_id = $1 and status in ('aberta', 'em_atendimento')
         and previsao_inicio <= $2::date
       order by previsao_inicio desc
    `, [unidadeId, data]);
    const { rows: [f] } = await consulta(`
      select count(*)::int as n from requisicoes
       where unidade_id = $1 and status <> 'cancelada' and previsao_inicio > $2::date
    `, [unidadeId, data]);

    res.json({
      unidade: { id: u.id, codigo: u.codigo, nome: u.nome_completo },
      hoje, data,
      data_minima: maisDias(hoje, -DIAS_ENCERRAR_ATRAS),
      data_maxima: maisDias(hoje, DIAS_ENCERRAR_FRENTE),
      ja_encerrado: !!(vale && vale.encerra_pedido),
      pedido_que_vale: vale && !vale.encerra_pedido
        ? { id: vale.id, quantidade: vale.quantidade, previsao_inicio: soData(vale.previsao_inicio), status: vale.status }
        : null,
      vivos: vivos.map((v) => ({
        id: v.id, quantidade: v.quantidade, status: v.status,
        previsao_inicio: soData(v.previsao_inicio),
        previsao_fim: v.previsao_fim ? soData(v.previsao_fim) : null,
      })),
      pedidos_futuros: f.n,
    });
  } catch (e) { next(e); }
});

/* POST /requisicoes/encerrar — corpo: { unidade_id, data, motivo } */
router.post('/encerrar', autenticar, autorizar('admin', 'gestor'), async (req, res, next) => {
  const b = req.body || {};
  const unidadeId = String(b.unidade_id || '');
  if (!UUID_RE.test(unidadeId)) return res.status(400).json({ error: 'Unidade invalida' });

  const hoje = hojeSP();
  const data = b.data ? String(b.data).slice(0, 10) : hoje;
  if (!dataValida(data)) return res.status(400).json({ error: 'Data de encerramento invalida' });
  if (data < maisDias(hoje, -DIAS_ENCERRAR_ATRAS)) {
    return res.status(400).json({ error: `A data de encerramento nao pode ser anterior a ${DIAS_ENCERRAR_ATRAS} dias` });
  }
  if (data > maisDias(hoje, DIAS_ENCERRAR_FRENTE)) {
    return res.status(400).json({ error: `A data de encerramento nao pode passar de ${DIAS_ENCERRAR_FRENTE} dias a frente` });
  }

  const motivo = String(b.motivo || '').trim().slice(0, 500);
  if (motivo.length < 5) return res.status(400).json({ error: 'Escreva em poucas palavras por que o pedido esta sendo encerrado' });

  const quem = req.usuario.nome || req.usuario.usuario || 'MMG';
  const nota = `Pedido da unidade encerrado em ${brDeISO(data)} — ${motivo}`;

  let cliente;
  try {
    cliente = await pool.connect();
    await cliente.query('begin');

    const { rows: [u] } = await cliente.query(
      'select id, sindicato_id, codigo, nome_completo from unidades where id = $1 for update', [unidadeId]);
    if (!u) { await cliente.query('rollback'); return res.status(404).json({ error: 'Unidade nao encontrada' }); }

    const vale = await pedidoQueVale(cliente, unidadeId, data);
    if (vale && vale.encerra_pedido) {
      await cliente.query('rollback');
      return res.status(409).json({ error: 'O pedido desta unidade ja esta encerrado nessa data.' });
    }

    const { rows: [r] } = await cliente.query(`
      insert into requisicoes
        (sindicato_id, unidade_id, quantidade, previsao_inicio, previsao_fim,
         atividades, observacoes, solicitante_nome, solicitante_tipo,
         ip, navegador, tipo, adicional, encerra_pedido,
         status, atendida_em, atendida_por, atendida_obs)
      values ($1, $2, 0, $3, $3, $4, $5, $6, 'mmg', $7, $8, 'avulsa', false, true,
              'atendida', now(), $6, $9)
      returning id
    `, [u.sindicato_id, unidadeId, data, [], motivo, quem,
        ipReq(req), navegadorReq(req), nota]);

    /* o banco pode recalcular colunas ao inserir; garante o zero e o status */
    await cliente.query(
      "update requisicoes set quantidade = 0, status = 'atendida' where id = $1 and (quantidade <> 0 or status <> 'atendida')",
      [r.id]);

    const { rows: concluidos } = await cliente.query(`
      update requisicoes set
        status       = 'atendida',
        atendida_em  = now(),
        atendida_por = $3,
        atendida_obs = case when coalesce(atendida_obs, '') = '' then $4 else atendida_obs || ' · ' || $4 end
       where unidade_id = $1 and id <> $5
         and status in ('aberta', 'em_atendimento')
         and previsao_inicio <= $2::date
      returning id
    `, [unidadeId, data, quem, `Concluído junto com o encerramento do pedido da unidade em ${brDeISO(data)}`, r.id]);

    await cliente.query('commit');

    await registrarEvento({
      tipo: 'requisicao_encerrada',
      titulo: 'Pedido da unidade encerrado',
      descricao: nota,
      ator: atorReq(req),
      atorUsuarioId: req.usuario.id || null,
      requisicaoId: r.id,
      entidadeTipo: 'requisicao',
      entidadeId: r.id,
      unidadeId,
      ip: ipReq(req),
      navegador: navegadorReq(req),
      dados: { data, pedido_anterior: vale ? vale.id : null, concluidos: concluidos.map((c) => c.id) },
      chaveUnica: `requisicao_encerrada:${r.id}`,
    });
    for (const c of concluidos) {
      await registrarEvento({
        tipo: 'requisicao_concluida',
        titulo: 'Requisição concluída',
        descricao: `Concluída junto com o encerramento do pedido da unidade em ${brDeISO(data)}`,
        ator: atorReq(req),
        atorUsuarioId: req.usuario.id || null,
        requisicaoId: c.id,
        entidadeTipo: 'requisicao',
        entidadeId: c.id,
        unidadeId,
        ip: ipReq(req),
        navegador: navegadorReq(req),
        dados: { status: 'atendida', encerramento: r.id },
      });
    }

    res.status(201).json({
      id: r.id, protocolo: protocolo(r.id), data,
      unidade: { id: u.id, codigo: u.codigo, nome: u.nome_completo },
      concluidos: concluidos.length,
    });
  } catch (e) {
    if (cliente) { try { await cliente.query('rollback'); } catch (_) { /* ja caiu */ } }
    /* 42703 = coluna encerra_pedido ainda nao existe; 23514 = o banco ainda recusa quantidade zero */
    if (e?.code === '42703' || e?.code === '23514') {
      return res.status(409).json({
        error: 'O banco ainda nao aceita encerramento. Rode o SQL 33_encerrar_pedido.sql no Supabase do MMG Sindicatos.',
        detalhe: e.message,
      });
    }
    next(e);
  } finally {
    if (cliente) cliente.release();
  }
});

/* PATCH /requisicoes/:id — muda o status (cancelar exige motivo da lista) */
router.patch('/:id', autenticar, autorizar('admin', 'gestor'), async (req, res, next) => {
  const { status, atendida_obs, motivo, observacao } = req.body || {};
  if (!['aberta', 'em_atendimento', 'atendida', 'cancelada'].includes(status)) {
    return res.status(400).json({ error: 'Status invalido' });
  }

  let nota = atendida_obs || null;
  if (status === 'cancelada') {
    const rotulo = MOTIVOS_CANCELAMENTO[motivo];
    if (!rotulo) return res.status(400).json({ error: 'Escolha o motivo do cancelamento' });
    const obs = String(observacao || '').trim();
    if (motivo === 'outro' && obs.length < 5) {
      return res.status(400).json({ error: 'Escreva qual foi o motivo' });
    }
    nota = obs ? rotulo + ' \u2014 ' + obs : rotulo;
  }

  try {
    const fechando = status === 'atendida' || status === 'cancelada';
    const { rows: [r] } = await consulta(`
      update requisicoes set
        status       = $2,
        atendida_em  = case when $3 then now() else null end,
        atendida_por = case when $3 then $4 else null end,
        atendida_obs = coalesce($5, atendida_obs)
       where id = $1
      returning id, status
    `, [req.params.id, status, fechando,
        req.usuario.nome || req.usuario.usuario, nota]);
    if (!r) return res.status(404).json({ error: 'Requisicao nao encontrada' });

    await registrarEvento({
      tipo: status === 'cancelada'
        ? 'requisicao_cancelada'
        : status === 'atendida'
        ? 'requisicao_concluida'
        : 'requisicao_status_alterado',
      titulo: status === 'cancelada'
        ? 'Requisição cancelada'
        : status === 'atendida'
        ? 'Requisição concluída'
        : status === 'em_atendimento'
        ? 'Requisição assumida'
        : 'Status da requisição alterado',
      descricao: nota,
      ator: atorReq(req),
      atorUsuarioId: req.usuario.id || null,
      requisicaoId: r.id,
      entidadeTipo: 'requisicao',
      entidadeId: r.id,
      ip: ipReq(req),
      navegador: navegadorReq(req),
      dados: { status },
    });

    res.json(r);
  } catch (e) { next(e); }
});

/* GET /requisicoes/links/lista */
router.get('/links/lista', autenticar, async (req, res, next) => {
  try {
    const { rows } = await consulta(`
      select lp.id, lp.token, lp.descricao, lp.ativo, lp.criado_em, lp.ultimo_uso_em,
             u.codigo as unidade_codigo, u.nome_completo as unidade_nome
        from links_publicos lp
        left join unidades u on u.id = lp.unidade_id
       where lp.tipo = 'requisicao'
       order by (lp.unidade_id is null) desc, u.codigo
    `);
    res.json(rows);
  } catch (e) { next(e); }
});

/* POST /requisicoes/links */
router.post('/links', autenticar, autorizar('admin', 'gestor'), async (req, res, next) => {
  const { unidade_id, descricao } = req.body || {};
  if (!unidade_id) return res.status(400).json({ error: 'Informe a unidade' });
  try {
    const { rows: [l] } = await consulta(`
      insert into links_publicos (sindicato_id, token, tipo, unidade_id, descricao, criado_por)
      select u.sindicato_id, replace(gen_random_uuid()::text,'-',''), 'requisicao',
             u.id, $2, $3
        from unidades u where u.id = $1
      returning id, token, descricao
    `, [unidade_id, descricao || null, req.usuario.nome || req.usuario.usuario]);
    if (!l) return res.status(400).json({ error: 'Unidade nao encontrada' });
    res.status(201).json(l);
  } catch (e) { next(e); }
});

/* ==================================================================
 * INTEGRACAO — o MMG+ le os pedidos (06/09/2026)
 * GET /requisicoes/integracao/vigentes · header x-mmg-token
 * 16/09: passa a entregar tipo, quinzena, encerramento e funcoes.
 * ================================================================ */
router.get('/integracao/vigentes', async (req, res, next) => {
  try {
    const esperado = process.env.MMG_PLUS_TOKEN;
    const recebido = req.headers['x-mmg-token'];
    if (!esperado || !recebido || recebido !== esperado) {
      return res.status(401).json({ error: 'Token invalido' });
    }
    const { rows } = await consulta(`
      select r.id, r.unidade_codigo, r.unidade_nome, r.local_cidade,
             r.quantidade, r.previsao_inicio, r.previsao_fim, r.turno,
             r.atividades, r.observacoes, r.status, r.urgente,
             r.solicitante_nome, r.solicitante_tipo, r.criado_em, r.atendida_em,
             r.tipo, r.quinzena_numero, r.quinzena_inicio, r.quinzena_fim,
             r.encerramento, r.fora_do_prazo, r.aditivo, r.funcoes,
             coalesce(rq.adicional, false) as adicional,
             coalesce((to_jsonb(rq)->>'encerra_pedido')::boolean, false) as encerra_pedido
        from v_requisicoes r
        join requisicoes rq on rq.id = r.id
       where r.status <> 'cancelada'
         and (r.previsao_inicio >= current_date - 180
              /* 15/12/2026 — no MMG+ a requisicao vale ate a proxima, sem prazo:
                 o pedido que vale hoje em cada unidade vai junto mesmo quando
                 comecou ha mais de 180 dias. */
              or r.id in (
                select distinct on (x.unidade_id) x.id
                  from requisicoes x
                 where x.status <> 'cancelada' and not coalesce(x.adicional, false)
                   and x.previsao_inicio <= current_date
                 order by x.unidade_id, x.previsao_inicio desc, x.criado_em desc))
       order by r.unidade_codigo, r.previsao_inicio desc
    `);
    res.json({ gerado_em: new Date().toISOString(), total: rows.length, requisicoes: rows });
  } catch (e) { next(e); }
});

module.exports = router;

