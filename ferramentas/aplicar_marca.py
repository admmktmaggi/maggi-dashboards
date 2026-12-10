#!/usr/bin/env python3
"""Aplica a identidade visual (marca.json) num modelo de dashboard.

Uso:
  python3 aplicar_marca.py MODELO.html marca.json SAIDA.html
  python3 aplicar_marca.py --favicon LOGO.png SAIDA-favicon.png      (gera o favicon quadrado)

O que troca:
  - cor de destaque: toda a família de tons do destaque (botões, barras, bordas, brilhos,
    gráfico de investimento). Verde/vermelho/amarelo de alerta NÃO mudam (têm significado).
  - fontes (link do Google Fonts + CSS + gráficos)
  - nome, slogan, assinatura do rodapé e link do site
  - opcional: tingir o fundo escuro com o tom da marca ("tingir_fundo": true)

Pode rodar de novo no mesmo arquivo: ele grava a marca aplicada num comentário
<!-- marca-aplicada: {...} --> e parte dela na próxima vez. Layout, seções e lógica não mudam.
"""
import colorsys
import html
import json
import re
import sys

ORIGINAL = "#D4A537"  # destaque do modelo de origem (ouro)
# Família do destaque no modelo de origem (hex e rgb usados em rgba(...))
FAMILIA_HEX = ["#D4A537", "#F2CF6B", "#8A5A17", "#FFD66E", "#9E681D", "#D6A43A", "#F7DA84", "#E0AE3C",
               "#C8922A", "#FFDB7A", "#F2D27A", "#1F1B14", "#1D1A16", "#3A3220", "#C9B78F"]
FAMILIA_RGB = [(212, 165, 55), (255, 214, 110)]
FUNDO_HEX = ["#0A0E1A", "#0F1320", "#141826", "#1A1D26", "#1F232E", "#232733", "#2C303C", "#3A3F4D"]
FUNDO_REF = "#0A0E1A"


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def rgb_hex(rgb):
    return "#" + "".join(f"{max(0, min(255, round(c))):02X}" for c in rgb)


def para_hls(h):
    r, g, b = (c / 255 for c in hex_rgb(h))
    return colorsys.rgb_to_hls(r, g, b)


def de_hls(h, l, s):
    return rgb_hex(tuple(c * 255 for c in colorsys.hls_to_rgb(h % 1, max(0, min(1, l)), max(0, min(1, s)))))


def luminancia(h):
    def canal(c):
        c /= 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (canal(c) for c in hex_rgb(h))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contraste(a, b):
    la, lb = sorted((luminancia(a), luminancia(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def destaque_legivel(cor, fundo):
    """Mesma cor, clareada só o necessário para ler bem no fundo escuro (contraste >= 4,5)."""
    h, l, s = para_hls(cor)
    nova = cor
    while contraste(nova, fundo) < 4.5 and l < 0.95:
        l += 0.01
        nova = de_hls(h, l, s)
    return nova


def transformador(marca):
    """Função que leva cada cor da família original para o tom da marca."""
    alvo = marca["cor_destaque"].upper()
    if alvo == ORIGINAL:
        return lambda c: c.upper(), alvo
    efetiva = destaque_legivel(alvo, FUNDO_REF)
    hG, lG, sG = para_hls(ORIGINAL)
    hA, lA, sA = para_hls(efetiva)

    def t(c):
        c = c.upper()
        if c == ORIGINAL:
            return efetiva
        h, l, s = para_hls(c)
        nh = hA + (h - hG) * 0.5
        ns = s * (sA / sG) if sG else s
        nl = l if l < 0.25 else l + (lA - lG)  # tons bem escuros (fundos dourados) mantêm a luz
        return de_hls(nh, max(0.04, min(0.94, nl)), ns)
    return t, efetiva


def tingidor(marca):
    if not marca.get("tingir_fundo"):
        return lambda c: c.upper()
    hA, _, _ = para_hls(marca["cor_destaque"])

    def t(c):
        h, l, s = para_hls(c)
        return de_hls(hA, l, s)
    return t


def ler_marca_aplicada(txt):
    m = re.search(r"<!-- marca-aplicada: (\{.*?\}) -->", txt)
    if m:
        return json.loads(m.group(1))
    return {"cor_destaque": ORIGINAL, "tingir_fundo": False}


def trocar_cores(txt, velha, nova):
    """Troca em duas etapas (com marcadores) para uma troca não atropelar a outra."""
    pares = []
    t_velho, _ = transformador(velha)
    t_novo, efetiva = transformador(nova)
    for c in FAMILIA_HEX:
        pares.append((t_velho(c), t_novo(c)))
    f_velho, f_novo = tingidor(velha), tingidor(nova)
    for c in FUNDO_HEX:
        pares.append((f_velho(c), f_novo(c)))
    marcadores = []
    for i, (de, para) in enumerate(pares):
        if de.upper() == para.upper():
            continue
        tok = f"@@COR{i}@@"
        txt, n = re.subn(re.escape(de) + r"(?![0-9A-Fa-f])", tok, txt, flags=re.I)
        if n:
            marcadores.append((tok, para))
    for rgb in FAMILIA_RGB:
        de = hex_rgb(t_velho(rgb_hex(rgb)))
        para = hex_rgb(t_novo(rgb_hex(rgb)))
        if de == para:
            continue
        tok = f"@@RGB{len(marcadores)}@@"
        padrao = r"rgba\(\s*%d\s*,\s*%d\s*,\s*%d\s*," % de
        txt, n = re.subn(padrao, tok, txt)
        if n:
            marcadores.append((tok, "rgba(%d,%d,%d," % para))
    for tok, para in marcadores:
        txt = txt.replace(tok, para)
    return txt, efetiva


def trocar_fontes(txt, marca):
    m1 = re.search(r'--titulo:\s*"([^"]+)"', txt)
    m2 = re.search(r'--texto:\s*"([^"]+)"', txt)
    if not (m1 and m2):
        sys.exit("Não achei --titulo / --texto no CSS: o modelo mudou?")
    trocas = [(m1.group(1), marca.get("fonte_titulo") or m1.group(1)),
              (m2.group(1), marca.get("fonte_texto") or m2.group(1))]
    for velho, novo in trocas:
        if velho != novo:
            txt = re.sub(r'"' + re.escape(velho) + r'(?=[",])', '"' + novo, txt)
    url = marca.get("google_fonts_url") or (
        "https://fonts.googleapis.com/css2?family=%s:wght@500;600;700;800&family=%s:wght@300;400;500&display=swap"
        % (trocas[0][1].replace(" ", "+"), trocas[1][1].replace(" ", "+")))
    txt, n = re.subn(r'href="https://fonts\.googleapis\.com/css2\?[^"]*"', f'href="{url}"', txt)
    if n != 1:
        sys.exit(f"Esperava 1 link do Google Fonts, achei {n}")
    return txt


def trocar_textos(txt, marca):
    e = lambda v: html.escape(str(v or ""), quote=True)
    site = e(marca.get("site") or "#")
    nome, slogan, assinatura = e(marca["nome"]), e(marca.get("slogan")), e(marca["assinatura"])
    regras = [
        (r'(<a class="marca" href=")[^"]*(")', lambda m: m.group(1) + site + m.group(2)),
        (r'(<img id="logo" alt=")[^"]*(")', lambda m: m.group(1) + assinatura + m.group(2)),
        (r'(<span class="marca-texto" id="marcaTexto"><b>)[^<]*(</b><span>)[^<]*(</span></span>)',
         lambda m: m.group(1) + nome + m.group(2) + slogan + m.group(3)),
        (r'(<span>Gestão por <a href=")[^"]*(" target="_blank" rel="noopener">)[^<]*(</a></span>)',
         lambda m: m.group(1) + site + m.group(2) + assinatura + m.group(3)),
    ]
    for padrao, novo in regras:
        txt, n = re.subn(padrao, novo, txt)
        if n != 1:
            sys.exit(f"Esperava 1 ocorrência de {padrao[:50]}…, achei {n}")
    return txt


def gravar_marca(txt, marca):
    registro = json.dumps({"cor_destaque": marca["cor_destaque"].upper(), "tingir_fundo": bool(marca.get("tingir_fundo"))})
    linha = f"<!-- marca-aplicada: {registro} -->"
    if "<!-- marca-aplicada:" in txt:
        return re.sub(r"<!-- marca-aplicada: \{.*?\} -->", linha, txt)
    return re.sub(r"(<meta charset=\"[^\"]+\">)", r"\1\n" + linha, txt, count=1, flags=re.I)


def favicon(logo, saida):
    from PIL import Image
    img = Image.open(logo).convert("RGBA")
    bbox = img.getbbox()
    if bbox:
        img = img.crop(bbox)
    lado = max(img.size)
    quadro = Image.new("RGBA", (lado, lado), (0, 0, 0, 0))
    quadro.paste(img, ((lado - img.width) // 2, (lado - img.height) // 2), img)
    quadro.resize((192, 192), Image.LANCZOS).save(saida)
    print(f"favicon -> {saida}")


def main():
    if len(sys.argv) == 4 and sys.argv[1] == "--favicon":
        return favicon(sys.argv[2], sys.argv[3])
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    modelo, arq_marca, saida = sys.argv[1:]
    txt = open(modelo, encoding="utf-8").read()
    marca = json.load(open(arq_marca, encoding="utf-8"))
    for campo in ("nome", "assinatura", "cor_destaque"):
        if not marca.get(campo):
            sys.exit(f"marca.json sem o campo obrigatório: {campo}")
    if not re.fullmatch(r"#[0-9A-Fa-f]{6}", marca["cor_destaque"]):
        sys.exit("cor_destaque precisa ser no formato #RRGGBB")
    velha = ler_marca_aplicada(txt)
    txt, efetiva = trocar_cores(txt, velha, marca)
    txt = trocar_fontes(txt, marca)
    txt = trocar_textos(txt, marca)
    txt = gravar_marca(txt, marca)
    open(saida, "w", encoding="utf-8").write(txt)
    aviso = "" if efetiva.upper() == marca["cor_destaque"].upper() else \
        f" (a cor {marca['cor_destaque']} ficava escura demais no fundo; usei {efetiva}, o mesmo tom um pouco mais claro)"
    print(f"ok -> {saida} · destaque {efetiva}{aviso}")


if __name__ == "__main__":
    main()
