#!/usr/bin/env python3
"""29/12 (opção B, aprovada pelo Murilo): logos das marcas no menu da esquerda no lugar da lista de nomes.
Contorno vermelho + número = tem notificação; passar o mouse mostra quais. A largura do menu não muda.
Uso: python3 menu_logos.py <painel/index.html>"""
import re, sys
arq = sys.argv[1]; s = open(arq, encoding="utf-8").read()
if "lat-lg" in s: print("já tem"); sys.exit()
def t(a, b, n=1):
    global s
    assert s.count(a) == n, (s.count(a), a[:90]); s = s.replace(a, b)
t("  .lat-clientes { display: grid; gap: 6px; padding: 2px 0 6px 12px; }", "  .lat-clientes { display: grid; gap: 6px; padding: 6px 0; }")
t("  .lat-lista { display: grid; gap: 2px; }\n", "  .lat-lista { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 9px; padding: 2px 3px 4px; }\n")
a = s.index("  .lat-cli { display: flex;"); b = s.index("  .lat-vazio {")
s = s[:a] + '''  .lat-lg { position: relative; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); height: 48px; padding: 4px; border: 0; border-radius: 13px; background: transparent; cursor: pointer; transition: transform .12s; }
  .lat-lg .m-logo, .lat-lg .m-sigla { width: 100%; height: 100%; min-width: 0; min-height: 0; padding: 6px 7px; border-radius: 9px; overflow: hidden; grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
  .lat-lg .m-logo img { width: 100%; height: 100%; min-height: 0; } .lat-lg .m-sigla { padding: 0; font-size: 15px; }
  .lat-lg:hover { transform: translateY(-1px); } .lat-lg:hover .m-logo { filter: brightness(1.08); }
  .lat-lg.tem { box-shadow: 0 0 0 2px var(--ruim); }
  .lat-lg.atual { box-shadow: 0 0 0 2px var(--acento); background: var(--acento-suave); }
  .lat-lg.tem.atual { box-shadow: 0 0 0 2px var(--ruim), 0 0 0 4.5px var(--acento); }
  .lat-lg:focus-visible { outline: 2px solid var(--acento); outline-offset: 3px; }
  .lat-badge { flex: none; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px; display: grid; place-items: center; font-size: 11.5px; font-weight: 800; background: #F5A623; color: #3D2600; }
  .lat-badge.er { background: var(--ruim); color: #fff; }
  .lat-lg .lat-badge { position: absolute; top: -7px; right: -7px; min-width: 18px; height: 18px; padding: 0 5px; font-size: 11px; border: 1.5px solid var(--sup); }
  .lat-dica { position: fixed; z-index: 46; max-width: 340px; padding: 10px 14px; border-radius: 12px; border: 1px solid var(--linha); background: var(--sup); box-shadow: 0 10px 28px rgba(16,24,40,.18); font-size: 13.5px; line-height: 1.4; pointer-events: none; }
  .lat-dica[hidden] { display: none; }
  .lat-dica b { display: block; } .lat-dica span { display: flex; gap: 8px; margin-top: 5px; } .lat-dica i { flex: none; width: 8px; height: 8px; margin-top: 6px; border-radius: 50%; background: #F5A623; } .lat-dica i.er { background: var(--ruim); } .lat-dica small { display: block; margin-top: 5px; color: var(--cinza); }
''' + s[b:]
s, n = re.subn(r'  \.lat-sel \{[^\n]*\n', '', s, count=1); assert n == 1
s, n = re.subn(r' *<select class="lat-sel" id="latFiltro".*?</select>\n', '', s, count=1); assert n == 1
t('  <div class="lat-fundo" id="latFundo" hidden></div>\n', '  <div class="lat-fundo" id="latFundo" hidden></div>\n  <div class="lat-dica" id="latDica" role="tooltip" hidden></div>\n')
t('let filtroLat = "ativas";\n', '')
a = s.index('  const lista = marcas.filter((m) => filtroLat'); b = s.index('\n}\n', a)
s = s[:a] + '''  // Um logo por marca: contorno vermelho e número quando há notificação; as fora do painel ficam em Gerenciar marcas
  const lista = ativas(); $("latCont").textContent = lista.length || "";
  const html = lista.length ? lista.map((m) => {
    const n = pendencias(m).length, eh = tela === "marca" && atual?.id === m.id;
    return `<button type="button" class="lat-lg${n ? " tem" : ""}${eh ? " atual" : ""}" data-cli="${esc(m.id)}" style="--cor:${esc(m.cor || "#4C5155")}" aria-label="${esc(m.nome)}${n ? `, ${n} notificaç${n > 1 ? "ões" : "ão"}` : ""}"${eh ? ' aria-current="page"' : ""}>${quadroLogo(m)}${n ? `<span class="lat-badge er">${n}</span>` : ""}</button>`;
  }).join("") : `<p class="lat-vazio" style="grid-column:1/-1">${marcas.length ? "Nenhuma marca ligada no painel." : "Nenhuma marca ainda."}</p>`;
  if ($("latLista")._h !== html) { $("latLista").innerHTML = html; $("latLista")._h = html; esconderDica(); } // só redesenha se mudou (os logos não piscam)''' + s[b:]
t('$("latFiltro").addEventListener("change", (e) => { filtroLat = e.target.value; desenharLateral(); });\n', '''// Passar o mouse (ou o Tab) no logo: nome da marca e as notificações dela, ao lado do menu para não cobrir os outros logos
let dicaClicada = ""; // acabou de clicar: o aviso só volta quando o mouse sair do logo
function esconderDica() { if ($("latDica")) $("latDica").hidden = true; }
function mostrarDica(b) {
  const m = marcas.find((x) => x.id === b.dataset.cli), d = $("latDica"); if (!m) return;
  const L = pendencias(m).sort((x, y) => (y.nivel === "er") - (x.nivel === "er"));
  d.innerHTML = `<b>${esc(m.nome)}</b>${L.slice(0, 6).map((a) => `<span><i class="${a.nivel === "er" ? "er" : ""}"></i>${esc(a.rotulo)}</span>`).join("")}${L.length > 6 ? `<small>e mais ${L.length - 6}</small>` : ""}`;
  d.hidden = false;
  const r = b.getBoundingClientRect(), y = r.top + r.height / 2 - d.offsetHeight / 2;
  d.style.left = `${$("lateral").getBoundingClientRect().right + 8}px`; d.style.top = `${Math.max(8, Math.min(y, innerHeight - d.offsetHeight - 8))}px`;
}
if (matchMedia("(hover: hover)").matches) {
  $("latLista").addEventListener("mouseover", (e) => { const b = e.target.closest("[data-cli]"); if (!b) return esconderDica(); if (b.dataset.cli !== dicaClicada) { dicaClicada = ""; mostrarDica(b); } });
  $("latLista").addEventListener("mouseleave", () => { dicaClicada = ""; esconderDica(); });
}
$("latLista").addEventListener("focusin", (e) => { if (e.target.matches("[data-cli]:focus-visible") && innerWidth > 900) mostrarDica(e.target); });
$("latLista").addEventListener("focusout", esconderDica);
$("latLista").addEventListener("click", (e) => { dicaClicada = e.target.closest("[data-cli]")?.dataset.cli || ""; esconderDica(); }, true);
$("lateral").addEventListener("scroll", esconderDica, { passive: true });
''')
t('''  desenharSino(); desenharCampTopo();
  window.scrollTo(0, 0);
}''', '''  desenharSino(); desenharCampTopo(); if (t !== "marca") desenharLateral(); // tira o destaque da marca que estava aberta
  window.scrollTo(0, 0);
}''')
assert "latFiltro" not in s and "filtroLat" not in s
open(arq, "w", encoding="utf-8").write(s); print("ok")
