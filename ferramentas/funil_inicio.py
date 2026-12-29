#!/usr/bin/env python3
"""29/12 (opção 2, aprovada pelo Murilo): funil de leads na linha dos totais da Visão geral, antes do "Pedem atenção".
Uso: python3 funil_inicio.py <painel/index.html>"""
import sys
arq = sys.argv[1]; s = open(arq, encoding="utf-8").read()
if "function quadroFunil(" in s: print("já tem"); sys.exit()
def t(a, b, n=1):
    global s
    assert s.count(a) == n, (s.count(a), a[:90]); s = s.replace(a, b)

# ---- CSS: quadro (tela larga, celular) ou faixa fina (notebook)
t("  .bloco.atencao { border-color:", """  /* Funil de leads na Visão geral (29/12) */
  .lf { display: flex; flex-direction: column; justify-content: space-between; gap: 6px; min-width: 0; padding: 13px 18px 12px; background: var(--sup); border: 1px solid var(--linha); border-radius: var(--raio); box-shadow: var(--sombra); color: var(--texto); font: inherit; text-align: left; cursor: pointer; }
  .lf:hover { border-color: var(--acento); } .lf:focus-visible { outline: 2px solid var(--acento); outline-offset: 2px; }
  .lf-cab { display: flex; align-items: center; gap: 4px 12px; flex-wrap: wrap; }
  .lf-tit { margin-right: auto; color: var(--cinza); font-size: 13px; font-weight: 600; } .lf-tit small { font-size: inherit; } .lf-tit small::before { content: "· "; }
  .lf-og { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; font-size: 12.5px; color: var(--cinza); } .lf-og i { width: 8px; height: 8px; border-radius: 50%; } .lf-og b { color: var(--texto); font-weight: 700; }
  .lf-ir { color: var(--acento); font-weight: 700; font-size: 13px; white-space: nowrap; }
  .lf-fx { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0 3px; }
  .lf-et { position: relative; min-width: 0; } .lf-et b { display: block; font-size: 22px; line-height: 1.15; font-weight: 800; letter-spacing: -.02em; } .lf-et > span:last-child { font-size: 12.5px; color: var(--cinza); }
  .lf-tx { position: absolute; right: calc(100% + 13px); top: 4px; padding: 2px 9px; border-radius: 99px; background: var(--acento-suave); color: var(--acento); font-size: 12px; font-weight: 700; }
  .lf-bar { display: flex; gap: 3px; height: 5px; } .lf-bar i { flex: 1; border-radius: 3px; background: var(--acento-suave); overflow: hidden; } .lf-bar i::before { content: ""; display: block; width: var(--w); height: 100%; border-radius: 3px; background: var(--acento); }
  .lf-msg { color: var(--cinza); font-size: 13px; }
  @media (min-width: 1580px) {
    .resumo.com-lf { grid-template-columns: minmax(0, 1.18fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 3fr) minmax(0, .95fr); }
    .com-lf .bloco { padding: 15px 14px 14px 16px; } .com-lf .bloco b { margin-top: 7px; font-size: 22px; } .com-lf .bloco small { margin-top: 5px; }
  }
  @media (max-width: 1579px) { .lf { grid-column: 1 / -1; order: 1; } }
  @media (max-width: 600px) { .lf-et { display: flex; flex-direction: column; } .lf-tx { position: static; order: 1; align-self: flex-start; margin-top: 4px; padding: 1px 7px; } }
  @media (min-width: 1350px) and (max-width: 1449px) { .lf-ir { display: none; } }
  @media (min-width: 1350px) and (max-width: 1579px) {
    .lf { flex-direction: row; align-items: center; gap: 13px; padding: 11px 18px; }
    .lf-cab { display: contents; } .lf-tit { order: 1; color: var(--texto); font-size: 13.5px; font-weight: 700; line-height: 1.25; white-space: nowrap; } .lf-tit small { display: block; color: var(--cinza); font-size: 12px; font-weight: 400; } .lf-tit small::before { content: none; }
    .lf-fx { order: 2; display: flex; align-items: center; gap: 12px; } .lf-et { display: flex; align-items: center; gap: 6px; white-space: nowrap; } .lf-et b { font-size: 20px; } .lf-tx { position: static; margin-right: 6px; } .lf-tx::after { content: " →"; }
    .lf-og { order: 3; } .lf-og:first-of-type { margin-left: auto; } .lf-ir { order: 4; } .lf-bar { display: none; } .lf-msg { order: 2; margin-right: auto; }
  }
  .bloco.atencao { border-color:""")
t("""    .bloco { padding: 12px 14px; } .bloco b { font-size: 20px; }
""", """    .bloco { padding: 12px 14px; } .bloco b { font-size: 20px; }
    .lf { padding: 12px 14px; } .lf-et b { font-size: 19px; }
""")

# ---- leitura: mesma rota da página Leads, uma vez por marca com rastreio; vale 30 min (poupa o banco gratuito)
t("async function carregarPeriodo(n) {\n", """// Funil de leads da Visão geral (29/12): periodo -> { em, partes }. Relê a cada 30 min ou no Atualizar.
const LF = {}, LF_VALE = 30 * 60e3;
async function lerFunil(n) {
  const c = (LF[n] = LF[n] || { em: 0, partes: null, lendo: false });
  if (c.lendo || Date.now() - c.em < LF_VALE) return;
  c.lendo = true;
  const [de, ate] = janelas(n).atual, ms = ativas(), antes = c.partes || [];
  try {
    const rs = await Promise.allSettled(ms.map((m) => (ld.sem.has(m.id) ? { ligado: false } : ldPedir(m.id, 0, false, { de, ate, origem: "todas", limite: 1, loja: "" }))));
    // marca que falhou agora: fica o número que ela tinha
    c.partes = ms.map((m, i) => { const j = rs[i].value; if (j) j.ligado ? ld.sem.delete(m.id) : ld.sem.add(m.id); return j ? { m, j } : antes.find((p) => p.m.id === m.id && p.j) || { m, erro: true }; });
    c.em = rs.some((r) => r.status === "rejected") ? Date.now() - LF_VALE + 60e3 : Date.now(); // falhou alguma: tenta de novo na próxima leitura
  } finally { c.lendo = false; }
  if (n === periodo) desenharInicio();
}
function quadroFunil(lista) {
  if (filtroPlat === "organico" || !lista.length) return "";
  const c = LF[periodo], abre = (corpo, dica) => `<button type="button" class="lf" id="funilInicio" title="${dica || "Abrir a página Leads"}">${corpo}</button>`, tit = (x) => `<span class="lf-tit">Leads de tráfego pago${x ? ` <small>${x}</small>` : ""}</span>`, ir = `<span class="lf-ir">Ver →</span>`;
  if (!c?.partes) return abre(`<span class="lf-cab">${tit("")}${ir}</span><span class="lf-msg">Carregando os leads…</span>`);
  const ids = new Set(lista.map((m) => m.id)), ps = c.partes.filter((p) => ids.has(p.m.id)), com = ps.filter((p) => p.j?.ligado), erro = ps.filter((p) => p.erro).map((p) => p.m.nome);
  if (!com.length) return abre(`<span class="lf-cab">${tit("")}${ir}</span><span class="lf-msg">${erro.length ? "Não carregou agora. Clique em Atualizar para tentar de novo." : lista.length === 1 ? "Esta marca ainda não tem rastreio de leads." : "Nenhuma destas marcas tem rastreio de leads ainda."}</span>`);
  const lim = filtroPlat === "google" ? ["google"] : filtroPlat === "meta" ? ["meta_msg", "meta_site"] : null;
  const x = ldSomar({ totais: com.flatMap((p) => p.j.totais || []), cliques: com.flatMap((p) => p.j.cliques || []) }, lim);
  const et = [["Clicaram", x.pessoas + x.metaMsg], ["Chamaram", x.leads], ["Encerraram", x.encerradas], ["Compraram", x.vendas]], topo = Math.max(1, ...et.map((e) => e[1]));
  const og = (cor, nome, n) => `<span class="lf-og"><i style="background:${cor}"></i>${nome} <b class="num">${fNum.format(n)}</b></span>`;
  const quais = `${com.length} de ${lista.length} marca${lista.length === 1 ? "" : "s"}${erro.length ? ` · sem ${erro.map(esc).join(", ")}` : ""}`;
  return abre(`<span class="lf-cab">${tit(quais)}${lim ? "" : og(LD_ORIG.google.cor, "Google", x.google) + og(LD_COR_META, "Meta", x.meta)}${ir}</span>
    <span class="lf-fx">${et.map(([nome, n], i) => `<span class="lf-et">${i ? `<span class="lf-tx num">${et[i - 1][1] ? `${fNum.format(Math.min(100, Math.round((100 * n) / et[i - 1][1])))}%` : "—"}</span>` : ""}<b class="num">${fNum.format(n)}</b><span>${nome}</span></span>`).join("")}</span>
    <span class="lf-bar" aria-hidden="true">${et.map(([, n]) => `<i style="--w:${n ? Math.max(3, (100 * n) / topo) : 0}%"></i>`).join("")}</span>`,
    `Leads que chegaram na Duotalk em ${com.map((p) => esc(p.m.nome)).join(", ")}. Clique para abrir a página Leads neste período.`);
}
async function carregarPeriodo(n) {
  lerFunil(n);
""")
t('  for (const k of Object.keys(cache)) delete cache[k];\n  fresco = true;', '  for (const k of Object.keys(cache)) delete cache[k];\n  for (const c of Object.values(LF)) c.em = 0;\n  fresco = true;')
# ---- desenho: leads no meio, Pedem atenção por último
t('''<small>média geral</small></div>
    <div class="bloco${alerta''', '''<small>média geral</small></div>
    ${funil}
    <div class="bloco${alerta''')
t('  $("resumo").innerHTML = `\n', '  const funil = quadroFunil(lista); $("resumo").classList.toggle("com-lf", !!funil);\n  $("resumo").innerHTML = `\n')
t('$("fPlat").addEventListener("change", (e) => { filtroPlat = e.target.value; desenharInicio(); });', '''$("fPlat").addEventListener("change", (e) => { filtroPlat = e.target.value; desenharInicio(); });
$("resumo").addEventListener("click", (e) => { if (e.target.closest("#funilInicio")) irLeads(periodo); });''')
# ---- página Leads: abre no mesmo período; a leitura e a soma aceitam outros filtros
t("function irLeads() {\n", '''function irLeads(n) {
  // veio do funil da Visão geral: mesmo período (7, 15 e 30 dias lá não contam hoje, então vão com as datas)
  const per = { 0: "hoje", 1: "ontem", mes: "mes", mesant: "mesant" }[n] || (n ? "datas" : "mes"), [de, ate] = per === "datas" ? janelas(n).atual : ["", ""], origem = n !== undefined && filtroPlat === "google" ? "google" : "todas";
''')
t('Object.assign(ld, { geral: true, marca: "", per: "mes", loja: "", origem: "todas",', 'Object.assign(ld, { geral: true, marca: "", per, de, ate, loja: "", origem,')
t('''async function ldPedir(marca, offset, fresco) {
  const [de, ate] = ldIntervalo(), q = new URLSearchParams({ marca, de, ate, origem: ld.origem, offset, limite: LD_POR_PAGINA });
  if (ld.loja) q.set("loja", ld.loja);''', '''async function ldPedir(marca, offset, fresco, outro) {
  const { de, ate, origem, limite, loja } = outro || { de: ldIntervalo()[0], ate: ldIntervalo()[1], origem: ld.origem, limite: LD_POR_PAGINA, loja: ld.loja }, q = new URLSearchParams({ marca, de, ate, origem, offset, limite });
  if (loja) q.set("loja", loja);''')
t('''function ldSomar() {
  const d = ld.dados, ok = (o) => LD_ORDEM.includes(o) && (!LD_FILTRO_ORIG[ld.origem] || LD_FILTRO_ORIG[ld.origem].includes(o));''', '''function ldSomar(d = ld.dados, lim = LD_FILTRO_ORIG[ld.origem]) {
  const ok = (o) => LD_ORDEM.includes(o) && (!lim || lim.includes(o));''')
open(arq, "w", encoding="utf-8").write(s); print("ok")
