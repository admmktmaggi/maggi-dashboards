#!/usr/bin/env python3
"""29/12 (opção 2, escolhida pelo Murilo): logos do menu 2 por linha e menu mais fino (222 px).
Tela baixa (até 840 px de altura): 3 por linha, compacto, para caber sem rolar.
Uso: python3 menu_2col.py <painel/index.html>"""
import sys
arq = sys.argv[1]; s = open(arq, encoding="utf-8").read()
if "var(--lin, 7)" in s: print("já tem"); sys.exit()
def t(a, b, n=1):
    global s
    assert s.count(a) == n, (s.count(a), a[:90]); s = s.replace(a, b)
t("grid-template-columns: 248px minmax(0, 1fr); min-height: 100dvh;", "grid-template-columns: 222px minmax(0, 1fr); min-height: 100dvh;")
t("  .lat-nav { display: grid; gap: 4px; align-content: start; flex: 1; }", "  .lat-nav { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; align-content: start; flex: 1; }")
t("  .lat-lista { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 9px; padding: 2px 3px 4px; }", "  .lat-lista { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; padding: 4px 4px 6px; } /* a altura do logo se ajusta à tela para o menu caber sem rolar (--lin = linhas de logos) */")
t("minmax(0, 1fr); height: 48px; padding: 4px; border: 0; border-radius: 13px;", "minmax(0, 1fr); height: clamp(46px, calc((100dvh - 428px) / var(--lin, 7) - 12px), 64px); padding: 4px; border: 0; border-radius: 13px;")
t("min-height: 0; padding: 6px 7px; border-radius: 9px;", "min-height: 0; padding: 7px 12px; border-radius: 10px;")
t("  .lat-vazio {", """  @media (min-width: 901px) {
    .lateral { padding-left: 11px; padding-right: 11px; }
    .lat-item { padding: 0 9px; gap: 8px; font-size: 14.5px; white-space: nowrap; } .lat-item svg { width: 17px; height: 17px; }
    .lat-item .lat-badge { min-width: 18px; padding: 0 5px; font-size: 11px; }
  }
  @media (max-height: 840px) {
    .lateral { gap: 12px; padding-top: 14px; padding-bottom: 10px; } .lat-logo { height: 38px; }
    .lat-lista { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; } .lat-lg { height: 42px; padding: 3px; } .lat-lg .m-logo { padding: 5px 7px; }
  }
  .lat-vazio {""")
t('  const lista = ativas(); $("latCont").textContent = lista.length || "";', '  const lista = ativas(); $("latCont").textContent = lista.length || ""; $("latLista").style.setProperty("--lin", Math.max(1, Math.ceil(lista.length / 2)));')
open(arq, "w", encoding="utf-8").write(s); print("ok")
