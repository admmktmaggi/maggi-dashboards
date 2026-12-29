#!/usr/bin/env python3
"""29/12 (aprovado pelo Murilo): página "Comparativo", todas as marcas lado a lado.
Uso: python3 comparativo.py <painel/index.html>"""
import sys
arq = sys.argv[1]; s = open(arq, encoding="utf-8").read()
if "function irComparativo(" in s: print("já tem"); sys.exit()
def t(a, b, n=1):
    global s
    assert s.count(a) == n, (s.count(a), a[:90]); s = s.replace(a, b)

CSS = r"""
  /* ===== Comparativo de marcas (29/12) ===== */
  .cx { --cm: #9775FA; --cg: #0F4FA8; display: grid; gap: 14px; min-width: 0; } .cx .ld-caixa { padding: 16px 18px; }
  .cx .m-logo, .cx .m-sigla { flex: none; width: 50px; height: 30px; min-width: 0; padding: 5px 7px; border-radius: 7px; overflow: hidden; } .cx .m-logo { grid-template: minmax(0, 1fr) / minmax(0, 1fr); } .cx .m-logo img { width: 100%; height: 100%; min-height: 0; } .cx .m-sigla { padding: 0; font-size: 13px; }
  .cx-top { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .cx-t { display: flex; gap: 12px; align-items: center; min-width: 0; padding: 13px 16px; background: var(--sup); border: 1px solid var(--linha); border-radius: var(--raio); box-shadow: var(--sombra); }
  .cx .cx-t .m-logo, .cx .cx-t .m-sigla { width: 58px; height: 38px; padding: 6px 8px; border-radius: 9px; } .cx-t > div { min-width: 0; }
  .cx-t .r { display: block; font-size: 12.5px; font-weight: 600; color: var(--cinza); } .cx-t b { display: block; font-size: 20px; font-weight: 800; letter-spacing: -.02em; line-height: 1.25; overflow-wrap: anywhere; } .cx-t small { font-size: 12.5px; color: var(--cinza); }
  .cx-t.al { border-color: rgba(161,92,0,.4); } .cx-t.al b { color: var(--alerta); } .cx-ic { flex: none; width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center; font-size: 18px; background: #FFF6E0; }
  .cx-h { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 14px; margin-bottom: 6px; } .ld-caixa .cx-h h3 { margin: 0; } .cx-h small { color: var(--cinza); font-size: 12.5px; }
  .cx-leg { margin-left: auto; display: flex; gap: 14px; font-size: 12.5px; color: var(--cinza); white-space: nowrap; } .cx-leg i { display: inline-block; width: 9px; height: 9px; margin-right: 5px; border-radius: 3px; } .cx-leg i.pt { border-radius: 50%; }
  .cx-l { display: grid; grid-template-columns: 176px 252px 92px 108px 92px 92px minmax(0, 1fr); gap: 16px; align-items: center; padding: 8px 4px; border-top: 1px solid var(--linha); font-size: 14px; }
  .cx-l.cab { border: 0; padding: 2px 4px; } .cx-l.cab button, .cx-l.cab > span { padding: 4px 0; border: 0; background: transparent; font: inherit; font-size: 12px; font-weight: 700; color: var(--cinza); text-align: left; cursor: pointer; white-space: nowrap; } .cx-l.cab > span { cursor: default; } .cx-l.cab button.n { text-align: right; } .cx-l.cab button:hover, .cx-l.cab button.on { color: var(--acento); }
  .cx-l .n { text-align: right; font-variant-numeric: tabular-nums; } .cx-l .n b { font-weight: 700; } .cx-l .n small { display: block; font-size: 11.5px; color: var(--cinza); } .cx-l .n[data-r]::before { content: none; }
  .cx-m { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 0; border: 0; background: transparent; color: var(--texto); font: inherit; font-weight: 700; text-align: left; cursor: pointer; } .cx-m:hover span:last-child { color: var(--acento); text-decoration: underline; }
  .cx-b { display: flex; align-items: center; gap: 10px; } .cx-b .tr { flex: 1; display: flex; gap: 2px; height: 12px; min-width: 0; } .cx-b .tr i { border-radius: 2px; } .cx-b .tr i:last-child { border-radius: 2px 4px 4px 2px; } .cx-b b { flex: none; width: 78px; text-align: right; font-variant-numeric: tabular-nums; }
  .cx-pq { display: flex; gap: 8px; font-size: 13px; line-height: 1.35; min-width: 0; } .cx-pq i { flex: none; width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; font-size: 11px; font-style: normal; font-weight: 800; background: var(--sup2); color: var(--cinza); } .cx-pq.ok i { background: #E3F4EA; color: var(--bom); } .cx-pq.rm i { background: #FDE8E6; color: var(--ruim); } .cx-pq.al i { background: #FFF1D6; color: var(--alerta); }
  .cx .n small.up { color: var(--bom); } .cx .n small.dn { color: var(--ruim); }
  .cx-sep { padding: 12px 4px 7px; border-top: 1px solid var(--linha); font-size: 12.5px; font-weight: 700; color: var(--alerta); }
  .cx-obs { margin: 8px 4px 0; font-size: 12.5px; color: var(--cinza); }
  .cx-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; } .cx-2 > :only-child { grid-column: 1 / -1; }
  .cx-d { display: grid; grid-template-columns: 116px minmax(0, 1fr) 104px; gap: 12px; align-items: center; height: 30px; font-size: 13px; } .cx-d > b, .cx-g > b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cx-dd { display: flex; flex-direction: column; } .cx-dd .cx-d { flex: 1 0 30px; max-height: 46px; }
  .cx-d .e { position: relative; height: 100%; margin: 0 6px; } .cx-d .e::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: #EDF0F5; } .cx-d .e u { position: absolute; top: calc(50% - 1.5px); height: 3px; border-radius: 2px; background: #C9D2DF; } .cx-d .e i { position: absolute; top: calc(50% - 6px); width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; box-shadow: 0 0 0 2px var(--sup); } .cx-d .v { text-align: right; font-variant-numeric: tabular-nums; color: var(--cinza); white-space: nowrap; } .cx-d .v b { color: var(--texto); }
  .cx-g { display: grid; grid-template-columns: 116px minmax(0, 1fr); gap: 12px; align-items: center; min-height: 41px; padding: 5px 0; border-top: 1px solid var(--linha); font-size: 13px; } .cx-g .q { display: grid; gap: 3px; } .cx-g .q span { display: flex; align-items: center; gap: 8px; min-height: 14px; font-size: 12px; font-variant-numeric: tabular-nums; } .cx-g .q i { flex: none; height: 9px; min-width: 3px; border-radius: 2px 4px 4px 2px; } .cx-g .q em { font-style: normal; color: var(--cinza); }
  .cx-c { display: grid; grid-template-columns: 50px minmax(0, 1fr) auto; gap: 12px; align-items: center; width: 100%; padding: 7px 0; border: 0; border-top: 1px solid var(--linha); background: transparent; color: var(--texto); font: inherit; font-size: 13.5px; text-align: left; cursor: pointer; } .cx-c:hover .nm { color: var(--acento); } .cx-c .nm { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; } .cx-c small { display: block; color: var(--cinza); font-size: 12.5px; } .cx-c > span { min-width: 0; } .cx-c .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  @media (max-width: 1560px) { .cx-l { grid-template-columns: 158px 196px 78px 96px 80px 72px minmax(0, 1fr); gap: 12px; } }
  @media (max-width: 1280px) { .cx-l { grid-template-columns: 158px minmax(150px, 1fr) 78px 96px 80px 72px; } .cx-l .cx-pq { grid-column: 1 / -1; } .cx-l.cab > span { display: none; } .cx-top { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 900px) {
    .cx .ld-caixa { padding: 14px 12px; } .cx-2 { grid-template-columns: minmax(0, 1fr); }
    .cx-l { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; padding: 12px 0; } .cx-l > .cx-m, .cx-l > .cx-b, .cx-l > .cx-pq { grid-column: 1 / -1; }
    .cx-l .n { align-self: start; text-align: left; font-size: 13px; } .cx-l .n[data-r]::before { content: attr(data-r); display: block; font-size: 11px; color: var(--cinza); }
    .cx-l.cab { display: flex; flex-wrap: wrap; gap: 4px 14px; padding: 4px 0 8px; } .cx-l.cab button.n { text-align: left; }
  }
  @media (max-width: 600px) { .cx { --esc: .4; } .cx-top { gap: 10px; } .cx-t { flex-direction: column; align-items: flex-start; gap: 8px; padding: 12px; } .cx-t b { font-size: 17px; } .cx-d { grid-template-columns: 84px minmax(0, 1fr) 84px; gap: 8px; } .cx-g { grid-template-columns: 84px minmax(0, 1fr); gap: 8px; } .cx-leg { margin-left: 0; } }
"""
t("\n  /* ===== Celular: tudo cabe na largura da tela", CSS + "\n  /* ===== Celular: tudo cabe na largura da tela")
# menu: um item a mais, os logos continuam cabendo sem rolar
t("calc((100dvh - 428px) / var(--lin, 7) - 12px)", "calc((100dvh - 474px) / var(--lin, 7) - 12px)")
t("gap: 8px; } .lat-lg { height: 42px; padding: 3px; }", "gap: 8px; } .lat-lg { height: 39px; padding: 3px; } .lat-item { min-height: 36px; }")
t("  @media (max-height: 840px) {\n    .lateral", "  @media (max-height: 875px) {\n    .lateral")
i = s.index('<button type="button" class="lat-item" data-ir="diretoria"')
s = s[:i] + '<button type="button" class="lat-item" data-ir="comparativo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 20V10"/><path d="M12 20V4"/><path d="M19 20v-7"/></svg><span class="lat-rot">Comparativo</span></button>\n      ' + s[i:]
t('''    <!-- Leads de todas as marcas (29/12)''', '''    <!-- Comparativo de marcas (29/12) -->
    <section id="telaComparativo" hidden>
      <div class="fbar">
        <label class="rot">Período<select id="cpPer" class="campo"></select></label>
        <label class="rot">Plataforma<select id="cpPlat" class="campo"><option value="todas">Todas</option><option value="meta">Meta Ads</option><option value="google">Google Ads</option></select></label>
        <div class="acoes"><span class="atualizado" id="cpEm"></span><button class="btn-sec" type="button" id="cpAtualizar">↻ Atualizar</button></div>
      </div>
      <p class="nota" id="cpNota"></p>
      <div id="cpCorpo"></div>
    </section>

    <!-- Leads de todas as marcas (29/12)''')
t('$("telaLeads").hidden = t !== "leads";', '$("telaLeads").hidden = t !== "leads"; $("telaComparativo").hidden = t !== "comparativo";')
t('b.dataset.ir === "leads" ? irLeads()', 'b.dataset.ir === "comparativo" ? irComparativo() : b.dataset.ir === "leads" ? irLeads()')
t('  if (h === "leads") return irLeads();\n', '  if (h === "leads") return irLeads();\n  if (h === "comparativo") return irComparativo();\n')
# a leitura da Visão geral passa a guardar também o total de cada campanha (o Meta já manda por campanha)
t("    return { ok: true, atual: { ...o, cpa: o.conv && o.invest ? o.invest / o.conv : null }, media, status };", "    return { ok: true, atual: { ...o, cpa: o.conv && o.invest ? o.invest / o.conv : null }, media, status, camps: somarCampanhas(entre(jan.atual)) };")
t("async function buscar(m, p, n) {\n", '''// Total de cada campanha no período; null quando a leitura não separa por campanha (a do Google na Visão geral)
function somarCampanhas(ls) {
  if (ls.length && !ls.some((l) => l.campaign)) return null;
  const C = new Map();
  for (const l of ls) { const c = C.get(l.campaign) || { nome: l.campaign || "Sem nome", invest: 0, conv: 0 }; c.invest += +l.spend || 0; c.conv += +l.conversions || 0; C.set(l.campaign, c); }
  return [...C.values()].filter((c) => c.invest > 0);
}
// Visão geral e Comparativo pedindo a mesma leitura ao mesmo tempo: uma só
const BUSCANDO = {};
function buscarUma(m, p, n) {
  const k = `${n}|${m.id}|${p}`; if (BUSCANDO[k] && !fresco) return BUSCANDO[k];
  const pr = (BUSCANDO[k] = buscar(m, p, n)); pr.finally(() => { if (BUSCANDO[k] === pr) delete BUSCANDO[k]; });
  return pr;
}
async function buscar(m, p, n) {
''')
t("    c[k] = await buscar(m, p, n);\n", "    c[k] = await buscarUma(m, p, n);\n")

JS = r"""
/* ---------- Comparativo de marcas (29/12, pedido do Murilo) ----------
   Usa a mesma leitura da Visão geral (cache[período]); só as campanhas do Google são lidas à parte, uma vez a cada 30 min. */
const CP = { per: "mes", plat: "todas", ord: "inv", desc: true, camp: {}, em: {}, pedido: 0 }, CP_VALE = 30 * 60e3;
const CP_BASE = { 0: "ontem inteiro", 1: "a média dos últimos 7 dias", 7: "os 7 dias anteriores", 15: "os 15 dias anteriores", 30: "os 30 dias anteriores", mes: "os mesmos dias do mês passado", mesant: "o mês retrasado" };
const cpPlats = (m) => ["meta", "google"].filter((p) => m[p] && (CP.plat === "todas" || p === CP.plat));
function irComparativo() {
  mostrar("comparativo"); $("titulo").textContent = "Comparativo"; $("subtitulo").textContent = "Todas as marcas lado a lado";
  history.replaceState(null, "", "#comparativo");
  Object.assign(CP, { per: "mes", plat: "todas", ord: "inv", desc: true });
  $("cpPer").innerHTML = [...$("fPeriodo").options].map((o) => `<option value="${o.value}">${o.textContent}</option>`).join(""); $("cpPer").value = "mes"; $("cpPlat").value = "todas";
  cpCarregar();
}
// Campanhas do Google: { em, camps } por período e marca. camps null = não deu para separar agora (ex.: limite diário do Google)
async function cpCampGoogle(m, n) {
  const k = `${n}|${m.id}`, g = CP.camp[k]; if (g && Date.now() - g.em < CP_VALE) return;
  const [de, ate] = janelas(n).atual;
  try {
    const r = await emFila(() => fetch(`${CONFIG.dashes.google}/api?${new URLSearchParams({ cliente: m.google.codigo, de, ate, secoes: "diario", _cache: "2" })}`));
    const j = await r.json(); if (!r.ok || j.erros?.diario) throw new Error("sem leitura");
    CP.camp[k] = { em: Date.now(), camps: somarCampanhas(j.diario || []) };
  } catch { CP.camp[k] = { em: Date.now() - CP_VALE + 120e3, camps: g?.camps || null }; }
}
async function cpCarregar(renovar) {
  const n = CP.per, meu = ++CP.pedido, c = (cache[n] = cache[n] || {}), desenha = () => { if (meu === CP.pedido && tela === "comparativo") desenharComparativo(); };
  desenha();
  await Promise.all(ativas().flatMap((m) => ["meta", "google"].filter((p) => m[p]).map(async (p) => {
    const k = `${m.id}:${p}`;
    if (!c[k]?.ok || renovar) { const r = await buscarUma(m, p, n); if (r.ok || !c[k]?.ok) c[k] = r; }
    if (p === "google" && m.google.codigo) await cpCampGoogle(m, n);
    desenha();
  })));
  if (meu !== CP.pedido) return;
  CP.em[n] = Date.now(); $("cpEm").textContent = `Atualizado às ${new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, hour: "2-digit", minute: "2-digit" }).format(new Date())}`;
}
// Uma linha por marca, só com o que já chegou
function cpMarca(m) {
  const c = cache[CP.per] || {}, x = { m, ps: {}, inv: 0, ld: 0, cl: 0, inv0: 0, ld0: 0, zero: 0, espera: false, falhou: [] };
  for (const p of cpPlats(m)) {
    const r = c[`${m.id}:${p}`];
    if (!r) { x.espera = true; continue; }
    if (!r.ok) { x.falhou.push(p); continue; }
    const g = CP.camp[`${CP.per}|${m.id}`]; if (p === "google" && !g) { x.espera = true; continue; }
    const camps = p === "google" ? g.camps : r.camps, inv = r.atual.invest, ld = r.atual.conv;
    x.ps[p] = { inv, ld, camps }; x.inv += inv; x.ld += ld; x.cl += r.atual.cliques; x.inv0 += r.media.invest; x.ld0 += r.media.conv;
    x.zero += camps ? Math.min(inv, camps.filter((k) => !k.conv).reduce((s, k) => s + k.invest, 0)) : ld ? 0 : inv;
  }
  x.cpl = x.ld ? x.inv / x.ld : null; x.cpl0 = x.ld0 && x.inv0 ? x.inv0 / x.ld0 : null; x.cpc = x.cl ? x.inv / x.cl : null; x.tx = x.cl ? x.ld / x.cl : null;
  return x;
}
// "Por quê": custo por lead = custo do clique ÷ quantos cliques viram lead. Compara os dois com a média e diz qual pesou.
function cpPorque(x, T) {
  const pc = (v) => `${fNum.format(Math.round(100 * v))}%`;
  if (!x.ld) return ["al", "!", x.cl ? "As campanhas geram clique, mas nenhum contato aparece registrado nas plataformas." : "Sem cliques nem contatos registrados no período."];
  const fr = x.zero / x.inv, d = x.cpl / T.cpl - 1, bom = d < -.1, ruim = d > .1;
  if (fr > .15 && x.zero < x.inv) return ["al", "!", `${pc(fr)} da verba está em campanhas sem nenhum contato registrado. Sem elas, cada lead sairia por <b>${fBRL.format((x.inv - x.zero) / x.ld)}</b>.`];
  if (!x.cpc || !T.cpc || !T.tx) return ["md", "=", "Sem cliques suficientes para explicar."];
  const c = x.cpc / T.cpc, v = x.tx / T.tx, preco = `o clique custa ${fBRL.format(x.cpc)} (média ${fBRL.format(T.cpc)})`;
  const txt = bom ? (c > 1.1 ? `${preco}, mas muito mais gente vira lead` : v > 1.1 ? (c < .9 ? "clique barato e mais gente vira lead" : "mais gente que clica vira lead") : "o clique barato compensa")
    : ruim ? (v < .9 ? (c > 1.1 ? `${preco} e menos gente vira lead` : "pouca gente que clica vira lead") : v > 1.1 ? `mais gente vira lead, mas ${preco}` : preco)
    : c > 1.3 && v > 1.3 ? `${preco}, mas mais gente vira lead` : c < .77 && v < .77 ? "clique barato, mas menos gente vira lead" : "clique e conversão perto da média";
  return [bom ? "ok" : ruim ? "rm" : "md", bom ? "✓" : ruim ? "✕" : "=", `${bom ? `${pc(-d)} abaixo da média` : ruim ? `${pc(d)} acima da média` : "Na média"}: ${txt}.`];
}
function desenharComparativo() {
  const jan = janelas(CP.per), R0 = (v) => fBRL.format(Math.round(v)).replace(/,\d\d$/, ""), P = (v) => `${fNum.format(Math.round(100 * v))}%`, P1 = (v) => `${(100 * v).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  const todas = ativas().filter((m) => cpPlats(m).length).map(cpMarca), prontas = todas.filter((x) => !x.espera), faltam = todas.length - prontas.length;
  $("cpNota").textContent = `${PERIODOS[CP.per].desc.split(",")[0].replace(/\.$/, "")} (${dataBR(jan.atual[0])}${jan.atual[0] !== jan.atual[1] ? ` a ${dataBR(jan.atual[1])}` : ""})${faltam ? ` · buscando ${faltam} marca${faltam > 1 ? "s" : ""}…` : ""}`;
  const L = prontas.filter((x) => x.inv > 0 || x.ld > 0);
  if (!L.length) { $("cpCorpo").innerHTML = `<div class="vazio">${faltam ? "Carregando as marcas…" : prontas.some((x) => x.falhou.length) ? "Não carregou agora. Clique em Atualizar para tentar de novo." : "Nenhuma marca investiu nesse período."}</div>`; return; }
  const T = L.reduce((a, x) => ({ inv: a.inv + x.inv, ld: a.ld + x.ld, cl: a.cl + x.cl, zero: a.zero + x.zero }), { inv: 0, ld: 0, cl: 0, zero: 0 }); T.cpl = T.ld ? T.inv / T.ld : null; T.cpc = T.cl ? T.inv / T.cl : null; T.tx = T.cl ? T.ld / T.cl : null;
  const val = { marca: (x) => x.m.nome, inv: (x) => x.inv, ld: (x) => x.ld, cpl: (x) => x.cpl ?? Infinity, cpc: (x) => x.cpc ?? Infinity, tx: (x) => x.tx ?? -1 }[CP.ord], sg = CP.desc ? -1 : 1;
  const ordem = (a, b) => (CP.ord === "marca" ? sg * a.m.nome.localeCompare(b.m.nome, "pt-BR") : sg * (val(a) - val(b)) || b.inv - a.inv);
  const com = L.filter((x) => x.ld).sort(ordem), sem = L.filter((x) => !x.ld).sort(ordem), max = Math.max(1, ...L.map((x) => x.inv)), COR = { meta: "var(--cm)", google: "var(--cg)" }, NP = { meta: "Meta", google: "Google" };
  const vr = (a, b, inverso) => { if (!b) return `<small title="Sem registro no período de comparação">sem registro</small>`; const v = a / b - 1; return Math.abs(v) < .015 ? "<small>= estável</small>" : `<small class="${v < 0 === !!inverso ? "up" : "dn"}">${v > 0 ? "▲" : "▼"} ${P(Math.abs(v))}</small>`; };
  const linha = (x) => {
    const [c, i, txt] = cpPorque(x, T), falta = x.falhou.length ? ` ${x.falhou.map((p) => NP[p]).join(" e ")} não carregou agora.` : "";
    const barra = ["meta", "google"].filter((p) => x.ps[p]?.inv).map((p) => `<i style="background:${COR[p]};width:${(100 * x.ps[p].inv) / max}%"></i>`).join("");
    return `<div class="cx-l"><button type="button" class="cx-m" data-cp-m="${esc(x.m.id)}" title="Abrir ${esc(x.m.nome)}">${quadroLogo(x.m)}<span>${esc(x.m.nome)}</span></button><span class="cx-b" title="${["meta", "google"].filter((p) => x.ps[p]).map((p) => `${NP[p]}: ${fBRL.format(x.ps[p].inv)}`).join(" · ")}"><span class="tr">${barra}</span><b>${R0(x.inv)}</b></span><span class="n" data-r="Leads"><b>${x.ld ? fNum.format(x.ld) : "—"}</b>${x.ld ? vr(x.ld, x.ld0) : ""}</span><span class="n" data-r="Custo por lead"><b>${x.cpl ? fBRL.format(x.cpl) : "—"}</b>${x.cpl ? vr(x.cpl, x.cpl0, true) : ""}</span><span class="n" data-r="Custo/clique">${x.cpc ? fBRL.format(x.cpc) : "—"}</span><span class="n" data-r="Viram lead">${x.ld && x.tx ? P1(x.tx) : "—"}</span><span class="cx-pq ${c}"><i aria-hidden="true">${i}</i><span>${txt}${falta}</span></span></div>`;
  };
  const cab = (k, r, n) => `<button type="button" class="${n ? "n" : ""}${CP.ord === k ? " on" : ""}" data-cp-ord="${k}" title="Ordenar">${r}${CP.ord === k ? (CP.desc ? " ↓" : " ↑") : ""}</button>`;
  const maior = (f) => [...L].sort((a, b) => f(b) - f(a))[0], mi = maior((x) => x.inv), ml = T.ld ? maior((x) => x.ld) : null, mc = T.ld ? [...com].sort((a, b) => a.cpl - b.cpl)[0] : null;
  const top = (x, r, v, sub) => `<div class="cx-t">${quadroLogo(x.m)}<div><span class="r">${r}</span><b>${v}</b><small>${sub}</small></div></div>`;
  // Verba × resultado: parte da verba (cinza) e parte dos leads (preto)
  const dd = com.map((x) => ({ x, a: x.inv / T.inv, b: x.ld / T.ld })).sort((p, q) => q.b - q.a - (p.b - p.a)), mx = Math.max(.01, ...dd.map((d) => Math.max(d.a, d.b)));
  const gg = [...com].sort((a, b) => b.inv - a.inv), cpl = (x, p) => (x.ps[p]?.ld ? x.ps[p].inv / x.ps[p].ld : null), mg = Math.max(.01, ...gg.flatMap((x) => [cpl(x, "meta") || 0, cpl(x, "google") || 0]));
  const barraP = (x, p) => { const y = x.ps[p], v = cpl(x, p); return !y ? "" : v ? `<span><i style="background:${COR[p]};width:calc(var(--esc, .62) * ${(100 * v) / mg}%)"></i>${NP[p]} <b>${fBRL.format(v)}</b></span>` : `<span><i style="background:#D5DBE5;width:3px"></i><em>${NP[p]}: ${y.inv ? `${R0(y.inv)} sem contato registrado` : "não gastou"}</em></span>`; };
  const camps = L.flatMap((x) => ["meta", "google"].flatMap((p) => (x.ps[p]?.camps || []).map((c) => ({ ...c, x, p })))), minimo = Math.max(50, Math.min(500, T.inv * .0025));
  const best = camps.filter((c) => c.conv && c.invest >= minimo).sort((a, b) => a.invest / a.conv - b.invest / b.conv).slice(0, 6), zero = camps.filter((c) => !c.conv).sort((a, b) => b.invest - a.invest).slice(0, 6), semCamp = L.filter((x) => x.ps.google && x.ps.google.inv && !x.ps.google.camps).map((x) => x.m.nome);
  const camp = (c, v, sub) => `<button type="button" class="cx-c" data-cp-m="${esc(c.x.m.id)}" data-cp-p="${c.p}" title="${esc(c.nome)}">${quadroLogo(c.x.m)}<span><span class="nm">${esc(c.nome)}</span><small>${esc(c.x.m.nome)} · ${NP[c.p]} Ads</small></span><span class="n"><b>${v}</b><small>${sub}</small></span></button>`;
  const leg = CP.plat === "todas" ? `<span class="cx-leg"><span><i style="background:var(--cm)"></i>Meta</span><span><i style="background:var(--cg)"></i>Google</span></span>` : "";
  const semGasto = prontas.filter((x) => !x.inv && !x.ld && !x.falhou.length).map((x) => x.m.nome), caiu = prontas.filter((x) => x.falhou.length && !x.inv).map((x) => x.m.nome);
  const html = `<div class="cx">
    <div class="cx-top">${top(mi, "Mais investiu", esc(mi.m.nome), `${R0(mi.inv)} · ${P(mi.inv / T.inv)} do total`)}${ml ? top(ml, "Trouxe mais leads", esc(ml.m.nome), `${fNum.format(ml.ld)} leads · ${P(ml.ld / T.ld)} do total`) + top(mc, "Menor custo por lead", esc(mc.m.nome), `${fBRL.format(mc.cpl)} · média ${fBRL.format(T.cpl)}`) : ""}<div class="cx-t al"><span class="cx-ic" aria-hidden="true">⚠</span><div><span class="r">Em campanhas sem contato registrado</span><b>${R0(T.zero)}</b><small>${P(T.zero / T.inv)} de tudo o que foi investido</small></div></div></div>
    <div class="ld-caixa"><div class="cx-h"><h3>Marca por marca</h3><small>clique no título da coluna para ordenar · variação contra ${CP_BASE[CP.per]}</small>${leg}</div>
      <div class="cx-l cab">${cab("marca", "Marca")}${cab("inv", "Investimento")}${cab("ld", "Leads", 1)}${cab("cpl", "Custo por lead", 1)}${cab("cpc", "Custo/clique", 1)}${cab("tx", "Viram lead", 1)}<span>Por quê</span></div>${com.map(linha).join("")}
      ${sem.length ? `<div class="cx-sep">Sem contato registrado nas plataformas: não dá para dizer o custo por lead</div>${sem.map(linha).join("")}` : ""}
      ${semGasto.length ? `<p class="cx-obs">Não gastaram no período: ${semGasto.map(esc).join(", ")}.</p>` : ""}${caiu.length ? `<p class="cx-obs">Não carregaram agora: ${caiu.map(esc).join(", ")}. Clique em Atualizar para tentar de novo.</p>` : ""}</div>
    ${com.length ? `<div class="cx-2">
      <div class="ld-caixa cx-dd"><div class="cx-h"><h3>Verba × resultado</h3><span class="cx-leg"><span><i class="pt" style="background:#9AA6B8"></i>% da verba</span><span><i class="pt" style="background:var(--texto)"></i>% dos leads</span></span></div><p class="ld-sub" style="margin:0 0 8px">Ponto preto à direita do cinza: a marca traz mais leads do que a parte da verba que recebe.</p>${dd.map((d) => `<div class="cx-d" title="${esc(d.x.m.nome)}: ${P(d.a)} da verba, ${P(d.b)} dos leads"><b>${esc(d.x.m.nome)}</b><span class="e"><u style="left:${(100 * Math.min(d.a, d.b)) / mx}%;width:${(100 * Math.abs(d.a - d.b)) / mx}%"></u><i style="left:${(100 * d.a) / mx}%;background:#9AA6B8"></i><i style="left:${(100 * d.b) / mx}%;background:var(--texto)"></i></span><span class="v">${P(d.a)} → <b>${P(d.b)}</b></span></div>`).join("")}</div>
      ${CP.plat === "todas" ? `<div class="ld-caixa"><div class="cx-h"><h3>Meta × Google: custo por lead</h3><small>barra menor é melhor</small></div>${gg.map((x) => `<div class="cx-g"><b>${esc(x.m.nome)}</b><span class="q">${barraP(x, "meta")}${barraP(x, "google")}</span></div>`).join("")}</div>` : ""}
    </div>` : ""}
    <div class="cx-2">
      <div class="ld-caixa"><div class="cx-h"><h3>Campanhas que mais rendem</h3><small>menor custo por lead, a partir de ${R0(minimo)} investidos</small></div>${best.map((c) => camp(c, fBRL.format(c.invest / c.conv), `${fNum.format(c.conv)} leads · ${R0(c.invest)}`)).join("") || `<p class="cx-obs">Nenhuma campanha com contato registrado no período.</p>`}</div>
      <div class="ld-caixa"><div class="cx-h"><h3>Campanhas para olhar</h3><small>mais investimento sem nenhum contato registrado</small></div>${zero.map((c) => camp(c, R0(c.invest), "0 leads")).join("") || `<p class="cx-obs">Todas as campanhas têm contato registrado no período. 👏</p>`}</div>
    </div>
    ${semCamp.length ? `<p class="cx-obs">O Google não separou por campanha agora em: ${semCamp.map(esc).join(", ")}. As listas de campanhas estão sem ${semCamp.length > 1 ? "elas" : "ela"} no Google.</p>` : ""}</div>`;
  if ($("cpCorpo")._h !== html) { $("cpCorpo").innerHTML = html; $("cpCorpo")._h = html; }
}
$("telaComparativo").addEventListener("change", (e) => {
  if (e.target.id === "cpPer") { CP.per = isNaN(+e.target.value) ? e.target.value : +e.target.value; $("cpCorpo")._h = null; cpCarregar(); }
  if (e.target.id === "cpPlat") { CP.plat = e.target.value; desenharComparativo(); }
});
$("telaComparativo").addEventListener("click", async (e) => {
  const o = e.target.closest("[data-cp-ord]"), m = e.target.closest("[data-cp-m]"), b = e.target.closest("#cpAtualizar");
  if (o) { const k = o.dataset.cpOrd; CP.desc = CP.ord === k ? !CP.desc : !["marca", "cpl", "cpc"].includes(k); CP.ord = k; desenharComparativo(); }
  else if (m) abrirMarca(m.dataset.cpM, m.dataset.cpP);
  else if (b && !b.disabled) {
    b.disabled = true; b.textContent = "⏳ Atualizando…"; fresco = true;
    try { await cpCarregar(true); } finally { fresco = false; b.disabled = false; b.textContent = "↻ Atualizar"; }
  }
});
// Página aberta: relê sozinha a cada 30 min, sem piscar
setInterval(() => { if (tela === "comparativo" && !document.hidden && !$("app").hidden && !$("cpAtualizar").disabled && Date.now() - (CP.em[CP.per] || Date.now()) > CP_VALE) { CP.em[CP.per] = Date.now(); cpCarregar(true); } }, 60e3);

"""
t("async function iniciar() {\n", JS.lstrip("\n") + "async function iniciar() {\n")
open(arq, "w", encoding="utf-8").write(s); print("ok")
