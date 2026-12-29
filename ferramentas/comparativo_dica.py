#!/usr/bin/env python3
"""29/12 (pedido do Murilo): Verba × resultado mostra a verba em R$ e os leads ao passar o mouse; sai o "barra menor é melhor".
Uso: python3 comparativo_dica.py <painel/index.html>"""
import sys
arq = sys.argv[1]; s = open(arq, encoding="utf-8").read()
if "cpDica" in s: print("já tem"); sys.exit()
def t(a, b, n=1):
    global s
    assert s.count(a) == n, (s.count(a), a[:90]); s = s.replace(a, b)
t('<h3>Meta × Google: custo por lead</h3><small>barra menor é melhor</small>', '<h3>Meta × Google: custo por lead</h3>')
t('Ponto preto à direita do cinza: a marca traz mais leads do que a parte da verba que recebe.', 'De tudo o que foi investido e de todos os leads, quanto é de cada marca. Preto à direita do cinza: rende mais que a média. À esquerda: rende menos.')
t('<div class="cx-d" title="${esc(d.x.m.nome)}: ${P(d.a)} da verba, ${P(d.b)} dos leads">', '<div class="cx-d" data-cp-d="${esc(d.x.m.id)}" tabindex="0">')
t('  const html = `<div class="cx">\n', '''  // Dica do Verba × resultado: os números por trás dos dois pontos e o que a distância entre eles quer dizer
  CP.dica = Object.fromEntries(dd.map((d) => [d.x.m.id, `<b>${esc(d.x.m.nome)}</b><span><i style="background:#9AA6B8"></i><span>Verba: <strong>${fBRL.format(d.x.inv)}</strong><small>${P1(d.a)} de ${fBRL.format(T.inv)}</small></span></span><span><i style="background:var(--texto)"></i><span>Leads: <strong>${fNum.format(d.x.ld)}</strong><small>${P1(d.b)} de ${fNum.format(T.ld)}</small></span></span><p>Com essa verba, a média das marcas traria <strong>${fNum.format(d.x.inv / T.cpl)} leads</strong>. Aqui cada lead saiu por ${fBRL.format(d.x.cpl)}; a média é ${fBRL.format(T.cpl)}.</p>`]));
  const html = `<div class="cx">
''')
t('if ($("cpCorpo")._h !== html) {', 'if ($("cpCorpo")._h !== html) { cpEsconder();')
t('  <div class="lat-dica" id="latDica" role="tooltip" hidden></div>\n', '  <div class="lat-dica" id="latDica" role="tooltip" hidden></div>\n  <div class="lat-dica cp-dica" id="cpDica" role="tooltip" hidden></div>\n')
t('  .cx-dd { display: flex;', '''  .cx-d[data-cp-d] { border-radius: 8px; cursor: default; } .cx-d[data-cp-d]:hover { background: var(--sup2); } .cx-d[data-cp-d]:hover .e i { width: 14px; height: 14px; margin-left: -7px; top: calc(50% - 7px); } .cx-d[data-cp-d]:focus-visible { outline: 2px solid var(--acento); }
  .lat-dica.cp-dica { max-width: min(300px, calc(100vw - 24px)); } .cp-dica > span i { margin-top: 5px; } .cp-dica > span > span { display: block; margin: 0; } .cp-dica small { margin: 0; font-size: 12.5px; } .cp-dica p { margin: 9px 0 0; padding-top: 8px; border-top: 1px solid var(--linha); font-size: 13px; }
  .cx-dd { display: flex;''')
t('$("telaComparativo").addEventListener("change", (e) => {', '''function cpEsconder() { $("cpDica").hidden = true; }
function cpMostrar(l) {
  const d = $("cpDica"), h = CP.dica?.[l.dataset.cpD]; if (!h) return cpEsconder();
  if (d._h !== h) { d.innerHTML = h; d._h = h; } d.hidden = false;
  const ps = [...l.querySelectorAll(".e i")].map((i) => i.getBoundingClientRect()), r = l.getBoundingClientRect(), meio = (ps[0].left + ps[1].right) / 2;
  d.style.left = `${Math.max(12, Math.min(meio - d.offsetWidth / 2, innerWidth - d.offsetWidth - 12))}px`;
  d.style.top = `${r.top - d.offsetHeight - 6 > 70 ? r.top - d.offsetHeight - 6 : r.bottom + 6}px`; // sem espaço em cima (barra fixa do topo): abre embaixo
}
$("telaComparativo").addEventListener("mouseover", (e) => { const l = e.target.closest("[data-cp-d]"); l ? cpMostrar(l) : cpEsconder(); });
$("telaComparativo").addEventListener("mouseleave", cpEsconder);
$("telaComparativo").addEventListener("focusin", (e) => { const l = e.target.closest("[data-cp-d]"); if (l) cpMostrar(l); });
$("telaComparativo").addEventListener("focusout", cpEsconder);
window.addEventListener("scroll", cpEsconder, { passive: true });
$("telaComparativo").addEventListener("change", (e) => {''')
t('  desenharSino(); desenharCampTopo(); if (t !== "marca") desenharLateral();', '  cpEsconder(); desenharSino(); desenharCampTopo(); if (t !== "marca") desenharLateral();')
open(arq, "w", encoding="utf-8").write(s); print("ok")
