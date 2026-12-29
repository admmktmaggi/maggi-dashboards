#!/usr/bin/env python3
"""29/12 (pedido do Murilo): página "Leads" no menu, com todas as marcas (este mês por padrão) e filtro por marca.
Uso: python3 leads_geral.py <painel/index.html>"""
import sys
arq = sys.argv[1]; s = open(arq, encoding="utf-8").read()
if "function irLeads(" in s: print("já tem"); sys.exit()
def t(a, b, n=1):
    global s
    assert s.count(a) == n, (s.count(a), a[:90]); s = s.replace(a, b)

# ---- CSS
t('''  .ld-mais { align-items: center; gap: 12px; }
''', '''  .ld-mais { align-items: center; gap: 12px; }
  /* página Leads com todas as marcas (29/12) */
  .ld-pilha { display: grid; gap: 14px; align-content: start; min-width: 0; }
  .ld-de { color: var(--cinza); font-size: 12.5px; }
  .ld-mk { display: flex; align-items: center; gap: 6px; font-weight: 700; }
  .ld-mk i { width: 9px; height: 9px; border-radius: 50%; flex: none; }
  .ld-marca { display: inline-flex; align-items: center; gap: 10px; border: 0; padding: 0; background: transparent; color: var(--texto); font-weight: 700; font-size: 13.5px; text-align: left; cursor: pointer; }
  .ld-marca:hover { color: var(--acento); text-decoration: underline; }
  .ld-marca .m-logo, .ld-marca .m-sigla { flex: none; width: 46px; height: 26px; min-width: 0; padding: 4px 6px; border-radius: 7px; font-size: 11px; }
  .ld-marca .m-logo img { max-width: 100%; max-height: 100%; }
  .ld-tabm td { vertical-align: middle; }
  .ld-sem { margin: 8px 0 0; color: var(--cinza); font-size: 12.5px; }
  .ld-aviso { background: #FFF6E0; border: 1px solid #F3D38B; color: #6B4A00; border-radius: 12px; padding: 8px 12px; font-size: 13.5px; }
''')
t('''    .ld-cp-l .ld-enc { display: none; }
''', '''    .ld-cp-l .ld-enc, .ld-tabm .ld-enc { display: none; }
''')
# ---- menu e tela
i = s.index('<button type="button" class="lat-item" id="latClientes"')
s = s[:i] + '''<button type="button" class="lat-item" data-ir="leads"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-3.6-.8L3 21l1.9-5.4a8.4 8.4 0 1 1 16.1-4.1z"/><path d="M8.5 11.5h7"/></svg><span class="lat-rot">Leads</span></button>
      ''' + s[i:]
t('''    <!-- Verba aprovada pela diretoria (23/12) -->
''', '''    <!-- Leads de todas as marcas (29/12): usa o mesmo quadro #leads da tela da marca -->
    <section id="telaLeads" hidden></section>

    <!-- Verba aprovada pela diretoria (23/12) -->
''')
# ---- navegação
t('$("telaDiretoria").hidden = t !== "diretoria";', '$("telaDiretoria").hidden = t !== "diretoria"; $("telaLeads").hidden = t !== "leads";')
t('b.dataset.ir === "diretoria" ? irDiretoria() : irInicio()', 'b.dataset.ir === "diretoria" ? irDiretoria() : b.dataset.ir === "leads" ? irLeads() : irInicio()')
t('  if (h === "diretoria") return irDiretoria();\n', '  if (h === "diretoria") return irDiretoria();\n  if (h === "leads") return irLeads();\n')
# ---- estado e entrada
t('itens: [], carregando: false, pedido: 0, abertas: new Set() };', 'itens: [], carregando: false, pedido: 0, abertas: new Set(), geral: false, partes: [], sem: new Set(), tudoLojas: false, tudoCamps: false };\nconst ldTodas = () => ld.geral && !ld.marca, ldMarca = (id) => marcas.find((m) => m.id === id) || {};')
t('''function abrirLeads() {
  if (ld.marca !== atual.id) { ld.marca = atual.id; ld.loja = ""; ld.dados = null; ld.itens = []; }
''', '''// Página "Leads" do menu: todas as marcas, sempre abre em Este mês
function irLeads() {
  mostrar("leads"); $("telaLeads").append($("leads")); $("leads").hidden = false;
  $("titulo").textContent = "Leads"; $("subtitulo").textContent = "Tráfego pago de todas as marcas";
  history.replaceState(null, "", "#leads");
  Object.assign(ld, { geral: true, marca: "", per: "mes", loja: "", origem: "todas", dados: null, itens: [], partes: [], tudoLojas: false, tudoCamps: false }); ld.abertas.clear();
  desenharLeadsBase(); carregarLeads(true);
}
function ldFiltrarMarca(id) {
  Object.assign(ld, { marca: id, loja: "", dados: null, itens: [], partes: [], tudoLojas: false, tudoCamps: false }); ld.abertas.clear();
  desenharLeadsBase(); carregarLeads(true); window.scrollTo(0, 0);
}
function abrirLeads() {
  if (!$("telaMarca").contains($("leads"))) $("telaMarca").append($("leads"));
  if (ld.geral || ld.marca !== atual.id) { ld.geral = false; ld.marca = atual.id; ld.loja = ""; ld.dados = null; ld.itens = []; }
''')
# ---- filtros
t('''<label class="rot">Loja<select id="ldLoja"''', '''${ld.geral ? `<label class="rot">Marca<select id="ldMarca" class="campo"><option value="">Todas as marcas</option>${ativas().map((m) => `<option value="${esc(m.id)}"${m.id === ld.marca ? " selected" : ""}>${esc(m.nome)}${ld.sem.has(m.id) ? " (sem rastreio)" : ""}</option>`).join("")}</select></label>` : ""}
      <label class="rot">Loja<select id="ldLoja"''')
# ---- leitura
a = s.index("async function carregarLeads(doZero, fresco) {"); b = s.index("function ldSomar() {")
s = s[:a] + '''async function ldPedir(marca, offset, fresco) {
  const [de, ate] = ldIntervalo(), q = new URLSearchParams({ marca, de, ate, origem: ld.origem, offset, limite: LD_POR_PAGINA });
  if (ld.loja) q.set("loja", ld.loja);
  if (fresco) q.set("fresco", "1");
  const r = await fetch(`${CONFIG.apiLeads}/leads?${q}`, { headers: { Authorization: `Bearer ${token.get() || ""}` } });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { sair(); throw new Error(j.erro || "Sessão expirada"); }
  if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`);
  return j;
}
// Todas as marcas: uma leitura por marca, somadas aqui. fila = leads já lidos e ainda não mostrados de cada marca.
async function ldLerTodas(doZero, fresco) {
  if (doZero) {
    const ms = ativas(), rs = await Promise.allSettled(ms.map((m) => ldPedir(m.id, 0, fresco && !ld.sem.has(m.id))));
    if (rs.length && rs.every((r) => r.status === "rejected")) throw rs[0].reason;
    return ms.map((m, i) => { const j = rs[i].value; return { m, j, erro: rs[i].reason?.message || "", fila: [...(j?.itens || [])], lidos: j?.itens?.length || 0, total: j?.total_itens || 0 }; });
  }
  return Promise.all(ld.partes.map(async (p) => {
    if (p.fila.length >= LD_POR_PAGINA || p.lidos >= p.total) return { ...p, fila: [...p.fila] };
    const mais = (await ldPedir(p.m.id, p.lidos)).itens || [];
    return { ...p, fila: p.fila.concat(mais), lidos: mais.length ? p.lidos + mais.length : p.total };
  }));
}
function ldTirar(partes, n) { // os n mais recentes entre as marcas
  const saida = [];
  while (saida.length < n) {
    const p = partes.reduce((x, y) => (y.fila.length && (!x || y.fila[0].entrada > x.fila[0].entrada) ? y : x), null);
    if (!p) break;
    saida.push({ ...p.fila.shift(), marca: p.m.id });
  }
  return saida;
}
function ldJuntar(partes) {
  const [de, ate] = ldIntervalo(), ok = partes.filter((p) => p.j?.ligado), junta = (c) => ok.flatMap((p) => (p.j[c] || []).map((r) => ({ ...r, marca: p.m.id })));
  return {
    ligado: true, periodo: { de, ate }, marcas: ok.map((p) => p.m.id), falhou: partes.filter((p) => p.erro).map((p) => p.m.nome), semRastreio: partes.filter((p) => p.j && !p.j.ligado).map((p) => p.m.nome),
    lojas: [...new Set(ok.flatMap((p) => p.j.lojas || []))].sort((x, y) => x.localeCompare(y, "pt-BR")),
    totais: junta("totais"), cliques: junta("cliques"), por_loja: junta("por_loja"), por_campanha: junta("por_campanha").sort((x, y) => y.n - x.n), total_itens: ok.reduce((n, p) => n + p.total, 0),
  };
}
async function carregarLeads(doZero, fresco) {
  const meu = ++ld.pedido, todas = ldTodas(); ld.carregando = true;
  if (doZero && $("ldCorpo") && !ld.dados) $("ldCorpo").innerHTML = `<div class="vazio">Carregando os leads${todas ? " de todas as marcas" : ""}…</div>`;
  if ($("ldMais")) $("ldMais").disabled = true;
  if (fresco && $("ldAtualizar")) { $("ldAtualizar").disabled = true; $("ldAtualizar").textContent = "Atualizando…"; }
  try {
    const r = todas ? await ldLerTodas(doZero, fresco) : await ldPedir(ld.marca, doZero ? 0 : ld.itens.length, fresco);
    if (meu !== ld.pedido || !(tela === "leads" || (tela === "marca" && platAtual === "leads"))) return;
    const chave = () => `${(ld.dados?.lojas || []).join("|")}#${[...ld.sem].join("|")}`, antes = chave();
    if (todas) {
      ld.partes = r; for (const p of r) if (p.j) p.j.ligado ? ld.sem.delete(p.m.id) : ld.sem.add(p.m.id);
      const novos = ldTirar(r, LD_POR_PAGINA); ld.itens = doZero ? novos : ld.itens.concat(novos);
      if (doZero) ld.dados = ldJuntar(r);
    } else { ld.dados = r; ld.itens = doZero ? r.itens || [] : ld.itens.concat(r.itens || []); }
    if (chave() !== antes) desenharLeadsBase();
    desenharLeads();
  } catch (e) {
    if (meu !== ld.pedido) return;
    if ($("ldCorpo")) $("ldCorpo").innerHTML = `<div class="vazio">Não carregou: ${esc(e.message)}</div>`;
  } finally { if (meu === ld.pedido) { ld.carregando = false; if ($("ldAtualizar")) { $("ldAtualizar").disabled = false; $("ldAtualizar").textContent = "↻ Atualizar"; } } }
}
''' + s[b:]
# ---- somas por marca e por loja
t("porOrig: {}, porLoja: {} };", "porOrig: {}, porLoja: {}, porMarca: {} };")
t('''    const po = t.porOrig[r.origem]; po.leads += n; po.encerradas += +r.encerradas || 0; po.vendas += +r.vendas || 0;
''', '''    const po = t.porOrig[r.origem]; po.leads += n; po.encerradas += +r.encerradas || 0; po.vendas += +r.vendas || 0;
    if (r.marca) { const pm = (t.porMarca[r.marca] ||= { leads: 0, google: 0, meta: 0, encerradas: 0, vendas: 0 }); pm.leads += n; pm[r.origem === "google" ? "google" : "meta"] += n; pm.encerradas += +r.encerradas || 0; pm.vendas += +r.vendas || 0; }
''')
t('''const l = (t.porLoja[r.loja || "—"] ||= { leads: 0,''', '''const l = (t.porLoja[`${r.marca || ""}|${r.loja || "—"}`] ||= { nome: r.loja || "—", marca: r.marca, leads: 0,''')
# ---- desenho
t('</b>. Hoje ele funciona na Toyota.</div>`; return; }', '</b>.</div>`; return; }')
t('''  const t = ldSomar();
  $("ldEm")''', '''  const t = ldSomar(), todas = ldTodas();
  $("ldEm")''')
t('''  const lojas = Object.entries(t.porLoja).sort((a, b) => b[1].leads - a[1].leads);
''', '''  const LIM = 12, lojasTodas = Object.values(t.porLoja).sort((a, b) => b.leads - a.leads), lojas = todas && !ld.tudoLojas ? lojasTodas.slice(0, LIM) : lojasTodas;
''')
t('<div class="ld-caixa"><h3>Por loja</h3><div class="ld-rolar">', '<div class="ld-caixa"><div class="ld-cab-caixa"><h3>Por loja</h3>${todas && lojasTodas.length > LIM ? `<button type="button" class="ld-mini" data-ld-tudo="tudoLojas">${ld.tudoLojas ? `Mostrar só ${LIM}` : `Mostrar todas (${lojasTodas.length})`}</button>` : ""}</div><div class="ld-rolar">')
t('${lojas.map(([l, v]) => `<tr><td>${esc(l)}</td>', '${lojas.map((v) => `<tr><td>${esc(v.nome)}${todas ? ` <span class="ld-de">· ${esc(ldMarca(v.marca).nome || "")}</span>` : ""}</td>')
t('''  const camps = d.por_campanha || [];
''', '''  const pmarcas = todas ? d.marcas.map((id) => [ldMarca(id), t.porMarca[id] || { leads: 0, google: 0, meta: 0, encerradas: 0, vendas: 0 }]).sort((a, b) => b[1].leads - a[1].leads) : [];
  const tabMarcas = todas ? `<div class="ld-caixa"><h3>Por marca</h3>${pmarcas.length ? `<div class="ld-rolar"><table class="ld-tab ld-tabm"><thead><tr><th>Marca</th><th class="n">Leads</th><th class="n">Google</th><th class="n">Meta</th><th class="n ld-enc">Encerradas</th><th class="n">Vendas</th></tr></thead><tbody>${pmarcas.map(([m, v]) => `<tr><td><button type="button" class="ld-marca" data-ld-marca="${esc(m.id)}" title="Ver só ${esc(m.nome)}">${quadroLogo(m)}<span>${esc(m.nome)}</span></button></td><td class="n"><b>${fNum.format(v.leads)}</b></td><td class="n">${fNum.format(v.google)}</td><td class="n">${fNum.format(v.meta)}</td><td class="n ld-enc">${fNum.format(v.encerradas)}</td><td class="n">${fNum.format(v.vendas)}</td></tr>`).join("")}</tbody></table></div>` : ""}${d.semRastreio.length ? `<p class="ld-sem">Ainda sem rastreio de leads: ${d.semRastreio.map(esc).join(", ")}.</p>` : ""}</div>` : "";
  const campsTodas = d.por_campanha || [], camps = todas && !ld.tudoCamps ? campsTodas.slice(0, LIM) : campsTodas, ck = (c) => `${c.marca ? `${c.marca}|` : ""}${c.plataforma}|${c.campanha}`;
''')
t('camps.every((c) => ld.abertas.has(c.plataforma + "|" + c.campanha))', 'camps.every((c) => ld.abertas.has(ck(c)))')
t('const k = c.plataforma + "|" + c.campanha, cor', 'const k = ck(c), cor')
t('<small>${c.plataforma === "google" ? "Google Ads" : "Meta"} · ', '<small>${todas ? `${esc(ldMarca(c.marca).nome || "")} · ` : ""}${c.plataforma === "google" ? "Google Ads" : "Meta"} · ')
t('''        }).join("")}
      </div>` : `<div class="vazio">Nenhuma campanha com leads no período.</div>`}''', '''        }).join("")}
      </div>${todas && campsTodas.length > LIM ? `<div class="ld-mais"><button class="btn-sec" type="button" data-ld-tudo="tudoCamps">${ld.tudoCamps ? `Mostrar só as ${LIM} maiores` : `Mostrar todas as ${campsTodas.length} campanhas`}</button></div>` : ""}` : `<div class="vazio">Nenhuma campanha com leads no período.</div>`}''')
t('<div class="a-loj">${esc(i.loja || "—")}', '<div class="a-loj">${todas ? `<span class="ld-mk"><i style="background:${esc(ldMarca(i.marca).cor || "#9AA4B2")}"></i>${esc(ldMarca(i.marca).nome || "")}</span>` : ""}${esc(i.loja || "—")}')
t('<div>Entrada</div><div>Loja</div>', '<div>Entrada</div><div>${todas ? "Marca e loja" : "Loja"}</div>')
a = s.index('    <div class="ld-dupla">\n      <div class="ld-caixa"><h3>Por origem</h3>'); b = s.index("      ${tabLojas}\n    </div>", a)
orig = s[a:b].replace('    <div class="ld-dupla">\n      ', "").rstrip("\n")
s = s[:a] + '    <div class="ld-dupla">\n      ${todas ? `<div class="ld-pilha">${tabMarcas}` : ""}' + orig + '${todas ? "</div>" : ""}\n' + s[b:]
t('''  $("ldCorpo").innerHTML = `<div class="leads">
    ${blocos}''', '''  $("ldCorpo").innerHTML = `<div class="leads">
    ${d.falhou?.length ? `<div class="ld-aviso"><b>${d.falhou.map(esc).join(", ")}</b> não carreg${d.falhou.length > 1 ? "aram" : "ou"} agora, então os totais abaixo estão sem ${d.falhou.length > 1 ? "essas marcas" : "essa marca"}. Clique em Atualizar para tentar de novo.</div>` : ""}
    ${blocos}''')
t('Rastreio desde 17/12/2026 (Meta mensagem) e 22/12/2026 (site).</p>', '${todas ? "Cada marca conta a partir do dia em que o rastreio dela foi ligado (a primeira foi a Toyota, em 17/12/2026)." : "Rastreio desde 17/12/2026 (Meta mensagem) e 22/12/2026 (site)."}</p>')
# ---- cliques
t('''  else if (e.target.closest("#ldMais")) carregarLeads(false);
''', '''  else if (e.target.closest("[data-ld-marca]")) ldFiltrarMarca(e.target.closest("[data-ld-marca]").dataset.ldMarca);
  else if (e.target.closest("[data-ld-tudo]")) { const k = e.target.closest("[data-ld-tudo]").dataset.ldTudo; ld[k] = !ld[k]; desenharLeads(); }
  else if (e.target.closest("#ldMais")) carregarLeads(false);
''')
t('''  else if (e.target.id === "ldLoja") {''', '''  else if (e.target.id === "ldMarca") ldFiltrarMarca(e.target.value);
  else if (e.target.id === "ldLoja") {''')
open(arq, "w", encoding="utf-8").write(s); print("ok")
