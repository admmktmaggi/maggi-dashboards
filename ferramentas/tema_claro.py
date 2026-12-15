#!/usr/bin/env python3
"""Deixa um modelo de dashboard (google.html ou meta.html) no tema claro da Empresas Maggi.

Uso:
  python3 tema_claro.py MODELO.html SAIDA.html

O que faz:
  - acrescenta, no fim do <style>, um bloco "Tema claro" que troca as variáveis de cor
    (fundo branco, texto escuro, azul #1473E6) e acerta o que tinha cor escura fixa;
  - troca as cores fixas dos gráficos e do mapa no JavaScript (grade, legendas, balão,
    escala do mapa, linha de conversões que era branca).
Layout, seções e lógica não mudam. Pode rodar de novo: se o arquivo já estiver claro, não faz nada.
"""
import sys

MARCA = "<!-- tema: claro -->"

CSS = """
  /* ================= Tema claro (Empresas Maggi): fundo branco, texto escuro, azul #1473E6 ================= */
  :root {
    --noite: #F3F5F9; --grafite: #FFFFFF; --grafite-2: #F1F4F9; --linha: #E1E6EE;
    --ouro: #1473E6; --ouro-claro: #0F5FC2; --ouro-profundo: #0B4A99;
    --branco: #171717; --cinza: #5B6676; --bom: #0B8043; --ruim: #D93025;
  }
  body { background: var(--noite); color: var(--branco); }
  .cartao, .resumo { box-shadow: 0 1px 2px rgba(16,24,40,.05), 0 1px 3px rgba(16,24,40,.04); }
  .cartao { background-image: none; }
  .resumo { background: #FFFFFF; }
  .resumo::before { background: linear-gradient(180deg, #5FA2F2, #1473E6 45%, #0B4A99); }
  .chip:hover, .ev-met:hover { border-color: #B9C6D8; }
  .chip[aria-pressed="true"], .personalizado button { color: #FFFFFF; background: #1473E6; border-color: #1473E6; box-shadow: 0 4px 14px rgba(20,115,230,.25); }
  .personalizado button:hover { box-shadow: 0 6px 18px rgba(20,115,230,.32); }
  .personalizado input { color-scheme: light; }
  .alternar button[aria-pressed="true"] { background: #E8F1FD; color: #0F5FC2; box-shadow: inset 0 0 0 1px rgba(20,115,230,.45); }
  @media (hover: hover) {
    .cartao:hover, .resumo:hover { background-color: #FFFFFF; border-color: rgba(20,115,230,.45); box-shadow: 0 12px 28px -14px rgba(16,24,40,.25), 0 0 0 1px rgba(20,115,230,.10); }
    .resumo:hover { background: #FFFFFF; }
    .cartao:hover .rotulo, .cartao:hover .etapa .desc { color: var(--cinza); }
  }
  .kpi::before { box-shadow: none; opacity: 1; }
  .kpi .valor, .etapa.final .num, .kpi.saldo .valor, .kpi.saldo.baixo .valor { text-shadow: none; }
  .barra i { box-shadow: none; background: linear-gradient(90deg, #0B4A99, #1473E6 60%, #5FA2F2); }
  .ajuda button, .ev-met .ev-check { border-color: #9AA4B2; }
  .ajuda .balao, .dica-mapa { background: #FFFFFF; color: #171717; border-color: #C9D6E8; box-shadow: 0 10px 28px rgba(16,24,40,.14); }
  .ev-met[aria-pressed="true"] { background: #EEF4FD; }
  .ev-met[aria-pressed="true"] .ev-check::after { border-color: #FFFFFF; }
  .selo-ativo { border-color: #D5DEEA; }
  .orcamento { background: #F7F9FC; }
  .orcamento.acima .orc-pct { color: #A15C00; }
  .escala i { background: linear-gradient(90deg, #DCE8F8, #78AAF0, #1473E6, #0B4A99); }
  .serp, .post { border: 1px solid #E1E6EE; }
  .vb-barra { background: #E6EBF2; }
  .vb-barra .vb-ideal { background: rgba(23,23,23,.35); }
  .vb-barra .vb-alvo { background: #171717; opacity: .7; }
  .posicao, .erro-tela button { color: #FFFFFF; }
  .mapa-cartao path { stroke: #FFFFFF; }
  .mapa-cartao path.sel { stroke: #171717; }
  .aviso { box-shadow: none; background: #EEF4FD; color: #0B4A99; }
  .tabela-wrap { scrollbar-color: rgba(20,115,230,.35) transparent; }
  .tag, .selo-ativo { box-shadow: none; }
  .credito-mapa { color: #7A8494; }
  /* Visão do gestor no tema claro */
  .g-modal { box-shadow: 0 24px 60px rgba(16,24,40,.22); }
  .g-modal::backdrop { background: rgba(15,23,42,.45); }
  .g-campo input, .g-campo select, .g-campo textarea { color-scheme: light; background: #F7F9FC; }
  .qs.med { color: #A15C00; }
"""

# (antes, depois, quantas vezes no mínimo) — só no JavaScript
JS = [
    ('Chart.defaults.color = "#A3A8B5"', 'Chart.defaults.color = "#5B6676"', 1),
    ('Chart.defaults.borderColor = "#2C303C"', 'Chart.defaults.borderColor = "#E1E6EE"', 1),
    ('backgroundColor: "#0F1320", borderColor: "#054F95", borderWidth: 1,',
     'backgroundColor: "#FFFFFF", borderColor: "#C9D6E8", borderWidth: 1, titleColor: "#171717", bodyColor: "#3C4654", footerColor: "#1473E6",', 1),
    ('footerColor: "#57A0FF"', 'footerColor: "#1473E6"', 0),
    ('grid: { color: "#232733"', 'grid: { color: "#EDF1F6"', 1),
    ('return "#232733"', 'return "#E6EBF2"', 1),
    (': "#232733"', ': "#E6EBF2"', 0),
    ('[[58, 50, 32], [158, 104, 29], [214, 164, 58], [242, 207, 107]]', '[[214, 229, 248], [120, 170, 240], [20, 115, 230], [11, 74, 153]]', 1),
    ('cor: "#FFFFFF"', 'cor: "#171717"', 1),
    ('cor: "#E9C46A"', 'cor: "#C99A06"', 0),
    ('ctx.fillStyle = "rgba(255,255,255,.035)"', 'ctx.fillStyle = "rgba(16,24,40,.035)"', 1),
    ('ctx.strokeStyle = "rgba(255,255,255,.25)"', 'ctx.strokeStyle = "rgba(16,24,40,.25)"', 1),
    ('pointHoverBorderColor: "#0A0E1A"', 'pointHoverBorderColor: "#FFFFFF"', 1),
    ('"#3A3F4D"', '"#D5DEEA"', 1),
    ('"#095CAB"', '"#78AAF0"', 0),
    ('background:#E9C46A', 'background:#C99A06', 0),
]


def aplicar(texto):
    if MARCA in texto:
        return texto, ["já estava no tema claro"]
    fim_css = texto.index("</style>")
    css, js = texto[:fim_css], texto[fim_css:]
    avisos = []
    for antes, depois, minimo in JS:
        n = js.count(antes)
        if n < minimo:
            avisos.append(f"não achei: {antes[:60]}")
        js = js.replace(antes, depois)
    texto = css + CSS + js
    texto = texto.replace("<head>", "<head>\n" + MARCA, 1)
    texto = texto.replace('<meta name="viewport"', '<meta name="theme-color" content="#F3F5F9">\n<meta name="viewport"', 1)
    return texto, avisos


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    novo, avisos = aplicar(open(sys.argv[1], encoding="utf-8").read())
    open(sys.argv[2], "w", encoding="utf-8").write(novo)
    print("ok ->", sys.argv[2], *(f"\n  aviso: {a}" for a in avisos))
