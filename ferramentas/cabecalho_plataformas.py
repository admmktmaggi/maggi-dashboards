# 28/12: Meta | Google | Leads no cabeçalho fixo da marca, cada um com cor própria, e sem "Abrir em nova aba".
import re, sys
CSS = '''  /* Plataformas no cabeçalho fixo da marca (28/12): cor própria para saber onde está mesmo rolando a página */
  .topo:has(.plats:not([hidden])) .topo-tit { flex: 0 1 auto; }
  .plats { flex: none; display: flex; gap: 8px; align-items: stretch; margin: 0 auto 0 10px; } .plats[hidden] { display: none; }
  .plats button { display: flex; align-items: center; gap: 9px; min-height: 48px; padding: 5px 14px 5px 7px; border-radius: 14px; border: 1px solid var(--linha); background: #fff; color: var(--cinza); text-align: left; cursor: pointer; position: relative; overflow: hidden; transition: border-color .15s, box-shadow .15s; }
  .plats .pl-ico { flex: none; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; background: var(--pl-suave); color: var(--pl); }
  .plats .pl-ico svg { width: 19px; height: 19px; }
  .plats .pl-tx { display: grid; gap: 3px; }
  .plats b { font-size: 14px; font-weight: 700; line-height: 1.15; white-space: nowrap; }
  .plats .pl-camp { display: flex; gap: 9px; font-size: 11px; line-height: 1.2; justify-self: start; margin-left: -1px; padding: 1px 7px; border-radius: 999px; background: var(--pl-suave); color: var(--texto); } .plats .pl-camp:empty { display: none; }
  .plats .pl-camp .camp-l { gap: 4px; font-size: 11px; color: inherit; cursor: inherit; justify-content: flex-start; } .plats .pl-camp .camp-pt { width: 8px; height: 8px; }
  .plats .pl-meta { --pl: #0866FF; --pl-suave: #E7F0FF; } .plats .pl-google { --pl: #202733; --pl-suave: #EEF0F3; } .plats .pl-leads { --pl: #0B8043; --pl-suave: #E6F4EA; } .plats .pl-organico { --pl: #C2267A; --pl-suave: #FCE8F3; }
  .plats button:hover { border-color: var(--pl); color: var(--pl); }
  .plats button[aria-pressed="true"] { background: var(--pl); border-color: transparent; color: #fff; box-shadow: 0 4px 14px -4px var(--pl); }
  .plats .pl-meta[aria-pressed="true"] { background: linear-gradient(120deg, #0866FF, #6A3DF0); }
  .plats button[aria-pressed="true"] .pl-ico { background: rgba(255,255,255,.18); color: #fff; }
  .plats button[aria-pressed="true"] .pl-camp { background: #fff; }
  .plats .pl-google[aria-pressed="true"]::after, .topo[data-plat-topo="google"]::after { background: linear-gradient(90deg, #4285F4 0 25%, #EA4335 25% 50%, #FBBC04 50% 75%, #34A853 75%); }
  .plats .pl-google[aria-pressed="true"]::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 3px; }
  .topo[data-plat-topo]::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 3px; pointer-events: none; }
  .topo[data-plat-topo="meta"]::after { background: linear-gradient(90deg, #0866FF, #6A3DF0); } .topo[data-plat-topo="leads"]::after { background: #0B8043; } .topo[data-plat-topo="organico"]::after { background: #C2267A; }
  @media (max-width: 1500px) { .atu-hora { max-width: 74px; text-align: right; line-height: 1.25; font-size: 12px; } }
  @media (max-width: 1120px) {
    .topo:has(.plats:not([hidden])) { flex-wrap: wrap; row-gap: 10px; } .topo:has(.plats:not([hidden])) .topo-tit { flex: 1 1 0; }
    .plats { order: 10; flex: 1 1 100%; margin: 0; } .plats button { flex: 1 1 0; } .plats .pl-leads { flex: 0 0 auto; }
  }
  @media (max-width: 560px) { .plats { gap: 6px; } .plats .pl-ico { display: none; } .plats button { padding: 5px 9px; min-height: 46px; justify-content: center; } .plats b { font-size: 13.5px; } .plats .pl-camp { gap: 6px; padding: 1px 6px; } }
'''
JS = '''const ICO_PLAT = {
  meta: '<path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.4 4.2 4.2 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  google: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.3-4.3"/>',
  leads: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M19 8v6M16 11h6"/>',
  organico: '<rect x="3.5" y="6.5" width="17" height="13" rx="3"/><circle cx="12" cy="13" r="3.5"/><path d="M8.5 6.5 10 4h4l1.5 2.5"/>',
};
const botaoPlat = (p, nome, dica) => `<button type="button" class="pl-${p}" data-plat="${p}" aria-pressed="${p === platAtual}"${dica ? ` title="${dica}"` : ""}><span class="pl-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICO_PLAT[p] || ""}</svg></span><span class="pl-tx"><b>${nome}</b><span class="pl-camp"></span></span></button>`;
// Só na tela da marca: mostra os botões e pinta a linha do cabeçalho com a cor da plataforma aberta
function marcarPlat() {
  const na = tela === "marca" && !!atual; $("abas").hidden = !na;
  if (na) { $("abas").querySelectorAll("[data-plat]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.plat === platAtual)); document.querySelector(".topo").dataset.platTopo = platAtual; }
  else delete document.querySelector(".topo").dataset.platTopo;
}
'''
CAMP = '''function desenharCampTopo() {
  // As bolinhas de VJ/VD/Pós ficam dentro do botão de cada plataforma (28/12)
  marcarPlat(); if (tela !== "marca" || !atual) return;
  for (const p of ["meta", "google"]) {
    const el = $("abas").querySelector(`[data-plat="${p}"] .pl-camp`); if (!el) continue;
    const html = atual[p] ? tiposDe(atual, p).map((t) => { const i = campInfo(atual, p, t); return `<span class="camp-l" title="${esc(i.dica)}">${t.rot}<span class="camp-pt${i.cls ? ` ${i.cls}` : ""}"></span></span>`; }).join("") : "";
    if (el._h !== html) { el.innerHTML = html; el._h = html; }
  }
}
'''
def um(s, x, y):
    if s.count(x) != 1: sys.exit(f"{s.count(x)}x: {x[:110]!r}")
    return s.replace(x, y)
for a in sys.argv[1:]:
    s = open(a, encoding="utf-8").read()
    if "botaoPlat" in s: sys.exit(a + ": já tem")
    i, f = s.index("  .abas { display: flex;"), s.index('  .abas button.aba-leads[aria-pressed="true"]::before'); f = s.index("\n", f) + 1; s = s[:i] + s[f:]
    s = um(s, "    .abas .btn-sec { margin-left: 0; }\n", "")
    i = s.index("  /* Campanhas no ar no cabeçalho da marca (23/12)"); f = s.index("  /* ===== Celular: tudo cabe na largura", i); s = s[:i] + CSS + "\n" + s[f:]
    s = um(s, '    <div class="tcamp" id="topoCamp" role="group" aria-label="Campanhas no ar por tipo" hidden></div>\n', '    <div class="plats" id="abas" role="group" aria-label="Plataforma do dash" hidden></div>\n')
    s = um(s, '      <div class="abas" id="abas"></div>\n', "")
    i, f = s.index("function desenharCampTopo() {"), s.index("function quadroCamp(m) {"); s = s[:i] + JS + CAMP + s[f:]
    i = s.index('  $("abas").innerHTML = ps.map('); f = s.index("\n", i) + 1
    s = s[:i] + '  $("abas").innerHTML = ps.map((p) => botaoPlat(p, NOME_PLAT[p])).join("") + botaoPlat("leads", "Leads", "Leads de tráfego pago que chegaram na Duotalk");\n' + s[f:]
    # as bolinhas são desenhadas depois de os botões existirem
    l = '  desenharCampTopo(); for (const p of ["meta", "google"]) if (m[p] && tiposDe(m, p).length) buscarCampanhas(m, p);\n'
    s = um(s, l, ""); s = um(s, 'que chegaram na Duotalk");\n', 'que chegaram na Duotalk");\n' + l)
    p = '    document.querySelectorAll("[data-plat]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.plat === platAtual));\n'
    s = um(s, p, "    marcarPlat();\n"); s = um(s, p[2:], "  marcarPlat();\n")
    s = um(s, ' $("leads").hidden = false; $("novaAba").hidden = true;', ' $("leads").hidden = false;')
    s = um(s, 'cole o link do dash.</div>`; $("novaAba").hidden = true; return; }', 'cole o link do dash.</div>`; return; }')
    s = um(s, '  $("novaAba").hidden = false; $("novaAba").href = cfg.url;\n', "")
    s = um(s, '$("abas").addEventListener("click", (e) => { const b = e.target.closest("[data-plat]"); if (b) { platAtual = b.dataset.plat; abrirDash(); } });',
      '$("abas").addEventListener("click", (e) => {\n  const b = e.target.closest("[data-plat]"); if (!b) return;\n  if (b.dataset.plat === platAtual) return window.scrollTo({ top: 0, behavior: "smooth" }); // já está nela: só volta ao começo\n  platAtual = b.dataset.plat; window.scrollTo(0, 0); abrirDash();\n});')
    assert "novaAba" not in s and "topoCamp" not in s and "tcamp" not in s
    open(a, "w", encoding="utf-8").write(s); print(a, "ok")
