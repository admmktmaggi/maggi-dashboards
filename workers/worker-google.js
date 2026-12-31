// ============================================================
//  maggi-dash-google · Worker dos dashboards de Google Ads
//  Busca os dados DIRETO na API do Google Ads (GAQL) com um robô
//  (conta de serviço do Google Cloud) adicionado no MCC da Maggi.
//  Também lê o Google Analytics 4 (classificação humano × robô dos
//  contatos), quando o cliente tem "ga4" cadastrado.
//
//  Secret necessário no Cloudflare (Settings → Variables and Secrets):
//    GOOGLE_ADS_CREDENTIALS = conteúdo inteiro do arquivo .json da chave do robô
//  Secret opcional:
//    GESTAO_CHAVE = senha da equipe para EDITAR (saldo, verba, marcações). Sem ela, quem tem o link edita.
//  Ligação necessária (Settings → Bindings → D1):
//    DASH_DB = banco D1. Guarda a visão do gestor (saldo, verba do mês, marcações) e as
//              respostas (deixa o painel mais rápido entre reinícios do worker).
//
//  Rotas: /api?cliente=<codigo>&periodo=last_7d   ou   &de=AAAA-MM-DD&ate=AAAA-MM-DD
//         /saldo?cliente=<codigo>                  saldo estimado (conta pré-paga)
//         /gestao/indices|verba|marcas|saldo|ok    visão do gestor
//         /gestao/resumo?cliente=<codigo>          verba do mês + saldo + pendências (cards do Painel de Performance)
//         &campanha=<id> em /api e /gestao/indices  só a campanha escolhida no seletor do dash; secoes=campanhas lista as ativas
//         &grupo=<id> (com campanha)               só o grupo de anúncios escolhido; secoes=grupos&campanha=<id> lista os ativos
//
//  Campos opcionais de cada cliente em CLIENTES (visão do gestor):
//    ocid: "133553236"   número da conta na URL do Google Ads (?ocid=...): "Gerar pagamento no Google" abre direto o faturamento
//    cobranca: "https://ads.google.com/aw/billing/..."  link de pagamento próprio (vence o ocid)
//    ga4_contato: ["clique_whatsapp"]   eventos do GA4 que contam como "clicou em contato" no bloco
//                                       Depois do clique (sem ele, usa os ga4_eventos)
// ============================================================

// 1) Clientes (código do link → dados da conta). Cada cliente novo entra no FIM da lista.
const CLIENTES = {
  // "codigo-do-cliente-ab12c": {
  //   nome: "Nome",
  //   empresa: "Empresa",
  //   google_ads: "000-000-0000",
  //   metas: null, // ou { conversoes: 0, investimento: 0, cpa: 0 }
  //   // Google Analytics 4 (opcional): ID da propriedade e eventos que contam como conversão
  //   ga4: "000000000",
  //   ga4_eventos: ["Nome_Exato_Do_Evento"],
  // },
  "maggi-toyota-ickl0": {
    nome: "Maggi Toyota",
    empresa: "Maggi Toyota",
    google_ads: "946-610-8257",
    ocid: "133553236", // número da conta na URL do Google Ads: o "Gerar pagamento no Google" abre direto o faturamento dela
    metas: null,
    ga4: "295750595", // Maggi Toyota (G-QHFQ4JT6QY): bloco "Depois do clique" da visão do gestor
    ga4_contato: ["Whatsapp_MaggiToyota", "phone_click", "generate_lead"], // contam como "clicou em contato"
  },
};

// 2) Configuração da API do Google Ads
const MCC_ID = "9686427882"; // conta de administrador (MCC) da Maggi, só números, sem traços
const API_VERSAO = "v25";     // quando o Google descontinuar, troque pela versão atual da Google Ads API

// 3) Tempo de cache (minutos)
const CACHE_MIN_PASSADO = 30; // período fechado; período que inclui hoje usa 10 min (28/12; antes 5)

// 4) Quem pode chamar a API. "*" libera tudo (bom para testar).
//    Depois troque pelo endereço dos dashes (ex.: "https://dash.maggi.com.br")
const ORIGEM_PERMITIDA = "*";

const PERIODOS = {
  today: "TODAY",
  yesterday: "YESTERDAY",
  last_7d: "LAST_7_DAYS",
  last_14d: "LAST_14_DAYS",
  last_30d: "LAST_30_DAYS",
  this_month: "THIS_MONTH",
  last_month: "LAST_MONTH",
};
const DATA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const METRICAS = "metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions";
// Seções que só vêm quando pedidas pelo nome (não entram no padrão "todas")
const SO_SE_PEDIR = ["invalidos", "campanhas", "grupos", "previsao"];

// Soma cliques válidos e inválidos por campanha; taxa = inválidos ÷ (válidos + inválidos), como no Google Ads
function somarInvalidos(linhas) {
  const mapa = new Map();
  for (const r of linhas) {
    const nome = r.campaign?.name || "";
    if (!mapa.has(nome)) mapa.set(nome, { campanha: nome, cliques: 0, invalidos: 0 });
    const a = mapa.get(nome);
    a.cliques += num(r.metrics?.clicks);
    a.invalidos += num(r.metrics?.invalidClicks);
  }
  return [...mapa.values()]
    .filter((l) => l.cliques + l.invalidos > 0)
    .map((l) => ({ ...l, taxa: +(l.invalidos / (l.cliques + l.invalidos)).toFixed(4) }))
    .sort((a, b) => b.invalidos - a.invalidos);
}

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

// Converte as métricas do Google para os nomes que o painel usa
function metricas(r) {
  const m = r.metrics || {};
  return {
    impressions: num(m.impressions),
    clicks: num(m.clicks),
    spend: +(num(m.costMicros) / 1e6).toFixed(2),
    conversions: +num(m.conversions).toFixed(2),
  };
}

// Soma linhas com a mesma chave
function somar(linhas, chave, base) {
  const mapa = new Map();
  for (const l of linhas) {
    const k = chave(l);
    if (!mapa.has(k)) mapa.set(k, { ...base(l), impressions: 0, clicks: 0, spend: 0, conversions: 0 });
    const a = mapa.get(k);
    a.impressions += l.impressions || 0;
    a.clicks += l.clicks || 0;
    a.spend = +(a.spend + (l.spend || 0)).toFixed(2);
    a.conversions = +(a.conversions + (l.conversions || 0)).toFixed(2);
  }
  return [...mapa.values()];
}

// ------------------------------------------------------------
//  Autenticação (conta de serviço → token de acesso)
// ------------------------------------------------------------
let tokenGuardado = null; // { token, expira }

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlTexto = (t) => b64url(new TextEncoder().encode(t));

async function pegarToken(cred) {
  if (tokenGuardado && tokenGuardado.expira > Date.now() + 60_000) return tokenGuardado.token;

  const agora = Math.floor(Date.now() / 1000);
  const cabecalho = b64urlTexto(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const dados = b64urlTexto(JSON.stringify({
    iss: cred.client_email,
    scope: "https://www.googleapis.com/auth/adwords https://www.googleapis.com/auth/analytics.readonly",
    aud: "https://oauth2.googleapis.com/token",
    iat: agora,
    exp: agora + 3600,
  }));

  const pem = cred.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const chave = await crypto.subtle.importKey(
    "pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]
  );
  const assinatura = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", chave, new TextEncoder().encode(`${cabecalho}.${dados}`));
  const jwt = `${cabecalho}.${dados}.${b64url(assinatura)}`;

  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Falha no login do robô: ${j.error_description || j.error || r.status}`);
  tokenGuardado = { token: j.access_token, expira: Date.now() + (j.expires_in || 3600) * 1000 };
  return tokenGuardado.token;
}

// ------------------------------------------------------------
//  Consulta GAQL (com paginação)
// ------------------------------------------------------------
// Limite diário da API (28/12): depois de um "Too many requests" não insiste por até 10 min (cada tentativa conta) e diz quando volta
let LIMITE = null; // { ate, volta }
const horaSP = (ms) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(new Date(ms)).replace(":", "h");
const erroLimite = () => new Error(`O Google limitou as leituras de hoje${LIMITE.volta ? ` (volta por volta das ${horaSP(LIMITE.volta)})` : ""}`);
function marcarLimite(msg) {
  const s = +(/retry in (\d+) seconds/i.exec(msg) || [])[1] || 0;
  LIMITE = { ate: Date.now() + Math.min(s || 60, 600) * 1e3, volta: s > 600 ? Date.now() + s * 1e3 : null };
}
async function gaql(ctx, consulta) {
  if (LIMITE && Date.now() < LIMITE.ate) throw erroLimite();
  const url = `https://googleads.googleapis.com/${API_VERSAO}/customers/${ctx.conta}/googleAds:search`;
  const linhas = [];
  let pageToken;
  do {
    const r = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ctx.token}`,
        "login-customer-id": MCC_ID,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(pageToken ? { query: consulta, pageToken } : { query: consulta }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const det = j.error?.details?.[0]?.errors?.[0]?.message, txt = `${det || ""} ${j.error?.message || ""} ${j.error?.status || ""}`;
      if (r.status === 429 || /too many requests|RESOURCE_EXHAUSTED/i.test(txt)) { marcarLimite(txt); throw erroLimite(); }
      throw new Error(det || j.error?.message || `HTTP ${r.status}`);
    }
    linhas.push(...(j.results || []));
    pageToken = j.nextPageToken;
  } while (pageToken);
  return linhas;
}

// Filtro de datas no formato do Google
const filtroData = (p) => filtroDataCamp(p) + filtroGrupo(p);
// Só datas + campanha: para consultas em "campaign" (que não tem grupo de anúncios)
const filtroDataCamp = (p) =>
  (p.de ? `segments.date BETWEEN '${p.de}' AND '${p.ate}'` : `segments.date DURING ${PERIODOS[p.preset]}`) + filtroCampanha(p);
// Campanha escolhida no seletor do dash (?campanha=<id>): todas as consultas trazem só ela
const filtroCampanha = (p) => (p?.campanha ? ` AND campaign.id = ${p.campanha}` : "");
// Grupo de anúncios escolhido no segundo seletor (?grupo=<id>, sempre junto com a campanha)
const filtroGrupo = (p) => (p?.grupo ? ` AND ad_group.id = ${p.grupo}` : "");
// "customer" não tem campanha: com filtro, as consultas da conta leem de "campaign" (ou de "ad_group", com grupo escolhido)
const deOnde = (ctx) => (ctx.periodo?.grupo ? "ad_group" : ctx.periodo?.campanha ? "campaign" : "customer");

// Nomes das cidades/estados (o Google devolve só códigos). Fica guardado na memória.
const nomesGeo = new Map();
async function resolverGeo(ctx, codigos) {
  const faltam = [...new Set(codigos.filter((c) => c && !nomesGeo.has(c)))];
  for (let i = 0; i < faltam.length; i += 200) {
    const lote = faltam.slice(i, i + 200).map((c) => `'${c}'`).join(",");
    const linhas = await gaql(ctx, `
      SELECT geo_target_constant.resource_name, geo_target_constant.name
      FROM geo_target_constant
      WHERE geo_target_constant.resource_name IN (${lote})`);
    for (const l of linhas) nomesGeo.set(l.geoTargetConstant.resourceName, l.geoTargetConstant.name);
  }
}

// ------------------------------------------------------------
//  Google Analytics 4
// ------------------------------------------------------------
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

async function ga4Relatorio(ctx, corpo) {
  // GA4 lento não pode travar o dash inteiro: desiste em 10s e o resto aparece normal
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${ctx.ga4}:runReport`, {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${ctx.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `GA4 HTTP ${r.status}`);
  return j.rows || [];
}

// Campanhas ativas com orçamento e datas (28/12: uma consulta só para a previsão, o saldo, as contínuas e as bolinhas)
// 30/12: orçamento diário (amount_micros) ou total da campanha (total_amount_micros). Nas de total, lê também o que cada uma já gastou.
const orcTotal = (r) => r.campaignBudget?.period === "CUSTOM_PERIOD" || (!(num(r.campaignBudget?.amountMicros) > 0) && num(r.campaignBudget?.totalAmountMicros) > 0);
const iniCamp = (r) => String(r.campaign?.startDateTime || "").slice(0, 10) || null;
async function lerCampanhas(ctx) {
  const consulta = (campoFim) => gaql(ctx, `SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.serving_status, campaign.primary_status, ${campoFim ? `campaign.${campoFim}, campaign.${campoFim.replace("end", "start")}, ` : ""}campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.total_amount_micros, campaign_budget.period FROM campaign WHERE campaign.status = 'ENABLED'`);
  let linhas, campoFim = "end_date_time";
  try { linhas = await consulta(campoFim); } catch { campoFim = ""; linhas = await consulta(""); }
  const hoje = somaDiasSP(0), T = linhas.filter((r) => orcTotal(r) && !["REMOVED", "ENDED"].includes(r.campaign?.primaryStatus) && (iniCamp(r) || hoje) <= hoje);
  if (T.length) {
    const ini = T.map((r) => iniCamp(r) || somaDiasSP(-60)).sort()[0];
    const g = await gaql(ctx, `SELECT campaign.id, segments.date, metrics.cost_micros FROM campaign WHERE campaign.id IN (${T.map((r) => String(r.campaign.id).replace(/\D/g, "")).join(", ")}) AND segments.date BETWEEN '${ini}' AND '${hoje}'`);
    for (const r of T) {
      const L = g.filter((x) => String(x.campaign?.id) === String(r.campaign.id)), soma = (f) => L.filter(f).reduce((t, x) => t + num(x.metrics?.costMicros) / 1e6, 0);
      r.campaignBudget.gastoTotal = { dia: hoje, antes: soma((x) => x.segments?.date < hoje), hoje: soma((x) => x.segments?.date === hoje) };
    }
  }
  return { linhas, campoFim };
}
// itens: { tipo: "diaria", valor } ou { tipo: "total", total, resta, hoje }, com ate (término) e de (só se ainda vai começar)
function montarPrevisao({ linhas, campoFim }) {
  const hoje = somaDiasSP(0), porOrc = new Map(), fora = [];
  for (const r of linhas) {
    const st = r.campaign?.primaryStatus, ini = iniCamp(r), de = ini && ini > hoje ? ini : null;
    if (["PAUSED", "REMOVED", "ENDED"].includes(st)) continue;
    if (st === "NOT_ELIGIBLE" || (st === "PENDING" && !de)) { fora.push(r.campaign?.name || ""); continue; } // ativada, mas sem veicular
    const b = r.campaignBudget || {}, k = b.resourceName || `c${r.campaign?.id}`, ate = String(r.campaign?.endDateTime || "").slice(0, 10) || null, tt = orcTotal(r);
    const a = porOrc.get(k) || { tipo: tt ? "total" : "diaria", valor: num(tt ? b.totalAmountMicros : b.amountMicros) / 1e6, gastou: 0, hoje: 0, ate: "", de: "", campanhas: 0, id: String(k).split("/").pop(), nomes: [] };
    a.campanhas++; a.nomes.push(r.campaign?.name || ""); // nomes: calculadora de ajuste do dash (28/12)
    if (a.ate !== null) a.ate = !ate ? null : ate > a.ate ? ate : a.ate; // compartilhado: vale o término mais longe
    if (a.de !== null) a.de = !de ? null : !a.de || de < a.de ? de : a.de; // e o começo mais cedo
    const g = b.gastoTotal; if (tt && g) { const eHoje = g.dia === hoje; a.gastou += num(g.antes) + num(g.hoje); if (eHoje) a.hoje += num(g.hoje); }
    porOrc.set(k, a);
  }
  const T = [...porOrc.values()], quem = (x) => ({ ate: x.ate || null, ...(x.de ? { de: x.de } : {}), id: x.id, nomes: x.nomes });
  const itens = T.filter((x) => x.valor > 0).map((x) => (x.tipo === "total" ? { tipo: "total", resta: r2g(Math.max(0, x.valor - x.gastou)), total: r2g(x.valor), hoje: r2g(x.hoje), ...quem(x) } : { tipo: "diaria", valor: r2g(x.valor), ...quem(x) }));
  const sem_orcamento = T.filter((x) => !(x.valor > 0)).flatMap((x) => x.nomes); // nunca some calada: a tela avisa
  // Contínuas: rodando (não encerrada) e sem data final (vazia ou 2037, o "sem término" antigo do Google)
  const semFim = (v) => !v || String(v).slice(0, 4) >= "2037";
  const continuas = campoFim ? linhas.filter((r) => !["REMOVED", "ENDED"].includes(r.campaign?.primaryStatus) && r.campaign?.servingStatus !== "ENDED" && semFim(r.campaign?.endDateTime))
    .map((r) => ({ id: String(r.campaign.id), nome: r.campaign.name || "", inicio: String(r.campaign.startDateTime || "").slice(0, 10) || null })) : null;
  return { itens, campanhas: T.reduce((t, x) => t + x.campanhas, 0), campo_fim: campoFim || null, continuas, fora, sem_orcamento };
}
function montarCampanhas(linhas) {
  return linhas
    .filter((r) => !["ENDED", "SUSPENDED"].includes(r.campaign?.servingStatus))
    .map((r) => ({ id: String(r.campaign.id), nome: r.campaign.name || "", tipo: r.campaign.advertisingChannelType || "" }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

// ------------------------------------------------------------
//  Seções do painel
// ------------------------------------------------------------
const SECOES = {
  // Dia a dia por grupo de anúncios (+ campanhas Performance Max, que não têm grupo)
  async diario(ctx) {
    const [grupos, pmax] = await Promise.all([
      gaql(ctx, `
        SELECT segments.date, campaign.name, ad_group.name, ${METRICAS}
        FROM ad_group
        WHERE ${filtroData(ctx.periodo)}`),
      ctx.periodo.grupo ? Promise.resolve([]) : gaql(ctx, `
        SELECT segments.date, campaign.name, ${METRICAS}
        FROM campaign
        WHERE ${filtroDataCamp(ctx.periodo)} AND campaign.advertising_channel_type = 'PERFORMANCE_MAX'`),
    ]);
    return [
      ...grupos.map((r) => ({ date: r.segments.date, campaign: r.campaign?.name || "", ad_group_name: r.adGroup?.name || "", ...metricas(r) })),
      ...pmax.map((r) => ({ date: r.segments.date, campaign: r.campaign?.name || "", ad_group_name: "", ...metricas(r) })),
    ];
  },

  async palavras(ctx) {
    const linhas = await gaql(ctx, `
      SELECT ad_group_criterion.keyword.text, ad_group.name, ${METRICAS}
      FROM keyword_view
      WHERE ${filtroData(ctx.periodo)}`);
    return somar(
      linhas.map((r) => ({ keyword_text: r.adGroupCriterion?.keyword?.text || "", ad_group_name: r.adGroup?.name || "", ...metricas(r) })),
      (l) => `${l.keyword_text}|${l.ad_group_name}`,
      (l) => ({ keyword_text: l.keyword_text, ad_group_name: l.ad_group_name })
    );
  },

  async acoes(ctx) {
    const linhas = await gaql(ctx, `
      SELECT segments.conversion_action_name, metrics.conversions
      FROM ${deOnde(ctx)}
      WHERE ${filtroData(ctx.periodo)}`);
    return somar(
      linhas.map((r) => ({ conversion_action_name: r.segments?.conversionActionName || "Outras", conversions: num(r.metrics?.conversions) })),
      (l) => l.conversion_action_name,
      (l) => ({ conversion_action_name: l.conversion_action_name })
    )
      .filter((l) => l.conversions > 0)
      .map(({ conversion_action_name, conversions }) => ({ conversion_action_name, conversions }));
  },

  async idades(ctx) {
    const linhas = await gaql(ctx, `
      SELECT ad_group_criterion.age_range.type, ${METRICAS}
      FROM age_range_view
      WHERE ${filtroData(ctx.periodo)}`);
    return somar(
      linhas.map((r) => ({ age: r.adGroupCriterion?.ageRange?.type || "AGE_RANGE_UNDETERMINED", ...metricas(r) })),
      (l) => l.age,
      (l) => ({ age: l.age })
    );
  },

  async dispositivos(ctx) {
    const linhas = await gaql(ctx, `
      SELECT segments.device, ${METRICAS}
      FROM ${deOnde(ctx)}
      WHERE ${filtroData(ctx.periodo)}`);
    return somar(
      linhas.map((r) => ({ device: r.segments?.device || "OTHER", ...metricas(r) })),
      (l) => l.device,
      (l) => ({ device: l.device })
    );
  },

  async regioes(ctx) {
    const linhas = await gaql(ctx, `
      SELECT ${ctx.periodo.campanha ? "campaign.id, " : ""}${ctx.periodo.grupo ? "ad_group.id, " : ""}segments.geo_target_city, segments.geo_target_region, ${METRICAS}
      FROM geographic_view
      WHERE ${filtroData(ctx.periodo)} AND geographic_view.location_type = 'LOCATION_OF_PRESENCE'`);
    await resolverGeo(ctx, linhas.flatMap((r) => [r.segments?.geoTargetCity, r.segments?.geoTargetRegion]));
    return somar(
      linhas.map((r) => ({
        geo_target_city: nomesGeo.get(r.segments?.geoTargetCity) || "",
        geo_target_region: nomesGeo.get(r.segments?.geoTargetRegion) || "",
        ...metricas(r),
      })),
      (l) => `${l.geo_target_city}|${l.geo_target_region}`,
      (l) => ({ geo_target_city: l.geo_target_city, geo_target_region: l.geo_target_region })
    );
  },

  async horarios(ctx) {
    const linhas = await gaql(ctx, `
      SELECT segments.hour, ${METRICAS}
      FROM ${deOnde(ctx)}
      WHERE ${filtroData(ctx.periodo)}`);
    return somar(
      linhas.map((r) => ({ hour: num(r.segments?.hour), ...metricas(r) })),
      (l) => l.hour,
      (l) => ({ hour: l.hour })
    ).sort((a, b) => a.hour - b.hour);
  },

  async anuncios(ctx) {
    const linhas = await gaql(ctx, `
      SELECT ad_group_ad.ad.id, ad_group.name,
             ad_group_ad.ad.responsive_search_ad.headlines,
             ad_group_ad.ad.responsive_search_ad.descriptions,
             ad_group_ad.ad.final_urls, ${METRICAS}
      FROM ad_group_ad
      WHERE ${filtroData(ctx.periodo)} AND metrics.impressions > 0`);
    return linhas.map((r) => {
      const ad = r.adGroupAd?.ad || {};
      return {
        ad_id: ad.id,
        ad_group_name: r.adGroup?.name || "",
        ad_responsive_search_ad_headlines: ad.responsiveSearchAd?.headlines || [],
        ad_responsive_search_ad_descriptions: ad.responsiveSearchAd?.descriptions || [],
        ad_final_urls: ad.finalUrls || [],
        ...metricas(r),
      };
    });
  },

  // Orçamento diário das campanhas ativas hoje (não depende do período escolhido).
  // Orçamento compartilhado entre campanhas entra uma vez só.
  async orcamento(ctx) {
    const linhas = await gaql(ctx, `
      SELECT campaign.name, campaign.serving_status,
             campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.period
      FROM campaign
      WHERE campaign.status = 'ENABLED'${filtroCampanha(ctx.periodo)}`);
    const ativas = linhas.filter((r) => !["ENDED", "SUSPENDED"].includes(r.campaign?.servingStatus));
    const vistos = new Set();
    const detalhe = [];
    let diaria = 0;
    let semDiaria = 0;
    for (const r of ativas) {
      const b = r.campaignBudget || {};
      const valor = num(b.amountMicros) / 1e6;
      if (b.period === "CUSTOM_PERIOD" || !valor) {
        semDiaria++;
        detalhe.push({ campanha: r.campaign?.name || "", diaria: null });
        continue;
      }
      detalhe.push({ campanha: r.campaign?.name || "", diaria: +valor.toFixed(2), compartilhado: vistos.has(b.resourceName) });
      if (!vistos.has(b.resourceName)) { vistos.add(b.resourceName); diaria += valor; }
    }
    return [{ diaria: +diaria.toFixed(2), campanhas: ativas.length, sem_diaria: semDiaria, detalhe }];
  },

  // Campanhas ativas, para o seletor do dash (só quando pedido: secoes=campanhas). Não depende do período.
  // Previsão de gasto (22/12): orçamento por dia das campanhas no ar, até a data de término de cada uma.
  // Orçamento compartilhado entre campanhas conta uma vez. Só quando pedida (secoes=previsao) e no /gestao/resumo.
  async previsao(ctx) { return [montarPrevisao(await lerCampanhas(ctx))]; },

  async campanhas(ctx) { return montarCampanhas((ctx.campBase ? await ctx.campBase() : await lerCampanhas(ctx)).linhas); },

  // Grupos de anúncios ativos da campanha escolhida, para o segundo seletor do dash (só quando pedido: secoes=grupos)
  async grupos(ctx) {
    if (!ctx.periodo.campanha) return [];
    const linhas = await gaql(ctx, `
      SELECT ad_group.id, ad_group.name
      FROM ad_group
      WHERE ad_group.status = 'ENABLED'${filtroCampanha(ctx.periodo)}`);
    return linhas
      .map((r) => ({ id: String(r.adGroup.id), nome: r.adGroup.name || "" }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  },

  // Cliques inválidos que o Google filtrou e não cobrou, por campanha (só quando pedido: secoes=invalidos)
  async invalidos(ctx) {
    const linhas = await gaql(ctx, `
      SELECT campaign.name, metrics.clicks, metrics.invalid_clicks
      FROM campaign
      WHERE ${filtroDataCamp(ctx.periodo)}`);
    return somarInvalidos(linhas);
  },

  // GA4: conversões classificadas como humano × suspeito (e se vieram com gclid)
  async qualidade(ctx) {
    // Humano × robô: só roda se o cliente tiver ga4_eventos. Na Maggi fica desligado (a análise de cliques inválidos do Google cobre isso).
    if (!ctx.ga4 || !ctx.ga4Eventos.length) return [];
    const linhas = await ga4Relatorio(ctx, {
      dateRanges: [intervalo(ctx.periodo)],
      dimensions: [{ name: "eventName" }, { name: "customEvent:trafego_classe" }, { name: "customEvent:tem_gclid" }],
      metrics: [{ name: "eventCount" }],
      dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: ctx.ga4Eventos } } },
      limit: 1000,
    });
    return linhas.map((l) => ({
      evento: l.dimensionValues[0].value,
      classe: l.dimensionValues[1].value,
      gclid: l.dimensionValues[2].value,
      conversoes: num(l.metricValues[0].value),
    }));
  },
};

// ------------------------------------------------------------
//  Cache: memória (rápido) + Cache API do Cloudflare + banco D1 opcional
// ------------------------------------------------------------
const memoria = new Map();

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

// Google: final URLs dos anúncios ativos e dos grupos de recursos (Performance Max) das campanhas no ar
async function linksSitesGoogle(env, cliente) {
  const ctx = { token: await pegarToken(JSON.parse(env.GOOGLE_ADS_CREDENTIALS || "{}")), conta: String(cliente.google_ads || "").replace(/\D/g, "") };
  const noAr = (r) => !["ENDED", "SUSPENDED"].includes(r.campaign?.servingStatus);
  const [ads, grupos] = await Promise.all([
    gaql(ctx, "SELECT campaign.name, campaign.serving_status, ad_group_ad.ad.final_urls FROM ad_group_ad WHERE ad_group_ad.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED'"),
    gaql(ctx, "SELECT campaign.name, campaign.serving_status, asset_group.final_urls FROM asset_group WHERE asset_group.status = 'ENABLED' AND campaign.status = 'ENABLED'").catch(() => []),
  ]);
  return [
    ...ads.filter(noAr).flatMap((r) => (r.adGroupAd?.ad?.finalUrls || []).map((url) => ({ url, campanha: r.campaign?.name || "" }))),
    ...grupos.filter(noAr).flatMap((r) => (r.assetGroup?.finalUrls || []).map((url) => ({ url, campanha: r.campaign?.name || "" }))),
  ];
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
const FINALIZAVEIS = ["verba_definir", "verba_passou", "verba_ritmo", "verba_diretoria", "saldo_registrar", "saldo_baixo", "saldo_acabou", "site_fora", "pagamento_caiu"];
const RECARGA_MIN = 20; // saldo que sobe mais que isto (R$) = recarga; menos é ajuste da plataforma
function chaveAviso(id, c) {
  const v = c.verba || {};
  if (id === "verba_passou" || id === "verba_ritmo") return `${v.valor}|${v.fim || ""}`;
  if (id === "verba_diretoria") return `${v.valor}|${c.diretoria?.valor ?? ""}`;
  if (id === "saldo_baixo" || id === "saldo_acabou") return c.saldo?.saldo == null ? "" : String(c.saldo.saldo);
  if (id === "pagamento_caiu") return String((c.alertas || []).find((x) => x.id === id)?.pago || "");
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
    await apagarDash(env, `res3:${plat === "google" ? "g" : "m"}:${codigo}`); if (plat === "google") await apagarDash(env, `base2:g:${codigo}`);
  }
  return { ok: certos.length === feitos.length, feitos: certos.length, itens: feitos, historico };
}
async function lerOrcamentosGoogle(ctx) {
  const l = await gaql(ctx, "SELECT campaign.name, campaign_budget.id, campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.total_amount_micros, campaign_budget.period FROM campaign WHERE campaign.status = 'ENABLED'");
  return new Map(l.map((r) => [String(r.campaignBudget?.resourceName || "").split("/").pop(), { recurso: r.campaignBudget?.resourceName, tipo: orcTotal(r) ? "total" : "diaria", valor: r2g(num(orcTotal(r) ? r.campaignBudget?.totalAmountMicros : r.campaignBudget?.amountMicros) / 1e6) }]));
}
async function aplicarNoGoogle(ctx, itens) {
  const M = await lerOrcamentosGoogle(ctx);
  for (const x of itens) {
    const o = M.get(x.id);
    if (!o?.recurso) throw new Error(`Não achei a campanha ativa ${x.nome}. Feche e abra o Calcular de novo.`);
    if (o.tipo !== x.tipo) throw new Error(`${x.nome}: o tipo de orçamento mudou no Google (agora é ${o.tipo === "total" ? "total" : "diário"}). Feche e abra o Calcular de novo.`);
    if (Math.abs(o.valor - x.de) >= 0.005) throw new Error(mudouDesde(x, o.valor));
  }
  const campo = (x) => (x.tipo === "total" ? "totalAmountMicros" : "amountMicros"); // 30/12: orçamento total também
  // Tudo ou nada: se uma não passar, o Google não muda nenhuma
  let falha = null;
  try {
    const r = await fetch(`https://googleads.googleapis.com/${API_VERSAO}/customers/${ctx.conta}/campaignBudgets:mutate`, {
      method: "POST", headers: { Authorization: `Bearer ${ctx.token}`, "login-customer-id": MCC_ID, "Content-Type": "application/json" },
      body: JSON.stringify({ partialFailure: false, operations: itens.map((x) => ({ updateMask: campo(x), update: { resourceName: M.get(x.id).recurso, [campo(x)]: String(Math.round(x.para * 100) * 10000) } })) }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = j.error?.details?.flatMap((d) => d.errors || [])[0]; falha = e?.message || j.error?.message || `HTTP ${r.status}`; }
  } catch (e) { falha = `sem resposta do Google (${String(e.message || e)})`; }
  // Confere lendo de novo: vale o que está na conta, não o que a resposta disse
  let D = null; try { D = await lerOrcamentosGoogle(ctx); } catch {}
  if (falha && (!D || !itens.some((x) => Math.abs((D.get(x.id)?.valor ?? x.de) - x.para) < 0.005))) throw new Error(`O Google não aceitou: ${falha}`);
  return itens.map((x) => (D && Math.abs((D.get(x.id)?.valor ?? x.para) - x.para) >= 0.005 ? { ...x, erro: `na conta está ${brlG(D.get(x.id).valor)}` } : x));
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
async function pausarNoGoogle(ctx, itens) {
  const ler = async () => new Map((await gaql(ctx, `SELECT campaign.id, campaign.name, campaign.status, campaign.resource_name FROM campaign WHERE campaign.id IN (${itens.map((x) => x.id).join(", ")})`)).map((r) => [String(r.campaign?.id), r.campaign]));
  const A = await ler();
  for (const x of itens) { const c = A.get(x.id); if (!c?.resourceName || c.status === "REMOVED") throw new Error(`Não achei a campanha ${x.nome} nesta conta. Feche e abra a janela de novo.`); x.nome = c.name || x.nome; }
  const L = itens.filter((x) => A.get(x.id).status !== "PAUSED");
  if (!L.length) return itens.map((x) => ({ ...x, ja: true }));
  let falha = null;
  try {
    const r = await fetch(`https://googleads.googleapis.com/${API_VERSAO}/customers/${ctx.conta}/campaigns:mutate`, {
      method: "POST", headers: { Authorization: `Bearer ${ctx.token}`, "login-customer-id": MCC_ID, "Content-Type": "application/json" },
      body: JSON.stringify({ partialFailure: true, operations: L.map((x) => ({ updateMask: "status", update: { resourceName: A.get(x.id).resourceName, status: "PAUSED" } })) }),
    });
    const j = await r.json().catch(() => ({})), e = (j.error || j.partialFailureError)?.details?.flatMap((d) => d.errors || [])[0];
    if (!r.ok || j.partialFailureError) falha = e?.message || j.error?.message || j.partialFailureError?.message || `HTTP ${r.status}`;
  } catch (e) { falha = `sem resposta do Google (${String(e.message || e)})`; }
  // Vale o que está na conta, não o que a resposta disse
  let D = null; try { D = await ler(); } catch {}
  if (falha && (!D || !L.some((x) => D.get(x.id)?.status === "PAUSED"))) throw new Error(`O Google não aceitou: ${falha}`);
  return itens.map((x) => (!L.includes(x) ? { ...x, ja: true } : D && D.get(x.id)?.status !== "PAUSED" ? { ...x, erro: falha || "continua ativa no Google" } : x));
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
  async scheduled(evento, env, ctxCf) { ctxCf.waitUntil(sitesRodada(env, "google", linksSitesGoogle).catch((e) => console.log("sites:", String(e?.message || e)))); },
  async fetch(request, env, ctxCf) {
    if (request.method === "OPTIONS") return resposta(null, 204);

    const url = new URL(request.url);
    // Visão do gestor: saldo, verba do mês, marcações, índices e o que mais só a equipe usa
    if (url.pathname.startsWith("/gestao/") || url.pathname === "/saldo") return gestao(request, env, url, ctxCf);
    if (url.pathname !== "/api") return resposta({ erro: "Rota não encontrada" }, 404);

    const cliente = await acharCliente(env, url.searchParams.get("cliente"), "google");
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
      if (!PERIODOS[preset]) return resposta({ erro: "Período inválido" }, 400);
      periodo = { preset };
    }
    const campanha = url.searchParams.get("campanha") || "";
    if (campanha && !/^\d{1,20}$/.test(campanha)) return resposta({ erro: "Campanha inválida" }, 400);
    if (campanha) periodo.campanha = campanha;
    const grupo = url.searchParams.get("grupo") || "";
    if (grupo && !/^\d{1,20}$/.test(grupo)) return resposta({ erro: "Grupo de anúncios inválido" }, 400);
    if (grupo) periodo.grupo = grupo;

    // Seções pedidas (padrão: todas)
    const pedidas = (url.searchParams.get("secoes") || Object.keys(SECOES).filter((s) => !SO_SE_PEDIR.includes(s)).join(","))
      .split(",")
      .filter((s) => SECOES[s]);
    if (!pedidas.length) return resposta({ erro: "Nenhuma seção válida" }, 400);

    // Credenciais do robô
    let cred;
    try {
      cred = JSON.parse(env.GOOGLE_ADS_CREDENTIALS || "");
      if (!cred.client_email || !cred.private_key) throw new Error();
    } catch {
      return resposta({ erro: "Secret GOOGLE_ADS_CREDENTIALS não encontrado ou inválido no Cloudflare" }, 500);
    }

    // Cache: período que inclui hoje vale só 5 min (dado mudando); fresco=1 busca agora (botão Atualizar do painel)
    const fresco = url.searchParams.get("fresco") === "1";
    url.searchParams.delete("fresco");
    const chave = url.toString();
    // Visão geral do painel (só o dia a dia, sem o _cache que o dash manda): sai da leitura compartilhada, sem consulta a mais
    const contaG = cliente.google_ads.replace(/\D/g, ""), codigoG = url.searchParams.get("cliente"), naBase = de && ate && !campanha && !grupo && de >= maisMeses(somaDiasSP(0), -1);
    const daBase = async (f) => { const b = await leituraBase(env, { token: await pegarToken(cred), conta: contaG }, codigoG, f); return b.dias ? { linhas: b.dias.filter((x) => x.date >= de && x.date <= ate).map((x) => ({ ...x, campaign: "", ad_group_name: "" })), em: b.emD, velho: !!b.erroD } : null; };
    if (naBase && pedidas.length === 1 && pedidas[0] === "diario" && !url.searchParams.has("_cache")) {
      const b = await daBase(fresco).catch(() => null);
      if (b) return resposta({ cliente: cliente.nome, empresa: cliente.empresa, metas: cliente.metas || null, conversao: cliente.conversao || null, periodo, atualizado_em: new Date(b.em).toISOString(), erros: {}, diario: b.linhas, ...(b.velho ? { guardado: { desde: new Date(b.em).toISOString(), volta: LIMITE?.volta ? new Date(LIMITE.volta).toISOString() : null } } : {}) }, 200, { "Cache-Control": "no-store" });
    }
    const ateQ = url.searchParams.get("ate"), hojeTxt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    const CACHE_MIN = !ateQ || ateQ >= hojeTxt ? 10 : CACHE_MIN_PASSADO;
    const mem = fresco ? null : memoria.get(chave);
    if (mem && mem.expira > Date.now()) return resposta(mem.corpo, 200, { "Cache-Control": `public, max-age=${CACHE_MIN * 60}` });
    const cache = typeof caches !== "undefined" ? caches.default : null;
    const chaveCache = new Request(chave, { method: "GET" });
    const emCache = cache && !fresco && (await cache.match(chaveCache));
    if (emCache) return emCache;
    // Guardado no banco (vale entre reinícios do worker e para qualquer aparelho): até "fresco" devolve na hora; até "velho" devolve na hora e atualiza por trás
    const pol = politicaDash(ateQ, hojeTxt, 3);
    const guardado = fresco ? null : await lerDash(env, "g:" + chave);
    if (guardado && Date.now() - guardado.em < pol.fresco) return resposta(guardado.corpo, 200, { "Cache-Control": `public, max-age=${CACHE_MIN * 60}` });
    const usarVelho = guardado && Date.now() - guardado.em < pol.velho;

    const calcular = async () => {
      const corpo = {
        cliente: cliente.nome,
        empresa: cliente.empresa,
        metas: cliente.metas || null,
        conversao: cliente.conversao || null, // clientes ligados pelo Painel: como chamar as conversões
        periodo,
        atualizado_em: new Date().toISOString(),
        erros: {},
      };

      // Login do robô
      let token;
      try {
        token = await pegarToken(cred);
      } catch (e) {
        return resposta({ ...corpo, erro: String(e.message || e) }, 502);
      }

      const ctx = {
        token,
        conta: cliente.google_ads.replace(/\D/g, ""),
        periodo,
        ga4: cliente.ga4 || null,
        ga4Eventos: cliente.ga4_eventos || [],
        campBase: async () => { const b = await leituraBase(env, { token, conta: contaG }, codigoG, fresco); if (!b.camp) throw b.erroC; return { linhas: b.camp, campoFim: b.campoFim }; },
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

      // O que falhou vem da última leitura boa deste mesmo período; o dia a dia, em último caso, da leitura da Visão geral (28/12)
      const falhas = Object.keys(corpo.erros);
      if (falhas.length) {
        const g = guardado || (await lerDash(env, "g:" + chave)); let desde = Infinity;
        for (const s of falhas) if (g && Array.isArray(g.corpo[s]) && !g.corpo.erros?.[s]) { corpo[s] = g.corpo[s]; delete corpo.erros[s]; desde = Math.min(desde, g.em); }
        if (corpo.erros.diario && naBase) { const b = await daBase(false).catch(() => null); if (b) { corpo.diario = b.linhas; delete corpo.erros.diario; desde = Math.min(desde, b.em); } }
        if (desde < Infinity) { corpo.guardado = { desde: new Date(desde).toISOString(), volta: LIMITE?.volta ? new Date(LIMITE.volta).toISOString() : null }; corpo.atualizado_em = corpo.guardado.desde; }
      }
      const tudoFalhou = Object.keys(corpo.erros).length === pedidas.length;
      if (falhas.length && !tudoFalhou) return resposta(corpo, 200, { "Cache-Control": "no-store" }); // incompleto não apaga a última leitura boa
      const final = resposta(corpo, tudoFalhou ? 502 : 200, tudoFalhou ? {} : {
        "Cache-Control": `public, max-age=${CACHE_MIN * 60}`,
      });
      if (!tudoFalhou) {
        memoria.set(chave, { corpo, expira: Date.now() + CACHE_MIN * 60_000 });
        if (memoria.size > 200) memoria.delete(memoria.keys().next().value);
        if (cache) ctxCf.waitUntil(cache.put(chaveCache, final.clone()));
        ctxCf.waitUntil(guardarDash(env, "g:" + chave, corpo));
      }
      return final;
    };
    if (usarVelho) { ctxCf.waitUntil(calcular().catch(() => {})); return resposta(guardado.corpo, 200, { "Cache-Control": "no-store" }); }
    return calcular();
  },
};

// ---------- Memória no banco (DASH_DB → dash_cache): a resposta guardada por idade do período ----------
// Período com hoje: 10 min. Fechado há poucos dias (as conversões ainda se ajustam): 30 min, e até 6 h mostra o guardado e atualiza por trás.
// Mais antigo: 12 h, e até 7 dias mostra o guardado e atualiza por trás. Sem a ligação DASH_DB, nada disso roda.
function politicaDash(ate, hoje, diasAjuste) {
  if (!ate || ate >= hoje) return { fresco: 10 * 60e3, velho: 0 };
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
  return temChave(m, codigo) ? m[codigo] : null;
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

// Contas de anúncio que o robô enxerga no MCC da Maggi (para escolher no Painel, sem link)
async function contasGoogle(env) {
  const token = await pegarToken(JSON.parse(env.GOOGLE_ADS_CREDENTIALS || "{}"));
  const linhas = await gaql({ token, conta: MCC_ID }, "SELECT customer_client.id, customer_client.descriptive_name, customer_client.status, customer_client.manager, customer_client.level FROM customer_client WHERE customer_client.level <= 3");
  const ligadas = await contasLigadas(env, "google"), vistas = new Set();
  const contas = [];
  for (const r of linhas) {
    const c = r.customerClient; if (!c || c.manager) continue;
    const id = String(c.id); if (vistas.has(id)) continue; vistas.add(id);
    contas.push({ id, formatado: `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}`, nome: c.descriptiveName || "(sem nome)", status: c.status || "", ligado: ligadas[id] || null });
  }
  contas.sort((a, b) => (a.status === "ENABLED" ? 0 : 1) - (b.status === "ENABLED" ? 0 : 1) || a.nome.localeCompare(b.nome, "pt-BR"));
  return { plataforma: "google", contas };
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
// Google (28/12, 17h34): duas consultas por conta (dia a dia da conta desde o mês passado + campanhas ativas) servem a Visão geral, a verba,
// o saldo e as bolinhas. Vale 10 min; Atualizar lê de novo, menos se acabou de ler (45 s). Guardada em dash_cache "base2:g:<codigo>".
async function leituraBase(env, ctx, codigo, fresco = false) {
  const chave = `base2:g:${codigo}`, agora = Date.now(), hoje = somaDiasSP(0), g = (await lerDash(env, chave))?.corpo || {};
  if (g.emD && diaDeSP(g.emD) !== hoje) { delete g.dias; delete g.emD; } // o dia virou: os gastos de ontem ainda mudam
  if (g.emC && agora - g.emC > 24 * 3600e3) { delete g.camp; delete g.emC; }
  if (g.dias && g.camp && agora - Math.min(g.emD, g.emC) < (fresco ? 45e3 : 10 * 60e3)) return g;
  const [d, c] = await Promise.allSettled([gaql(ctx, `SELECT segments.date, ${METRICAS} FROM customer WHERE segments.date BETWEEN '${maisMeses(hoje, -1)}' AND '${hoje}'`), lerCampanhas(ctx)]);
  const novo = { ...g };
  if (d.status === "fulfilled") { novo.dias = d.value.filter((r) => r.segments?.date).map((r) => ({ date: r.segments.date, ...metricas(r), spend: num(r.metrics?.costMicros) / 1e6 })); novo.emD = agora; }
  if (c.status === "fulfilled") { novo.camp = c.value.linhas.map((r) => ({ campaign: r.campaign, campaignBudget: r.campaignBudget })); novo.campoFim = c.value.campoFim; novo.emC = agora; }
  if (d.status === "fulfilled" || c.status === "fulfilled") await guardarDash(env, chave, novo);
  return { ...novo, erroD: d.status === "rejected" ? d.reason : null, erroC: c.status === "rejected" ? c.reason : null };
}
const porDiaDe = (dias) => { const o = {}; for (const x of dias || []) o[x.date] = (o[x.date] || 0) + x.spend; return o; };
// Gasto de hoje para registrar saldo ou crédito: no limite, vale a última leitura do dia
async function gastoHoje(env, ctx, codigo) {
  const b = await leituraBase(env, ctx, codigo, true).catch((e) => ({ erroD: e })), hoje = somaDiasSP(0);
  if (b.dias) return porDiaDe(b.dias)[hoje] || 0;
  const v = (await lerDash(env, `cru:google:${codigo}`))?.corpo; if (v?.porDia && diaDeSP(v.emG) === hoje) return num(v.porDia[hoje]);
  throw b.erroD || new Error("Não consegui ler o gasto de hoje");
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

// ---------- E-mails do Google Ads (28/12, 16h15, pedido do Murilo) ----------
// Um script do Google na conta ADM (só leitura do Gmail) manda para cá: pagamento recebido, saldo baixo e saldo esgotado, com o ID da conta.
// Chave própria (secret EMAIL_CHAVE, cabeçalho x-robo); sem ela a rota não funciona. Do e-mail só ficam ID, data e valor.
// Pagamento: registra o crédito, menos se já houver um igual lançado à mão (7 dias) ou um saldo informado depois. Esgotado: zera o saldo do painel.
// D1: emailads:<codigo> = { pago: { id, em, valor }, baixo: { em }, esgotado: { em } } · emailads_lidos = [ids] · emailads_robo = { em }.
const MIN = 60e3, DIA_MS = 864e5;
const quandoEmail = (iso) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)).replace(", ", " às ").replace(":", "h");
function lerEventosEmail(corpo) {
  const L = Array.isArray(corpo?.eventos) ? corpo.eventos.slice(0, 100) : [];
  return L.map((x) => ({ id: String(x?.id || ""), tipo: String(x?.tipo || ""), conta: String(x?.conta || "").replace(/\D/g, ""), t: Date.parse(x?.em), valor: x?.tipo === "pagamento" ? r2g(x?.valor) : null }))
    .filter((x) => /^[\w-]{6,60}$/.test(x.id) && ["pagamento", "baixo", "esgotado"].includes(x.tipo) && x.conta.length === 10 && x.t > Date.now() - 30 * DIA_MS && x.t < Date.now() + 60 * MIN && (x.tipo !== "pagamento" || (x.valor > 0 && x.valor <= 1e6)))
    .map((x) => ({ ...x, em: new Date(x.t).toISOString() })).sort((p, q) => p.t - q.t);
}
async function pagamentoEmail(env, codigo, e, reg) {
  const t = (r) => Date.parse(r.criado_em || `${r.data}T12:00:00-03:00`), igual = reg.find((r) => r.tipo === "credito" && !r.email && Math.abs(num(r.valor) - e.valor) < 0.01 && Math.abs(t(r) - e.t) <= 7 * DIA_MS);
  let fez = "credito";
  if (igual) { igual.email = e.id; fez = "ja_lancado"; }
  else {
    const aj = [...reg].reverse().find((r) => r.tipo === "ajuste");
    if (!aj) return "sem_saldo_inicial"; // ninguém começou a contar o saldo desta conta
    // saldo informado à mão depois do pagamento (ou logo antes do e-mail chegar, já com ele dentro)
    if (t(aj) > e.t || (e.t - t(aj) < 120 * MIN && num(aj.valor) >= e.valor * 0.95)) fez = "ja_no_saldo";
    else reg.push({ id: Date.now(), tipo: "credito", valor: e.valor, data: somaDiasSP(0), criado_em: e.em, gasto_dia: 0, email: e.id });
  }
  const c = await kvLer(env, `cobranca:google:${codigo}`), texto = `${brlG(e.valor)} · e-mail do Google de ${quandoEmail(e.em)}`;
  if (c?.status === "aguardando" && e.t > Date.parse(c.em) && e.valor >= num(c.valor) * 0.1) await cobCaiu(env, "google", codigo, c, texto);
  else if (fez === "credito") await gravarHistorico(env, `historico:google:${codigo}`, { id: `email-${e.id}`, origem: "email", acao: "cobranca", titulo: "Pagamento caiu", texto });
  return fez;
}
async function receberEmails(env, corpo) {
  await kvGravar(env, "emailads_robo", { em: new Date().toISOString() });
  const lidos = (await kvLer(env, "emailads_lidos")) || [], novos = lerEventosEmail(corpo).filter((x) => !lidos.includes(x.id)), res = [];
  if (!novos.length) return { ok: true, novos: 0, res };
  const donos = new Map((await todosClientes(env, "google")).map((c) => [c.conta, c.codigo])); let token = null;
  for (const e of novos) {
    const codigo = donos.get(e.conta); let fez = "conta_fora_do_painel";
    if (codigo) {
      const chS = `saldo:${codigo}`, chF = `emailads:${codigo}`, reg = (await kvLer(env, chS)) || [], fl = (await kvLer(env, chF)) || {};
      if (e.tipo === "pagamento") {
        fez = await pagamentoEmail(env, codigo, e, reg);
        if (fez === "credito" || fez === "ja_lancado") await kvGravar(env, chS, reg.slice(-200));
        if (fez === "credito" || fez === "sem_saldo_inicial") fl.pago = { id: e.id, em: e.em, valor: e.valor };
        for (const k of ["baixo", "esgotado"]) if (fl[k] && Date.parse(fl[k].em) < e.t) delete fl[k];
      } else {
        fl[e.tipo] = { em: e.em }; fez = "aviso"; if (e.tipo === "esgotado") delete fl.baixo;
        // o Google diz que zerou: vale mais que a conta do painel, se ninguém mexeu no saldo depois
        if (e.tipo === "esgotado" && reg.length && !reg.some((r) => Date.parse(r.criado_em || 0) > e.t)) {
          token = token || (await pegarToken(JSON.parse(env.GOOGLE_ADS_CREDENTIALS || "{}")));
          reg.push({ id: Date.now(), tipo: "ajuste", valor: 0, data: somaDiasSP(0), criado_em: e.em, gasto_dia: r2g(await gastoHoje(env, { token, conta: e.conta }, codigo)), email: e.id });
          await kvGravar(env, chS, reg.slice(-200)); fez = "zerou";
        }
      }
      await kvGravar(env, chF, fl); await apagarDash(env, `res3:g:${codigo}`);
    }
    lidos.push(e.id); await kvGravar(env, "emailads_lidos", lidos.slice(-600)); // um por um: se cair no meio, não repete
    res.push({ id: e.id, tipo: e.tipo, conta: e.conta, fez });
  }
  return { ok: true, novos: novos.length, res };
}
// O que os e-mails ainda dizem agora: some quando entra crédito (ou alguém informa um saldo) depois do e-mail
async function avisosEmail(env, codigo) {
  const fl = await kvLer(env, `emailads:${codigo}`).catch(() => null); if (!fl) return null;
  const reg = (await kvLer(env, `saldo:${codigo}`)) || [], ult = Math.max(0, ...reg.filter((r) => r.tipo === "credito" || num(r.valor) > RECARGA_MIN).map((r) => Date.parse(r.criado_em || 0)));
  const vale = (f, dias) => (f && Date.parse(f.em) > ult && Date.now() - Date.parse(f.em) < dias * DIA_MS ? f : null);
  return { esgotado: vale(fl.esgotado, 30), baixo: vale(fl.baixo, 3), pago: fl.pago && Date.now() - Date.parse(fl.pago.em) < 3 * DIA_MS ? fl.pago : null };
}
function somarEmail(A, em, saldo) {
  if (!em) return A;
  const i = A.findIndex((x) => x.id === "saldo_baixo" || x.id === "saldo_acabou");
  if (em.esgotado) { const n = { id: "saldo_acabou", nivel: "er", texto: `O saldo esgotou no Google (e-mail de ${quandoEmail(em.esgotado.em)}): os anúncios pararam até um novo pagamento` }; if (i >= 0) A[i] = n; else A.push(n); }
  else if (em.baixo && i >= 0) A[i] = { ...A[i], texto: `${A[i].texto} · o Google também avisou em ${quandoEmail(em.baixo.em)}` };
  else if (em.baixo) A.push({ id: "saldo_baixo", nivel: "at", texto: `O Google avisou em ${quandoEmail(em.baixo.em)} que o saldo está baixo${saldo?.dias != null ? ` (no painel dá para ~${Math.floor(saldo.dias)} dia${Math.floor(saldo.dias) === 1 ? "" : "s"})` : ""}` });
  return A;
}
const avisoPago = (em) => (em?.pago ? [{ id: "pagamento_caiu", nivel: "ok", pago: em.pago.id, texto: `Pagamento caiu: ${brlG(em.pago.valor)}, pelo e-mail do Google de ${quandoEmail(em.pago.em)}` }] : []);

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
async function depoisClique(env, cred, g, de, ate) {
  const chave = `dc:${g.propriedade}:${g.fonteRegex || "google"}:${de}:${ate}${g.campanhaNome ? `:${g.campanhaNome}` : ""}${g.grupoNome ? `:g:${g.grupoNome}` : ""}`;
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
  if (g.grupoNome) origem.push({ filter: { fieldName: "sessionGoogleAdsAdGroupName", stringFilter: { matchType: "EXACT", value: g.grupoNome } } });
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
//  GESTÃO · Google: saldo pré-pago, verba do mês, marcações,
//  índices (qualidade, parcela, recursos) e GA4 "depois do clique".
//  Guarda tudo no banco D1 ligado como DASH_DB (obrigatório para estas rotas).
//  Edição (POST) pede o cabeçalho x-gestao = secret GESTAO_CHAVE, se ele existir.
// ============================================================
const pegarTokenGA4 = pegarToken; // o mesmo robô lê o Google Ads e o GA4
async function gestao(request, env, url, ctxCf) {
  const codigo = url.searchParams.get("cliente") || url.searchParams.get("codigo");
  // Ligar contas pelo Painel: listar as contas que dá para ligar e criar o cliente (pede a senha da equipe)
  if (url.pathname === "/gestao/contas" || url.pathname === "/gestao/clientes") {
    if (!autorizadoGestao(request, env)) return resposta({ erro: "Senha da equipe incorreta" }, 401);
    try { return resposta(url.pathname === "/gestao/contas" ? await contasGoogle(env) : await clientesGestao(request, env, "google"), 200, { "Cache-Control": "no-store" }); }
    catch (e) { return resposta({ erro: String(e.message || e) }, 500); }
  }
  // E-mails do Google Ads (28/12): só o robô da conta ADM, com a chave dele
  if (url.pathname === "/gestao/email") {
    if (request.method !== "POST") return resposta({ erro: "Use POST" }, 405);
    if (!env.EMAIL_CHAVE || request.headers.get("x-robo") !== env.EMAIL_CHAVE) return resposta({ erro: "Chave do robô incorreta" }, 401);
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    try { return resposta(await receberEmails(env, await request.json()), 200, { "Cache-Control": "no-store" }); }
    catch (e) { return resposta({ erro: String(e.message || e) }, 500); }
  }
  // Depois do clique do Meta: o worker do Meta não tem a chave do GA4 e pede aqui, pela ligação DASH_GOOGLE.
  // Só com a senha da equipe (o worker do Meta manda a dele) e só para visitas vindas do Facebook/Instagram.
  if (url.pathname === "/gestao/dc") {
    if (!env.GESTAO_CHAVE || !autorizadoGestao(request, env)) return resposta({ erro: "Senha da equipe incorreta" }, 401);
    const prop = url.searchParams.get("propriedade") || "", de = url.searchParams.get("de") || "", ate = url.searchParams.get("ate") || "";
    if (!/^\d{4,15}$/.test(prop) || !DATA_REGEX.test(de) || !DATA_REGEX.test(ate) || de > ate || url.searchParams.get("fonte") !== "meta") return resposta({ erro: "Pedido inválido" }, 400);
    let cred = null;
    try { const c = JSON.parse(env.GOOGLE_ADS_CREDENTIALS || ""); cred = c.client_email && c.private_key ? c : null; } catch {}
    if (!cred) return resposta({ erro: "Secret GOOGLE_ADS_CREDENTIALS não encontrado ou inválido no Cloudflare" }, 500);
    const contato = (url.searchParams.get("contato") || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 10);
    const g = { propriedade: prop, contato, fonteRegex: "facebook|instagram|^fb$|^ig$|^meta", campanhaNome: (url.searchParams.get("campanha_nome") || "").slice(0, 250) || null };
    try { return resposta(await depoisClique(env, cred, g, de, ate), 200, { "Cache-Control": "no-store" }); }
    catch (e) { return resposta({ erro: String(e.message || e) }, 500); }
  }
  const cliente = await acharCliente(env, codigo, "google");
  if (!cliente) return resposta({ erro: "Cliente não encontrado" }, 404);
  const rota = url.pathname;
  const post = request.method === "POST";
  if (rota === "/gestao/ok") return resposta({ ok: true, protegido: !!env.GESTAO_CHAVE, autorizado: autorizadoGestao(request, env), banco: !!env.DASH_DB });
  // Sites dos anúncios (aberto, igual ao dash): resultado da última verificação
  if (rota === "/gestao/sites" && !post) return resposta((env.DASH_DB && (await kvLer(env, `sites:google:${codigo}`).catch(() => null))) || { vazio: true }, 200, { "Cache-Control": "no-store" });
  if (post && !autorizadoGestao(request, env)) return resposta({ erro: "Senha da equipe incorreta" }, 401);
  let corpo = {};
  if (post) { try { corpo = await request.json(); } catch { return resposta({ erro: "Envie JSON" }, 400); } }
  const precisaBanco = () => { if (!env.DASH_DB) throw new Error("Ligue o banco D1 como DASH_DB neste worker (Settings → Bindings)"); };
  // Editou verba ou saldo: o resumo do painel (guardado 10 min) é refeito na próxima leitura
  if (post && (rota === "/gestao/verba" || rota === "/gestao/saldo" || rota === "/gestao/diretoria")) await apagarDash(env, `res3:g:${codigo}`);
  // Aplicar orçamento (28/12): GET diz se dá para alterar; POST { itens, confirmado } altera na plataforma e registra no histórico
  if (rota === "/gestao/aplicar") {
    if (!post) return resposta({ pode: !!env.GESTAO_CHAVE }, 200, { "Cache-Control": "no-store" });
    if (!env.GESTAO_CHAVE) return resposta({ erro: "Crie a senha da equipe (GESTAO_CHAVE) neste worker" }, 403);
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    try {
      const itens = conferirAplicar(corpo);
      const cred = JSON.parse(env.GOOGLE_ADS_CREDENTIALS || "{}"), ctx = { token: await pegarToken(cred), conta: cliente.google_ads.replace(/\D/g, "") };
      return resposta(await responderAplicar(env, "google", codigo, itens, (l) => aplicarNoGoogle(ctx, l)));
    } catch (e) { return resposta({ erro: String(e.message || e) }, 400); }
  }
  // Pausar campanhas (31/12): POST { itens: [{ id, nome }] } (já passou pela senha da equipe)
  if (rota === "/gestao/pausar") {
    if (!post) return resposta({ erro: "Use POST" }, 405);
    if (!env.GESTAO_CHAVE) return resposta({ erro: "Crie a senha da equipe (GESTAO_CHAVE) neste worker" }, 403);
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    try {
      const itens = conferirPausar(corpo);
      const cred = JSON.parse(env.GOOGLE_ADS_CREDENTIALS || "{}"), ctx = { token: await pegarToken(cred), conta: cliente.google_ads.replace(/\D/g, "") };
      return resposta(await responderPausar(env, "google", codigo, itens, (l) => pausarNoGoogle(ctx, l)));
    } catch (e) { return resposta({ erro: String(e.message || e) }, 400); }
  }
  if (rota === "/gestao/historico") return resposta({ itens: ((env.DASH_DB && (await kvLer(env, `historico:google:${codigo}`).catch(() => null))) || []).filter((x, i, L) => L.findIndex((y) => y.id === x.id) === i).reverse() }, 200, { "Cache-Control": "no-store" });
  // Finalizar notificação (28/12): POST { id, chave, texto, acao: finalizar | desfazer } (já passou pela senha da equipe)
  if (rota === "/gestao/finalizar") {
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    if (!post) return resposta({ erro: "Use POST" }, 405);
    try { return resposta(await finalizarGestao(env, `finalizados:google:${codigo}`, corpo)); }
    catch (e) { return resposta({ erro: String(e.message || e) }, 400); }
  }
  // E-mail de cobrança enviado (28/12): POST { acao: enviado | desfazer | ainda_nao | caiu, valor, mes } (já passou pela senha da equipe)
  if (rota === "/gestao/cobranca") {
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    if (!post) return resposta({ erro: "Use POST" }, 405);
    try { return resposta(await cobrancaGestao(env, "google", codigo, corpo)); }
    catch (e) { return resposta({ erro: String(e.message || e) }, 400); }
  }
  // Campanhas contínuas (24/12): GET mostra o registro; POST (já passou pela senha da equipe) marca ok / ignorar / desfazer
  if (rota === "/gestao/continuas") {
    if (!env.DASH_DB) return resposta({ erro: "Ligue o banco D1 como DASH_DB neste worker" }, 500);
    if (!post) return resposta((await kvLer(env, `continuas:google:${codigo}`).catch(() => null)) || {}, 200, { "Cache-Control": "no-store" });
    try { const r = await continuasGestao(env, `continuas:google:${codigo}`, corpo); await apagarDash(env, `res3:g:${codigo}`); return resposta(r); }
    catch (e) { return resposta({ erro: String(e.message || e) }, 400); }
  }
  try {
    if (rota === "/gestao/verba") return resposta(await verbaGestao(env, `verba:google:${codigo}`, post, corpo, url.searchParams.get("mes")));
    if (rota === "/gestao/diretoria") return resposta(await diretoriaGestao(env, "google", codigo, post, corpo, url.searchParams.get("mes")));
    if (rota === "/gestao/resumo") {
      precisaBanco();
      const chaveR = `res3:g:${codigo}`;
      // fresco=1 (Atualizar): lê de novo, menos se acabou de ser lido (o painel e o dash pedem quase juntos). Leitura limitada vale só 3 min.
      const guardado = await lerDash(env, chaveR), vale = url.searchParams.get("fresco") === "1" ? 15e3 : guardado?.corpo?.limitado ? 3 * 60e3 : 10 * 60e3;
      if (guardado && Date.now() - guardado.em < vale) return resposta(await comFinalizados(env, `finalizados:google:${codigo}`, guardado.corpo), 200, { "Cache-Control": "no-store" });
      const token = await pegarToken(JSON.parse(env.GOOGLE_ADS_CREDENTIALS || "{}"));
      const ctx = { token, conta: cliente.google_ads.replace(/\D/g, "") };
      const lb = await leituraBase(env, ctx, codigo, url.searchParams.get("fresco") === "1");
      const [verba, lt] = await Promise.all([
        verbaGestao(env, `verba:google:${codigo}`, false, {}),
        leituraConta(env, "google", codigo, async () => { if (lb.erroD || !lb.dias) throw lb.erroD; return porDiaDe(lb.dias); }, async () => { if (lb.erroC || !lb.camp) throw lb.erroC; return montarPrevisao({ linhas: lb.camp, campoFim: lb.campoFim }); }),
      ]);
      if (lt.limitado && LIMITE?.volta) lt.limitado.volta = new Date(LIMITE.volta).toISOString();
      const sd = await saldoGoogle(env, ctx, codigo, cliente, { porDia: lt.porDia, camp: lb.camp, itens: lt.plano?.itens }).catch((e) => ({ erro: String(e.message || e), cobranca: linkCobranca(cliente) }));
      const porDia = lt.porDia, pv = lt.plano;
      const vb = calcVerbaW(verba.valor, porDia, { fim: verba.fim, plano: pv?.itens || null });
      const saldo = sd.erro ? sd : { manual: true, configurado: !!sd.configurado, saldo: sd.saldo ?? null, dias: sd.dias ?? null, por_dia: sd.por_dia ?? null, orcamento_dia: sd.orcamento_dia ?? null, desde: sd.desde || null, registros: sd.registros || [], cobranca: sd.cobranca };
      const dir = await kvLer(env, `verbadir:google:${codigo}:${verba.mes}`).catch(() => null);
      const st = await kvLer(env, `sites:google:${codigo}`).catch(() => null);
      const ct = continuasInfo(pv ? pv.continuas : null, await kvLer(env, `continuas:google:${codigo}`).catch(() => null));
      const emailG = await avisosEmail(env, codigo).catch(() => null), roboE = await kvLer(env, "emailads_robo").catch(() => null);
      const corpo = await comResolvidos(env, `avisos:google:${codigo}`, { plataforma: "google", mes: verba.mes, verba: { ...verba, ...vb }, saldo, diretoria: dir?.valor ? { valor: dir.valor, em: dir.em } : null, sites: resumoSites(st), continuas: ct, alertas: [...somarEmail(alertasGestao(verba, vb, saldo, dir), emailG, saldo), ...alertasSites(st), ...alertaContinuas(ct)], porDia, plano: lt.lido, limitado: lt.limitado, em: new Date().toISOString() });
      corpo.alertas = [...corpo.alertas, ...avisoPago(emailG)]; corpo.robo_email = roboE?.em || null;
      await guardarDash(env, chaveR, corpo); // antes de responder: quem pedir em seguida lê o mesmo
      return resposta(await comFinalizados(env, `finalizados:google:${codigo}`, corpo), 200, { "Cache-Control": "no-store" });
    }
    if (rota === "/gestao/marcas" || rota === "/gestao/marcas/apagar") return resposta(await marcasGestao(env, `marcas:google:${codigo}`, rota, post, corpo));
    // Saldo: leitura aberta (o card aparece no dash); registro de crédito/ajuste é edição
    if (rota === "/saldo" || rota === "/gestao/saldo") {
      precisaBanco();
      const token = await pegarToken(JSON.parse(env.GOOGLE_ADS_CREDENTIALS || "{}"));
      const ctx = { token, conta: cliente.google_ads.replace(/\D/g, "") };
      if (rota === "/gestao/saldo" && post) return resposta(await registrarSaldo(env, ctx, codigo, cliente, corpo));
      return resposta(await saldoGoogle(env, ctx, codigo, cliente));
    }
    if (rota === "/gestao/indices") {
      const de = url.searchParams.get("de"), ate = url.searchParams.get("ate");
      if (!DATA_REGEX.test(de || "") || !DATA_REGEX.test(ate || "")) return resposta({ erro: "Período inválido" }, 400);
      const cred = JSON.parse(env.GOOGLE_ADS_CREDENTIALS || "{}");
      const camp = url.searchParams.get("campanha") || "";
      if (camp && !/^\d{1,20}$/.test(camp)) return resposta({ erro: "Campanha inválida" }, 400);
      const grp = url.searchParams.get("grupo") || "";
      if (grp && !/^\d{1,20}$/.test(grp)) return resposta({ erro: "Grupo de anúncios inválido" }, 400);
      const chave = `ind:g:${codigo}:${de}:${ate}${camp ? `:${camp}` : ""}${grp ? `:g${grp}` : ""}`;
      let ind = url.searchParams.get("fresco") === "1" ? null : await lerDash(env, chave);
      if (ind && Date.now() - ind.em < 15 * 60e3) ind = ind.corpo; else {
        const token = await pegarToken(cred);
        ind = await indicesGoogle({ token, conta: cliente.google_ads.replace(/\D/g, ""), campanha: camp, grupo: grp }, de, ate);
        if (!ind.recursos?.avisos?.length) ctxCf.waitUntil(guardarDash(env, chave, ind));
      }
      const g = cliente.ga4 ? { propriedade: String(cliente.ga4), contato: cliente.ga4_contato || cliente.ga4_eventos || [], fontes: ["google"], meios: ["cpc"] } : null;
      // Com campanha escolhida, o GA4 separa pelo nome da campanha (sessionCampaignName). Se ele não separar, mostra a conta toda e avisa.
      if (g && camp && ind.campanha_nome) g.campanhaNome = ind.campanha_nome;
      let dc = g ? await depoisClique(env, cred, g, somaDiasSP(-30), somaDiasSP(-1)).catch((e) => ({ erro: e.message })) : null;
      // Grupo escolhido: o GA4 separa pelo nome do grupo (sessionGoogleAdsAdGroupName, precisa do Google Ads ligado ao GA4).
      // Se não separar (ou der erro), mostra a campanha e avisa.
      if (g?.campanhaNome && grp && ind.grupo_nome) {
        const doGrupo = await depoisClique(env, cred, { ...g, grupoNome: ind.grupo_nome }, somaDiasSP(-30), somaDiasSP(-1)).catch((e) => ({ erro: e.message }));
        if (!doGrupo.erro && doGrupo.total?.sessoes) dc = doGrupo;
        else if (dc && !dc.erro && dc.total?.sessoes) dc = { ...dc, aviso: "O GA4 não separou as visitas deste grupo; os números são da campanha" };
      }
      if (g?.campanhaNome && dc && !dc.erro && !dc.total?.sessoes) {
        const conta = await depoisClique(env, cred, { ...g, campanhaNome: null }, somaDiasSP(-30), somaDiasSP(-1)).catch((e) => ({ erro: e.message }));
        dc = conta.erro ? conta : { ...conta, aviso: "O GA4 não separou as visitas desta campanha; os números são da conta toda" };
      }
      return resposta({ ...ind, depois_clique: dc }, 200, { "Cache-Control": "no-store" });
    }
    return resposta({ erro: "Rota não encontrada" }, 404);
  } catch (e) {
    return resposta({ erro: String(e.message || e) }, 500);
  }
}


// ---------- Link "Gerar pagamento no Google": Resumo do faturamento da conta (botão "Adicionar fundos") ----------
// Com o ocid (número interno que o Google Ads põe na URL quando a conta é aberta: ...?ocid=133553236) abre direto na conta.
// Sem ele, o Google pede para escolher a conta (com o login de quem clicou) e depois abre o faturamento dela.
// "cobranca" no cliente, se existir, vence os dois.
function linkCobranca(cliente) {
  if (cliente.cobranca) return cliente.cobranca;
  if (cliente.ocid) return `https://ads.google.com/aw/billing/summary?ocid=${String(cliente.ocid).replace(/\D/g, "")}`;
  return `https://ads.google.com/aw/billing/summary?__e=${String(cliente.google_ads || "").replace(/\D/g, "")}`;
}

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

// ---------- Saldo estimado (Google pré-pago no Pix: a API não informa o saldo) ----------
// Registros: "ajuste" = o saldo atual informado (ponto de partida); "credito" = pagamento feito depois.
// Saldo = último ajuste + créditos depois dele − gasto desde o dia do ajuste (o gasto já feito naquele dia fica de fora).
async function saldoGoogle(env, ctx, codigo, cliente, L = null) {
  const reg = (await kvLer(env, `saldo:${codigo}`)) || [];
  const cobranca = linkCobranca(cliente);
  if (!reg.length) return { configurado: false, cobranca };
  let b = 0;
  reg.forEach((r, i) => { if (r.tipo === "ajuste") b = i; });
  const base = reg[b], hoje = somaDiasSP(0);
  // 28/12: usa a leitura compartilhada (antes eram 3 consultas só para o saldo). Saldo informado antes do mês passado: busca só o que falta.
  if (!L) { const b = await leituraBase(env, ctx, codigo); if (!b.dias) throw b.erroD; L = { porDia: porDiaDe(b.dias), camp: b.camp }; }
  const ini = maisMeses(hoje, -1), entre = (a, z) => Object.entries(L.porDia).reduce((t, [d, x]) => (d >= a && d <= z ? t + x : t), 0);
  let antes = 0;
  if (base.data < ini) antes = (await gaql(ctx, `SELECT segments.date, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${base.data}' AND '${hoje}'`)).reduce((t, r) => (r.segments?.date < ini ? t + num(r.metrics?.costMicros) / 1e6 : t), 0);
  const gastoDesde = Math.max(0, antes + entre(base.data, hoje) - num(base.gasto_dia));
  const creditos = reg.slice(b + 1).reduce((t, r) => t + num(r.valor), 0);
  let saldo = r2g(num(base.valor) + creditos - gastoDesde);
  if (saldo < 0 && base.email && !(num(base.valor) > 0) && !creditos) saldo = 0; // esgotado pelo e-mail do Google: centavos que o Google contou depois não viram negativo
  const media7 = entre(somaDiasSP(-7), somaDiasSP(-1)) / 7;
  const itens = L.itens || (L.camp ? montarPrevisao({ linhas: L.camp, campoFim: "" }).itens : []), dS = diasDeSaldo(saldo, itens, num(L.porDia[hoje]), media7);
  return {
    configurado: true, saldo, desde: base.data, gasto_desde: r2g(gastoDesde),
    gasto_hoje: num(L.porDia[hoje]),
    media_7d: media7, orcamento_dia: dS.orcamento, por_dia: dS.porDia, dias: dS.dias,
    registros: reg.slice(-8).reverse(), cobranca,
  };
}
async function registrarSaldo(env, ctx, codigo, cliente, corpo) {
  const chave = `saldo:${codigo}`;
  const reg = (await kvLer(env, chave)) || [];
  if (corpo.tipo === "desfazer") {
    if (!reg.length) throw new Error("Nada para desfazer");
    reg.pop();
  } else {
    const tipo = corpo.tipo === "ajuste" || !reg.length ? "ajuste" : "credito";
    const valor = r2g(corpo.valor);
    if (!(valor >= 0) || valor > 1000000 || (tipo === "credito" && valor <= 0)) throw new Error("Valor inválido");
    const gastoDia = await gastoHoje(env, ctx, codigo);
    reg.push({ id: Date.now(), tipo, valor, data: somaDiasSP(0), criado_em: new Date().toISOString(), gasto_dia: r2g(gastoDia) });
  }
  await kvGravar(env, chave, reg.slice(-200));
  return saldoGoogle(env, ctx, codigo, cliente);
}

// ---------- Índices: qualidade por palavra, parcela de impressões e recursos ----------
const NIVEL_QS = { ABOVE_AVERAGE: "acima", AVERAGE: "media", BELOW_AVERAGE: "abaixo" };
const CAMPOS_IS = { is: "searchImpressionShare", is_sup: "searchTopImpressionShare", is_1a: "searchAbsoluteTopImpressionShare", perd_class: "searchRankLostImpressionShare", perd_class_sup: "searchRankLostTopImpressionShare", perd_class_1a: "searchRankLostAbsoluteTopImpressionShare", perd_orc: "searchBudgetLostImpressionShare", perd_orc_sup: "searchBudgetLostTopImpressionShare", perd_orc_1a: "searchBudgetLostAbsoluteTopImpressionShare" };
const NOME_RECURSO = { SITELINK: "Sitelinks", CALLOUT: "Frases de destaque", STRUCTURED_SNIPPET: "Snippets estruturados", CALL: "Ligação", LOCATION: "Local (Perfil da Empresa)", IMAGE: "Imagens", BUSINESS_NAME: "Nome da empresa", BUSINESS_LOGO: "Logo", PRICE: "Preços", PROMOTION: "Promoção", LEAD_FORM: "Formulário", MOBILE_APP: "App", AD_IMAGE: "Imagens" };
const RECURSO_MINIMO = { SITELINK: 4, CALLOUT: 4, STRUCTURED_SNIPPET: 1, CALL: 1, LOCATION: 1, IMAGE: 1, BUSINESS_NAME: 1, BUSINESS_LOGO: 1 };

async function indicesGoogle(ctx, de, ate) {
  const IS = "metrics.impressions, metrics.search_impression_share, metrics.search_top_impression_share, metrics.search_absolute_top_impression_share, metrics.search_rank_lost_impression_share, metrics.search_rank_lost_top_impression_share, metrics.search_rank_lost_absolute_top_impression_share, metrics.search_budget_lost_impression_share, metrics.search_budget_lost_top_impression_share, metrics.search_budget_lost_absolute_top_impression_share";
  const per = `segments.date BETWEEN '${de}' AND '${ate}'`;
  const fc = ctx.campanha ? ` AND campaign.id = ${ctx.campanha}` : "";
  const fg = ctx.grupo ? ` AND ad_group.id = ${ctx.grupo}` : "";
  const [pal, camps, tot, nomeCamp, nomeGrupo] = await Promise.all([
    gaql(ctx, "SELECT ad_group.status, campaign.status, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status, ad_group_criterion.quality_info.quality_score, ad_group_criterion.quality_info.search_predicted_ctr, ad_group_criterion.quality_info.creative_quality_score, ad_group_criterion.quality_info.post_click_quality_score, ad_group.name, campaign.name FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status != 'REMOVED' AND ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'" + fc + fg),
    gaql(ctx, `SELECT campaign.id, campaign.name, campaign.status, ${IS} FROM campaign WHERE campaign.advertising_channel_type = 'SEARCH' AND ${per}${fc}`),
    ctx.campanha ? Promise.resolve([]) : gaql(ctx, `SELECT ${IS} FROM customer WHERE ${per}`).catch(() => []),
    ctx.campanha ? gaql(ctx, `SELECT campaign.name FROM campaign WHERE campaign.id = ${ctx.campanha}`).catch(() => []) : Promise.resolve([]),
    ctx.grupo ? gaql(ctx, `SELECT ad_group.name FROM ad_group WHERE ad_group.id = ${ctx.grupo}`).catch(() => []) : Promise.resolve([]),
  ]);
  // Com campanha escolhida, a "conta" do bloco de parcela de impressões é a própria campanha
  const base = ctx.campanha ? camps.find((r) => num(r.metrics?.impressions) > 0) : tot[0];
  const is = (m) => { const o = {}; for (const [k, f] of Object.entries(CAMPOS_IS)) o[k] = m?.[f] == null ? null : +m[f]; return o; };
  return {
    palavras: pal.map((r) => { const c = r.adGroupCriterion, q = c.qualityInfo || {}; return { texto: c.keyword?.text || "", tipo: c.keyword?.matchType || "", status: c.status, grupo: r.adGroup?.name || "", campanha: r.campaign?.name || "", qs: q.qualityScore ?? null, ctr: NIVEL_QS[q.searchPredictedCtr] || null, anuncio: NIVEL_QS[q.creativeQualityScore] || null, pagina: NIVEL_QS[q.postClickQualityScore] || null }; }),
    campanhas: camps.filter((r) => num(r.metrics?.impressions) > 0).map((r) => ({ nome: r.campaign.name, status: r.campaign.status, impressoes: num(r.metrics.impressions), ...is(r.metrics) })),
    conta: base?.metrics && num(base.metrics.impressions) > 0 ? { impressoes: num(base.metrics.impressions), ...is(base.metrics) } : null,
    campanha_nome: nomeCamp[0]?.campaign?.name || null,
    grupo_nome: nomeGrupo[0]?.adGroup?.name || null,
    recursos: await recursosGoogle(ctx, de, ate).catch((e) => ({ erro: e.message })),
  };
}

async function recursosGoogle(ctx, de, ate) {
  const campos = "asset.id, asset.type, asset.name, asset.sitelink_asset.link_text, asset.sitelink_asset.description1, asset.sitelink_asset.description2, asset.callout_asset.callout_text, asset.structured_snippet_asset.header, asset.structured_snippet_asset.values, asset.call_asset.phone_number, asset.text_asset.text, asset.image_asset.full_size.url";
  const per = `segments.date BETWEEN '${de}' AND '${ate}'`;
  const fc = ctx.campanha ? ` AND campaign.id = ${ctx.campanha}` : ""; // campanha escolhida: só os recursos dela e dos grupos dela
  const fg = ctx.grupo ? ` AND ad_group.id = ${ctx.grupo}` : ""; // grupo escolhido: só os recursos e anúncios dele
  // Se uma leitura falhar, tenta de novo 1 vez; se falhar de novo, AVISA (não finge que a conta não tem o recurso)
  const avisos = [];
  const umaVez = async (a, b) => { try { return await gaql(ctx, a); } catch (e) { if (!b) throw e; return gaql(ctx, b); } };
  const tenta = async (a, b, nome = "métricas dos recursos") => { try { return await umaVez(a, b); } catch { await new Promise((ok) => setTimeout(ok, 1000)); try { return await umaVez(a, b); } catch (e) { avisos.push(`${nome}: ${String(e.message).slice(0, 220)}`); return []; } } };
  const [cInv, cMet, kInv, kMet, locSet, forca, gInv, gMet] = await Promise.all([
    tenta(`SELECT campaign.status, campaign.id, campaign.name, campaign_asset.resource_name, campaign_asset.field_type, campaign_asset.primary_status, ${campos} FROM campaign_asset WHERE campaign.status = 'ENABLED' AND campaign_asset.status = 'ENABLED'${fc}`, `SELECT campaign.status, campaign.id, campaign.name, campaign_asset.resource_name, campaign_asset.field_type, ${campos} FROM campaign_asset WHERE campaign.status = 'ENABLED' AND campaign_asset.status = 'ENABLED'${fc}`, "recursos das campanhas"),
    tenta(`SELECT campaign.status, campaign.id, campaign_asset.resource_name, metrics.impressions, metrics.clicks, metrics.conversions FROM campaign_asset WHERE campaign.status = 'ENABLED' AND campaign_asset.status = 'ENABLED' AND ${per}${fc}`),
    tenta(`SELECT customer_asset.resource_name, customer_asset.field_type, customer_asset.primary_status, ${campos} FROM customer_asset WHERE customer_asset.status = 'ENABLED'`, `SELECT customer_asset.resource_name, customer_asset.field_type, ${campos} FROM customer_asset WHERE customer_asset.status = 'ENABLED'`, "recursos da conta"),
    tenta(`SELECT customer_asset.resource_name, metrics.impressions, metrics.clicks, metrics.conversions FROM customer_asset WHERE customer_asset.status = 'ENABLED' AND ${per}`),
    tenta("SELECT asset_set.id FROM asset_set WHERE asset_set.type = 'LOCATION_SYNC' AND asset_set.status = 'ENABLED'"),
    tenta("SELECT ad_group.status, ad_group.id, campaign.status, ad_group.name, campaign.name, ad_group_ad.ad.id, ad_group_ad.ad_strength FROM ad_group_ad WHERE ad_group_ad.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED' AND ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD'" + fc + fg),
    tenta(`SELECT campaign.status, campaign.id, ad_group.status, ad_group.id, ad_group.name, campaign.name, ad_group_asset.resource_name, ad_group_asset.field_type, ad_group_asset.primary_status, ${campos} FROM ad_group_asset WHERE campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND ad_group_asset.status = 'ENABLED'${fc}${fg}`, `SELECT campaign.status, campaign.id, ad_group.status, ad_group.id, ad_group.name, campaign.name, ad_group_asset.resource_name, ad_group_asset.field_type, ${campos} FROM ad_group_asset WHERE campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND ad_group_asset.status = 'ENABLED'${fc}${fg}`, "recursos dos grupos"),
    tenta(`SELECT campaign.status, campaign.id, ad_group.status, ad_group.id, ad_group_asset.resource_name, metrics.impressions, metrics.clicks, metrics.conversions FROM ad_group_asset WHERE campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND ad_group_asset.status = 'ENABLED' AND ${per}${fc}${fg}`),
  ]);
  const met = new Map([...cMet.map((r) => [r.campaignAsset.resourceName, r.metrics]), ...kMet.map((r) => [r.customerAsset.resourceName, r.metrics]), ...gMet.map((r) => [r.adGroupAsset.resourceName, r.metrics])]);
  const txt = (a) => a.sitelinkAsset ? [a.sitelinkAsset.linkText, a.sitelinkAsset.description1, a.sitelinkAsset.description2].filter(Boolean).join(" · ") : a.calloutAsset ? a.calloutAsset.calloutText : a.structuredSnippetAsset ? `${a.structuredSnippetAsset.header}: ${(a.structuredSnippetAsset.values || []).join(", ")}` : a.callAsset ? a.callAsset.phoneNumber : a.textAsset ? a.textAsset.text : a.name || a.type || "";
  const item = (nivel, campanha, rn, tipo, st, a) => { const m = met.get(rn) || {}; const imp = num(m.impressions), cl = num(m.clicks); return { nivel, campanha, rn, tipo, status: st || "", texto: txt(a || {}), img: a?.imageAsset?.fullSize?.url || null, imp, cliques: cl, conv: num(m.conversions), ctr: imp ? cl / imp : null }; };
  const itens = [
    ...cInv.map((r) => item("campanha", r.campaign.name, r.campaignAsset.resourceName, r.campaignAsset.fieldType, r.campaignAsset.primaryStatus, r.asset)),
    ...kInv.map((r) => item("conta", "toda a conta", r.customerAsset.resourceName, r.customerAsset.fieldType, r.customerAsset.primaryStatus, r.asset)),
    ...gInv.map((r) => item("grupo", `grupo ${r.adGroup?.name} (${r.campaign?.name})`, r.adGroupAsset.resourceName, r.adGroupAsset.fieldType, r.adGroupAsset.primaryStatus, r.asset)),
  ];
  const cont = {}; for (const i of itens) { const t = i.tipo === "AD_IMAGE" ? "IMAGE" : i.tipo; cont[t] = (cont[t] || 0) + 1; }
  if (locSet.length) cont.LOCATION = (cont.LOCATION || 0) + 1;
  const faltando = Object.entries(RECURSO_MINIMO).filter(([t, n]) => (cont[t] || 0) < n).map(([t, n]) => ({ tipo: t, nome: NOME_RECURSO[t], tem: cont[t] || 0, minimo: n }));
  return { itens, contagem: cont, faltando, avisos, local_perfil: locSet.length > 0, forca: forca.map((r) => ({ grupo: r.adGroup?.name, campanha: r.campaign?.name, anuncio: String(r.adGroupAd?.ad?.id || ""), forca: r.adGroupAd?.adStrength || "" })) };
}
