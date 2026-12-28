# 28/12, 17h34 (ok do Murilo): menos consultas à API do Google Ads e, no limite, os últimos números com a hora (nunca R$ 0,00).
# uso: consumo_google.py worker <arq> | painel <arq> | dash <arq>...
import sys
modo, arqs = sys.argv[1], sys.argv[2:]
def trocar(a, marca, T):
    s = open(a, encoding="utf-8").read()
    if marca in s: sys.exit(a + ": já tem")
    for x, y in T:
        if s.count(x) != 1: sys.exit(f"{a}: {s.count(x)}x: {x[:110]!r}")
        s = s.replace(x, y)
    open(a, "w", encoding="utf-8").write(s); print(a, "ok")

W = [
# --- limite diário: guarda até quando e não insiste
("async function gaql(ctx, consulta) {\n", '''// Limite diário da API (28/12): depois de um "Too many requests" não insiste por até 10 min (cada tentativa conta) e diz quando volta
let LIMITE = null; // { ate, volta }
const horaSP = (ms) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(new Date(ms)).replace(":", "h");
const erroLimite = () => new Error(`O Google limitou as leituras de hoje${LIMITE.volta ? ` (volta por volta das ${horaSP(LIMITE.volta)})` : ""}`);
function marcarLimite(msg) {
  const s = +(/retry in (\\d+) seconds/i.exec(msg) || [])[1] || 0;
  LIMITE = { ate: Date.now() + Math.min(s || 60, 600) * 1e3, volta: s > 600 ? Date.now() + s * 1e3 : null };
}
async function gaql(ctx, consulta) {
  if (LIMITE && Date.now() < LIMITE.ate) throw erroLimite();
'''),
('''      const det = j.error?.details?.[0]?.errors?.[0]?.message;
''', '''      const det = j.error?.details?.[0]?.errors?.[0]?.message, txt = `${det || ""} ${j.error?.message || ""} ${j.error?.status || ""}`;
      if (r.status === 429 || /too many requests|RESOURCE_EXHAUSTED/i.test(txt)) { marcarLimite(txt); throw erroLimite(); }
'''),
# --- campanhas ativas: uma consulta serve a previsão, o saldo e as bolinhas
('''  async previsao(ctx) {
    // 24/12: traz também nome, início e veiculação, para o aviso das campanhas contínuas (sem data final)
    const consulta = (campoFim) => gaql(ctx, `SELECT campaign.id, campaign.name, campaign.serving_status, campaign.primary_status, ${campoFim ?''', '''  async previsao(ctx) { return [montarPrevisao(await lerCampanhas(ctx))]; },

  async campanhas(ctx) { return montarCampanhas((ctx.campBase ? await ctx.campBase() : await lerCampanhas(ctx)).linhas); },
@@A@@
    const consulta = (campoFim) => gaql(ctx, `SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.serving_status, campaign.primary_status, ${campoFim ?'''),
('''campoFim = ""; linhas = await consulta(""); }
    const FORA =''', '''campoFim = ""; linhas = await consulta(""); }
@@B@@
    const FORA ='''),
('''    return [{ itens, campanhas: [...porOrc.values()].reduce((t, x) => t + x.campanhas, 0), campo_fim: campoFim || null, continuas, fora }];
  },

  async campanhas(ctx) {
    const linhas = await gaql(ctx, `
      SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.serving_status
      FROM campaign
      WHERE campaign.status = 'ENABLED'`);
    return linhas
''', '''@@C@@
    return linhas
'''),
('''      .map((r) => ({ id: String(r.campaign.id), nome: r.campaign.name || "", tipo: r.campaign.advertisingChannelType || "" }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  },
''', '''      .map((r) => ({ id: String(r.campaign.id), nome: r.campaign.name || "", tipo: r.campaign.advertisingChannelType || "" }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
@@D@@
'''),
# --- /api
('''const CACHE_MIN_PASSADO = 30; // período fechado; período que inclui hoje usa 5 min
''', '''const CACHE_MIN_PASSADO = 30; // período fechado; período que inclui hoje usa 10 min (28/12; antes 5)
'''),
("ateQ >= hojeTxt ? 5 : CACHE_MIN_PASSADO;", "ateQ >= hojeTxt ? 10 : CACHE_MIN_PASSADO;"),
("  if (!ate || ate >= hoje) return { fresco: 5 * 60e3, velho: 0 };\n", "  if (!ate || ate >= hoje) return { fresco: 10 * 60e3, velho: 0 };\n"),
("// Período com hoje: 5 min.", "// Período com hoje: 10 min."),
('''    const chave = url.toString();
    const ateQ = url.searchParams.get("ate"), hojeTxt =''', '''    const chave = url.toString();
    // Visão geral do painel (só o dia a dia, sem o _cache que o dash manda): sai da leitura compartilhada, sem consulta a mais
    const contaG = cliente.google_ads.replace(/\\D/g, ""), codigoG = url.searchParams.get("cliente"), naBase = de && ate && !campanha && !grupo && de >= maisMeses(somaDiasSP(0), -1);
    const daBase = async (f) => { const b = await leituraBase(env, { token: await pegarToken(cred), conta: contaG }, codigoG, f); return b.dias ? { linhas: b.dias.filter((x) => x.date >= de && x.date <= ate).map((x) => ({ ...x, campaign: "", ad_group_name: "" })), em: b.emD, velho: !!b.erroD } : null; };
    if (naBase && pedidas.length === 1 && pedidas[0] === "diario" && !url.searchParams.has("_cache")) {
      const b = await daBase(fresco).catch(() => null);
      if (b) return resposta({ cliente: cliente.nome, empresa: cliente.empresa, metas: cliente.metas || null, conversao: cliente.conversao || null, periodo, atualizado_em: new Date(b.em).toISOString(), erros: {}, diario: b.linhas, ...(b.velho ? { guardado: { desde: new Date(b.em).toISOString(), volta: LIMITE?.volta ? new Date(LIMITE.volta).toISOString() : null } } : {}) }, 200, { "Cache-Control": "no-store" });
    }
    const ateQ = url.searchParams.get("ate"), hojeTxt ='''),
('''        ga4Eventos: cliente.ga4_eventos || [],
      };

      // Busca todas as seções em paralelo.''', '''        ga4Eventos: cliente.ga4_eventos || [],
        campBase: async () => { const b = await leituraBase(env, { token, conta: contaG }, codigoG, fresco); if (!b.camp) throw b.erroC; return { linhas: b.camp, campoFim: b.campoFim }; },
      };

      // Busca todas as seções em paralelo.'''),
('''      const tudoFalhou = Object.keys(corpo.erros).length === pedidas.length;
''', '''      // O que falhou vem da última leitura boa deste mesmo período; o dia a dia, em último caso, da leitura da Visão geral (28/12)
      const falhas = Object.keys(corpo.erros);
      if (falhas.length) {
        const g = guardado || (await lerDash(env, "g:" + chave)); let desde = Infinity;
        for (const s of falhas) if (g && Array.isArray(g.corpo[s]) && !g.corpo.erros?.[s]) { corpo[s] = g.corpo[s]; delete corpo.erros[s]; desde = Math.min(desde, g.em); }
        if (corpo.erros.diario && naBase) { const b = await daBase(false).catch(() => null); if (b) { corpo.diario = b.linhas; delete corpo.erros.diario; desde = Math.min(desde, b.em); } }
        if (desde < Infinity) { corpo.guardado = { desde: new Date(desde).toISOString(), volta: LIMITE?.volta ? new Date(LIMITE.volta).toISOString() : null }; corpo.atualizado_em = corpo.guardado.desde; }
      }
      const tudoFalhou = Object.keys(corpo.erros).length === pedidas.length;
      if (falhas.length && !tudoFalhou) return resposta(corpo, 200, { "Cache-Control": "no-store" }); // incompleto não apaga a última leitura boa
'''),
# --- leitura compartilhada
('''async function leituraConta(env, plat, codigo, lerGasto, lerPlano, lerSaldo) {
''', '''// Google (28/12, 17h34): duas consultas por conta (dia a dia da conta desde o mês passado + campanhas ativas) servem a Visão geral, a verba,
// o saldo e as bolinhas. Vale 10 min; Atualizar lê de novo, menos se acabou de ler (45 s). Guardada em dash_cache "base:g:<codigo>".
async function leituraBase(env, ctx, codigo, fresco = false) {
  const chave = `base:g:${codigo}`, agora = Date.now(), hoje = somaDiasSP(0), g = (await lerDash(env, chave))?.corpo || {};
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
'''),
# --- resumo
('''      const hoje = somaDiasSP(0), ini = maisMeses(hoje, -1); // desde o mês passado (o dash mostra o gasto dele)
      const [verba, sd, lt] = await Promise.all([
        verbaGestao(env, `verba:google:${codigo}`, false, {}),
        saldoGoogle(env, ctx, codigo, cliente).catch((e) => ({ erro: String(e.message || e), cobranca: linkCobranca(cliente) })),
        leituraConta(env, "google", codigo, async () => {
          const porDia = {};
          for (const r of await gaql(ctx, `SELECT segments.date, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${ini}' AND '${hoje}'`)) { const d = r.segments?.date; if (d) porDia[d] = (porDia[d] || 0) + num(r.metrics?.costMicros) / 1e6; }
          return porDia;
        }, async () => (await SECOES.previsao(ctx))[0]),
      ]);
''', '''      const lb = await leituraBase(env, ctx, codigo, url.searchParams.get("fresco") === "1");
      const [verba, lt] = await Promise.all([
        verbaGestao(env, `verba:google:${codigo}`, false, {}),
        leituraConta(env, "google", codigo, async () => { if (lb.erroD || !lb.dias) throw lb.erroD; return porDiaDe(lb.dias); }, async () => { if (lb.erroC || !lb.camp) throw lb.erroC; return montarPrevisao({ linhas: lb.camp, campoFim: lb.campoFim }); }),
      ]);
      if (lt.limitado && LIMITE?.volta) lt.limitado.volta = new Date(LIMITE.volta).toISOString();
      const sd = await saldoGoogle(env, ctx, codigo, cliente, { porDia: lt.porDia, camp: lb.camp, itens: lt.plano?.itens }).catch((e) => ({ erro: String(e.message || e), cobranca: linkCobranca(cliente) }));
'''),
# --- saldo
('''async function saldoGoogle(env, ctx, codigo, cliente) {
''', '''async function saldoGoogle(env, ctx, codigo, cliente, L = null) {
'''),
('''  const [dias, semana, camp] = await Promise.all([
    gaql(ctx, `SELECT segments.date, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${base.data}' AND '${hoje}'`),
    gaql(ctx, "SELECT metrics.cost_micros FROM customer WHERE segments.date DURING LAST_7_DAYS"),
    gaql(ctx, "SELECT campaign.primary_status, campaign_budget.amount_micros FROM campaign WHERE campaign.status = 'ENABLED'"),
  ]);
  const custo = (r) => num(r.metrics?.costMicros) / 1e6;
  const gastoDesde = Math.max(0, dias.reduce((t, r) => t + custo(r), 0) - num(base.gasto_dia));
''', '''  // 28/12: usa a leitura compartilhada (antes eram 3 consultas só para o saldo). Saldo informado antes do mês passado: busca só o que falta.
  if (!L) { const b = await leituraBase(env, ctx, codigo); if (!b.dias) throw b.erroD; L = { porDia: porDiaDe(b.dias), camp: b.camp }; }
  const ini = maisMeses(hoje, -1), entre = (a, z) => Object.entries(L.porDia).reduce((t, [d, x]) => (d >= a && d <= z ? t + x : t), 0);
  let antes = 0;
  if (base.data < ini) antes = (await gaql(ctx, `SELECT segments.date, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${base.data}' AND '${hoje}'`)).reduce((t, r) => (r.segments?.date < ini ? t + num(r.metrics?.costMicros) / 1e6 : t), 0);
  const gastoDesde = Math.max(0, antes + entre(base.data, hoje) - num(base.gasto_dia));
'''),
('''  const media7 = semana.reduce((t, r) => t + custo(r), 0) / 7;
  const FORA = ["PAUSED", "REMOVED", "ENDED", "PENDING"];
  const orcamento = camp.filter(''', '''  const media7 = entre(somaDiasSP(-7), somaDiasSP(-1)) / 7;
  const FORA = ["PAUSED", "REMOVED", "ENDED", "PENDING"];
  const orcamento = !L.camp ? (L.itens || []).reduce((t, x) => t + num(x.valor), 0) : L.camp.filter('''),
('''    gasto_hoje: dias.filter((r) => r.segments?.date === hoje).reduce((t, r) => t + custo(r), 0),
''', '''    gasto_hoje: num(L.porDia[hoje]),
'''),
('''    const hoje = await gaql(ctx, "SELECT metrics.cost_micros FROM customer WHERE segments.date DURING TODAY");
    const gastoDia = hoje.reduce((t, r) => t + num(r.metrics?.costMicros) / 1e6, 0);
''', '''    const gastoDia = await gastoHoje(env, ctx, codigo);
'''),
('''          const g = await gaql({ token, conta: e.conta }, "SELECT metrics.cost_micros FROM customer WHERE segments.date DURING TODAY");
          reg.push({ id: Date.now(), tipo: "ajuste", valor: 0, data: somaDiasSP(0), criado_em: e.em, gasto_dia: r2g(g.reduce((t, r) => t + num(r.metrics?.costMicros) / 1e6, 0)), email: e.id });
''', '''          reg.push({ id: Date.now(), tipo: "ajuste", valor: 0, data: somaDiasSP(0), criado_em: e.em, gasto_dia: r2g(await gastoHoje(env, { token, conta: e.conta }, codigo)), email: e.id });
'''),
# --- orçamento aplicado: a leitura compartilhada tem o valor antigo
('''    await apagarDash(env, `res2:${plat === "google" ? "g" : "m"}:${codigo}`);
  }
  return { ok: certos.length''', '''    await apagarDash(env, `res2:${plat === "google" ? "g" : "m"}:${codigo}`); if (plat === "google") await apagarDash(env, `base:g:${codigo}`);
  }
  return { ok: certos.length'''),
]
FORA = '''
// Campanhas ativas com orçamento e datas (28/12: uma consulta só para a previsão, o saldo, as contínuas e as bolinhas)
async function lerCampanhas(ctx) {
'''
P = [
('''async function buscarGestao(m, p, fresco = false) {
  const k =''', '''// 28/12: no Google, verba, bolinhas e números do mês saem da mesma leitura do worker. Lê a verba primeiro e os outros esperam: não gasta consulta à toa.
const LENDO = {};
async function esperarGestao(m, p) { if (p !== "google") return; await null; await LENDO[`${m.id}:${p}`]; }
async function buscarGestao(m, p, fresco = false) {
  const k = `${m.id}:${p}`, pr = (LENDO[k] = lerGestao(m, p, fresco));
  try { return await pr; } finally { if (LENDO[k] === pr) delete LENDO[k]; }
}
async function lerGestao(m, p, fresco) {
  const k ='''),
('''  if (fresco) q.set("fresco", "1");
  try {
    const r = await fetch(`${base}/api?${q}`, { signal: AbortSignal.timeout(30000) });''', '''  if (fresco) q.set("fresco", "1");
  await esperarGestao(m, p);
  try {
    const r = await fetch(`${base}/api?${q}`, { signal: AbortSignal.timeout(30000) });'''),
('''  if (fresco) q.set("fresco", "1"); // ↻ Atualizar: direto da plataforma (sem ele, o dash usa o que leu há poucos minutos)
  try {
''', '''  if (fresco) q.set("fresco", "1"); // ↻ Atualizar: direto da plataforma (sem ele, o dash usa o que leu há poucos minutos)
  await esperarGestao(m, p);
  try {
'''),
('''    const linhas = j.diario || [];
    const entre =''', '''    if (j.erros?.diario) throw new Error(j.erros.diario); // sem leitura não é R$ 0,00
    const linhas = j.diario || [];
    const entre ='''),
("// Visão geral aberta: relê sozinha a cada 5 min, sem piscar os cards", "// Visão geral aberta: relê sozinha a cada 15 min, sem piscar os cards (28/12, 17h34; a cada 5 min estourava o limite diário do Google)"),
("Date.now() - ultimaBusca < 5 * 60e3) return;", "Date.now() - ultimaBusca < 15 * 60e3) return;"),
]
D = [
('''  if (!r.ok) throw new Error(j.erro || Object.values(j.erros || {})[0] || `Erro ${r.status}`);
''', '''  if (!r.ok) throw new Error(j.erro || Object.values(j.erros || {})[0] || `Erro ${r.status}`);
  if (j.erros?.diario && (!secoes || String(secoes).includes("diario"))) throw new Error(j.erros.diario); // sem leitura não é R$ 0,00
'''),
('''  if (dados.erros && Object.keys(dados.erros).length) avisos.push("Parte das informações não carregou agora. Os números principais estão corretos; tente atualizar em alguns minutos.");
''', '''  const horaG = (iso) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: CONFIG.fuso }).replace(":", "h");
  if (dados.guardado) avisos.push(`O Google limitou as leituras de hoje: estes são os números das ${horaG(dados.guardado.desde)}.${dados.guardado.volta ? ` Voltam a atualizar por volta das ${horaG(dados.guardado.volta)}.` : ""} Os anúncios não são afetados.`);
  if (dados.erros && Object.keys(dados.erros).length) avisos.push("Alguns blocos não carregaram agora; tente atualizar em alguns minutos.");
'''),
('''    $("erroTexto").textContent = "Verifique sua conexão e tente de novo em alguns minutos. Se continuar, fale com seu gestor de tráfego.";
''', '''    const lim = /limitou/.test(e.message);
    $("erroTexto").textContent = lim ? `${e.message}. Os anúncios não são afetados: é só a leitura dos números aqui.` : "Verifique sua conexão e tente de novo em alguns minutos. Se continuar, fale com seu gestor de tráfego.";
'''),
('''    $("atualizado").innerHTML = "Sem conexão com os dados";
''', '''    $("atualizado").innerHTML = lim ? "Leitura limitada pelo Google" : "Sem conexão com os dados";
'''),
("Volta ao normal sozinho em alguns minutos.</p>`", "Volta ao normal sozinho ${VERBA.limitado.volta ? `por volta das ${new Date(VERBA.limitado.volta).toLocaleTimeString(\"pt-BR\", { hour: \"2-digit\", minute: \"2-digit\", timeZone: \"America/Sao_Paulo\" })}` : \"em alguns minutos\"}.</p>`"),
]
if modo == "worker":
    trocar(arqs[0], "leituraBase", W)
    s = open(arqs[0], encoding="utf-8").read(); q = lambda a, b: s[s.index(a) + len(a):s.index(b)]
    ler, prev, camp = q("@@A@@", "@@B@@"), q("@@B@@", "@@C@@"), q("@@C@@", "@@D@@")
    s = s[:s.index("@@A@@")].rstrip("\n") + "\n" + s[s.index("@@D@@") + 5:].lstrip("\n").join(["\n", ""])
    d2 = lambda t: "\n".join(l[2:] if l.startswith("    ") else l for l in t.strip("\n").split("\n"))
    f = FORA + d2(ler) + '''
  return { linhas, campoFim };
}
function montarPrevisao({ linhas, campoFim }) {
''' + d2(prev) + '''
  return { itens, campanhas: [...porOrc.values()].reduce((t, x) => t + x.campanhas, 0), campo_fim: campoFim || null, continuas, fora };
}
function montarCampanhas(linhas) {
''' + d2(camp) + "\n}\n"
    alvo = "// ------------------------------------------------------------\n//  Seções do painel\n"
    assert s.count(alvo) == 1; s = s.replace(alvo, f.lstrip("\n") + "\n" + alvo); open(arqs[0], "w", encoding="utf-8").write(s)
elif modo == "painel": trocar(arqs[0], "esperarGestao", P)
else:
    for a in arqs: trocar(a, "dados.guardado", D)
