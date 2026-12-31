// ============================================================
//  maggi-dash-meta · Worker dos dashboards de Meta Ads
//  Busca os dados DIRETO na API de Marketing do Meta (Graph API),
//  com o token do usuário do sistema do Business Manager da Maggi.
//
//  Também lê o Google Analytics 4 (classificação humano × robô dos
//  contatos que vieram do Meta), quando o cliente tem "ga4" cadastrado.
//
//  Secrets necessários no Cloudflare (Settings → Variables and Secrets):
//    META_TOKEN             = token do usuário do sistema do Meta (permissão ads_read)
//    GOOGLE_ADS_CREDENTIALS = conteúdo inteiro do .json do robô do Google (o mesmo do
//                             maggi-dash-google; só precisa se algum cliente tiver ga4)
//    GESTAO_CHAVE           = (opcional) senha da equipe para EDITAR (verba, marcações, contatos).
//                             Sem ela, quem tem o link edita.
//  Ligação necessária (Settings → Bindings → D1):
//    DASH_DB = banco D1. Guarda a visão do gestor (verba do mês, marcações, contatos à mão)
//              e as respostas (deixa o painel mais rápido)
//
//  Rotas: /api?cliente=<codigo>&de=AAAA-MM-DD&ate=AAAA-MM-DD[&secoes=diario,conta]
//         /gestao/indices|verba|marcas|contatos|ok   visão do gestor
//
//  Campo opcional de cada cliente em CLIENTES (visão do gestor):
//    ga4_contato: ["clique_whatsapp"]   eventos do GA4 que contam como "clicou em contato" no bloco
//                                       Depois do clique (sem ele, usa os ga4_eventos)
// ============================================================

// 1) Clientes (código do link → dados da conta). Cada cliente novo entra no FIM da lista.
const CLIENTES = {
  // "codigo-do-cliente-ab12c": {
  //   nome: "Nome",
  //   empresa: "Empresa",
  //   meta_ads: "000000000000000", // ID da conta de anúncios (só números, sem "act_")
  //   metas: null, // ou { conversoes: 0, investimento: 0, cpa: 0 }
  //   // Opcional: só campanhas cujo nome contém este texto (ex.: "[TAG]")
  //   // filtro_campanha: "[TAG]",
  //   // Google Analytics 4 (opcional): qualidade dos contatos (pessoa real × robô) vindos do Meta
  //   ga4: "000000000", // ID da propriedade
  //   ga4_eventos: ["Nome_Exato_Do_Evento"], // eventos principais (conversões), nome exato do GA4
  // },
};

// 1b) GA4 dos clientes ligados pelo Painel (eles ficam no banco do Cloudflare, sem GA4).
// Só o bloco "Depois do clique" usa. ga4 = ID da propriedade; ga4_contato = eventos de clique em contato (nome exato do GA4).
const GA4_CLIENTES = {
  "maggi-toyota-vxcx8": { ga4: "295750595", ga4_contato: ["Whatsapp_MaggiToyota", "phone_click", "generate_lead"] },
};

// 2) Versão da API do Meta. Quando o Meta avisar que a versão vai ser descontinuada
//    (ou aparecer erro citando a versão), troque pela versão atual da Graph API.
const META_API = "v26.0";

// 3) Tempo de cache (minutos)
const CACHE_MIN_PASSADO = 30; // período fechado; período que inclui hoje usa 5 min

// 4) Quem pode chamar a API. "*" libera tudo (bom para testar).
//    Depois troque pelo endereço dos dashes (ex.: "https://dash.maggi.com.br")
const ORIGEM_PERMITIDA = "*";

const PERIODOS = ["today", "yesterday", "last_7d", "last_14d", "last_30d", "this_month", "last_month"];
const DATA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// O que conta como "conversão" (contato, lead, venda…). Visita ao perfil, clique,
// visualização de vídeo e engajamento NÃO entram: essas campanhas contam só no
// investimento, impressões e cliques.
const TIPO_CONVERSAO = /(lead|contact|messaging_conversation_started|purchase|schedule|registration|submit_application|subscribe|start_trial|offsite_conversion\.custom|find_location|donate|add_payment_info|initiate_checkout)/i;

// Quando a API não informa o "resultado" da campanha, procura nesta ordem
const PRIORIDADE = [
  "onsite_conversion.messaging_conversation_started_7d",
  "lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead",
  "contact_total", "contact_website", "offsite_conversion.fb_pixel_contact",
  "schedule_total", "schedule_website",
  "purchase", "offsite_conversion.fb_pixel_purchase",
  "complete_registration", "offsite_conversion.fb_pixel_complete_registration",
];

// ------------------------------------------------------------
//  Utilitários
// ------------------------------------------------------------
function resposta(corpo, status = 200, extra = {}) {
  return new Response(corpo === null ? null : JSON.stringify(corpo), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": ORIGEM_PERMITIDA,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, x-gestao",
      ...extra,
    },
  });
}

const num = (v) => +v || 0;

// Soma linhas com a mesma chave
function somar(linhas, chave, base) {
  const mapa = new Map();
  for (const l of linhas) {
    const k = chave(l);
    if (!mapa.has(k)) mapa.set(k, { ...base(l), impressions: 0, clicks: 0, spend: 0, conversions: 0, reach: 0 });
    const a = mapa.get(k);
    a.impressions += l.impressions || 0;
    a.clicks += l.clicks || 0;
    a.reach += l.reach || 0;
    a.spend = +(a.spend + (l.spend || 0)).toFixed(2);
    a.conversions = +(a.conversions + (l.conversions || 0)).toFixed(2);
  }
  return [...mapa.values()];
}

// ------------------------------------------------------------
//  Graph API (com paginação)
// ------------------------------------------------------------
async function graph(ctx, caminho, params = {}) {
  const u = new URL(`https://graph.facebook.com/${META_API}/${caminho}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
  u.searchParams.set("access_token", ctx.token);
  const dados = [];
  let url = u.toString();
  let unico = null;
  let paginas = 0;
  while (url && paginas++ < 20) {
    const r = await fetch(url);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) {
      const e = j.error || {};
      const cod = e.code ? ` [código ${e.code}${e.error_subcode ? "/" + e.error_subcode : ""}${e.type ? ", " + e.type : ""}]` : "";
      throw new Error(`${e.error_user_msg || e.message || "HTTP " + r.status}${cod}`);
    }
    if (!Array.isArray(j.data)) { unico = j; break; }
    dados.push(...j.data);
    url = j.paging?.next || null;
  }
  return unico || dados;
}

// Divide { de, ate } em pedaços de até N dias (período por preset fica inteiro)
const maisDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
function fatiasPeriodo(per, dias) {
  if (!per?.de || !per?.ate) return [per];
  const out = [];
  for (let ini = per.de; ini <= per.ate && out.length < 20; ) {
    const fim = maisDias(ini, dias - 1);
    out.push({ de: ini, ate: fim < per.ate ? fim : per.ate });
    ini = maisDias(fim, 1);
  }
  return out;
}

// Parâmetros de período e filtro, iguais para todas as consultas de insights
function paramsInsights(ctx, extra = {}) {
  const p = { limit: "500", ...extra };
  if (ctx.periodo.de) p.time_range = { since: ctx.periodo.de, until: ctx.periodo.ate };
  else p.date_preset = ctx.periodo.preset;
  const f = [];
  if (ctx.filtroCampanha) f.push({ field: "campaign.name", operator: "CONTAIN", value: ctx.filtroCampanha });
  // Seletores do dash: só a campanha escolhida e, se escolhido, só o conjunto
  if (ctx.campanha) f.push({ field: "campaign.id", operator: "EQUAL", value: ctx.campanha });
  if (ctx.grupo) f.push({ field: "adset.id", operator: "EQUAL", value: ctx.grupo });
  if (f.length) p.filtering = f;
  return p;
}

const insights = (ctx, extra) => graph(ctx, `act_${ctx.conta}/insights`, paramsInsights(ctx, extra));

// ------------------------------------------------------------
//  "Resultado" de cada campanha (o que o Gerenciador mostra na coluna Resultados)
// ------------------------------------------------------------
// "conversions:contact_website" → { fonte: "conversions", tipo: "contact_website" }
function lerIndicador(ind) {
  const s = String(ind || "");
  const i = s.indexOf(":");
  return i > 0 ? { fonte: s.slice(0, i), tipo: s.slice(i + 1) } : { fonte: null, tipo: s };
}

function valorAcao(linha, fonte, tipo) {
  const procurar = (lista) => (linha[lista] || []).find((x) => x.action_type === tipo);
  const a = fonte ? procurar(fonte) : procurar("actions") || procurar("conversions");
  return a ? num(a.value) : 0;
}

// Descobre o indicador de cada campanha uma vez por chamada
function indicadores(ctx) {
  if (!ctx._ind) {
    ctx._ind = (async () => {
      let linhas;
      try {
        linhas = await insights(ctx, { level: "campaign", fields: "campaign_id,campaign_name,results,actions,conversions" });
      } catch {
        linhas = await insights(ctx, { level: "campaign", fields: "campaign_id,campaign_name,actions,conversions" });
      }
      const mapa = new Map();
      for (const l of linhas) {
        let ind = l.results?.[0]?.indicator || "";
        if (!ind) {
          const achado = PRIORIDADE.find((t) => valorAcao(l, null, t) > 0);
          if (achado) ind = achado;
        }
        const { fonte, tipo } = lerIndicador(ind);
        mapa.set(l.campaign_id, { fonte, tipo, conta: TIPO_CONVERSAO.test(tipo), indicador: ind });
      }
      return mapa;
    })();
  }
  return ctx._ind;
}

function conversoes(linha, mapa) {
  const ind = mapa.get(linha.campaign_id);
  if (!ind || !ind.conta) return 0;
  return valorAcao(linha, ind.fonte, ind.tipo);
}

// Converte uma linha de insights para os nomes que o painel usa
function metricas(l, mapa) {
  return {
    impressions: num(l.impressions),
    clicks: num(l.inline_link_clicks),
    spend: +num(l.spend).toFixed(2),
    conversions: +conversoes(l, mapa).toFixed(2),
    reach: num(l.reach),
  };
}

const CAMPOS = "campaign_id,impressions,inline_link_clicks,spend,actions,conversions";

// Consulta com quebra (breakdown) no nível de campanha, já com as conversões certas
async function quebra(ctx, breakdowns, extraCampos = "") {
  const [mapa, linhas] = await Promise.all([
    indicadores(ctx),
    insights(ctx, { level: "campaign", fields: CAMPOS + extraCampos, breakdowns }),
  ]);
  return linhas.map((l) => ({ l, ...metricas(l, mapa) }));
}

// Nomes amigáveis dos tipos de resultado
const NOMES_RESULTADO = {
  "onsite_conversion.messaging_conversation_started_7d": "Conversa iniciada (WhatsApp / Direct / Messenger)",
  lead: "Cadastro (lead)",
  "onsite_conversion.lead_grouped": "Formulário do Facebook/Instagram",
  "offsite_conversion.fb_pixel_lead": "Cadastro no site",
  contact_total: "Contato",
  contact_website: "Contato pelo site (botão de WhatsApp/telefone)",
  "offsite_conversion.fb_pixel_contact": "Contato pelo site",
  schedule_total: "Agendamento",
  schedule_website: "Agendamento pelo site",
  purchase: "Compra",
  "offsite_conversion.fb_pixel_purchase": "Compra no site",
  complete_registration: "Cadastro concluído",
};

const NOMES_POSICAO = {
  feed: "Feed", instagram_stories: "Stories", facebook_stories: "Stories", instagram_reels: "Reels", facebook_reels: "Reels",
  facebook_reels_overlay: "Reels (sobreposição)", instagram_explore: "Explorar", instagram_explore_grid_home: "Explorar (grade)",
  instagram_profile_feed: "Feed do perfil", instagram_search: "Busca", video_feeds: "Vídeos no feed", marketplace: "Marketplace",
  right_hand_column: "Coluna da direita", search: "Busca", instream_video: "Vídeo in-stream", an_classic: "Apps e sites parceiros",
  rewarded_video: "Vídeo com recompensa", messenger_inbox: "Caixa de entrada", messenger_stories: "Stories", threads_feed: "Feed",
  profile_feed: "Feed do perfil", notification: "Notificações",
};
const NOMES_PLATAFORMA = { facebook: "Facebook", instagram: "Instagram", messenger: "Messenger", audience_network: "Audience Network", threads: "Threads" };

// ------------------------------------------------------------
//  Seções do painel
// ------------------------------------------------------------
const SECOES = {
  // Dia a dia por conjunto de anúncios
  // Por campanha e dia (por conjunto e dia, com as conversões, levava ~20 s e o painel desistia).
  // Período longo: em fatias de 12 dias pedidas ao mesmo tempo (o Meta responde cada uma mais rápido).
  async diario(ctx) {
    const [mapa, ...fatias] = await Promise.all([
      indicadores(ctx),
      ...fatiasPeriodo(ctx.periodo, 12).map((per) => insights({ ...ctx, periodo: per }, { level: "campaign", time_increment: "1", fields: `${CAMPOS},campaign_name` })),
    ]);
    const linhas = fatias.flat();
    return linhas.map((l) => ({ date: l.date_start, campaign: l.campaign_name || "", ad_group_name: "", campaign_id: String(l.campaign_id || ""), ...metricas(l, mapa) }));
  },

  // Cada conjunto no período (sem quebra por dia): investimento e conversões, para "Por conjunto" e o seletor do dash
  async conjuntos(ctx) {
    const [mapa, linhas] = await Promise.all([
      indicadores(ctx),
      insights(ctx, { level: "adset", fields: `${CAMPOS},adset_id,adset_name,campaign_name` }),
    ]);
    return linhas.map((l) => ({ campaign: l.campaign_name || "", ad_group_name: l.adset_name || "", campaign_id: String(l.campaign_id || ""), adset_id: String(l.adset_id || ""), ...metricas(l, mapa) }));
  },

  // Saldo da conta agora (não depende do período). Pré-paga (Pix/boleto): "Saldo disponível".
  async saldo(ctx) {
    const [c, g7, pv] = await Promise.all([
      // "Saldo disponível" (funding_source_details) exige acesso total à conta de anúncios. Sem ele, lê o resto e avisa.
      graph(ctx, `act_${ctx.conta}`, { fields: "currency,is_prepay_account,amount_spent,spend_cap,funding_source_details" })
        .catch((e) => (/permission|permiss|\[código (10|200|294)\b/i.test(String(e.message || e))
          ? graph(ctx, `act_${ctx.conta}`, { fields: "currency,is_prepay_account,amount_spent,spend_cap" }).then((x) => ({ ...x, _semPermissao: true }))
          : Promise.reject(e))),
      graph(ctx, `act_${ctx.conta}/insights`, { fields: "spend", date_preset: "last_7d" }).catch(() => []),
      lerPrevisao(ctx).catch(() => null),
    ]);
    const texto = c.funding_source_details?.display_string || "";
    const m = texto.match(/(\d[\d.]*,\d{2})/);
    const disponivel = m ? num(m[1].replace(/\./g, "").replace(",", ".")) : null;
    const limite = num(c.spend_cap) > 0 ? (num(c.spend_cap) - num(c.amount_spent)) / 100 : null;
    const media = num((g7[0] || {}).spend) / 7, dS = diasDeSaldo(disponivel ?? limite, pv?.[0]?.itens, 0, media); // orçamento diário e total do que está no ar
    return [{ prepago: !!c.is_prepay_account, disponivel, limite_restante: limite, texto, sem_permissao: !!c._semPermissao, moeda: c.currency || "BRL", cobranca: `https://business.facebook.com/billing_hub/accounts/details?asset_id=${ctx.conta}`, media_7d: media, orcamento_dia: dS.orcamento, por_dia: dS.porDia, dias: dS.dias, consultado_em: new Date().toISOString() }];
  },

  // Totais da conta no período (alcance e frequência não podem ser somados dia a dia)
  async conta(ctx) {
    const linhas = await insights(ctx, { level: "account", fields: "reach,frequency,impressions,spend,cpm,inline_link_clicks" });
    const l = linhas[0] || {};
    return [{ reach: num(l.reach), frequency: num(l.frequency), impressions: num(l.impressions), spend: num(l.spend), cpm: num(l.cpm), clicks: num(l.inline_link_clicks) }];
  },

  // Tipos de resultado (como as pessoas entraram em contato)
  async acoes(ctx) {
    const [mapa, linhas] = await Promise.all([indicadores(ctx), insights(ctx, { level: "campaign", fields: CAMPOS })]);
    const lista = linhas
      .map((l) => {
        const ind = mapa.get(l.campaign_id);
        return ind && ind.conta ? { conversion_action_name: NOMES_RESULTADO[ind.tipo] || ind.tipo, conversions: conversoes(l, mapa) } : null;
      })
      .filter(Boolean);
    return somar(lista, (l) => l.conversion_action_name, (l) => ({ conversion_action_name: l.conversion_action_name }))
      .filter((l) => l.conversions > 0)
      .map(({ conversion_action_name, conversions }) => ({ conversion_action_name, conversions }));
  },

  async dispositivos(ctx) {
    const linhas = await quebra(ctx, "device_platform");
    const NOME = { mobile_app: "MOBILE", mobile_web: "MOBILE", desktop: "DESKTOP" };
    return somar(
      linhas.map(({ l, ...m }) => ({ device: NOME[l.device_platform] || "OTHER", ...m })),
      (l) => l.device,
      (l) => ({ device: l.device })
    );
  },

  // O Meta entrega só o estado (não a cidade)
  async regioes(ctx) {
    const linhas = await quebra(ctx, "region");
    return somar(
      linhas.map(({ l, ...m }) => ({ geo_target_city: "", geo_target_region: String(l.region || "").replace(/\s*\((state|estado)\)\s*$/i, ""), ...m })),
      (l) => l.geo_target_region,
      (l) => ({ geo_target_city: "", geo_target_region: l.geo_target_region })
    );
  },

  async horarios(ctx) {
    const linhas = await quebra(ctx, "hourly_stats_aggregated_by_advertiser_time_zone");
    return somar(
      linhas.map(({ l, ...m }) => ({ hour: parseInt(String(l.hourly_stats_aggregated_by_advertiser_time_zone || "0"), 10) || 0, ...m })),
      (l) => l.hour,
      (l) => ({ hour: l.hour })
    ).sort((a, b) => a.hour - b.hour);
  },

  // Onde o anúncio apareceu (no lugar das palavras-chave do Google)
  async posicionamentos(ctx) {
    const linhas = await quebra(ctx, "publisher_platform,platform_position");
    return somar(
      linhas.map(({ l, ...m }) => ({
        plataforma: NOMES_PLATAFORMA[l.publisher_platform] || l.publisher_platform || "Outros",
        posicao: NOMES_POSICAO[l.platform_position] || String(l.platform_position || "").replace(/_/g, " "),
        ...m,
      })),
      (l) => `${l.plataforma}|${l.posicao}`,
      (l) => ({ plataforma: l.plataforma, posicao: l.posicao })
    );
  },

  // Orçamento diário de hoje: soma das campanhas ativas (verba da campanha ou soma dos conjuntos ativos)
  async orcamento(ctx) {
    const act = `act_${ctx.conta}`;
    const [campanhas, conjuntos] = await Promise.all([
      graph(ctx, `${act}/campaigns`, { fields: "id,name,daily_budget,lifetime_budget,stop_time", effective_status: ["ACTIVE"], limit: "500" }),
      graph(ctx, `${act}/adsets`, { fields: "id,campaign_id,daily_budget,lifetime_budget,end_time", effective_status: ["ACTIVE"], limit: "500" }),
    ]);
    const filtro = String(ctx.filtroCampanha || "").toLowerCase();
    const porCampanha = new Map();
    // Seletores do dash: com conjunto escolhido, vale o orçamento dele (ou o da campanha, se ela divide o orçamento entre os conjuntos)
    for (const s of conjuntos.filter((x) => naoTerminou(x) && (!ctx.campanha || String(x.campaign_id) === ctx.campanha) && (!ctx.grupo || String(x.id) === ctx.grupo))) {
      const a = porCampanha.get(s.campaign_id) || { diaria: 0, total: 0 };
      a.diaria += num(s.daily_budget) / 100; // o Meta manda em centavos
      a.total += num(s.lifetime_budget) / 100;
      porCampanha.set(s.campaign_id, a);
    }
    const lista = campanhas
      .filter((c) => porCampanha.has(c.id) && naoTerminou(c) && (!filtro || String(c.name).toLowerCase().includes(filtro)))
      .map((c) => {
        const cj = porCampanha.get(c.id);
        return { nome: c.name, diaria: num(c.daily_budget) ? num(c.daily_budget) / 100 : cj.diaria, total: num(c.lifetime_budget) ? num(c.lifetime_budget) / 100 : cj.total };
      });
    return [{
      diaria: +lista.reduce((t, c) => t + c.diaria, 0).toFixed(2),
      campanhas: lista.length,
      sem_diaria: lista.filter((c) => !c.diaria && c.total).length,
      detalhe: lista.map((c) => ({ nome: c.nome, diaria: +c.diaria.toFixed(2) })),
    }];
  },

  // Previsão de gasto (22/12): o que as campanhas no ar ainda vão gastar.
  // Orçamento total (campanha ou conjunto): o que falta (budget_remaining), até o término. Orçamento diário: por dia, até o término.
  // Só quando pedida (secoes=previsao) e no /gestao/resumo. Não depende do período.
  async previsao(ctx) {
    // 30/12: IN_PROCESS (alteração sendo processada) continua contando; WITH_ISSUES fica fora e a tela diz qual é
    const ST = ["ACTIVE", "IN_PROCESS", "WITH_ISSUES"], [camps1, sets1] = await Promise.all([
      graph(ctx, `act_${ctx.conta}/campaigns`, { fields: "id,name,effective_status,start_time,created_time,daily_budget,lifetime_budget,budget_remaining,stop_time", effective_status: ST, limit: "500" }),
      graph(ctx, `act_${ctx.conta}/adsets`, { fields: "id,name,effective_status,campaign_id,daily_budget,lifetime_budget,budget_remaining,start_time,end_time", effective_status: ST, limit: "500" }),
    ]);
    const filtroC = String(ctx.filtroCampanha || ""), ruim = (x) => x.effective_status === "WITH_ISSUES", passa = (c) => !filtroC || String(c.name || "").includes(filtroC);
    const camps0 = camps1.filter((x) => !ruim(x)), sets0 = sets1.filter((x) => !ruim(x)), hoje = somaDiasSP(0);
    // Data (horário de Brasília) do último dia de veiculação: término à meia-noite conta o dia anterior
    const dataSP = (x) => (x && Date.parse(x) ? new Date(Date.parse(x) - 1 - 3 * 3600e3).toISOString().slice(0, 10) : null);
    const dataIni = (x) => (x && Date.parse(x) ? new Date(Date.parse(x) - 3 * 3600e3).toISOString().slice(0, 10) : null);
    const futuro = (...L) => { const m = L.filter(Boolean).sort().pop(); return m && m > hoje ? { de: m } : {}; }; // ainda vai começar
    const porCamp = new Map();
    for (const s of sets0.filter(naoTerminou)) { const k = String(s.campaign_id); porCamp.set(k, [...(porCamp.get(k) || []), s]); }
    const itens = [], sem_orcamento = [];
    const camps = camps0.filter((c) => naoTerminou(c) && porCamp.has(String(c.id)) && passa(c));
    for (const c of camps) {
      const S = porCamp.get(String(c.id)), quem = { id: String(c.id), nomes: [c.name || ""] }; // nome e total: calculadora de ajuste do dash (28/12)
      // orçamento na campanha: vai até o término dela ou do último conjunto, o que vier antes; começa com o primeiro conjunto
      const fimS = S.every((s) => s.end_time) ? S.map((s) => dataSP(s.end_time)).sort().pop() : null, ateC = [dataSP(c.stop_time), fimS].filter(Boolean).sort()[0] || null;
      const deC = futuro(dataIni(c.start_time), S.map((s) => dataIni(s.start_time) || "").sort()[0]);
      if (num(c.daily_budget) > 0) itens.push({ tipo: "diaria", valor: r2g(num(c.daily_budget) / 100), ate: ateC, ...deC, ...quem });
      else if (num(c.lifetime_budget) > 0) itens.push({ tipo: "total", resta: r2g(num(c.budget_remaining) / 100), total: r2g(num(c.lifetime_budget) / 100), ate: ateC, ...deC, ...quem });
      else for (const s of S) {
        const ate = dataSP(s.end_time || c.stop_time), conj = { ...futuro(dataIni(c.start_time), dataIni(s.start_time)), ...quem, id: String(s.id), conjunto: s.name || "" };
        if (num(s.daily_budget) > 0) itens.push({ tipo: "diaria", valor: r2g(num(s.daily_budget) / 100), ate, ...conj });
        else if (num(s.lifetime_budget) > 0) itens.push({ tipo: "total", resta: r2g(num(s.budget_remaining) / 100), total: r2g(num(s.lifetime_budget) / 100), ate, ...conj });
        else sem_orcamento.push(`${c.name || ""} · ${s.name || ""}`);
      }
    }
    // Diário e total juntos na conta: separa o que as de total já gastaram hoje (uma leitura a mais, só nesse caso)
    if (itens.some((x) => x.tipo === "total") && itens.some((x) => x.tipo !== "total")) {
      const g = await insights({ token: ctx.token, conta: ctx.conta, filtroCampanha: ctx.filtroCampanha, periodo: { de: hoje, ate: hoje } }, { level: "adset", fields: "spend,campaign_id,adset_id" });
      for (const x of itens) if (x.tipo === "total") x.hoje = r2g(g.filter((l) => String(x.conjunto != null ? l.adset_id : l.campaign_id) === x.id).reduce((t, l) => t + num(l.spend), 0));
    }
    const fora = [...camps1.filter((c) => ruim(c) && naoTerminou(c) && passa(c)).map((c) => c.name || ""), ...sets1.filter((s) => ruim(s) && naoTerminou(s) && camps.some((c) => String(c.id) === String(s.campaign_id))).map((s) => `${camps.find((c) => String(c.id) === String(s.campaign_id)).name || ""} · ${s.name || ""}`)];
    // 24/12: contínuas = campanha sem término com pelo menos um conjunto ativo sem término (respeita filtro_campanha)
    const conjSemFim = new Set(sets0.filter((s) => naoTerminou(s) && !s.end_time).map((s) => String(s.campaign_id)));
    const continuas = camps0.filter((c) => !c.stop_time && conjSemFim.has(String(c.id)) && passa(c))
      .map((c) => ({ id: String(c.id), nome: c.name || "", inicio: dataIni(c.start_time || c.created_time) }));
    return [{ itens, campanhas: camps.length, continuas, fora, sem_orcamento }];
  },

  // Gasto por dia da conta, numa leitura só: é o que a verba do mês usa (só quando pedido: secoes=gasto)
  async gasto(ctx) {
    const l = await insights(ctx, { level: "account", time_increment: "1", fields: "spend" });
    return l.map((x) => ({ date: x.date_start, spend: num(x.spend) }));
  },

  // Campanhas ativas, para o seletor do dash (só quando pedido: secoes=campanhas). Não depende do período.
  async campanhas(ctx) {
    const [l, sets] = await Promise.all([
      graph(ctx, `act_${ctx.conta}/campaigns`, { fields: "id,name,objective,stop_time", effective_status: ["ACTIVE"], limit: "500" }),
      graph(ctx, `act_${ctx.conta}/adsets`, { fields: "campaign_id,end_time", effective_status: ["ACTIVE"], limit: "500" }),
    ]);
    const noAr = new Set(sets.filter(naoTerminou).map((s) => String(s.campaign_id)));
    const filtro = String(ctx.filtroCampanha || "");
    return l.filter((c) => naoTerminou(c) && noAr.has(String(c.id)) && (!filtro || String(c.name || "").includes(filtro)))
      .map((c) => ({ id: String(c.id), nome: c.name || "", objetivo: c.objective || "" }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  },

  // Conjuntos ativos da campanha escolhida (só quando pedido: secoes=grupos&campanha=<id>)
  async grupos(ctx) {
    if (!ctx.campanha) return [];
    const base = { fields: "id,name,campaign_id,end_time", effective_status: ["ACTIVE"], limit: "200" };
    const l = await graph(ctx, `act_${ctx.conta}/adsets`, { ...base, filtering: [{ field: "campaign.id", operator: "EQUAL", value: ctx.campanha }] })
      .catch(() => graph(ctx, `act_${ctx.conta}/adsets`, { ...base, limit: "500" }));
    return l.filter((s) => String(s.campaign_id) === ctx.campanha && naoTerminou(s))
      .map((s) => ({ id: String(s.id), nome: s.name || "" }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  },

  // Idade e gênero de quem viu
  async publico(ctx) {
    const linhas = await quebra(ctx, "age,gender");
    return somar(
      linhas.map(({ l, ...m }) => ({ idade: l.age || "?", genero: l.gender || "unknown", ...m })),
      (l) => `${l.idade}|${l.genero}`,
      (l) => ({ idade: l.idade, genero: l.genero })
    );
  },

  // Criativos: números de cada anúncio + imagem, texto e link da prévia
  async anuncios(ctx) {
    const [mapa, linhas] = await Promise.all([
      indicadores(ctx),
      insights(ctx, { level: "ad", fields: `${CAMPOS},ad_id,ad_name,adset_name,campaign_name,reach,frequency,video_thruplay_watched_actions` }),
    ]);
    const porAnuncio = somar(
      linhas.map((l) => ({
        ad_id: l.ad_id, ad_name: l.ad_name || "", ad_group_name: l.adset_name || "", campaign: l.campaign_name || "",
        ...metricas(l, mapa),
        thruplays: num(l.video_thruplay_watched_actions?.[0]?.value),
      })),
      (l) => l.ad_id,
      (l) => ({ ad_id: l.ad_id, ad_name: l.ad_name, ad_group_name: l.ad_group_name, campaign: l.campaign, thruplays: l.thruplays })
    ).filter((a) => a.impressions > 0 || a.spend > 0);

    // Detalhes do criativo
    const detalhes = new Map();
    const ids = porAnuncio.map((a) => a.ad_id);
    const criativo = "{id,object_type,title,body,image_url,thumbnail_url,video_id,call_to_action_type,effective_object_story_id,instagram_permalink_url,object_story_spec,asset_feed_spec}";
    // Tenta do jeito mais completo; se a API recusar algum campo, tenta versões mais simples
    const tentativas = [
      `id,effective_status,preview_shareable_link,creative.thumbnail_width(720).thumbnail_height(720)${criativo}`,
      `id,effective_status,creative.thumbnail_width(720).thumbnail_height(720)${criativo}`,
      `id,effective_status,creative${criativo}`,
      `id,effective_status,preview_shareable_link,creative{id,object_type,title,body,image_url,thumbnail_url,video_id,call_to_action_type,effective_object_story_id}`,
      `id,effective_status,creative{id,title,body,image_url,thumbnail_url,video_id}`,
      `id,effective_status`,
    ];
    // Primeiro, todos numa leitura só (lista de anúncios da conta filtrada pelos IDs)
    const pedidos = ids.slice(0, 60);
    for (const campos of [tentativas[0].replace("effective_object_story_id,", "effective_object_story_id,instagram_user_id,"), ...tentativas.slice(0, 3)]) {
      try {
        const lista = await graph(ctx, `act_${ctx.conta}/ads`, { fields: campos, filtering: [{ field: "id", operator: "IN", value: pedidos }], limit: "100" });
        for (const d of lista) if (d?.id) detalhes.set(String(d.id), d);
        break;
      } catch { /* tenta com menos campos */ }
    }
    // O que não veio na lista (ex.: anúncio arquivado): um por vez (o Meta descontinuou o parâmetro "ids")
    await Promise.all(pedidos.filter((id) => !detalhes.has(String(id))).slice(0, 20).map(async (id) => {
      let erro = "";
      for (const campos of tentativas) {
        try { detalhes.set(id, await graph(ctx, id, { fields: campos })); return; } catch (e) { erro = String(e.message || e).slice(0, 200); }
      }
      (ctx.avisos ||= []).push(`criativos: ${erro}`);
    }));

    // Nome da página que publicou cada anúncio (pode ser diferente do nome do cliente)
    const paginas = new Map();
    const idPagina = (d) => d?.creative?.object_story_spec?.page_id || String(d?.creative?.effective_object_story_id || "").split("_")[0] || "";
    const idsPag = [...new Set([...detalhes.values()].map(idPagina).filter(Boolean))].slice(0, 10);
    await Promise.all(idsPag.map(async (id) => {
      try { paginas.set(id, (await graph(ctx, id, { fields: "name" })).name || ""); } catch { /* sem nome: usa o do cliente */ }
    }));

    // Perfil do Instagram (foto e @) que aparece no anúncio
    const perfis = await (async () => {
      const opcoes = [[`act_${ctx.conta}/instagram_accounts`, "id,username,profile_pic"], [`act_${ctx.conta}/connected_instagram_accounts`, "id,username,profile_picture_url"]];
      for (const [caminho, campos] of opcoes) {
        try {
          const l = await graph(ctx, caminho, { fields: campos });
          if (Array.isArray(l) && l.length) return l.map((x) => ({ id: String(x.id), usuario: x.username || "", foto: x.profile_pic || x.profile_picture_url || "" }));
        } catch { continue; }
      }
      return [];
    })();
    const igDoCriativo = new Map();
    for (const d of detalhes.values()) if (d?.creative?.id && d.creative.instagram_user_id) igDoCriativo.set(d.creative.id, String(d.creative.instagram_user_id));
    if (perfis.length > 1) {
      await Promise.all([...new Set([...detalhes.values()].map((d) => d?.creative?.id).filter((id) => id && !igDoCriativo.has(id)))].slice(0, 60).map(async (id) => {
        try { const c = await graph(ctx, id, { fields: "instagram_user_id,instagram_actor_id" }); igDoCriativo.set(id, String(c.instagram_user_id || c.instagram_actor_id || "")); } catch { /* usa o primeiro perfil */ }
      }));
    }
    const perfilDo = (d) => perfis.find((x) => x.id === igDoCriativo.get(d?.creative?.id)) || perfis[0] || null;

    return porAnuncio.map((a) => {
      const d = detalhes.get(a.ad_id) || {};
      const c = d.creative || {};
      const spec = c.object_story_spec || {};
      const link = spec.link_data || {};
      const video = spec.video_data || {};
      const feed = c.asset_feed_spec || {};
      const cards = (link.child_attachments || []).map((x) => ({ imagem: x.picture || x.image_url || "", titulo: x.name || "" })).filter((x) => x.imagem);
      const historia = c.effective_object_story_id || "";
      return {
        ...a,
        status: d.effective_status || "",
        tipo: cards.length > 1 ? "CARROSSEL" : c.video_id || video.video_id || c.object_type === "VIDEO" ? "VIDEO" : "IMAGEM",
        imagem: c.image_url || link.picture || video.image_url || cards[0]?.imagem || c.thumbnail_url || "",
        texto: c.body || link.message || video.message || feed.bodies?.[0]?.text || "",
        titulo: c.title || link.name || video.title || feed.titles?.[0]?.text || "",
        cta: c.call_to_action_type || link.call_to_action?.type || video.call_to_action?.type || feed.call_to_action_types?.[0] || "",
        cards,
        previa: d.preview_shareable_link || "",
        post: c.instagram_permalink_url || (historia ? `https://www.facebook.com/${historia}` : ""),
        pagina: paginas.get(idPagina(d)) || "",
        pagina_id: idPagina(d),
        instagram: perfilDo(d)?.usuario || "",
        foto_perfil: perfilDo(d)?.foto || "",
      };
    });
  },
};

// ------------------------------------------------------------
//  Google Analytics 4 (login com o robô do Google + relatório)
// ------------------------------------------------------------
let tokenGoogle = null; // { token, expira }

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlTexto = (t) => b64url(new TextEncoder().encode(t));

async function pegarTokenGoogle(cred) {
  if (tokenGoogle && tokenGoogle.expira > Date.now() + 60_000) return tokenGoogle.token;
  const agora = Math.floor(Date.now() / 1000);
  const cabecalho = b64urlTexto(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const dados = b64urlTexto(JSON.stringify({
    iss: cred.client_email,
    scope: "https://www.googleapis.com/auth/analytics.readonly",
    aud: "https://oauth2.googleapis.com/token",
    iat: agora,
    exp: agora + 3600,
  }));
  const pem = cred.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const chave = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const assinatura = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", chave, new TextEncoder().encode(`${cabecalho}.${dados}`));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${cabecalho}.${dados}.${b64url(assinatura)}` }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Falha no login do robô do Google: ${j.error_description || j.error || r.status}`);
  tokenGoogle = { token: j.access_token, expira: Date.now() + (j.expires_in || 3600) * 1000 };
  return tokenGoogle.token;
}

// Converte o período em datas (horário de Brasília)
function intervalo(p) {
  if (p.de) return { startDate: p.de, endDate: p.ate };
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const soma = (iso, d) => { const x = new Date(iso + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
  const [a, m] = hoje.split("-").map(Number);
  const iniMes = `${a}-${String(m).padStart(2, "0")}-01`;
  switch (p.preset) {
    case "today": return { startDate: hoje, endDate: hoje };
    case "yesterday": return { startDate: soma(hoje, -1), endDate: soma(hoje, -1) };
    case "last_7d": return { startDate: soma(hoje, -7), endDate: soma(hoje, -1) };
    case "last_14d": return { startDate: soma(hoje, -14), endDate: soma(hoje, -1) };
    case "this_month": return { startDate: iniMes, endDate: hoje };
    case "last_month": return { startDate: soma(iniMes, -1).slice(0, 8) + "01", endDate: soma(iniMes, -1) };
    default: return { startDate: soma(hoje, -30), endDate: soma(hoje, -1) };
  }
}

// Conversões do site separadas por classe (humano / suspeito / automatizado)
// e por origem do clique (meta_ads, google_ads, direto_ou_organico…).
// O painel mostra só as que vieram do Meta.
SECOES.qualidade = async function (ctx) {
  // Humano × robô: só roda se o cliente tiver ga4_eventos. Na Maggi fica desligado.
  if (!ctx.ga4 || !(ctx.ga4Eventos || []).length) return [];
  if (!ctx.credGoogle) throw new Error("Secret GOOGLE_ADS_CREDENTIALS não encontrado ou inválido no Cloudflare");
  const token = await pegarTokenGoogle(ctx.credGoogle);
  // GA4 lento não pode travar o dash inteiro: desiste em 10s e o resto aparece normal
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${ctx.ga4}:runReport`, {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      dateRanges: [intervalo(ctx.periodo)],
      dimensions: [{ name: "eventName" }, { name: "customEvent:trafego_classe" }, { name: "customEvent:plataforma_clique" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: ctx.ga4Eventos } } },
      limit: 1000,
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `GA4 HTTP ${r.status}`);
  return (j.rows || []).map((l) => ({
    evento: l.dimensionValues[0].value,
    classe: l.dimensionValues[1].value,
    plataforma: l.dimensionValues[2].value,
    conversoes: num(l.metricValues[0].value),
  }));
};

// ------------------------------------------------------------
//  Cache: memória (rápido) + Cache API do Cloudflare + banco D1 opcional
// ------------------------------------------------------------
const memoria = new Map();
// O Meta deixa "ACTIVE" campanha/conjunto cuja data de término já passou: no ar = ativo e sem término vencido
const naoTerminou = (x) => { const fim = x?.end_time || x?.stop_time; return !fim || Date.parse(fim) > Date.now(); };
// Seções que só vêm quando pedidas (não entram no "todas")
// Quantos dias o saldo dura (30/12): gasta dia a dia o que cada campanha tem de orçamento, diário ou total, até o término dela.
// Sem nenhuma no ar (ou depois que todas terminam), segue pela média dos últimos 7 dias. porDia = o que está previsto para hoje.
function diasDeSaldo(saldo, itens, deHoje, media) {
  const L = itens || [], entre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), hoje = somaDiasSP(0);
  const ini = (x) => (x.de && x.de > hoje ? x.de : hoje), roda = (x, d) => d >= ini(x) && (!x.ate || d <= x.ate);
  const cota = (x) => (num(x.resta) + num(x.hoje)) / (x.ate ? Math.max(1, entre(ini(x), x.ate) + 1) : 30);
  const dia = (d) => L.filter((x) => roda(x, d)).reduce((t, x) => t + (x.tipo === "total" ? cota(x) : num(x.valor)), 0);
  const orcamento = dia(hoje), porDia = orcamento > 0 ? orcamento : num(media);
  if (saldo == null) return { orcamento, porDia, dias: null };
  let s = Math.max(0, saldo), n = 0, cheio = porDia;
  for (let i = 0; i < 60; i++) {
    const d = somaDiasSP(i); cheio = dia(d) || num(media); if (!(cheio > 0)) return { orcamento, porDia, dias: null };
    let falta = cheio;
    if (!i && orcamento > 0) {
      const T = L.filter((x) => x.tipo === "total"), D = L.filter((x) => x.tipo !== "total" && roda(x, d)).reduce((t, x) => t + num(x.valor), 0);
      falta = Math.max(0, D - Math.max(0, num(deHoje) - T.reduce((t, x) => t + num(x.hoje), 0))) + T.filter((x) => roda(x, d)).reduce((t, x) => t + Math.max(0, cota(x) - num(x.hoje)), 0);
    }
    if (s <= falta) return { orcamento, porDia, dias: n + s / cheio };
    s -= falta; n += falta / cheio;
  }
  return { orcamento, porDia, dias: n + s / cheio };
}
// Uma leitura só dos orçamentos por pedido: serve a projeção e o saldo
const lerPrevisao = (ctx) => (ctx._previsao ||= SECOES.previsao(ctx));

const SO_SE_PEDIR = ["campanhas", "grupos", "gasto", "previsao"];
// "15/12 09:30" no horário de Brasília
const horaSP = (ms) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
// Erro de limite de leituras do Meta (por conta, por app ou por usuário)
const ehLimiteMeta = (msg) => /\[código (4|17|32|613|80000|80004)\b|excessivo|too many|limit reached|request limit/i.test(String(msg || ""));

// ------------------------------------------------------------
//  Rota principal
// ------------------------------------------------------------

// ------------------------------------------------------------
//  Sites dos anúncios (24/12): todo dia às 7h30 abre as páginas para onde os anúncios ativos levam
//  Agendamento no Cloudflare (Settings → Triggers → Cron): "30-59 10 * * *" = 7h30 a 7h59 em São Paulo, uma execução por minuto.
//  Plano gratuito do Cloudflare: até 50 chamadas para fora por execução. Cada execução cuida de 1 ou 2 clientes da fila do dia.
//  Só confere se a página abre (status 200 a 399). Falhou: tenta de novo 30 s depois. Site que recusa robô = "não deu para verificar".
// ------------------------------------------------------------
const SITES_ORCAMENTO = 44, SITES_COLETA = 6, SITES_MAX_URLS = 15, SITES_ESPERA = 30e3;
const LINK_SEM_SITE = /(^|\.)(whatsapp\.com|wa\.me|m\.me|fb\.me|facebook\.com|fb\.com|instagram\.com|messenger\.com)$/i;
function normalizarSite(u) {
  try {
    const x = new URL(String(u || "").trim());
    if (!/^https?:$/.test(x.protocol) || LINK_SEM_SITE.test(x.hostname)) return null;
    return `${x.protocol}//${x.hostname.toLowerCase()}${x.pathname.replace(/\/+$/, "")}`;
  } catch { return null; }
}
const esperaMs = (ms) => new Promise((r) => setTimeout(r, ms));
// Abre a página seguindo até 5 redirecionamentos (cada um conta no limite de chamadas da execução)
async function abrirSite(url, orc) {
  const t0 = Date.now(), ac = new AbortController(), to = setTimeout(() => ac.abort(), 20e3);
  let atual = url;
  try {
    for (let salto = 0; salto < 6; salto++) {
      if (orc.resta <= 0) return { sem_orcamento: true };
      orc.resta--;
      const r = await fetch(atual, { redirect: "manual", signal: ac.signal, headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.5" } });
      const loc = r.headers.get("location");
      try { await r.body?.cancel(); } catch {}
      if ([301, 302, 303, 307, 308].includes(r.status) && loc) { atual = new URL(loc, atual).toString(); continue; }
      const ok = r.status >= 200 && r.status < 400, srv = r.headers.get("server") || "";
      const protecao = !ok && (r.headers.get("cf-mitigated") === "challenge" || ([403, 429].includes(r.status) && /cloudflare|akamai|sucuri|incapsula|captcha|ddos/i.test(srv)));
      return { ok, status: r.status, ms: Date.now() - t0, ...(atual !== url ? { final: atual } : {}), ...(protecao ? { protecao: true } : {}) };
    }
    return { ok: false, status: 0, ms: Date.now() - t0, erro: "redireciona sem parar" };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, erro: e?.name === "AbortError" ? "não respondeu em 20 s" : `não conectou (${String(e?.message || e).slice(0, 80)})` };
  } finally { clearTimeout(to); }
}
async function emLotesSites(itens, n, fn) { for (let i = 0; i < itens.length; i += n) await Promise.all(itens.slice(i, i + n).map(fn)); }
async function verificarSitesCliente(links, orc) {
  const mapa = new Map();
  for (const l of links) {
    const u = normalizarSite(l.url); if (!u) continue;
    const e = mapa.get(u) || { url: u, campanhas: [] };
    if (l.campanha && !e.campanhas.includes(l.campanha) && e.campanhas.length < 3) e.campanhas.push(l.campanha);
    mapa.set(u, e);
  }
  const todas = [...mapa.values()], lista = todas.slice(0, SITES_MAX_URLS);
  await emLotesSites(lista, 5, async (s) => Object.assign(s, await abrirSite(s.url, orc)));
  const falhas = lista.filter((s) => !s.ok && !s.protecao && !s.sem_orcamento);
  if (falhas.length && orc.resta > 0) {
    await esperaMs(SITES_ESPERA);
    await emLotesSites(falhas, 5, async (s) => { const r = await abrirSite(s.url, orc); if (!r.sem_orcamento) Object.assign(s, { erro: undefined, final: undefined, protecao: undefined }, r, { tentativas: 2 }, r.ok ? { oscilou: true } : {}); });
  }
  const urls = lista.map((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)));
  return { urls, total: urls.length, no_ar: urls.filter((s) => s.ok).length, fora: urls.filter(siteFora).length, protecao: urls.filter((s) => s.protecao).length, sem_verificar: urls.filter((s) => s.sem_orcamento).length + (todas.length - lista.length) };
}
const siteFora = (s) => !s.ok && !s.protecao && !s.sem_orcamento;
async function sitesRodada(env, plat, linksDe) {
  if (!env.DASH_DB) return { erro: "sem DASH_DB" };
  const dia = somaDiasSP(0), chaveF = `sites:fila:${plat}`;
  let fila = (await kvLer(env, chaveF).catch(() => null)) || {};
  if (fila.dia !== dia) fila = { dia, feitos: [] };
  const pend = (await todosClientes(env, plat)).filter((c) => c.conta && !fila.feitos.includes(c.codigo));
  const orc = { resta: SITES_ORCAMENTO }, feitos = [];
  for (const c of pend) {
    if (feitos.length && orc.resta < 22) break; // o próximo cliente fica para a execução seguinte (1 minuto depois)
    fila.feitos.push(c.codigo); await kvGravar(env, chaveF, fila); // marca antes: se esta execução cair, não repete sem fim
    const cliente = await acharCliente(env, c.codigo, plat);
    let res;
    try { orc.resta -= SITES_COLETA; res = await verificarSitesCliente(await linksDe(env, cliente), orc); }
    catch (e) { res = { erro: `Não consegui ler os anúncios: ${String(e?.message || e).slice(0, 160)}`, urls: [], total: 0, no_ar: 0, fora: 0, protecao: 0, sem_verificar: 0 }; }
    await kvGravar(env, `sites:${plat}:${c.codigo}`, { dia, em: new Date().toISOString(), ...res });
    await apagarDash(env, `res3:${plat === "google" ? "g" : "m"}:${c.codigo}`).catch(() => {}); // o painel vê na próxima leitura
    feitos.push(c.codigo);
  }
  return { dia, feitos, resta: orc.resta };
}
// Para o painel (resumo) e o aviso do sininho
const urlCurta = (u) => String(u || "").replace(/^https?:\/\/(www\.)?/, "");
function motivoSite(s) {
  if (s.erro) return s.erro;
  if (s.status === 404) return "erro 404, página não encontrada";
  if (s.status >= 500) return `erro ${s.status} no servidor do site`;
  return `erro ${s.status}`;
}
function resumoSites(s) {
  if (!s) return null;
  return { dia: s.dia, em: s.em, total: s.total || 0, no_ar: s.no_ar || 0, protecao: s.protecao || 0, sem_verificar: s.sem_verificar || 0, erro: s.erro || null,
    urls: (s.urls || []).map((u) => u.url), ok: (s.urls || []).filter((u) => u.ok).map((u) => u.url), fora: (s.urls || []).filter(siteFora).map((u) => ({ url: u.url, motivo: motivoSite(u) })) };
}
function alertasSites(s) {
  if (!s || (s.dia !== somaDiasSP(0) && s.dia !== somaDiasSP(-1))) return [];
  const fora = (s.urls || []).filter(siteFora);
  if (!fora.length) return [];
  return [{ id: "site_fora", nivel: "er", texto: fora.length === 1 ? `Site fora do ar: ${urlCurta(fora[0].url)} (${motivoSite(fora[0])})` : `${fora.length} páginas dos anúncios fora do ar: ${fora.slice(0, 2).map((u) => urlCurta(u.url)).join(", ")}${fora.length > 2 ? "…" : ""}` }];
}

// Meta: links dos criativos dos anúncios ativos em conjuntos no ar (WhatsApp, Messenger e formulário não são site)
async function linksSitesMeta(env, cliente) {
  if (!env.META_TOKEN) throw new Error("falta o META_TOKEN");
  const ctx = { token: env.META_TOKEN }, act = `act_${String(cliente.meta_ads || "").replace(/\D/g, "")}`, filtro = cliente.filtro_campanha || "";
  const sets = await leve(ctx, `${act}/adsets`, { fields: "id,end_time", effective_status: ["ACTIVE"] });
  const noAr = sets.filter(naoTerminou).map((s) => String(s.id)).slice(0, 200);
  if (!noAr.length) return [];
  const ads = await leve(ctx, `${act}/ads`, { fields: "id,campaign{name},creative{object_story_spec,asset_feed_spec}", effective_status: ["ACTIVE"], filtering: [{ field: "adset.id", operator: "IN", value: noAr }] });
  const L = [];
  for (const a of ads) {
    const nome = a.campaign?.name || ""; if (filtro && !nome.includes(filtro)) continue;
    const cr = a.creative || {}, s = cr.object_story_spec || {}, f = cr.asset_feed_spec || {};
    const links = [s.link_data?.link, s.video_data?.call_to_action?.value?.link, s.template_data?.link, ...(s.link_data?.child_attachments || []).map((c) => c.link), ...(f.link_urls || []).map((l) => l.website_url)];
    for (const url of links) if (url) L.push({ url, campanha: nome });
  }
  return L;
}

// ------------------------------------------------------------
//  Campanhas contínuas (24/12): lembrar de desligar no último dia útil do mês
//  Contínua = campanha rodando sem data final (Meta: campanha sem término e com conjunto ativo sem término).
//  Dia do aviso: último dia útil do mês (sem sábado, domingo e feriados nacionais). Vale para as que começaram até o fim
//  do mês. "Ok, desligo" esconde até o próximo dia útil; se ainda estiver rodando, volta em vermelho.
//  "Ignorar (é contínua)" vale para sempre (desfazer na lista do sininho da marca). Some sozinho quando a campanha é pausada.
// ------------------------------------------------------------
const isoMais = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const mesMais = (mes, n) => { const [a, m] = mes.split("-").map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7); };
function pascoaISO(a) {
  const b = a % 19, c = Math.floor(a / 100), d = a % 100, e = Math.floor(c / 4), f = c % 4, g = Math.floor((c + 8) / 25), h = Math.floor((c - g + 1) / 3);
  const i = (19 * b + c - e - h + 15) % 30, k = Math.floor(d / 4), l = d % 4, L = (32 + 2 * f + 2 * k - i - l) % 7, m = Math.floor((b + 11 * i + 22 * L) / 451);
  const mes = Math.floor((i + L - 7 * m + 114) / 31), dia = ((i + L - 7 * m + 114) % 31) + 1;
  return `${a}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}
// Feriados nacionais: Confraternização, Tiradentes, Trabalho, Independência, Aparecida, Finados, República, Consciência Negra, Natal + Sexta-feira Santa
const FERIADOS_FIXOS = ["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25"];
function ehDiaUtil(iso) {
  const w = new Date(`${iso}T12:00:00Z`).getUTCDay();
  if (w === 0 || w === 6 || FERIADOS_FIXOS.includes(iso.slice(5))) return false;
  return iso !== isoMais(pascoaISO(+iso.slice(0, 4)), -2);
}
const ultimoDiaMes = (mes) => isoMais(`${mesMais(mes, 1)}-01`, -1);
function diaAvisoMes(mes) { let d = ultimoDiaMes(mes); while (!ehDiaUtil(d)) d = isoMais(d, -1); return d; }
function proxDiaUtil(iso) { let d = isoMais(iso, 1); while (!ehDiaUtil(d)) d = isoMais(d, 1); return d; }
const dataBRc = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const CONTINUAS_DESDE = "2026-12"; // primeiro mês com aviso (o recurso entrou em 24/12/2026): não avisa de meses anteriores
function continuasInfo(lista, reg, hoje = somaDiasSP(0)) {
  const mesHoje = hoje.slice(0, 7), mes = hoje >= diaAvisoMes(mesHoje) ? mesHoje : mesMais(mesHoje, -1);
  const aviso = diaAvisoMes(mes), fim = ultimoDiaMes(mes), ign = reg?.ignorar || {}, ok = reg?.ok || {};
  const info = { mes, aviso, fim, proximo: diaAvisoMes(mes === mesHoje ? mesMais(mesHoje, 1) : mesHoje), itens: [], ignoradas: Object.entries(ign).map(([id, v]) => ({ id, nome: v.nome || id, em: v.em || null })) };
  if (mes < CONTINUAS_DESDE) return info;
  if (!Array.isArray(lista)) return { ...info, erro: "não consegui ler as campanhas agora" };
  const vistos = new Set();
  for (const c of lista) {
    if (!c?.id || vistos.has(c.id)) continue; vistos.add(c.id);
    if (ign[c.id] || (c.inicio && c.inicio > fim)) continue; // ignorada ou começou depois do mês do aviso
    const o = ok[c.id];
    if (o && hoje < proxDiaUtil(o.em)) continue; // marcou Ok: espera o próximo dia útil
    info.itens.push({ id: c.id, nome: c.nome || c.id, estado: o ? "ok_rodando" : hoje > aviso ? "atrasada" : "hoje", ...(o ? { ok_em: o.em } : {}) });
  }
  return info;
}
function alertaContinuas(info) {
  if (!info?.itens?.length) return [];
  const nomes = (l) => l.map((c) => c.nome).join(", "), hoje = info.itens.filter((c) => c.estado === "hoje"), atras = info.itens.filter((c) => c.estado !== "hoje");
  const partes = [];
  if (hoje.length) partes.push(`Desligar hoje: ${hoje.length === 1 ? "1 campanha" : `${hoje.length} campanhas`} sem data final (${nomes(hoje)})`);
  if (atras.length) partes.push(`Ainda rodando depois de ${dataBRc(info.fim)}, sem data final: ${nomes(atras)}`);
  return [{ id: "campanhas_continuas", nivel: atras.length ? "er" : "at", texto: partes.join(" · "), campanhas: info.itens }];
}
// ---------- Finalizar notificação (28/12): some para a equipe toda neste mês ----------
// Volta quando muda o motivo: verba (valor, "roda até" ou aprovado), saldo (recarga) ou site (próxima verificação). Virou o mês, zera.
const FINALIZAVEIS = ["verba_definir", "verba_passou", "verba_ritmo", "verba_diretoria", "saldo_registrar", "saldo_baixo", "saldo_acabou", "site_fora"];
const RECARGA_MIN = 20; // saldo que sobe mais que isto (R$) = recarga; menos é ajuste da plataforma
function chaveAviso(id, c) {
  const v = c.verba || {};
  if (id === "verba_passou" || id === "verba_ritmo") return `${v.valor}|${v.fim || ""}`;
  if (id === "verba_diretoria") return `${v.valor}|${c.diretoria?.valor ?? ""}`;
  if (id === "saldo_baixo" || id === "saldo_acabou") return c.saldo?.saldo == null ? "" : String(c.saldo.saldo);
  if (id === "site_fora") return String(c.sites?.em || c.sites?.dia || "");
  return "";
}
function aplicarFinalizados(corpo, reg) {
  const novo = {}, vale = {}, id0 = (id) => id === "saldo_baixo" || id === "saldo_acabou"; let mudou = false;
  for (const [id, f] of Object.entries(reg || {})) {
    if (f.mes !== corpo.mes) { mudou = true; continue; }
    if (id0(id)) {
      const agora = corpo.saldo?.saldo, antes = f.chave === "" ? null : Number(f.chave);
      if (agora != null && antes != null && agora > antes + RECARGA_MIN) { mudou = true; continue; } // recarregou: o próximo aviso vale de novo
      if (agora != null && (antes == null || agora <= antes - 1)) { novo[id] = { ...f, chave: String(agora) }; vale[id] = true; mudou = true; continue; } // guarda o menor saldo visto
    } else if (f.chave !== chaveAviso(id, corpo)) { mudou = true; continue; }
    novo[id] = f; vale[id] = true;
  }
  const alertas = [], finalizados = [];
  for (const x of corpo.alertas || []) {
    if (vale[x.id]) finalizados.push({ id: x.id, texto: x.texto, em: novo[x.id].em });
    else alertas.push(FINALIZAVEIS.includes(x.id) ? { ...x, finalizar: chaveAviso(x.id, corpo) } : x);
  }
  return { corpo: { ...corpo, alertas, finalizados }, reg: novo, mudou };
}
async function comFinalizados(env, chave, corpo) {
  const [, plat, ...cod] = chave.split(":"); // finalizados:<plat>:<codigo>
  let reg = null; try { reg = await kvLer(env, chave); } catch { return corpo; }
  const r = aplicarFinalizados(corpo, reg);
  if (r.mudou) try { await kvGravar(env, chave, r.reg); } catch {}
  return comCobranca(env, plat, cod.join(":"), r.corpo);
}
// ---------- Notificações resolvidas (28/12, 13h32): o que avisava e deixou de avisar, com o que mudou ----------
// Guardado em avisos:<plat>:<codigo> = { mes, ativos: { id: { desde, texto, v } }, resolvidos: [{ id, texto, de, em, mudou }] }.
// É visto quando o resumo é refeito (painel aberto), então a hora é a de quando o painel percebeu.
const TROCOU_POR = { verba_ritmo: "verba_passou", saldo_baixo: "saldo_acabou" }; // piorou: vira outro aviso, não é resolvido
function fotoAviso(c) {
  const v = c.verba || {};
  return { valor: v.valor ?? null, proj: v.proj ?? null, gasto: v.gasto ?? null, base: v.base || null, saldo: c.saldo?.saldo ?? null };
}
// null = não deu para saber agora (continua como ativo); texto = o que mudou
function oQueMudou(id, antes, c) {
  const v = c.verba || {}, s = c.saldo || {}, r = (x) => brlG(x);
  if (id === "verba_definir") return v.valor ? `Verba definida: ${r(v.valor)}` : null;
  if (id === "verba_ritmo" || id === "verba_passou") {
    if (!v.valor) return "A verba do mês foi tirada do dash";
    if (id === "verba_ritmo" && v.restantes > 0 && v.base !== "orcamento" && antes.base === "orcamento") return null; // não leu os orçamentos agora
    if (antes.valor && antes.valor !== v.valor) return `Verba foi de ${r(antes.valor)} para ${r(v.valor)}`;
    if (id === "verba_passou") return `Gasto de ${r(v.gasto)} dentro da verba de ${r(v.valor)}`;
    if (!(v.restantes > 0)) return `A veiculação terminou: gastou ${r(v.gasto)} de ${r(v.valor)}`;
    if (v.pausado) return `Campanhas pausadas: gastou ${r(v.gasto)} de ${r(v.valor)}`;
    return `Projeção foi de ${r(antes.proj)} para ${r(v.proj)} (verba ${r(v.valor)})`;
  }
  if (id === "verba_diretoria") return c.diretoria?.valor && v.valor ? `Dash e diretoria iguais: ${r(v.valor)}` : null;
  if (id === "saldo_registrar") return s.configurado && s.saldo != null ? `Saldo registrado: ${r(s.saldo)}` : null;
  if (id === "saldo_baixo" || id === "saldo_acabou") {
    if (s.erro || s.saldo == null) return null;
    if (antes.saldo != null && s.saldo > antes.saldo + RECARGA_MIN) return `Saldo foi de ${r(antes.saldo)} para ${r(s.saldo)}`;
    return s.dias != null ? `Saldo de ${r(s.saldo)} dura ~${Math.floor(s.dias)} dias no ritmo atual` : `Saldo atual: ${r(s.saldo)}`;
  }
  if (id === "site_fora") return c.sites && !(c.sites.fora || []).length && c.sites.no_ar > 0 ? "As páginas dos anúncios voltaram a abrir" : null;
  return null;
}
function registrarAvisos(reg, c, agora = new Date().toISOString()) {
  const diaSP = (iso) => new Date(Date.parse(iso) - 3 * 3600e3).toISOString().slice(0, 10), novoMes = !reg || reg.mes !== c.mes;
  const ativos = {}, foto = fotoAviso(c), agoraIds = new Map((c.alertas || []).filter((x) => FINALIZAVEIS.includes(x.id)).map((x) => [x.id, x]));
  let resolvidos = novoMes ? [] : [...(reg.resolvidos || [])];
  for (const [id, x] of Object.entries(reg?.ativos || {})) {
    if (agoraIds.has(id) || (novoMes && id.startsWith("verba_")) || agoraIds.has(TROCOU_POR[id])) continue;
    const mudou = oQueMudou(id, x.v || {}, c);
    if (mudou === null) { ativos[id] = x; continue; }
    // vai e volta no mesmo dia: fica só o último
    resolvidos = resolvidos.filter((y) => !(y.id === id && diaSP(y.em) === diaSP(agora)));
    resolvidos.push({ id, texto: x.texto, de: x.desde, em: agora, mudou });
  }
  for (const [id, x] of agoraIds) ativos[id] = { desde: reg?.ativos?.[id]?.desde || agora, texto: x.texto, v: foto };
  return { mes: c.mes, ativos, resolvidos: resolvidos.slice(-30) };
}
async function comResolvidos(env, chave, corpo) {
  try {
    const antes = await kvLer(env, chave), novo = registrarAvisos(antes, corpo);
    if (JSON.stringify(antes) !== JSON.stringify(novo)) await kvGravar(env, chave, novo);
    return { ...corpo, resolvidos: novo.resolvidos };
  } catch { return corpo; }
}

async function finalizarGestao(env, chave, corpo) {
  const id = String(corpo.id || ""), acao = corpo.acao;
  if (!FINALIZAVEIS.includes(id) || !["finalizar", "desfazer"].includes(acao)) throw new Error("Pedido inválido");
  const reg = (await kvLer(env, chave)) || {};
  if (acao === "finalizar") reg[id] = { mes: somaDiasSP(0).slice(0, 7), em: new Date().toISOString(), chave: String(corpo.chave ?? "").slice(0, 80), texto: String(corpo.texto || "").slice(0, 300) };
  else delete reg[id];
  await kvGravar(env, chave, reg);
  return { ok: true };
}

// ---------- Aplicar orçamento na plataforma + histórico de alterações (28/12, 14h07) ----------
// Muda dinheiro de verdade: sempre com a senha da equipe (sem o secret GESTAO_CHAVE a rota não funciona), só se o valor
// atual ainda for o que a pessoa viu, e acima de 3 vezes o valor atual só com confirmação.
// Histórico em D1: historico:<plat>:<codigo> = [{ id, em, origem, acao, itens: [{ nome, conjunto, tipo, de, para, erro }] }], mais novo no fim.
const APLICAR_VEZES = 3, HIST_MAX = 150;
function conferirAplicar(corpo) {
  const L = Array.isArray(corpo?.itens) ? corpo.itens : [];
  if (!L.length || L.length > 40) throw new Error("Escolha de 1 a 40 campanhas por vez");
  const ids = new Set(), c2 = (x) => Math.round(Number(x) * 100) / 100;
  const itens = L.map((x) => {
    const id = String(x?.id || ""), de = c2(x?.de), para = c2(x?.para), nome = String(x?.nome || "").slice(0, 200) || id;
    if (!/^\d{1,25}$/.test(id) || ids.has(id)) throw new Error("Pedido inválido: campanha sem identificação ou repetida");
    ids.add(id);
    if (!(de > 0) || !Number.isFinite(para) || para > 1e7) throw new Error(`Valor inválido em ${nome}`);
    if (para < 1) throw new Error(`O novo valor de ${nome} precisa ser de pelo menos R$ 1,00`);
    if (Math.abs(para - de) < 0.005) throw new Error(`${nome} já está com esse valor`);
    return { id, nome, conjunto: String(x?.conjunto || "").slice(0, 200) || null, tipo: x?.tipo === "total" ? "total" : "diaria", de, para };
  });
  const acima = itens.filter((x) => x.para > x.de * APLICAR_VEZES);
  if (acima.length && corpo.confirmado !== true) throw new Error(`Mais de ${APLICAR_VEZES} vezes o valor atual, precisa confirmar: ${acima.map((x) => x.conjunto || x.nome).join(", ")}`);
  return itens;
}
const mudouDesde = (x, atual) => `${x.conjunto || x.nome}: o orçamento mudou na plataforma desde que você abriu (era ${brlG(x.de)}, agora é ${brlG(atual)}). Feche e abra o Calcular de novo.`;
async function gravarHistorico(env, chave, reg) {
  const L = (await kvLer(env, chave)) || [];
  L.push({ id: Date.now(), em: new Date().toISOString(), ...reg });
  await kvGravar(env, chave, L.slice(-HIST_MAX));
}
async function responderAplicar(env, plat, codigo, itens, executar) {
  const feitos = await executar(itens), certos = feitos.filter((x) => !x.erro); // [{ ...item, erro? }]
  let historico = true;
  if (certos.length) {
    try { await gravarHistorico(env, `historico:${plat}:${codigo}`, { origem: "painel", acao: "orcamento", itens: feitos.map(({ id, ...x }) => x) }); } catch { historico = false; }
    await ajustarPlano(env, plat, codigo, certos).catch(() => {});
    await apagarDash(env, `res3:${plat === "google" ? "g" : "m"}:${codigo}`);
  }
  return { ok: certos.length === feitos.length, feitos: certos.length, itens: feitos, historico };
}
// O token precisa da permissão ads_management; com ads_read só lê. null = não deu para saber
async function podeAplicarMeta(ctx) {
  const tem = (L) => L.includes("ads_management");
  try { const p = await graph(ctx, "me/permissions"); if (Array.isArray(p) && p.length) return tem(p.filter((x) => x.status === "granted").map((x) => x.permission)); } catch {}
  try { const d = await graph(ctx, "debug_token", { input_token: ctx.token }); const e = d.data?.scopes || d.scopes; if (Array.isArray(e)) return tem(e); } catch {}
  return null;
}
async function aplicarNoMeta(ctx, itens) {
  // Valor atual de cada uma, uma leitura por item, de 5 em 5 (o parâmetro "ids", que lia tudo junto, acabou na v26)
  const lerUm = (x) => graph(ctx, x.id, { fields: "id,name,account_id,daily_budget,lifetime_budget" }), A = {};
  for (let i = 0; i < itens.length; i += 5) for (const o of await Promise.all(itens.slice(i, i + 5).map(lerUm))) A[o.id] = o;
  const campo = (x) => (x.tipo === "total" ? "lifetime_budget" : "daily_budget");
  for (const x of itens) {
    const o = A[x.id], atual = r2g(num(o?.[campo(x)]) / 100);
    if (!o || String(o.account_id) !== String(ctx.conta)) throw new Error(`Não achei ${x.conjunto || x.nome} nesta conta. Feche e abra o Calcular de novo.`);
    if (Math.abs(atual - x.de) >= 0.005) throw new Error(mudouDesde(x, atual));
  }
  const um = async (x) => {
    try {
      const r = await fetch(`https://graph.facebook.com/${META_API}/${x.id}`, { method: "POST", headers: { Authorization: `Bearer ${ctx.token}`, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ [campo(x)]: String(Math.round(x.para * 100)) }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && !j.error) return x;
      const e = j.error || {};
      return { ...x, erro: [10, 200, 294].includes(e.code) ? "o token do Meta não tem permissão para alterar (ads_management)" : e.error_user_msg || e.message || `HTTP ${r.status}` };
    } catch (e) { return { ...x, erro: `sem resposta do Meta (${String(e.message || e)}): confira na plataforma` }; }
  };
  const R = []; for (let i = 0; i < itens.length; i += 5) R.push(...(await Promise.all(itens.slice(i, i + 5).map(um))));
  if (R.every((x) => x.erro)) throw new Error(`O Meta não aceitou: ${R[0].erro}`);
  return R;
}

// ---------- Pausar campanhas pela notificação (31/12) ----------
// Sempre com a senha da equipe. Só mexe no status da campanha, só em campanha desta conta, e confere lendo de novo.
function conferirPausar(corpo) {
  const L = Array.isArray(corpo?.itens) ? corpo.itens : [], ids = new Set();
  if (!L.length || L.length > 60) throw new Error("Escolha de 1 a 60 campanhas por vez");
  return L.map((x) => {
    const id = String(x?.id || "");
    if (!/^\d{1,25}$/.test(id) || ids.has(id)) throw new Error("Pedido inválido: campanha sem identificação ou repetida");
    ids.add(id); return { id, nome: String(x?.nome || "").slice(0, 200) || id };
  });
}
async function responderPausar(env, plat, codigo, itens, executar) {
  const feitos = await executar(itens), certos = feitos.filter((x) => !x.erro), novas = certos.filter((x) => !x.ja); // ja = já estava pausada
  let historico = true;
  if (novas.length) { try { await gravarHistorico(env, `historico:${plat}:${codigo}`, { origem: "painel", acao: "pausar", titulo: novas.length === 1 ? "Campanha pausada" : `${novas.length} campanhas pausadas`, itens: feitos.filter((x) => !x.ja).map(({ id, ...x }) => x) }); } catch { historico = false; } }
  if (certos.length) {
    // a leitura reserva (usada quando a plataforma limita) também deixa de contar com elas
    try {
      const chave = `cru:${plat}:${codigo}`, g = await lerDash(env, chave), P = g?.corpo?.plano, ids = new Set(certos.map((x) => x.id)), nomes = new Set(certos.map((x) => x.nome));
      if (P) { if (P.continuas) P.continuas = P.continuas.filter((c) => !ids.has(String(c.id))); P.itens = (P.itens || []).filter((x) => !(x.nomes || []).length || x.nomes.some((n) => !nomes.has(n))); await guardarDash(env, chave, g.corpo); }
    } catch {}
    await apagarDash(env, `res3:${plat === "google" ? "g" : "m"}:${codigo}`); if (plat === "google") await apagarDash(env, `base2:g:${codigo}`);
  }
  return { ok: certos.length === feitos.length, feitos: novas.length, itens: feitos, historico };
}
async function pausarNoMeta(ctx, itens) {
  const lerUm = (x) => graph(ctx, x.id, { fields: "id,name,account_id,status,objective" }), A = {}; // objective: só campanha tem (conjunto e anúncio dão erro)
  for (let i = 0; i < itens.length; i += 5) for (const o of await Promise.all(itens.slice(i, i + 5).map(lerUm))) A[o.id] = o;
  for (const x of itens) { const o = A[x.id]; if (!o || String(o.account_id) !== String(ctx.conta)) throw new Error(`Não achei a campanha ${x.nome} nesta conta. Feche e abra a janela de novo.`); x.nome = o.name || x.nome; }
  const um = async (x) => {
    if (A[x.id].status === "PAUSED") return { ...x, ja: true };
    try {
      const r = await fetch(`https://graph.facebook.com/${META_API}/${x.id}`, { method: "POST", headers: { Authorization: `Bearer ${ctx.token}`, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ status: "PAUSED" }) });
      const j = await r.json().catch(() => ({})), e = j.error || {};
      if (!r.ok || j.error) return { ...x, erro: [10, 200, 294].includes(e.code) ? "o token do Meta não tem permissão para alterar (ads_management)" : e.error_user_msg || e.message || `HTTP ${r.status}` };
      const d = await lerUm(x).catch(() => null); // confere lendo de novo
      return d && d.status !== "PAUSED" ? { ...x, erro: "continua ativa no Meta" } : x;
    } catch (e) { return { ...x, erro: `sem resposta do Meta (${String(e.message || e)}): confira na plataforma` }; }
  };
  const R = []; for (let i = 0; i < itens.length; i += 5) R.push(...(await Promise.all(itens.slice(i, i + 5).map(um))));
  if (R.every((x) => x.erro)) throw new Error(`O Meta não aceitou: ${R[0].erro}`);
  return R;
}

async function continuasGestao(env, chave, corpo) {
  const id = String(corpo.id || "").replace(/[^\w-]/g, "").slice(0, 40), nome = String(corpo.nome || "").slice(0, 200), acao = corpo.acao;
  if (!id || !["ok", "ignorar", "desfazer"].includes(acao)) throw new Error("Pedido inválido");
  const reg = (await kvLer(env, chave)) || {};
  reg.ignorar ||= {}; reg.ok ||= {};
  if (acao === "ok") reg.ok[id] = { nome, em: somaDiasSP(0) };
  if (acao === "ignorar") { reg.ignorar[id] = { nome, em: somaDiasSP(0) }; delete reg.ok[id]; }
  if (acao === "desfazer") { delete reg.ignorar[id]; delete reg.ok[id]; }
  await kvGravar(env, chave, reg);
  return { ok: true, registro: reg };
}

export default {
  // Sites dos anúncios: o agendamento (Cron) do Cloudflare chama aqui
  async scheduled(evento, env, ctxCf) { ctxCf.waitUntil(sitesRodada(env, "meta", linksSitesMeta).catch((e) => console.log("sites:", String(e?.message || e)))); },
  async fetch(request, env, ctxCf) {
    if (request.method === "OPTIONS") return resposta(null, 204);

    const url = new URL(request.url);
    // Visão do gestor: saldo, verba do mês, marcações, índices e o que mais só a equipe usa
    if (url.pathname.startsWith("/gestao/") || url.pathname === "/saldo") return gestao(request, env, url, ctxCf);
    if (url.pathname !== "/api") return resposta({ erro: "Rota não encontrada" }, 404);

    const cliente = await acharCliente(env, url.searchParams.get("cliente"), "meta");
    if (!cliente) return resposta({ erro: "Cliente não encontrado" }, 404);

    // Período
    const de = url.searchParams.get("de");
    const ate = url.searchParams.get("ate");
    let periodo;
    if (de && ate) {
      if (!DATA_REGEX.test(de) || !DATA_REGEX.test(ate) || de > ate) {
        return resposta({ erro: "Use datas no formato AAAA-MM-DD, com início antes do fim" }, 400);
      }
      periodo = { de, ate };
    } else {
      const preset = url.searchParams.get("periodo") || "last_30d";
      if (!PERIODOS.includes(preset)) return resposta({ erro: "Período inválido" }, 400);
      periodo = { preset };
    }

    // Seções pedidas (padrão: todas)
    // Campanha e conjunto escolhidos nos seletores do dash: tudo do período passa a ser só deles (saldo continua sendo da conta)
    const campanha = url.searchParams.get("campanha") || "", grupo = url.searchParams.get("grupo") || "";
    if ((campanha && !/^\d{1,20}$/.test(campanha)) || (grupo && (!campanha || !/^\d{1,20}$/.test(grupo)))) return resposta({ erro: "Campanha ou conjunto inválido" }, 400);

    const pedidas = (url.searchParams.get("secoes") || Object.keys(SECOES).filter((s) => !SO_SE_PEDIR.includes(s)).join(","))
      .split(",")
      .filter((s) => SECOES[s]);
    if (!pedidas.length) return resposta({ erro: "Nenhuma seção válida" }, 400);

    if (!env.META_TOKEN) return resposta({ erro: "Secret META_TOKEN não encontrado no Cloudflare" }, 500);

    // Cache: período que inclui hoje vale só 5 min (dado mudando); fresco=1 busca agora (botão Atualizar do painel)
    const fresco = url.searchParams.get("fresco") === "1";
    url.searchParams.delete("fresco");
    const chave = url.toString();
    const ateQ = url.searchParams.get("ate"), hojeTxt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    const CACHE_MIN = !ateQ || ateQ >= hojeTxt ? 5 : CACHE_MIN_PASSADO;
    const mem = fresco ? null : memoria.get(chave);
    if (mem && mem.expira > Date.now()) return resposta(mem.corpo, 200, { "Cache-Control": `public, max-age=${CACHE_MIN * 60}` });
    const cache = typeof caches !== "undefined" ? caches.default : null;
    const chaveCache = new Request(chave + "&_cache=1", { method: "GET" }); // mude o número para descartar o cache antigo
    const emCache = cache && !fresco && (await cache.match(chaveCache));
    if (emCache) return emCache;
    // Guardado no banco (vale entre reinícios do worker e para qualquer aparelho): até "fresco" devolve na hora; até "velho" devolve na hora e atualiza por trás
    const pol = politicaDash(ateQ, hojeTxt, 7);
    // (Lido também com fresco=1: se o Meta limitar as leituras, a última resposta boa serve de reserva)
    const guardado = await lerDash(env, "m:" + chave);
    if (!fresco && guardado && Date.now() - guardado.em < pol.fresco) return resposta(guardado.corpo, 200, { "Cache-Control": `public, max-age=${CACHE_MIN * 60}` });
    const usarVelho = !fresco && guardado && Date.now() - guardado.em < pol.velho;

    const calcular = async () => {
      const corpo = {
        cliente: cliente.nome,
        empresa: cliente.empresa,
        plataforma: "meta",
        metas: cliente.metas || null,
        conversao: cliente.conversao || null, // clientes ligados pelo Painel: como chamar as conversões
        periodo,
        atualizado_em: new Date().toISOString(),
        erros: {},
      };

      const ctx = {
        token: env.META_TOKEN,
        conta: String(cliente.meta_ads).replace(/\D/g, ""),
        periodo,
        filtroCampanha: cliente.filtro_campanha || null,
        campanha: campanha || null,
        grupo: grupo || null,
        ga4: cliente.ga4 || null,
        ga4Eventos: cliente.ga4_eventos || [],
        credGoogle: (() => {
          try { const c = JSON.parse(env.GOOGLE_ADS_CREDENTIALS || ""); return c.client_email && c.private_key ? c : null; } catch { return null; }
        })(),
      };

      // Busca todas as seções em paralelo. Se uma falhar, as outras continuam.
      // GA4 por último: o Worker abre só 6 conexões ao mesmo tempo e o tempo-limite do GA4 corria enquanto ele esperava na fila
      const ordem = [...pedidas.filter((s) => s !== "qualidade"), ...pedidas.filter((s) => s === "qualidade")];
      const resultados = [
        ...(await Promise.allSettled(ordem.filter((s) => s !== "qualidade").map((s) => SECOES[s](ctx)))),
        ...(await Promise.allSettled(ordem.filter((s) => s === "qualidade").map((s) => SECOES[s](ctx)))),
      ];
      ordem.forEach((s, i) => {
        if (resultados[i].status === "fulfilled") corpo[s] = resultados[i].value;
        else {
          corpo[s] = [];
          corpo.erros[s] = String(resultados[i].reason?.message || resultados[i].reason);
        }
      });

      // Seção que falhou (ex.: o Meta limitou as leituras da conta): usa a última resposta boa deste mesmo pedido, com aviso
      let reserva = false;
      for (const s of Object.keys(corpo.erros)) {
        const g = guardado?.corpo;
        if (!g || !Array.isArray(g[s]) || g.erros?.[s]) continue;
        corpo[s] = g[s];
        (ctx.avisos ||= []).push(`${s}: números de ${horaSP(guardado.em)} (${ehLimiteMeta(corpo.erros[s]) ? "o Meta limitou as leituras da conta agora" : "o Meta não respondeu agora"})`);
        delete corpo.erros[s];
        reserva = true;
      }

      if (ctx.avisos?.length) corpo.avisos = [...new Set(ctx.avisos)];

      const tudoFalhou = Object.keys(corpo.erros).length === pedidas.length;
      const final = resposta(corpo, tudoFalhou ? 502 : 200, Object.keys(corpo.erros).length || reserva ? { "Cache-Control": "no-store" } : {
        "Cache-Control": `public, max-age=${CACHE_MIN * 60}`,
      });
      // Só guarda no cache resposta sem nenhum erro (senão um bloqueio passageiro fica 30 min no painel)
      if (!Object.keys(corpo.erros).length && !reserva) {
        memoria.set(chave, { corpo, expira: Date.now() + CACHE_MIN * 60_000 });
        if (memoria.size > 200) memoria.delete(memoria.keys().next().value);
        if (cache) ctxCf.waitUntil(cache.put(chaveCache, final.clone()));
        ctxCf.waitUntil(guardarDash(env, "m:" + chave, corpo));
      }
      return final;
    };
    if (usarVelho) { ctxCf.waitUntil(calcular().catch(() => {})); return resposta(guardado.corpo, 200, { "Cache-Control": "no-store" }); }
    // Se quem pediu desistir (ex.: o painel espera 28 s), o cálculo continua e fica guardado para a próxima vez
    const tarefa = calcular();
    ctxCf.waitUntil(tarefa.catch(() => {}));
    return tarefa;
  },
};

// ---------- Memória no banco (DASH_DB → dash_cache): a resposta guardada por idade do período ----------
// Período com hoje: 5 min. Fechado há poucos dias (as conversões ainda se ajustam): 30 min, e até 6 h mostra o guardado e atualiza por trás.
// Mais antigo: 12 h, e até 7 dias mostra o guardado e atualiza por trás. Sem a ligação DASH_DB, nada disso roda.
function politicaDash(ate, hoje, diasAjuste) {
  // Período com hoje: 5 min novo; até 1 h mostra o guardado na hora e atualiza por trás (o Meta é lento e o painel desiste em 28 s)
  if (!ate || ate >= hoje) return { fresco: 5 * 60e3, velho: 3600e3 };
  const dias = Math.round((Date.parse(hoje) - Date.parse(ate)) / 864e5);
  if (dias <= diasAjuste) return { fresco: 30 * 60e3, velho: 6 * 3600e3 };
  return { fresco: 12 * 3600e3, velho: 7 * 86400e3 };
}
let tabelaDashOk = false;
async function tabelaDash(env) {
  if (tabelaDashOk) return;
  await env.DASH_DB.prepare("CREATE TABLE IF NOT EXISTS dash_cache (chave TEXT PRIMARY KEY, em INTEGER NOT NULL, corpo TEXT NOT NULL)").run();
  tabelaDashOk = true;
}
async function apagarDash(env, chave) {
  if (!env.DASH_DB) return;
  try { await tabelaDash(env); await env.DASH_DB.prepare("DELETE FROM dash_cache WHERE chave = ?").bind(chave).run(); } catch {}
}
async function lerDash(env, chave) {
  if (!env.DASH_DB) return null;
  try { await tabelaDash(env); const r = await env.DASH_DB.prepare("SELECT em, corpo FROM dash_cache WHERE chave = ?").bind(chave).first(); return r ? { em: r.em, corpo: JSON.parse(r.corpo) } : null; } catch { return null; }
}
async function guardarDash(env, chave, corpo) {
  if (!env.DASH_DB) return;
  try {
    await tabelaDash(env);
    const txt = JSON.stringify(corpo); if (txt.length > 1800000) return;
    await env.DASH_DB.prepare("INSERT INTO dash_cache (chave, em, corpo) VALUES (?, ?, ?) ON CONFLICT(chave) DO UPDATE SET em = excluded.em, corpo = excluded.corpo").bind(chave, Date.now(), txt).run();
    if (Math.random() < 0.03) await env.DASH_DB.prepare("DELETE FROM dash_cache WHERE em < ?").bind(Date.now() - 8 * 86400e3).run();
  } catch {}
}

// ============================================================
//  GESTÃO · peças comuns aos dois workers (guarda no D1, marcações, verba, GA4)
// ============================================================
function autorizadoGestao(request, env) {
  if (!env.GESTAO_CHAVE) return true;
  let h = request.headers.get("x-gestao") || "";
  try { h = decodeURIComponent(h); } catch {} // o dash manda a senha codificada (aceita acento)
  return h === env.GESTAO_CHAVE;
}
const somaDiasSP = (n) => { const h = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()); const x = new Date(h + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const r2g = (v) => Math.round(num(v) * 100) / 100;


// ---------- Guarda simples no D1 (chave → JSON) ----------
let tabelaKvOk = false;
async function tabelaKv(env) {
  if (tabelaKvOk) return;
  await env.DASH_DB.prepare("CREATE TABLE IF NOT EXISTS gestao_kv (chave TEXT PRIMARY KEY, valor TEXT NOT NULL, em INTEGER NOT NULL)").run();
  tabelaKvOk = true;
}
async function kvLer(env, chave) { await tabelaKv(env); const r = await env.DASH_DB.prepare("SELECT valor FROM gestao_kv WHERE chave = ?").bind(chave).first(); return r ? JSON.parse(r.valor) : null; }
async function kvGravar(env, chave, valor) { await tabelaKv(env); await env.DASH_DB.prepare("INSERT INTO gestao_kv (chave, valor, em) VALUES (?, ?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, em = excluded.em").bind(chave, JSON.stringify(valor), Date.now()).run(); }
async function kvApagar(env, chave) { await tabelaKv(env); await env.DASH_DB.prepare("DELETE FROM gestao_kv WHERE chave = ?").bind(chave).run(); }

// ---------- Clientes ligados pelo Painel de Performance (guardados no banco D1) ----------
// Os clientes de CLIENTES (no código) continuam valendo. Os novos, ligados pelo Painel (escolhendo a conta numa lista),
// ficam em gestao_kv "clientes:<plataforma>" = { codigo: { nome, empresa, conta, conversao, ... } }.
let clientesBanco = { em: 0, mapa: {} };
async function lerClientesBanco(env, plat, agora = false) {
  if (!env.DASH_DB) return {};
  if (!agora && Date.now() - clientesBanco.em < 60e3) return clientesBanco.mapa;
  try { clientesBanco = { em: Date.now(), mapa: (await kvLer(env, `clientes:${plat}`)) || {} }; } catch {}
  return clientesBanco.mapa;
}
const temChave = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
async function acharCliente(env, codigo, plat) {
  if (!codigo) return null;
  if (temChave(CLIENTES, codigo)) return CLIENTES[codigo];
  let m = await lerClientesBanco(env, plat);
  if (!temChave(m, codigo)) m = await lerClientesBanco(env, plat, true); // acabou de ser ligado em outro servidor
  return temChave(m, codigo) ? { ...m[codigo], ...(temChave(GA4_CLIENTES, codigo) ? GA4_CLIENTES[codigo] : {}) } : null;
}
const CAMPO_CONTA = { google: "google_ads", meta: "meta_ads" };
async function todosClientes(env, plat) {
  const campo = CAMPO_CONTA[plat];
  const linha = (codigo, c, fixo) => ({ codigo, nome: c.nome || codigo, empresa: c.empresa || "", conta: String(c[campo] || "").replace(/\D/g, ""), fixo, conversao: c.conversao || null });
  return [
    ...Object.entries(CLIENTES).map(([k, c]) => linha(k, c, true)),
    ...Object.entries(await lerClientesBanco(env, plat, true)).filter(([k]) => !temChave(CLIENTES, k)).map(([k, c]) => linha(k, c, false)),
  ];
}
const slugCliente = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
function novoCodigo(nome, existentes) {
  const base = slugCliente(nome) || "cliente", letras = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (;;) {
    const c = `${base}-${[...crypto.getRandomValues(new Uint8Array(5))].map((b) => letras[b % 36]).join("")}`;
    if (!existentes.has(c)) return c;
  }
}
// GET: lista os clientes (do código e do banco). POST { conta, nome, empresa, conversao }: liga a conta (se já estiver ligada, devolve o código dela)
async function clientesGestao(request, env, plat) {
  if (!env.DASH_DB) throw new Error("Ligue o banco D1 como DASH_DB neste worker (Settings → Bindings)");
  if (request.method !== "POST") return { clientes: await todosClientes(env, plat) };
  let corpo = {};
  try { corpo = await request.json(); } catch { throw new Error("Envie JSON"); }
  const conta = String(corpo.conta || "").replace(/\D/g, "");
  if (!/^\d{6,20}$/.test(conta)) throw new Error("Conta inválida");
  const nome = String(corpo.nome || "").trim().slice(0, 80);
  if (!nome) throw new Error("Falta o nome do cliente");
  const todos = await todosClientes(env, plat);
  const ja = todos.find((c) => c.conta === conta);
  if (ja) return { codigo: ja.codigo, fixo: ja.fixo, novo: false };
  const mapa = { ...((await kvLer(env, `clientes:${plat}`)) || {}) };
  const codigo = novoCodigo(nome, new Set(todos.map((c) => c.codigo)));
  const base = { nome, empresa: String(corpo.empresa || nome).trim().slice(0, 80), metas: null, conversao: String(corpo.conversao || "").trim().slice(0, 30) || "contatos", criado_em: new Date().toISOString() };
  mapa[codigo] = plat === "google" ? { ...base, google_ads: `${conta.slice(0, 3)}-${conta.slice(3, 6)}-${conta.slice(6)}` } : { ...base, meta_ads: conta };
  await kvGravar(env, `clientes:${plat}`, mapa);
  clientesBanco = { em: 0, mapa: {} };
  return { codigo, fixo: false, novo: true };
}
async function contasLigadas(env, plat) { const m = {}; for (const c of await todosClientes(env, plat)) if (c.conta) m[c.conta] = { codigo: c.codigo, nome: c.nome }; return m; }

// Contas de anúncio que o token do Meta enxerga (para escolher no Painel, sem link)
const STATUS_CONTA_META = { 1: "ENABLED", 2: "DISABLED", 3: "UNSETTLED", 7: "PENDING_RISK_REVIEW", 8: "PENDING_SETTLEMENT", 9: "IN_GRACE_PERIOD", 100: "PENDING_CLOSURE", 101: "CLOSED" };
async function contasMeta(env) {
  if (!env.META_TOKEN) return { plataforma: "meta", contas: [], falta_token: true, erro: "Falta o token do Meta (secret META_TOKEN) no worker maggi-dash-meta" };
  const lista = await graph({ token: env.META_TOKEN }, "me/adaccounts", { fields: "name,account_id,account_status,currency", limit: "200" });
  const ligadas = await contasLigadas(env, "meta");
  const contas = (Array.isArray(lista) ? lista : []).map((a) => { const id = String(a.account_id || "").replace(/\D/g, ""); return { id, formatado: id, nome: a.name || "(sem nome)", status: STATUS_CONTA_META[a.account_status] || String(a.account_status || ""), ligado: ligadas[id] || null }; })
    .sort((a, b) => (a.status === "ENABLED" ? 0 : 1) - (b.status === "ENABLED" ? 0 : 1) || a.nome.localeCompare(b.nome, "pt-BR"));
  return { plataforma: "meta", contas };
}

// ---------- Verba do mês: uma por mês ----------
// Cada mês começa sem verba (o dash e o painel pedem a do mês). Ajustar no meio do mês guarda o valor anterior no histórico.
// Chave no banco: "<base>:AAAA-MM". O ritmo é calculado com o gasto de cada dia (no dash e em calcVerbaW, para o painel).
const MES_REGEX = /^\d{4}-\d{2}$/;
async function verbaGestao(env, base, post, corpo, mesPedido) {
  if (!env.DASH_DB) throw new Error("Ligue o banco D1 como DASH_DB neste worker (Settings → Bindings)");
  const mes = [corpo?.mes, mesPedido].find((m) => MES_REGEX.test(m || "")) || somaDiasSP(0).slice(0, 7);
  const chave = `${base}:${mes}`;
  const atual = await kvLer(env, chave);
  // fim: "roda até o dia" (22/12). Vazio = mês cheio. Sem o campo no pedido, mantém o que estava.
  const [ano, mm] = mes.split("-").map(Number), diasMes = new Date(Date.UTC(ano, mm, 0)).getUTCDate();
  const lerFim = (x) => (Number.isInteger(+x) && +x >= 1 && +x < diasMes ? +x : null);
  if (post) {
    const v = r2g(corpo.valor);
    if (!(v >= 0) || v > 10000000) throw new Error("Valor inválido");
    const fim = "fim" in corpo ? (corpo.fim === null || corpo.fim === "" ? null : lerFim(corpo.fim)) : lerFim(atual?.fim);
    if ("fim" in corpo && corpo.fim !== null && corpo.fim !== "" && fim === null && +corpo.fim !== diasMes) throw new Error(`Dia final inválido (1 a ${diasMes})`);
    const em = new Date().toISOString();
    const mudouValor = atual?.valor && atual.valor !== v;
    const historico = [...(atual?.historico || []), ...(mudouValor ? [{ valor: atual.valor, em: atual.em }] : [])].slice(-30);
    if (v > 0) await kvGravar(env, chave, { valor: v, fim, em: mudouValor || !atual?.em ? em : atual.em, historico }); else await kvApagar(env, chave);
    return v > 0 ? { mes, valor: v, fim, em: mudouValor || !atual?.em ? em : atual.em, historico } : { mes, valor: null, fim: null, em: null, historico: [] };
  }
  return { mes, valor: atual?.valor || null, fim: lerFim(atual?.fim), em: atual?.em || null, historico: atual?.historico || [] };
}

// ---------- Uma leitura só para a Visão geral e o dash (28/12, 15h04, pedido do Murilo) ----------
// Gasto por dia e orçamento das campanhas vêm sempre daqui; as duas telas fazem a mesma conta com os mesmos números.
// Plataforma recusou a leitura (ex.: limite de leituras do Meta): usa o último orçamento lido (até 24 h), descontando dos orçamentos totais o que gastou
// desde então. Antes caía na média dos últimos 3 dias sem avisar, e a projeção da Visão geral ficava diferente da do dash.
// Guardado em dash_cache "cru:<plat>:<codigo>" = { porDia, emG, plano, emP, marco: { ini, soma }, saldo, emS }.
const maisMeses = (iso, n) => { const x = new Date(iso.slice(0, 8) + "01T12:00:00Z"); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
const diaDeSP = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ms));
const somaDesde = (porDia, ini) => Object.entries(porDia).reduce((t, [k, x]) => (k >= ini ? t + x : t), 0);
function descontarGasto(itens, delta, diaPlano = "", deHoje = 0) {
  const hoje = somaDiasSP(0), vale = (x) => !x.ate || x.ate >= hoje, dias = (x) => (x.ate ? Math.max(1, Math.round((Date.parse(x.ate) - Date.parse(hoje)) / 864e5) + 1) : 1);
  const T = itens.filter((x) => x.tipo === "total" && vale(x)), resta = T.reduce((t, x) => t + num(x.resta), 0);
  if (!(delta > 0) || !(resta > 0)) return itens;
  const mesmoDia = !diaPlano || diaPlano === hoje;
  // com orçamento diário no meio, só a parte dos orçamentos totais é descontada
  const rT = T.reduce((t, x) => t + num(x.resta) / dias(x), 0), rD = itens.filter((x) => x.tipo !== "total" && vale(x)).reduce((t, x) => t + num(x.valor), 0);
  const fator = Math.max(0, 1 - (delta * (rT / (rT + rD))) / resta);
  // o que saiu do que falta entra no gasto de hoje dela (só do dia de hoje, se a leitura guardada é de ontem)
  return itens.map((x) => { if (x.tipo !== "total") return x; const saiu = T.includes(x) ? num(x.resta) * (1 - fator) : 0, y = { ...x, resta: r2g(num(x.resta) - saiu) }; if (x.hoje != null) y.hoje = r2g(mesmoDia ? num(x.hoje) + saiu : saiu * Math.min(1, num(deHoje) / delta)); return y; });
}
async function leituraConta(env, plat, codigo, lerGasto, lerPlano, lerSaldo) {
  const chave = `cru:${plat}:${codigo}`, agora = Date.now(), g = (await lerDash(env, chave))?.corpo || {}, novo = { ...g }, velhos = [];
  const [rg, rp, rs] = await Promise.allSettled([lerGasto(), lerPlano(), lerSaldo ? lerSaldo() : null]);
  const gastoOk = rg.status === "fulfilled", planoOk = rp.status === "fulfilled" && Array.isArray(rp.value?.itens);
  if (gastoOk) { novo.porDia = rg.value; novo.emG = agora; }
  else if (g.porDia && diaDeSP(g.emG) === somaDiasSP(0)) velhos.push(g.emG);
  else throw rg.reason;
  const ini = somaDiasSP(0).slice(0, 8) + "01";
  let plano = null, emPlano = agora;
  if (planoOk) { plano = rp.value; if (gastoOk || !g.plano) Object.assign(novo, { plano, emP: agora, marco: { ini, soma: somaDesde(novo.porDia, ini) } }); }
  else if (g.plano && agora - g.emP < 24 * 3600e3) {
    plano = { ...g.plano, itens: descontarGasto(g.plano.itens, somaDesde(novo.porDia, g.marco.ini) - g.marco.soma, diaDeSP(g.emP), num(novo.porDia[somaDiasSP(0)])) }; emPlano = g.emP; velhos.push(g.emP);
  }
  let saldo = rs.status === "fulfilled" ? rs.value : { erro: String(rs.reason?.message || rs.reason) };
  if (saldo && !saldo.erro && saldo.disponivel != null) { novo.saldo = saldo; novo.emS = agora; }
  else if (saldo && g.saldo && agora - g.emS < 24 * 3600e3) { saldo = g.saldo; velhos.push(g.emS); }
  if (gastoOk || planoOk) await guardarDash(env, chave, novo);
  const lido = { itens: plano?.itens || null, fora: plano?.fora || [], sem_orcamento: plano?.sem_orcamento || [], em: plano ? new Date(emPlano).toISOString() : null };
  return { porDia: novo.porDia, plano, lido, saldo, limitado: velhos.length || !plano ? { desde: velhos.length ? new Date(Math.min(...velhos)).toISOString() : null } : null };
}
// Orçamento alterado pelo Aplicar: acerta também o guardado, para a reserva não voltar ao valor antigo
async function ajustarPlano(env, plat, codigo, certos) {
  const chave = `cru:${plat}:${codigo}`, g = await lerDash(env, chave); if (!g?.corpo?.plano) return;
  for (const f of certos) for (const x of g.corpo.plano.itens) if (String(x.id) === String(f.id)) { if (x.tipo === "total") { x.resta = Math.max(0, r2g(num(x.resta) + num(f.para) - num(x.total))); x.total = num(f.para); } else x.valor = num(f.para); }
  await guardarDash(env, chave, g.corpo);
}

// ---------- E-mail de cobrança enviado (28/12, 15h28, pedido do Murilo): lembra todo dia até o Pix cair ----------
// D1 cobranca:<plat>:<codigo> = { id, em, dia, valor, mes, status: "aguardando" | "caiu", menor, adiado, caiu_em }.
// O aviso começa no dia seguinte ao envio e volta todo dia. "Ainda não caiu" esconde só até amanhã.
// Caiu = o saldo subiu (Meta: sozinho; Google: quando o crédito é registrado) ou alguém marcou. Nada de nome ou e-mail aqui: esta leitura é aberta.
const COB_SOBE = (c) => Math.max(RECARGA_MIN, num(c.valor) * 0.1); // quanto o saldo precisa subir para contar como pagamento
const cobPublica = (c) => (c ? { status: c.status, em: c.em, valor: c.valor, mes: c.mes, caiu_em: c.caiu_em || null } : null);
async function cobCaiu(env, plat, codigo, c, texto) {
  c.status = "caiu"; c.caiu_em = new Date().toISOString(); await kvGravar(env, `cobranca:${plat}:${codigo}`, c);
  const h = `historico:${plat}:${codigo}`, id = `caiu-${c.id}`;
  if (!((await kvLer(env, h)) || []).some((x) => x.id === id)) await gravarHistorico(env, h, { id, origem: "painel", acao: "cobranca", titulo: "Pagamento caiu", texto });
}
async function cobrancaGestao(env, plat, codigo, corpo) {
  const chave = `cobranca:${plat}:${codigo}`, h = `historico:${plat}:${codigo}`, hoje = somaDiasSP(0); let c = await kvLer(env, chave);
  if (corpo.acao === "enviado") {
    const valor = r2g(corpo.valor), mes = String(corpo.mes || "");
    if (!(valor > 0) || valor > 1e7 || !MES_REGEX.test(mes) || !MESES_PT[+mes.slice(5, 7) - 1]) throw new Error("Pedido inválido");
    const s = (await lerDash(env, `res3:${plat === "google" ? "g" : "m"}:${codigo}`))?.corpo?.saldo;
    c = { id: Date.now(), em: new Date().toISOString(), dia: hoje, valor, mes, status: "aguardando", menor: s && !s.erro && s.saldo != null ? s.saldo : null, adiado: null, caiu_em: null, ant: c?.status === "caiu" ? { ...c, ant: null } : c?.ant || null };
    await kvGravar(env, chave, c);
    await gravarHistorico(env, h, { id: c.id, origem: "painel", acao: "cobranca", titulo: "E-mail de cobrança enviado", texto: `PIX de ${brlG(valor)} · verba de ${MESES_PT[+mes.slice(5, 7) - 1]}${plat === "meta" ? ", já com os impostos" : ""}` });
  } else if (!c || c.status !== "aguardando") throw new Error("Nenhuma cobrança aguardando pagamento");
  else if (corpo.acao === "desfazer") { await kvGravar(env, h, ((await kvLer(env, h)) || []).filter((x) => x.id !== c.id)); c = c.ant || null; if (c) await kvGravar(env, chave, c); else await kvApagar(env, chave); }
  else if (corpo.acao === "ainda_nao") { c.adiado = hoje; await kvGravar(env, chave, c); }
  else if (corpo.acao === "caiu") await cobCaiu(env, plat, codigo, c, `PIX de ${brlG(c.valor)}, confirmado no painel`);
  else throw new Error("Pedido inválido");
  return { ok: true, cobranca: cobPublica(c) };
}
async function comCobranca(env, plat, codigo, corpo) {
  try {
    const c = await kvLer(env, `cobranca:${plat}:${codigo}`); if (!c) return corpo;
    const s = corpo.saldo || {}, v = s.erro || corpo.limitado ? null : s.saldo ?? null, hoje = somaDiasSP(0), quando = `${c.dia.slice(8, 10)}/${c.dia.slice(5, 7)}`;
    if (c.status === "aguardando" && v != null) {
      if (c.menor != null && v >= c.menor + COB_SOBE(c)) await cobCaiu(env, plat, codigo, c, `Saldo foi de ${brlG(c.menor)} para ${brlG(v)}`);
      else if (c.menor == null || v < c.menor - 0.005) { c.menor = v; await kvGravar(env, `cobranca:${plat}:${codigo}`, c); }
    }
    if (c.status !== "aguardando") return { ...corpo, cobranca: cobPublica(c) };
    const alertas = (corpo.alertas || []).map((a) => (a.id === "saldo_baixo" || a.id === "saldo_acabou" ? { ...a, texto: `${a.texto} · e-mail de cobrança enviado em ${quando}` } : a));
    if (c.dia < hoje && c.adiado !== hoje) alertas.push({ id: "cobranca_aguardando", nivel: alertas.some((a) => a.id === "saldo_baixo" || a.id === "saldo_acabou") ? "er" : "at", valor: c.valor,
      texto: plat === "google" ? `O PIX de ${brlG(c.valor)} já caiu? E-mail enviado em ${quando}. Confira no Google Ads e registre o crédito` : `O PIX de ${brlG(c.valor)} ainda não caiu: e-mail enviado em ${quando} e o saldo do Meta não subiu` });
    return { ...corpo, alertas, cobranca: cobPublica(c) };
  } catch { return corpo; }
}

// O mesmo cálculo do dash (calcVerba): gasto do mês, até onde o ritmo dos últimos 7 dias leva e quanto gastar por dia para cravar.
// porDia = { "AAAA-MM-DD": gasto }. Alerta: faltando 3 dias ou menos (contando hoje), se a projeção fica mais de 1% abaixo ou mais de 5% acima da verba (28/12).
// Projeção da verba (22/12, decisão do Murilo): até o "roda até o dia" (fim) ou o último dia do mês.
// plano = o que as campanhas ativas vão gastar (seção previsao):
//   { tipo: "diaria", valor, ate }  orçamento por dia, até a data de término (Google; Meta com orçamento diário)
//   { tipo: "total", resta, ate }   orçamento total do Meta: o que falta, distribuído até o término
// Sem plano (não deu para ler os orçamentos), usa a média dos últimos 3 dias.
// ritmoDia = o que a projeção diz que vai gastar por dia daqui até o fim (a cor do ritmo compara com o precisaDia).
function calcVerbaW(v, porDia, op = {}) {
  const hoje = somaDiasSP(0), ontem = somaDiasSP(-1), iniMes = hoje.slice(0, 8) + "01";
  const [a, m] = hoje.split("-").map(Number);
  const dia = +hoje.slice(8, 10), diasMes = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const fim = Number.isInteger(+op.fim) && +op.fim >= 1 && +op.fim < diasMes ? +op.fim : null, fimDia = fim || diasMes;
  const fimISO = `${hoje.slice(0, 8)}${String(fimDia).padStart(2, "0")}`, restantes = Math.max(0, fimDia - dia + 1);
  const soma = (de, ate) => Object.entries(porDia).reduce((t, [k, x]) => (k >= de && k <= ate ? t + x : t), 0);
  const ateOntem = soma(iniMes, ontem), deHoje = porDia[hoje] || 0, gasto = ateOntem + deHoje;
  const media7 = soma(somaDiasSP(-7), ontem) / 7, media3 = soma(somaDiasSP(-3), ontem) / 3;
  const diasEntre = (x, y) => Math.round((Date.parse(`${y}T12:00:00Z`) - Date.parse(`${x}T12:00:00Z`)) / 864e5);
  let baseProj = "media3", proj = gasto, orcDia = null;
  if (restantes > 0 && Array.isArray(op.plano)) {
    baseProj = "orcamento"; orcDia = 0;
    let hojeDia = 0, depois = 0, total = 0, hojeTot = 0;
    // 30/12: hoje = o que cada orçamento total já gastou hoje (não se mistura com o dia das diárias); de = campanha que ainda vai começar
    for (const it of op.plano) {
      if (it.tipo === "total") hojeTot += num(it.hoje);
      const ate = it.ate && it.ate < fimISO ? it.ate : fimISO, ini = it.de && it.de > hoje ? it.de : hoje;
      if (ate < ini) continue;
      const n = diasEntre(ini, ate) + 1, ja = ini === hoje;
      if (it.tipo === "total") {
        const tot = Math.max(1, it.ate ? diasEntre(ini, it.ate) + 1 : n);
        total += num(it.resta) * Math.min(1, n / tot); if (ja) orcDia += (num(it.resta) + num(it.hoje)) / tot;
      } else { if (ja) { hojeDia += num(it.valor); orcDia += num(it.valor); } depois += num(it.valor) * (n - (ja ? 1 : 0)); }
    }
    proj = ateOntem + hojeTot + Math.max(deHoje - hojeTot, hojeDia) + depois + total;
  } else if (restantes > 0) proj = ateOntem + Math.max(deHoje, media3) + media3 * (restantes - 1);
  const ritmoDia = restantes > 0 ? (proj - ateOntem) / restantes : 0;
  const base = { gasto: r2g(gasto), media7: r2g(media7), media3: r2g(media3), dia, diasMes, fim, fimDia, restantes, base: baseProj, orcDia: orcDia == null ? null : r2g(orcDia), ritmoDia: r2g(ritmoDia) };
  if (!(v > 0)) return base;
  const pct = (proj - v) / v, pausado = deHoje === 0 && (baseProj === "orcamento" ? orcDia === 0 : media3 === 0);
  return {
    ...base, v, proj: r2g(proj), precisaDia: r2g(restantes > 0 ? Math.max(0, (v - ateOntem) / restantes) : 0), pct, dif: r2g(proj - v),
    ideal: r2g((v * Math.min(dia - 1, fimDia)) / fimDia), pausado, passou: gasto > v,
    alerta: !pausado && restantes > 0 && restantes <= 3 && (pct < -0.01 || pct > 0.05), // 28/12: 1% abaixo (no mínimo cravar) ou 5% acima
  };
}

// Pendências da conta para o painel: verba do mês (definir, ritmo nos 3 últimos dias, passou) e saldo pré-pago
const MESES_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const brlG = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v || 0);
// ---------- Verba aprovada pela diretoria (23/12) ----------
// Por mês, ao lado da verba do dash (chave "verbadir:<plat>:<codigo>:AAAA-MM").
// Aplicar: dash sem verba → preenche; igual → nada; dash seguia a aprovação anterior → atualiza;
// dash com outro valor (posto à mão) → mantém e avisa (alerta verba_diretoria). usar: true → o dash passa a usar o aprovado.
async function diretoriaGestao(env, plat, codigo, post, corpo, mesPedido) {
  if (!env.DASH_DB) throw new Error("Ligue o banco D1 como DASH_DB neste worker (Settings → Bindings)");
  const mes = [corpo?.mes, mesPedido].find((m) => MES_REGEX.test(m || "")) || somaDiasSP(0).slice(0, 7);
  const base = `verba:${plat}:${codigo}`, chave = `verbadir:${plat}:${codigo}:${mes}`;
  const igual = (a, b) => a != null && b != null && Math.abs(a - b) < 0.005;
  let dir = await kvLer(env, chave), dash = await verbaGestao(env, base, false, {}, mes), resultado = null;
  if (post) {
    if (corpo.usar) {
      if (!dir?.valor) throw new Error("A diretoria ainda não aprovou a verba deste mês");
      dash = await verbaGestao(env, base, true, { valor: dir.valor, mes }, mes); resultado = "usado";
    } else {
      const v = r2g(corpo.valor);
      if (!(v >= 0) || v > 10000000) throw new Error("Valor inválido");
      if (!v) { await kvApagar(env, chave); dir = null; resultado = "removido"; }
      else {
        const anterior = dir?.valor ?? null, em = new Date().toISOString();
        // Divisão por cidade (23/12): [{ nome, valor }] somando exatamente o total. Sem o campo, mantém a salva se o total não mudou.
        // Segmentos (23/12): dentro de cada cidade, ou direto no total quando a marca não tem cidade
        const novaDiv = Array.isArray(corpo.cidades) || Array.isArray(corpo.segmentos), manter = !novaDiv && igual(anterior, v);
        const cidades = Array.isArray(corpo.cidades) ? limparCidadesDir(corpo.cidades, v) : manter ? dir?.cidades || null : null;
        const segmentos = Array.isArray(corpo.segmentos) ? limparSegsDir(corpo.segmentos, v, "do total") : manter ? dir?.segmentos || null : null;
        const aporte = corpo.aporte ? limparAporteDir(corpo.aporte, v) : null;
        const mudou = !igual(anterior, v) || !!aporte || JSON.stringify([cidades || null, segmentos || null]) !== JSON.stringify([dir?.cidades || null, dir?.segmentos || null]);
        if (!dash.valor) { dash = await verbaGestao(env, base, true, { valor: v, mes }, mes); resultado = "preenchido"; }
        else if (igual(dash.valor, v)) resultado = "igual";
        else if (igual(dash.valor, anterior)) { dash = await verbaGestao(env, base, true, { valor: v, mes }, mes); resultado = "atualizado"; }
        else resultado = "diverge";
        const historico = [...(dir?.historico || []), ...(anterior && mudou ? [{ valor: anterior, ...(dir.cidades ? { cidades: dir.cidades } : {}), ...(dir.segmentos ? { segmentos: dir.segmentos } : {}), em: dir.em }] : [])].slice(-30);
        const aportes = [...(dir?.aportes || []), ...(aporte ? [{ ...aporte, em }] : [])].slice(-50);
        dir = { valor: v, ...(cidades ? { cidades } : {}), ...(segmentos ? { segmentos } : {}), ...(aportes.length ? { aportes } : {}), em: mudou ? em : dir.em, historico };
        await kvGravar(env, chave, dir);
      }
    }
  }
  return {
    mes, diretoria: dir?.valor ? { valor: dir.valor, em: dir.em, historico: dir.historico || [], ...(dir.cidades ? { cidades: dir.cidades } : {}), ...(dir.segmentos ? { segmentos: dir.segmentos } : {}), ...(dir.aportes ? { aportes: dir.aportes } : {}) } : null,
    dash: dash.valor || null, fim: dash.fim || null, diverge: !!(dir?.valor && dash.valor && !igual(dir.valor, dash.valor)),
    ...(resultado ? { resultado } : {}),
  };
}

// Divisão da verba aprovada (23/12): cidades → segmentos (VJ, VD, Pós). Nomes/ids únicos, valores ≥ 0, cada nível soma o de cima (centavos).
// modo: "auto" (pelo % padrão), "rs" (R$ digitado) ou "pct" (% digitado) — o painel usa para manter o que foi digitado por último.
const MODOS_DIR = ["auto", "rs", "pct"], SEGS_DIR = ["vj", "vd", "pos"], NOME_SEG_DIR = { vj: "VJ", vd: "VD", pos: "Pós" };
function itemDir(c, rotulo) {
  const valor = Number(c?.valor);
  if (!Number.isFinite(valor) || valor < 0) throw new Error(`Valor inválido em ${rotulo}`);
  const o = { valor: r2g(valor) };
  if (MODOS_DIR.includes(c?.modo)) o.modo = c.modo;
  if (o.modo === "pct") { const p = Number(c?.pct); if (Number.isFinite(p) && p >= 0 && p <= 100) o.pct = Math.round(p * 10000) / 10000; }
  return o;
}
// Desde 23/12 15h41 (Murilo): grava mesmo se a divisão não fechar; o painel mostra o que falta ou sobra
function fechaDir(L, total, onde) {
  return r2g(total - L.reduce((s, c) => s + c.valor, 0));
}
// Aporte a mais (23/12, 13h55): { valor, segmentos } vai para a lista do mês com a data
function limparAporteDir(a, total) {
  const valor = r2g(a?.valor);
  if (!(valor > 0) || valor > total + 0.005) throw new Error("Aporte inválido");
  const segmentos = [];
  for (const id of Array.isArray(a?.segmentos) ? a.segmentos.slice(0, 3).map(String) : []) {
    if (!SEGS_DIR.includes(id)) throw new Error(`Segmento desconhecido: ${id}`);
    if (segmentos.includes(id)) throw new Error(`Segmento repetido: ${NOME_SEG_DIR[id]}`);
    segmentos.push(id);
  }
  return { valor, segmentos };
}
function limparSegsDir(lista, pai, onde) {
  const L = [], vistos = new Set();
  for (const s of lista.slice(0, 3)) {
    const id = String(s?.id || "");
    if (!SEGS_DIR.includes(id)) throw new Error(`Segmento desconhecido: ${id}`);
    if (vistos.has(id)) throw new Error(`Segmento repetido: ${NOME_SEG_DIR[id]}`);
    vistos.add(id); L.push({ id, ...itemDir(s, `${NOME_SEG_DIR[id]} (${onde})`) });
  }
  if (!L.length) return null;
  fechaDir(L, pai, `por segmento (${onde})`);
  return L;
}
function limparCidadesDir(lista, total) {
  const L = [], vistos = new Set();
  for (const c of lista.slice(0, 60)) {
    const nome = String(c?.nome || "").trim().replace(/\s+/g, " ").slice(0, 60);
    if (!nome) continue;
    if (vistos.has(nome.toLowerCase())) throw new Error(`Cidade repetida: ${nome}`);
    vistos.add(nome.toLowerCase());
    const o = { nome, ...itemDir(c, nome) };
    if (Array.isArray(c.segmentos)) { const S = limparSegsDir(c.segmentos, o.valor, nome); if (S) o.segmentos = S; }
    L.push(o);
  }
  if (!L.length) return null;
  fechaDir(L, total, "por cidade");
  return L;
}

function alertasGestao(verba, vb, saldo, dir = null) {
  const A = [], nomeMes = MESES_PT[+verba.mes.slice(5, 7) - 1];
  if (!verba.valor) A.push({ id: "verba_definir", nivel: "at", texto: `Defina a verba de ${nomeMes}` });
  else if (vb.passou) A.push({ id: "verba_passou", nivel: "er", texto: `Já passou a verba de ${nomeMes} em ${brlG(vb.gasto - verba.valor)}` });
  else if (vb.alerta) A.push({ id: "verba_ritmo", nivel: "er", texto: `Falta${vb.restantes === 1 ? " 1 dia" : `m ${vb.restantes} dias`} e o ritmo ${vb.dif < 0 ? `deixa sobrar ${brlG(-vb.dif)}` : `passa ${brlG(vb.dif)}`}: ${vb.dif < 0 ? "aumente" : "reduza"} para ~${brlG(vb.precisaDia)}/dia` });
  // Verba do dash diferente da aprovada pela diretoria (23/12)
  if (dir?.valor && verba.valor && Math.abs(dir.valor - verba.valor) >= 0.005) A.push({ id: "verba_diretoria", nivel: "at", texto: `Verba do dash (${brlG(verba.valor)}) diferente da aprovada pela diretoria (${brlG(dir.valor)})` });
  if (saldo && !saldo.erro) {
    if (saldo.manual && saldo.configurado === false) A.push({ id: "saldo_registrar", nivel: "at", texto: "Registre o saldo atual da conta" });
    // Pré-pago não gasta o que não tem: no Google, negativo quer dizer que entrou pagamento e ninguém registrou (28/12, caso da Volvo)
    else if (saldo.manual && saldo.saldo != null && saldo.saldo < 0) A.push({ id: "saldo_acabou", nivel: "er", texto: `Saldo negativo no painel (${brlG(saldo.saldo)}): se o PIX caiu, falta registrar o crédito; se não caiu, os anúncios param. Confira no Google` });
    else if (saldo.saldo != null && saldo.saldo <= 0) A.push({ id: "saldo_acabou", nivel: "er", texto: "O saldo acabou: os anúncios param até um novo pagamento" });
    else if (saldo.dias != null && saldo.dias < 3) A.push({ id: "saldo_baixo", nivel: "er", texto: `Saldo acaba ${saldo.dias < 1 ? "hoje" : `em ~${Math.floor(saldo.dias)} dia${Math.floor(saldo.dias) === 1 ? "" : "s"}`}: hora de recarregar` });
  }
  return A;
}

// ---------- Marcações do diário de otimizações (aparecem no gráfico de evolução) ----------
async function marcasGestao(env, chave, rota, post, corpo) {
  if (!env.DASH_DB) throw new Error("Ligue o banco D1 como DASH_DB neste worker (Settings → Bindings)");
  let lista = (await kvLer(env, chave)) || [];
  if (post && rota.endsWith("/apagar")) {
    lista = lista.filter((m) => m.id !== +corpo.id);
    await kvGravar(env, chave, lista);
  } else if (post) {
    const data = String(corpo.data || "");
    const descricao = String(corpo.descricao || "").trim().slice(0, 500);
    if (!DATA_REGEX.test(data) || !descricao) throw new Error("Informe o dia e o que foi feito");
    const categorias = (Array.isArray(corpo.categorias) ? corpo.categorias : [corpo.categorias]).map((c) => String(c || "").slice(0, 40)).filter(Boolean).slice(0, 4);
    lista.push({ id: Date.now(), data, categorias: categorias.length ? categorias : ["Outro"], campanha: String(corpo.campanha || "").slice(0, 120), descricao, criado_em: new Date().toISOString() });
    lista = lista.sort((a, b) => (a.data < b.data ? -1 : 1)).slice(-400);
    await kvGravar(env, chave, lista);
  }
  return lista;
}


// ---------- GA4 "depois do clique": engajamento, atenção, rolagem e clique em contato de quem veio do anúncio ----------
// Precisa: o robô como Leitor na propriedade GA4 do cliente. Guarda 12 h no banco (o GA4 tem cota e às vezes é lento).
async function ga4Run(token, prop, corpo, limite = 20000) {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${prop}:runReport`, { method: "POST", signal: AbortSignal.timeout(limite), headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const msg = j.error?.message || `GA4 HTTP ${r.status}`; throw new Error(/exhausted|quota/i.test(msg) ? `cota do GA4 esgotada no momento; tente de novo em alguns minutos` : msg); }
  return j.rows || [];
}
async function dcMeta(env, g, de, ate) {
  let cred = null;
  try { const c = JSON.parse(env.GOOGLE_ADS_CREDENTIALS || ""); cred = c.client_email && c.private_key ? c : null; } catch {}
  if (cred) return depoisClique(env, cred, g, de, ate);
  if (!env.DASH_GOOGLE) throw new Error("ligue o worker do Google neste worker: Settings → Bindings → Service binding DASH_GOOGLE → maggi-dash-google");
  const p = new URLSearchParams({ propriedade: g.propriedade, contato: (g.contato || []).join(","), fonte: "meta", de, ate });
  if (g.campanhaNome) p.set("campanha_nome", g.campanhaNome);
  const r = await env.DASH_GOOGLE.fetch(new Request(`https://maggi-dash-google/gestao/dc?${p}`, { headers: { "x-gestao": encodeURIComponent(env.GESTAO_CHAVE || "") } }));
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) throw new Error("a senha da equipe (GESTAO_CHAVE) precisa ser a mesma nos workers do Google e do Meta");
  if (!r.ok || j.erro) throw new Error(j.erro || `worker do Google respondeu ${r.status}`);
  return j;
}
async function depoisClique(env, cred, g, de, ate) {
  const chave = `dc:${g.propriedade}:${g.fonteRegex || "google"}:${de}:${ate}${g.campanhaNome ? `:${g.campanhaNome}` : ""}`;
  const guardado = await lerDash(env, chave);
  if (guardado && Date.now() - guardado.em < 12 * 3600e3) return guardado.corpo;
  try {
    const dados = await depoisCliqueGA4(cred, g, de, ate);
    await guardarDash(env, chave, dados);
    return dados;
  } catch (e) {
    if (guardado) return { ...guardado.corpo, aviso: "números guardados (o GA4 não respondeu agora)" };
    throw e;
  }
}
async function depoisCliqueGA4(cred, g, de, ate) {
  const token = await pegarTokenGA4(cred);
  const origem = g.fonteRegex
    ? [{ filter: { fieldName: "sessionSource", stringFilter: { matchType: "PARTIAL_REGEXP", value: g.fonteRegex, caseSensitive: false } } }]
    : [
      { filter: { fieldName: "sessionSource", inListFilter: { values: g.fontes || ["google"], caseSensitive: false } } },
      { filter: { fieldName: "sessionMedium", inListFilter: { values: g.meios || ["cpc"], caseSensitive: false } } },
    ];
  if (g.campanhaNome) origem.push({ filter: { fieldName: "sessionCampaignName", stringFilter: { matchType: "EXACT", value: g.campanhaNome } } });
  const pago = { andGroup: { expressions: origem } };
  const comEvento = { andGroup: { expressions: [...origem, { filter: { fieldName: "eventName", inListFilter: { values: ["scroll", ...(g.contato || [])] } } }] } };
  const dr = [{ startDate: de, endDate: ate }];
  const M = ["sessions", "engagedSessions", "userEngagementDuration", "screenPageViews"].map((name) => ({ name }));
  const run = (c) => ga4Run(token, g.propriedade, { dateRanges: dr, ...c });
  const [visitas, evs, site] = await Promise.all([
    run({ dimensions: [{ name: "deviceCategory" }, { name: "landingPage" }], metrics: M, dimensionFilter: pago, limit: 2000 }),
    run({ dimensions: [{ name: "deviceCategory" }, { name: "landingPage" }, { name: "eventName" }], metrics: [{ name: "sessions" }], dimensionFilter: comEvento, limit: 5000 }),
    run({ metrics: M }).catch(() => []),
  ]);
  const v = (l, i) => num(l.metricValues[i].value);
  const vazio = () => ({ s: 0, e: 0, t: 0, p: 0, scroll: 0, contato: 0 });
  const ap = {}, pag = {}, tot = vazio();
  for (const l of visitas) {
    const [d, p] = l.dimensionValues.map((x) => x.value);
    for (const o of [(ap[d] ||= vazio()), (pag[p] ||= vazio()), tot]) { o.s += v(l, 0); o.e += v(l, 1); o.t += v(l, 2); o.p += v(l, 3); }
  }
  for (const l of evs) {
    const [d, p, ev] = l.dimensionValues.map((x) => x.value);
    const k = ev === "scroll" ? "scroll" : "contato";
    for (const o of [(ap[d] ||= vazio()), (pag[p] ||= vazio()), tot]) o[k] += v(l, 0);
  }
  const fechar = (b, comEv = true) => ({
    sessoes: b.s,
    engajamento: b.s ? b.e / b.s : null,
    tempo: b.s ? Math.round(b.t / b.s) : null,
    paginas: b.s ? r2g(b.p / b.s) : null,
    rolagem: comEv && b.s ? Math.min(1, b.scroll / b.s) : null,
    contato: comEv && b.s ? Math.min(1, b.contato / b.s) : null,
  });
  const NOME = { mobile: "Celular", desktop: "Computador", tablet: "Tablet" };
  const st = site[0] ? fechar({ ...vazio(), s: v(site[0], 0), e: v(site[0], 1), t: v(site[0], 2), p: v(site[0], 3) }, false) : null;
  return {
    periodo: { de, ate },
    eventos_contato: g.contato || [],
    total: fechar(tot),
    aparelhos: Object.entries(ap).filter(([, b]) => b.s > 0).map(([k, b]) => ({ nome: NOME[k] || k, ...fechar(b) })).sort((a, b) => b.sessoes - a.sessoes),
    paginas: Object.entries(pag).filter(([, b]) => b.s > 0).map(([k, b]) => ({ pagina: k || "(não definida)", ...fechar(b) })).sort((a, b) => b.sessoes - a.sessoes).slice(0, 8),
    site: st && { engajamento: st.engajamento, tempo: st.tempo },
  };
}

// ============================================================
//  GESTÃO · Meta: verba do mês, marcações, contatos registrados à mão,
//  saúde dos anúncios (diagnóstico do Meta, cansaço, vídeos, funil, UTM)
//  e GA4 "depois do clique".
//  Guarda tudo no banco D1 ligado como DASH_DB (obrigatório para estas rotas).
//  Edição (POST) pede o cabeçalho x-gestao = secret GESTAO_CHAVE, se ele existir.
// ============================================================
const pegarTokenGA4 = pegarTokenGoogle; // o robô do Google lê o GA4
async function gestao(request, env, url, ctxCf) {
  const codigo = url.searchParams.get("cliente") || url.searchParams.get("codigo");
  // Ligar contas pelo Painel: listar as contas que dá para ligar e criar o cliente (pede a senha da equipe)
  if (url.pathname === "/gestao/contas" || url.pathname === "/gestao/clientes") {
    if (!autorizadoGestao(request, env)) return resposta({ erro: "Senha da equipe incorreta" }, 401);
    try { return resposta(url.pathname === "/gestao/contas" ? await contasMeta(env) : await clientesGestao(request, env, "meta"), 200, { "Cache-Control": "no-store" }); }
    catch (e) { return resposta({ erro: String(e.message || e) }, 500); }
  }
  const cliente = await acharCliente(env, codigo, "meta");
  if (!cliente) return resposta({ erro: "Cliente não encontrado" }, 404);
  const rota = url.pathname;
  const post = request.method === "POST";
  if (rota === "/gestao/ok") return resposta({ ok: true, protegido: !!env.GESTAO_CHAVE, autorizado: autorizadoGestao(request, env), banco: !!env.DASH_DB });
  // Sites dos anúncios (aberto, igual ao dash): resultado da última verificação
  if (rota === "/gestao/sites" && !post) return resposta((env.DASH_DB && (await kvLer(env, `sites:meta:${codigo}`).catch(() => null))) || { vazio: true }, 200, { "Cache-Control": "no-store" });
  if (post && !autorizadoGestao(request, env)) return resposta({ erro: "Senha da equipe incorreta" }, 401);
  let corpo = {};
  if (post) { try { corpo = await request.json(); } catch { return resposta({ erro: "Envie JSON" }, 400); } }
  // Editou a verba: o resumo do painel (guardado 10 min) é refeito na próxima leitura
  if (post && (rota === "/gestao/verba" || rota === "/gestao/diretoria")) await apagarDash(env, `res3:m:${codigo}`);
  // Aplicar orçamento (28/12): GET diz se dá para alterar; POST { itens, confirmado } altera na plataforma e registra no histórico
  if (rota === "/gestao/aplicar") {
    if (!post) return resposta({ pode: env.GESTAO_CHAVE && env.META_TOKEN ? await podeAplicarMeta({ token: env.META_TOKEN }) : false }, 200, { "Cache-Control": "no-store" });
    if (!env.GESTAO_CHAVE) return resposta({ erro: "Crie a senha da equipe (GESTAO_CHAVE) neste worker" }, 403);
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    try {
      const itens = conferirAplicar(corpo);
      const ctx = { token: env.META_TOKEN, conta: String(cliente.meta_ads).replace(/\D/g, "") };
      return resposta(await responderAplicar(env, "meta", codigo, itens, (l) => aplicarNoMeta(ctx, l)));
    } catch (e) { return resposta({ erro: String(e.message || e) }, 400); }
  }
  // Pausar campanhas (31/12): POST { itens: [{ id, nome }] } (já passou pela senha da equipe)
  if (rota === "/gestao/pausar") {
    if (!post) return resposta({ erro: "Use POST" }, 405);
    if (!env.GESTAO_CHAVE) return resposta({ erro: "Crie a senha da equipe (GESTAO_CHAVE) neste worker" }, 403);
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    try {
      const itens = conferirPausar(corpo);
      const ctx = { token: env.META_TOKEN, conta: String(cliente.meta_ads).replace(/\D/g, "") };
      return resposta(await responderPausar(env, "meta", codigo, itens, (l) => pausarNoMeta(ctx, l)));
    } catch (e) { return resposta({ erro: String(e.message || e) }, 400); }
  }
  if (rota === "/gestao/historico") return resposta({ itens: ((env.DASH_DB && (await kvLer(env, `historico:meta:${codigo}`).catch(() => null))) || []).filter((x, i, L) => L.findIndex((y) => y.id === x.id) === i).reverse() }, 200, { "Cache-Control": "no-store" });
  // Finalizar notificação (28/12): POST { id, chave, texto, acao: finalizar | desfazer } (já passou pela senha da equipe)
  if (rota === "/gestao/finalizar") {
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    if (!post) return resposta({ erro: "Use POST" }, 405);
    try { return resposta(await finalizarGestao(env, `finalizados:meta:${codigo}`, corpo)); }
    catch (e) { return resposta({ erro: String(e.message || e) }, 400); }
  }
  // E-mail de cobrança enviado (28/12): POST { acao: enviado | desfazer | ainda_nao | caiu, valor, mes } (já passou pela senha da equipe)
  if (rota === "/gestao/cobranca") {
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    if (!post) return resposta({ erro: "Use POST" }, 405);
    try { return resposta(await cobrancaGestao(env, "meta", codigo, corpo)); }
    catch (e) { return resposta({ erro: String(e.message || e) }, 400); }
  }
  // Campanhas contínuas (24/12): GET mostra o registro; POST (já passou pela senha da equipe) marca ok / ignorar / desfazer
  if (rota === "/gestao/continuas") {
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    if (!post) return resposta((await kvLer(env, `continuas:meta:${codigo}`).catch(() => null)) || {}, 200, { "Cache-Control": "no-store" });
    try { const r = await continuasGestao(env, `continuas:meta:${codigo}`, corpo); await apagarDash(env, `res3:m:${codigo}`); return resposta(r); }
    catch (e) { return resposta({ erro: String(e.message || e) }, 400); }
  }
  try {
    if (rota === "/gestao/verba") return resposta(await verbaGestao(env, `verba:meta:${codigo}`, post, corpo, url.searchParams.get("mes")));
    if (rota === "/gestao/diretoria") return resposta(await diretoriaGestao(env, "meta", codigo, post, corpo, url.searchParams.get("mes")));
    if (rota === "/gestao/resumo") {
      if (!env.META_TOKEN) return resposta({ erro: "Secret META_TOKEN não encontrado no Cloudflare" }, 500);
      const chaveR = `res3:m:${codigo}`;
      // fresco=1 (Atualizar): lê de novo, menos se acabou de ser lido (o painel e o dash pedem quase juntos). Leitura limitada vale só 3 min.
      const guardado = await lerDash(env, chaveR), vale = url.searchParams.get("fresco") === "1" ? 15e3 : guardado?.corpo?.limitado ? 3 * 60e3 : 10 * 60e3;
      if (guardado && Date.now() - guardado.em < vale) return resposta(await comFinalizados(env, `finalizados:meta:${codigo}`, guardado.corpo), 200, { "Cache-Control": "no-store" });
      const hoje = somaDiasSP(0), ini = maisMeses(hoje, -1); // desde o mês passado (o dash mostra o gasto dele)
      const ctx = { token: env.META_TOKEN, conta: String(cliente.meta_ads).replace(/\D/g, ""), periodo: { de: ini, ate: hoje }, filtroCampanha: cliente.filtro_campanha || null };
      const [verba, lt] = await Promise.all([
        verbaGestao(env, `verba:meta:${codigo}`, false, {}),
        leituraConta(env, "meta", codigo, async () => {
          const porDia = {};
          for (const l of await insights(ctx, { level: "account", time_increment: "1", fields: "spend" })) if (l.date_start) porDia[l.date_start] = (porDia[l.date_start] || 0) + num(l.spend);
          return porDia;
        }, async () => (await lerPrevisao(ctx))[0], async () => (await SECOES.saldo(ctx))[0] || {}),
      ]);
      const porDia = lt.porDia, pv = lt.plano, sd = lt.saldo;
      const vb = calcVerbaW(verba.valor, porDia, { fim: verba.fim, plano: pv?.itens || null });
      const saldo = sd.erro || (sd.sem_permissao && sd.disponivel == null) ? { erro: sd.erro || "O Meta não liberou o saldo: o usuário do sistema precisa de acesso total à conta de anúncios", sem_permissao: !!sd.sem_permissao, cobranca: `https://business.facebook.com/billing_hub/accounts/details?asset_id=${ctx.conta}` }
        : { manual: false, configurado: sd.disponivel != null, prepago: !!sd.prepago, saldo: sd.disponivel ?? null, dias: sd.disponivel != null ? sd.dias ?? null : null, por_dia: sd.por_dia || null, cobranca: sd.cobranca };
      const dir = await kvLer(env, `verbadir:meta:${codigo}:${verba.mes}`).catch(() => null);
      const st = await kvLer(env, `sites:meta:${codigo}`).catch(() => null);
      const ct = continuasInfo(pv ? pv.continuas : null, await kvLer(env, `continuas:meta:${codigo}`).catch(() => null));
      const corpo = await comResolvidos(env, `avisos:meta:${codigo}`, { plataforma: "meta", mes: verba.mes, verba: { ...verba, ...vb }, saldo, diretoria: dir?.valor ? { valor: dir.valor, em: dir.em } : null, sites: resumoSites(st), continuas: ct, alertas: [...alertasGestao(verba, vb, saldo, dir), ...alertasSites(st), ...alertaContinuas(ct)], porDia, plano: lt.lido, limitado: lt.limitado, em: new Date().toISOString() });
      await guardarDash(env, chaveR, corpo); // antes de responder: quem pedir em seguida lê o mesmo
      return resposta(await comFinalizados(env, `finalizados:meta:${codigo}`, corpo), 200, { "Cache-Control": "no-store" });
    }
    if (rota === "/gestao/marcas" || rota === "/gestao/marcas/apagar") return resposta(await marcasGestao(env, `marcas:meta:${codigo}`, rota, post, corpo));
    if (rota === "/gestao/contatos" || rota === "/gestao/contatos/apagar") return resposta(await contatosGestao(env, `contatos:meta:${codigo}`, rota, post, corpo, url));
    if (rota === "/gestao/indices") {
      const de = url.searchParams.get("de"), ate = url.searchParams.get("ate");
      if (!DATA_REGEX.test(de || "") || !DATA_REGEX.test(ate || "") || de > ate) return resposta({ erro: "Período inválido" }, 400);
      if (!env.META_TOKEN) return resposta({ erro: "Secret META_TOKEN não encontrado no Cloudflare" }, 500);
      const camp = url.searchParams.get("campanha") || "", grp = url.searchParams.get("grupo") || "";
      if ((camp && !/^\d{1,20}$/.test(camp)) || (grp && (!camp || !/^\d{1,20}$/.test(grp)))) return resposta({ erro: "Campanha ou conjunto inválido" }, 400);
      const chave = `ind:m:${codigo}:${de}:${ate}${camp ? `:c${camp}` : ""}${grp ? `:g${grp}` : ""}`;
      const guardado = await lerDash(env, chave);
      let ind;
      if (url.searchParams.get("fresco") !== "1" && guardado && Date.now() - guardado.em < 15 * 60e3) ind = guardado.corpo;
      else {
        try {
          ind = await indicesMeta({ token: env.META_TOKEN }, cliente, de, ate, camp, grp);
          ctxCf.waitUntil(guardarDash(env, chave, ind));
        } catch (e) {
          // O Meta limita quantas leituras cada conta faz por hora: mostra o último diagnóstico guardado (ou explica)
          const msg = String(e.message || e), limite = ehLimiteMeta(msg);
          ind = guardado ? { ...guardado.corpo, aviso: `Diagnóstico de ${horaSP(guardado.em)}: ${limite ? "o Meta limitou as leituras desta conta agora" : "o Meta não respondeu agora"}` }
            : { falha: limite ? "O Meta limitou as leituras desta conta agora. Tente de novo em alguns minutos." : msg, limite };
        }
      }
      // Depois do clique (GA4, 30 dias). Com campanha escolhida, separa pelo nome da campanha (utm_campaign); se o GA4 não separar, mostra a conta toda e avisa.
      const g = cliente.ga4 ? { propriedade: String(cliente.ga4), contato: cliente.ga4_contato || cliente.ga4_eventos || [], fonteRegex: "facebook|instagram|^fb$|^ig$|^meta" } : null;
      const nomeCamp = camp ? ind.campanha_nome || null : null;
      const lerDC = (campanhaNome) => dcMeta(env, { ...g, campanhaNome }, somaDiasSP(-30), somaDiasSP(-1)).catch((e) => ({ erro: String(e.message || e) }));
      let dc = g ? await lerDC(nomeCamp) : null;
      if (g && nomeCamp && dc && !dc.erro && !dc.total?.sessoes) {
        const conta = await lerDC(null);
        dc = conta.erro ? conta : { ...conta, aviso: "O GA4 não separou as visitas desta campanha; os números são da conta toda" };
      } else if (g && nomeCamp && grp && dc && !dc.erro) dc = { ...dc, aviso: "O GA4 não separa por conjunto; os números são da campanha inteira" };
      return resposta({ ...ind, depois_clique: dc }, 200, { "Cache-Control": "no-store" });
    }
    return resposta({ erro: "Rota não encontrada" }, 404);
  } catch (e) {
    return resposta({ erro: String(e.message || e) }, 500);
  }
}

// ---------- Contatos registrados à mão (Direct, ligação, indicação: o que o Meta não mede) ----------
async function contatosGestao(env, chave, rota, post, corpo, url) {
  if (!env.DASH_DB) throw new Error("Ligue o banco D1 como DASH_DB neste worker (Settings → Bindings)");
  let lista = (await kvLer(env, chave)) || [];
  const t = (v, n) => String(v || "").trim().slice(0, n);
  if (post && rota.endsWith("/apagar")) {
    lista = lista.filter((c) => c.id !== +corpo.id);
    await kvGravar(env, chave, lista);
    return { ok: true };
  }
  if (post) {
    if (!DATA_REGEX.test(String(corpo.data || ""))) throw new Error("Informe o dia");
    const novo = { id: Date.now(), data: corpo.data, origem: t(corpo.origem, 40) || "Outro", instagram: t(corpo.instagram, 60), nome: t(corpo.nome, 120), cidade: t(corpo.cidade, 80), whatsapp: t(corpo.whatsapp, 40), campanha: t(corpo.campanha, 160), obs: t(corpo.obs, 500), criado_em: new Date().toISOString() };
    lista.push(novo);
    lista = lista.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : a.id - b.id)).slice(-2000);
    await kvGravar(env, chave, lista);
    return { ok: true, contato: novo };
  }
  const de = url.searchParams.get("de") || "0000-00-00", ate = url.searchParams.get("ate") || "9999-99-99";
  return { lista: lista.filter((c) => c.data >= de && c.data <= ate).reverse() };
}

// ---------- Saúde dos anúncios: diagnóstico do Meta, cansaço, vídeos, funil do clique e UTM ----------
const RANK_META = { ABOVE_AVERAGE: "acima da média", AVERAGE: "na média", BELOW_AVERAGE_35: "abaixo da média (35% piores)", BELOW_AVERAGE_20: "abaixo da média (20% piores)", BELOW_AVERAGE_10: "abaixo da média (10% piores)" };
const RESULTADO_META = {
  OUTCOME_LEADS: { tipos: ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead", "onsite_conversion.messaging_conversation_started_7d"] },
  OUTCOME_ENGAGEMENT: { tipos: ["onsite_conversion.messaging_conversation_started_7d", "post_engagement"] },
  OUTCOME_SALES: { tipos: ["purchase", "offsite_conversion.fb_pixel_purchase", "onsite_conversion.messaging_conversation_started_7d"] },
  OUTCOME_TRAFFIC: { tipos: ["landing_page_view", "link_click"] },
  OUTCOME_AWARENESS: { tipos: [] },
};
const TIPO_CONV_META = /(lead|contact|messaging_conversation_started|purchase|schedule|registration|submit_application|subscribe|start_trial|offsite_conversion\.custom|find_location|donate|add_payment_info|initiate_checkout)/i;
const r2 = (v) => Math.round(num(v) * 100) / 100;
const acaoMeta = (r, tipo) => num((r.actions || []).find((a) => a.action_type === tipo)?.value);
const somaAcoes = (lista) => (lista || []).reduce((t, a) => t + num(a.value), 0);
const formatoAnuncio = (cr = {}) => {
  const s = cr.object_story_spec || {}, f = cr.asset_feed_spec || {};
  if (s.link_data?.child_attachments?.length) return `carrossel (${s.link_data.child_attachments.length} cards)`;
  if (s.video_data || cr.object_type === "VIDEO" || f.videos?.length) return "vídeo";
  if (f.images?.length > 1) return `dinâmico (${f.images.length} imagens)`;
  return "imagem";
};
const linkLP = (cr) => {
  const s = cr?.object_story_spec || {};
  return s.link_data?.link || s.video_data?.call_to_action?.value?.link || cr?.asset_feed_spec?.link_urls?.[0]?.website_url || "";
};
function resultadoMeta(objetivo, actions) {
  const cfg = RESULTADO_META[objetivo] || { tipos: ["lead", "onsite_conversion.messaging_conversation_started_7d", "purchase"] };
  for (const t of cfg.tipos) {
    const a = (actions || []).find((x) => x.action_type === t);
    if (a) return num(a.value);
  }
  return 0;
}
function resultadoLinha(r, objetivo) {
  const ind = r.results?.[0]?.indicator;
  if (ind) {
    const i = ind.indexOf(":");
    const fonte = i > 0 ? ind.slice(0, i) : null, tipo = i > 0 ? ind.slice(i + 1) : ind;
    if (!TIPO_CONV_META.test(tipo)) return 0;
    const a = (fonte ? r[fonte] || [] : [...(r.actions || []), ...(r.conversions || [])]).find((x) => x.action_type === tipo);
    return a ? num(a.value) : num(r.results[0].values?.[0]?.value);
  }
  return resultadoMeta(objetivo, [...(r.actions || []), ...(r.conversions || [])]);
}
// Insights por anúncio; se a conta recusar o campo "results", tenta sem ele; se falhar de novo, segue sem esse pedaço
async function insMeta(ctx, act, params) {
  try { return await graph(ctx, `${act}/insights`, { limit: "500", ...params }); }
  catch { try { return await graph(ctx, `${act}/insights`, { limit: "500", ...params, fields: String(params.fields || "").replace(/,results/g, "") }); } catch { return []; } }
}
// Lista com criativo pesa: o Meta recusa página grande ("reduce the amount of data"). Tenta páginas menores; sem jeito, segue sem ela.
async function leve(ctx, caminho, params) {
  for (const limit of ["100", "25"]) {
    try { return await graph(ctx, caminho, { ...params, limit }); }
    catch (e) { if (!/reduce the amount|código 1\b|\[código 1\]/i.test(String(e.message || e))) throw e; }
  }
  return [];
}
async function indicesMeta(ctx, cliente, de, ate, camp = "", grp = "") {
  const act = `act_${String(cliente.meta_ads).replace(/\D/g, "")}`;
  // Seletores do dash: as leituras de desempenho já vêm só da campanha/conjunto escolhidos
  const fil = [...(camp ? [{ field: "campaign.id", operator: "EQUAL", value: camp }] : []), ...(grp ? [{ field: "adset.id", operator: "EQUAL", value: grp }] : [])];
  const tr = { since: de, until: ate };
  const ins = (c, a, params) => insMeta(c, a, fil.length ? { ...params, filtering: fil } : params);
  const de7 = somaDiasSP(-7), ontem = somaDiasSP(-1);
  // Só o que está ativo (contas antigas têm milhares de itens) + o que rodou no período (vem das leituras de desempenho)
  const camposAd = "id,name,adset_id,campaign_id,effective_status,creative{object_type,object_story_spec,asset_feed_spec,url_tags}";
  const [camps, sets, adI, adQ, adSem, set7] = await Promise.all([
    graph(ctx, `${act}/campaigns`, { fields: "id,name,objective,effective_status,stop_time", effective_status: ["ACTIVE"], limit: "500" }),
    leve(ctx, `${act}/adsets`, { fields: "id,name,campaign_id,effective_status,end_time,optimization_goal,learning_stage_info", effective_status: ["ACTIVE"] }),
    ins(ctx, act, { level: "ad", time_range: tr, fields: "ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,objective,spend,impressions,clicks,reach,frequency,inline_link_clicks,actions,conversions,results" }),
    ins(ctx, act, { level: "ad", time_range: tr, fields: "ad_id,quality_ranking,engagement_rate_ranking,conversion_rate_ranking,video_p25_watched_actions,video_p50_watched_actions,video_p75_watched_actions,video_p100_watched_actions,video_thruplay_watched_actions" }),
    ins(ctx, act, { level: "ad", time_range: tr, time_increment: "7", fields: "ad_id,date_start,spend,impressions,frequency,inline_link_clicks" }),
    ins(ctx, act, { level: "adset", time_range: { since: de7, until: ontem }, fields: "adset_id,campaign_id,spend,actions,conversions,results" }),
  ]);
  // Mesmo filtro do dash: só campanhas cujo nome contém filtro_campanha (quando o cliente tem)
  const filtro = cliente.filtro_campanha || "";
  // Anúncios ativos só dos conjuntos no ar (para UTM e formato)
  const setsNoAr = sets.filter(naoTerminou).map((s) => String(s.id)).slice(0, 200);
  const ads = setsNoAr.length ? await leve(ctx, `${act}/ads`, { fields: camposAd, effective_status: ["ACTIVE"], filtering: [{ field: "adset.id", operator: "IN", value: setsNoAr }] }) : [];
  // Anúncios que rodaram no período mas não estão ativos agora: detalhes numa leitura só
  const temAd = new Set(ads.map((a) => String(a.id)));
  const faltam = [...new Set(adI.map((r) => String(r.ad_id)))].filter((id) => !temAd.has(id)).slice(0, 100);
  if (faltam.length) { try { ads.push(...(await graph(ctx, `${act}/ads`, { fields: camposAd, filtering: [{ field: "id", operator: "IN", value: faltam }], limit: "100" }))); } catch { /* fica sem o formato desses */ } }
  const nomeCamp = new Map([...adI.map((r) => [String(r.campaign_id), r.campaign_name || ""]), ...camps.map((c) => [String(c.id), c.name || ""])]);
  const dentro = (cid, sid) => (!filtro || String(nomeCamp.get(cid) || "").includes(filtro)) && (!camp || String(cid) === camp) && (!grp || sid === undefined || String(sid) === grp);
  const obj = new Map([...adI.filter((r) => r.objective).map((r) => [String(r.campaign_id), r.objective]), ...camps.map((c) => [String(c.id), c.objective])]);
  const adInfo = new Map(ads.map((a) => [String(a.id), a])), qual = new Map(adQ.map((r) => [r.ad_id, r]));
  const setInfo = new Map([...adI.map((r) => [String(r.adset_id), { id: String(r.adset_id), name: r.adset_name || "" }]), ...sets.map((s) => [String(s.id), s])]);
  const sem = {};
  for (const r of adSem) (sem[r.ad_id] ||= []).push(r);
  const rank = (v) => RANK_META[v] || null;
  const anuncios = adI.filter((r) => dentro(r.campaign_id, r.adset_id) && num(r.impressions) > 0).map((r) => {
    const a = adInfo.get(r.ad_id) || {}, q = qual.get(r.ad_id) || {};
    const impr = num(r.impressions), cl = num(r.inline_link_clicks), lpv = acaoMeta(r, "landing_page_view"), v3 = acaoMeta(r, "video_view");
    const ehVideo = formatoAnuncio(a.creative) === "vídeo" || v3 > 0;
    const base = v3 || impr;
    const semanas = (sem[r.ad_id] || []).sort((x, y) => (x.date_start < y.date_start ? -1 : 1)).filter((s) => num(s.impressions) > 0)
      .map((s) => ({ ini: s.date_start, freq: r2(num(s.frequency)), ctr: num(s.inline_link_clicks) / num(s.impressions), cpm: r2((num(s.spend) / num(s.impressions)) * 1000) }));
    const pri = semanas[0], ult = semanas[semanas.length - 1];
    // Cansado: na última semana a frequência passou de 2,5 e o CTR caiu 25% ou mais em relação à 1ª semana
    const cansado = semanas.length >= 2 && ult.freq >= 2.5 && pri.ctr > 0 && ult.ctr < pri.ctr * 0.75;
    return {
      id: r.ad_id, nome: r.ad_name || a.name || r.ad_id, conjunto: setInfo.get(r.adset_id)?.name || "", status: a.effective_status || "", formato: formatoAnuncio(a.creative),
      gasto: r2(num(r.spend)), impr, freq: r2(num(r.frequency)), cliques: cl, ctr: impr ? cl / impr : null, cpm: impr ? r2((num(r.spend) / impr) * 1000) : null,
      lpv, chegou: cl ? Math.min(1, lpv / cl) : null, fora: Math.max(0, num(r.clicks) - cl), resultados: resultadoLinha(r, obj.get(r.campaign_id)),
      qualidade: rank(q.quality_ranking), engajamento: rank(q.engagement_rate_ranking), conversao: rank(q.conversion_rate_ranking),
      video: ehVideo ? { gancho: impr ? v3 / impr : null, p25: base ? somaAcoes(q.video_p25_watched_actions) / base : null, p50: base ? somaAcoes(q.video_p50_watched_actions) / base : null, p75: base ? somaAcoes(q.video_p75_watched_actions) / base : null, p100: base ? somaAcoes(q.video_p100_watched_actions) / base : null, thruplay: impr ? somaAcoes(q.video_thruplay_watched_actions) / impr : null } : null,
      semanas, cansado,
    };
  }).sort((x, y) => y.gasto - x.gasto);
  const c7 = new Map(set7.map((r) => [r.adset_id, resultadoLinha(r, obj.get(r.campaign_id))]));
  const conjuntos = sets.filter((s) => dentro(s.campaign_id, s.id) && s.effective_status === "ACTIVE" && naoTerminou(s))
    .map((s) => ({ nome: s.name, otimiza: s.optimization_goal || "", aprendizado: s.learning_stage_info?.status || null, conv7: r2(c7.get(s.id) || 0) }));
  const noArSet = new Set(sets.filter(naoTerminou).map((s) => String(s.id)));
  const ativos = ads.filter((a) => dentro(a.campaign_id, a.adset_id) && a.effective_status === "ACTIVE" && noArSet.has(String(a.adset_id)));
  const temUtm = (a) => /utm_/i.test(a.creative?.url_tags || "") || /utm_/i.test(linkLP(a.creative) || "");
  const cliques = anuncios.reduce((t, x) => t + x.cliques, 0), lpv = anuncios.reduce((t, x) => t + x.lpv, 0), fora = anuncios.reduce((t, x) => t + x.fora, 0);
  return {
    periodo: { de, ate },
    anuncios: anuncios.slice(0, 30), conjuntos,
    campanhas: camps.filter((c) => dentro(c.id) && c.effective_status === "ACTIVE" && naoTerminou(c) && sets.some((s) => String(s.campaign_id) === String(c.id) && naoTerminou(s))).map((c) => ({ id: c.id, nome: c.name })),
    campanha_nome: camp ? nomeCamp.get(camp) || null : null,
    grupo_nome: grp ? setInfo.get(grp)?.name || null : null,
    funil: { cliques, lpv, fora, chegou: cliques ? Math.min(1, lpv / cliques) : null },
    utm: { ativos: ativos.length, com_utm: ativos.filter(temUtm).length, sem: ativos.filter((a) => !temUtm(a)).map((a) => a.name).slice(0, 10) },
  };
}
