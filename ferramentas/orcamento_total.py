# Projeção, Calcular, Aplicar e saldo com QUALQUER tipo de orçamento, no Google e no Meta (30/12/2026, pedido do Murilo)
# Antes: campanha do Google com orçamento total sumia da conta sem aviso; dia diário + total juntos perdiam o gasto de hoje das de total;
# campanha marcada para começar depois era ignorada (Google) ou contada desde já (Meta).
# uso: python3 orcamento_total.py workers <google.js> <meta.js> | telas <dash.html ...> | painel <index.html>
import sys

def troca(s, a, b, n=1, onde=""):
    assert s.count(a) == n, f"{onde}: achei {s.count(a)} (esperado {n}): {a[:110]}"
    return s.replace(a, b)

# ---------------------------------------------------------------- a conta (igual no worker e no dash)
def conta(s, num, dias, onde):
    n = (lambda x: f"num({x})") if num else (lambda x: f"(+{x} || 0)")
    a = s.index("let hojeDia = 0, depois = 0, total = 0;"); b = s.index("proj = ateOntem + Math.max(deHoje, hojeDia) + depois + total;", a)
    fim = b + len("proj = ateOntem + Math.max(deHoje, hojeDia) + depois + total;")
    novo = f"""let hojeDia = 0, depois = 0, total = 0, hojeTot = 0;
    // 30/12: hoje = o que cada orçamento total já gastou hoje (não se mistura com o dia das diárias); de = campanha que ainda vai começar
    for (const it of op.plano) {{
      if (it.tipo === "total") hojeTot += {n('it.hoje')};
      const ate = it.ate && it.ate < fimISO ? it.ate : fimISO, ini = it.de && it.de > hoje ? it.de : hoje;
      if (ate < ini) continue;
      const n = diasEntre(ini, ate) + 1, ja = ini === hoje;
      if (it.tipo === "total") {{
        const tot = Math.max(1, it.ate ? diasEntre(ini, it.ate) + 1 : n);
        total += {n('it.resta')} * Math.min(1, n / tot); if (ja) orcDia += ({n('it.resta')} + {n('it.hoje')}) / tot;
      }} else {{ if (ja) {{ hojeDia += {n('it.valor')}; orcDia += {n('it.valor')}; }} depois += {n('it.valor')} * (n - (ja ? 1 : 0)); }}
    }}
    proj = ateOntem + hojeTot + Math.max(deHoje - hojeTot, hojeDia) + depois + total;"""
    return s[:a] + novo + s[fim:]

SALDO_FN = r"""// Quantos dias o saldo dura (30/12): gasta dia a dia o que cada campanha tem de orçamento, diário ou total, até o término dela.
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
"""

def comum_worker(s, onde):
    s = conta(s, True, None, onde)
    s = troca(s, "  if (!(delta > 0) || !(resta > 0)) return itens;\n", "  if (!(delta > 0) || !(resta > 0)) return itens;\n  const mesmoDia = !diaPlano || diaPlano === hoje;\n", onde=onde)
    s = troca(s, "function descontarGasto(itens, delta) {", "function descontarGasto(itens, delta, diaPlano = \"\", deHoje = 0) {", onde=onde)
    s = troca(s, "return itens.map((x) => (T.includes(x) ? { ...x, resta: r2g(num(x.resta) * fator) } : x));",
        "// o que saiu do que falta entra no gasto de hoje dela (só do dia de hoje, se a leitura guardada é de ontem)\n"
        "  return itens.map((x) => { if (x.tipo !== \"total\") return x; const saiu = T.includes(x) ? num(x.resta) * (1 - fator) : 0, y = { ...x, resta: r2g(num(x.resta) - saiu) }; if (x.hoje != null) y.hoje = r2g(mesmoDia ? num(x.hoje) + saiu : saiu * Math.min(1, num(deHoje) / delta)); return y; });", onde=onde)
    s = troca(s, "somaDesde(novo.porDia, g.marco.ini) - g.marco.soma) }; emPlano", "somaDesde(novo.porDia, g.marco.ini) - g.marco.soma, diaDeSP(g.emP), num(novo.porDia[somaDiasSP(0)])) }; emPlano", onde=onde)
    s = troca(s, "const lido = { itens: plano?.itens || null, fora: plano?.fora || [],", "const lido = { itens: plano?.itens || null, fora: plano?.fora || [], sem_orcamento: plano?.sem_orcamento || [],", onde=onde)
    s = s.replace("res2:", "res3:")  # resumo guardado no formato antigo não serve mais
    return s

def google(s):
    o = "google"; s = comum_worker(s, o)
    a = s.index("async function lerCampanhas(ctx) {"); b = s.index("function montarCampanhas(linhas) {")
    s = s[:a] + r"""// 30/12: orçamento diário (amount_micros) ou total da campanha (total_amount_micros). Nas de total, lê também o que cada uma já gastou.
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
""" + s[b:]
    s = s.replace("base:g:", "base2:g:")
    # saldo
    s = troca(s, "// ---------- Saldo estimado (Google pré-pago no Pix", SALDO_FN + "\n// ---------- Saldo estimado (Google pré-pago no Pix", onde=o)
    a = s.index('  const FORA = ["PAUSED", "REMOVED", "ENDED", "PENDING"];\n  const orcamento = !L.camp'); b = s.index("  return {\n    configurado: true, saldo,", a)
    s = s[:a] + "  const itens = L.itens || (L.camp ? montarPrevisao({ linhas: L.camp, campoFim: \"\" }).itens : []), dS = diasDeSaldo(saldo, itens, num(L.porDia[hoje]), media7);\n" + s[b:]
    s = troca(s, "media_7d: media7, orcamento_dia: orcamento, por_dia: porDia, dias: porDia > 0 ? Math.max(0, saldo) / porDia : null,", "media_7d: media7, orcamento_dia: dS.orcamento, por_dia: dS.porDia, dias: dS.dias,", onde=o)
    # aplicar
    s = troca(s, "SELECT campaign.name, campaign_budget.id, campaign_budget.resource_name, campaign_budget.amount_micros FROM campaign", "SELECT campaign.name, campaign_budget.id, campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.total_amount_micros, campaign_budget.period FROM campaign", onde=o)
    s = troca(s, "{ recurso: r.campaignBudget?.resourceName, valor: r2g(num(r.campaignBudget?.amountMicros) / 1e6) }", "{ recurso: r.campaignBudget?.resourceName, tipo: orcTotal(r) ? \"total\" : \"diaria\", valor: r2g(num(orcTotal(r) ? r.campaignBudget?.totalAmountMicros : r.campaignBudget?.amountMicros) / 1e6) }", onde=o)
    s = troca(s, "    if (Math.abs(o.valor - x.de) >= 0.005) throw new Error(mudouDesde(x, o.valor));\n  }\n  // Tudo", "    if (o.tipo !== x.tipo) throw new Error(`${x.nome}: o tipo de orçamento mudou no Google (agora é ${o.tipo === \"total\" ? \"total\" : \"diário\"}). Feche e abra o Calcular de novo.`);\n    if (Math.abs(o.valor - x.de) >= 0.005) throw new Error(mudouDesde(x, o.valor));\n  }\n  const campo = (x) => (x.tipo === \"total\" ? \"totalAmountMicros\" : \"amountMicros\"); // 30/12: orçamento total também\n  // Tudo", onde=o)
    s = troca(s, "({ updateMask: \"amountMicros\", update: { resourceName: M.get(x.id).recurso, amountMicros: String(Math.round(x.para * 100) * 10000) } })", "({ updateMask: campo(x), update: { resourceName: M.get(x.id).recurso, [campo(x)]: String(Math.round(x.para * 100) * 10000) } })", onde=o)
    return s

def meta(s):
    o = "meta"; s = comum_worker(s, o)
    a = s.index("  async previsao(ctx) {\n"); b = s.index("  // Gasto por dia da conta, numa leitura só", a)
    s = s[:a] + r"""  async previsao(ctx) {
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

""" + s[b:]
    # saldo: a mesma leitura dos orçamentos (antes eram outras duas, e só somavam os diários)
    s = troca(s, "const [c, g7, camps0, sets0] = await Promise.all([", "const [c, g7, pv] = await Promise.all([", onde=o)
    a = s.index('      graph(ctx, `act_${ctx.conta}/campaigns`, { fields: "id,daily_budget,stop_time"'); b = s.index("    ]);\n", a)
    s = s[:a] + "      lerPrevisao(ctx).catch(() => null),\n" + s[b:]
    a = s.index("    // Orçamento diário do que está no ar (CBO na campanha ou orçamento no conjunto)"); b = s.index('    const texto = c.funding_source_details', a)
    s = s[:a] + s[b:]
    s = troca(s, "    return [{ prepago: !!c.is_prepay_account,", "    const media = num((g7[0] || {}).spend) / 7, dS = diasDeSaldo(disponivel ?? limite, pv?.[0]?.itens, 0, media); // orçamento diário e total do que está no ar\n    return [{ prepago: !!c.is_prepay_account,", onde=o)
    s = troca(s, "media_7d: num((g7[0] || {}).spend) / 7, orcamento_dia: orcamentoDia,", "media_7d: media, orcamento_dia: dS.orcamento, por_dia: dS.porDia, dias: dS.dias,", onde=o)
    s = troca(s, "const SO_SE_PEDIR = [", SALDO_FN + "// Uma leitura só dos orçamentos por pedido: serve a projeção e o saldo\nconst lerPrevisao = (ctx) => (ctx._previsao ||= SECOES.previsao(ctx));\n\nconst SO_SE_PEDIR = [", onde=o)
    s = troca(s, "async () => (await SECOES.previsao(ctx))[0], async () => (await SECOES.saldo(ctx))[0] || {})", "async () => (await lerPrevisao(ctx))[0], async () => (await SECOES.saldo(ctx))[0] || {})", onde=o)
    s = troca(s, "      const porDiaS = num(sd.orcamento_dia) > 0 ? num(sd.orcamento_dia) : num(sd.media_7d);\n", "", onde=o)
    s = troca(s, "dias: sd.disponivel != null && porDiaS > 0 ? Math.max(0, sd.disponivel) / porDiaS : null, por_dia: porDiaS || null,", "dias: sd.disponivel != null ? sd.dias ?? null : null, por_dia: sd.por_dia || null,", onde=o)
    return s

# ---------------------------------------------------------------- dashes
def tela(s, o):
    s = conta(s, False, None, o)
    # Calcular
    s = troca(s, "  let H = 0, D = 0, T = 0, Hf = 0, Df = 0, Tf = 0; // f = já aplicadas hoje, não mudam mais\n",
        "  let H = 0, D = 0, T = 0, Hf = 0, Df = 0, Tf = 0; // f = já aplicadas hoje, não mudam mais\n"
        "  // 30/12: o que os orçamentos totais já gastaram hoje sai da conta do dia; de = ainda vai começar\n"
        "  const hojeT = itens.reduce((t, it) => t + (it.tipo === \"total\" ? +it.hoje || 0 : 0), 0); ateOntem += hojeT; deHoje = Math.max(0, deHoje - hojeT);\n", onde=o)
    s = troca(s, "const ate = it.ate && it.ate < fimISO ? it.ate : fimISO, n = Math.max(0, dias(hoje, ate) + 1);", "const ate = it.ate && it.ate < fimISO ? it.ate : fimISO, ini = it.de && it.de > hoje ? it.de : hoje, n = Math.max(0, dias(ini, ate) + 1), d0 = ini === hoje ? 1 : 0;", onde=o)
    s = troca(s, "const tot = Math.max(1, it.ate ? dias(hoje, it.ate) + 1 : n), vai = n", "const tot = Math.max(1, it.ate ? dias(ini, it.ate) + 1 : n), vai = n", onde=o)
    s = troca(s, "if (n && it.fixo) { Hf += it.valor; Df += it.valor * (n - 1); } else if (n) { H += it.valor; D += it.valor * (n - 1); }\n    return { n, vai: it.valor * n };", "if (n && it.fixo) { Hf += it.valor * d0; Df += it.valor * (n - d0); } else if (n) { H += it.valor * d0; D += it.valor * (n - d0); }\n    return { n, d0, vai: it.valor * n };", onde=o)
    s = troca(s, "if (soltas > 0 && T + Tf > 0 && k * H + Hf < deHoje)", "if (soltas > 0 && T + Tf > 0 && D + T > 0 && k * H + Hf < deHoje)", onde=o)
    s = troca(s, "if (!T && !Tf && soltas > 0 && L.every((x) => x.n === L[0].n))", "const soDiaria = itens.every((x) => x.tipo !== \"total\");\n  if (soDiaria && soltas > 0 && L.every((x) => x.n === L[0].n && x.d0))", onde=o)
    s = troca(s, "hojeDia: H + Hf, soTotal: !H && !D && !Hf && !Df, soDiaria: !T && !Tf };", "hojeDia: H + Hf, deHojeD: deHoje, soTotal: !H && !D && !Hf && !Df, soDiaria };", onde=o)
    s = troca(s, "r.vaiGastar - Math.min(b.deHoje, r.hojeDia)", "r.vaiGastar - Math.min(r.deHojeD, r.hojeDia)", onde=o)
    s = troca(s, "x.ate && x.ate < AJ.fimISO ? `termina em ${curta(x.ate)}` : \"\"]", "x.de ? `começa em ${curta(x.de)}` : \"\", x.ate && x.ate < AJ.fimISO ? `termina em ${curta(x.ate)}` : \"\"]", onde=o)
    s = troca(s, "nesta conta agora.\"}</p>`; return; }", "nesta conta agora.\"}</p>${avisoSemOrc()}`; return; }", onde=o)
    s = troca(s, ".join(\", \")}.</p>` : \"\"}\n    <p class=\"g-dica\">${so === \"total\"", ".join(\", \")}.</p>` : \"\"}${avisoSemOrc()}\n    <p class=\"g-dica\">${so === \"total\"", onde=o)
    s = troca(s, ": \"Conta o dia de hoje inteiro.\"} Todas mudam", ": so === \"misto\" ? \"Nas de orçamento total, o valor novo é o total da campanha, já com o que ela gastou. Nas diárias, conta o dia de hoje inteiro.\" : \"Conta o dia de hoje inteiro.\"} Todas mudam", onde=o)
    # avisos: o que ficou fora da projeção
    s = troca(s, "fora: r.plano?.fora || [], limitado:", "fora: r.plano?.fora || [], semOrc: r.plano?.sem_orcamento || [], limitado:", onde=o)
    s = troca(s, "const notaLeitura = (vb) =>", "// Nenhuma campanha ativa some da conta sem aviso (30/12)\nconst avisoSemOrc = () => (VERBA.semOrc?.length ? `<p class=\"vb-txt\">⚠️ <b>Não consegui ler o orçamento de:</b> ${VERBA.semOrc.map(esc).join(\", \")}. A projeção não conta com ela${VERBA.semOrc.length > 1 ? \"s\" : \"\"}.</p>` : \"\");\nconst avisoFora = () => (VERBA.fora?.length ? `<p class=\"vb-txt\">Ativa${VERBA.fora.length > 1 ? \"s\" : \"\"}, mas sem veicular, por isso fora da projeção: ${VERBA.fora.map((n) => `<b>${esc(n)}</b>`).join(\", \")}.</p>` : \"\");\nconst notaLeitura = (vb) =>", onde=o)
    s = troca(s, "    ${notaLeitura(vb)}\n", "    ${notaLeitura(vb)}${vb.restantes > 0 ? avisoSemOrc() + avisoFora() : \"\"}\n", onde=o)
    # dias de saldo: a conta vem do worker
    if "const resta = porDia > 0 ? valorSaldo / porDia : null;" in s:
        s = troca(s, "const resta = porDia > 0 ? valorSaldo / porDia : null;", "const resta = sd.dias ?? (porDia > 0 ? valorSaldo / porDia : null);", onde=o)
    else: s = troca(s, "const resta = porDia > 0 ? Math.max(0, v) / porDia : null;", "const resta = sd.dias ?? (porDia > 0 ? Math.max(0, v) / porDia : null);", onde=o)
    return s

def painel(s, o):
    s = troca(s, "</div>${notaLeitura(d, vb, p)}\n", "</div>${notaLeitura(d, vb, p)}${vb.restantes > 0 && d.plano?.sem_orcamento?.length ? `<small>⚠️ Fora da projeção, não li o orçamento: ${d.plano.sem_orcamento.map(esc).join(\", \")}</small>` : \"\"}\n", onde=o)
    return s

modo, arqs = sys.argv[1], sys.argv[2:]
for i, f in enumerate(arqs):
    s = open(f, encoding="utf-8").read(); assert "30/12: hoje = o que cada" not in s and "Fora da projeção, não li" not in s, f"{f}: já aplicado"
    s = (google if i == 0 else meta)(s) if modo == "workers" else tela(s, f) if modo == "telas" else painel(s, f)
    open(f, "w", encoding="utf-8").write(s); print("ok", f)
