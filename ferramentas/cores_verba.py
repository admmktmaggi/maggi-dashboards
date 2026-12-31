# Cor do acompanhamento de verba (31/12, ok do Murilo às 9h44): o campo inteiro segue uma regra só, projeção do mês × verba.
# Vermelho: não bate · verde: bate ou passa até 10% · laranja: passa mais de 10% · cinza: sem verba. Centavos contam como batida.
# uso: python3 cores_verba.py telas <dash.html ...> | painel <index.html>
import re, sys
def troca(s, a, b, o, n=1):
    assert s.count(a) == n, f"{o}: achei {s.count(a)} (esperado {n}): {a[:100]}"
    return s.replace(a, b)
COR = "{ background: #FDECEA; border-color: rgba(217,48,37,.4); }", "{ background: #E9F7EF; border-color: rgba(24,128,56,.35); }", "{ background: #FFF1E0; border-color: rgba(198,90,0,.4); }"
def painel(s, o):
    s = troca(s, "  .gst.alerta { background: #FDECEA; border-color: rgba(217,48,37,.4); }", f"  .gst.cor-abaixo {COR[0]} .gst.cor-bate {COR[1]} .gst.cor-acima {COR[2]}", o)
    s = troca(s, 'const dif = vb.proj - vb.valor, porDiaP = vb.ritmoDia ?? vb.media7, diaOk =', '// Desde 31/12 a cor (campo, texto e barra) compara a projeção do mês com a verba: abaixo vermelho · até 10% acima verde · mais que isso laranja.\n  const dif = vb.proj - vb.valor, porDiaP = vb.ritmoDia ?? vb.media7, diaOk =', o)
    s = re.sub(r"  // Ritmo diário \(22/12\): o que a projeção diz que vai gastar por dia[^\n]*\n  // Abaixo = vermelho[^\n]*\n(  // Desde 31/12)", r"\1", s)
    s = troca(s, 'const st = diaOk ? (porDiaP < vb.precisaDia && dif <= -1 ? "abaixo" : porDiaP <= vb.precisaDia * 1.1 ? "bate" : "acima") : (dif < 0 ? "abaixo" : dif <= vb.valor * 0.1 ? "bate" : "acima");', 'const st = dif <= -1 ? "abaixo" : dif <= vb.valor * 0.1 ? "bate" : "acima";', o)
    s = troca(s, 'const ritmo = st === "abaixo" ? (dif < 0 ? `fica ${fBRL.format(-dif)} abaixo` : "ritmo diário abaixo do necessário") :', 'const ritmo = st === "abaixo" ? `fica ${fBRL.format(-dif)} abaixo` :', o)
    return troca(s, '<div class="gst${vb.alerta || vb.passou ? " alerta" : ""}">', '<div class="gst cor-${st}">', o)
def tela(s, o):
    s = troca(s, "  .vb-cartao.alerta { border-color: rgba(255,123,110,.55); animation: pulsoVermelho 2.2s infinite; }", "  .vb-cartao.cor-abaixo.alerta { animation: pulsoVermelho 2.2s infinite; }", o)
    s = troca(s, "  .vb-cartao.alerta { background: rgba(217,48,37,.045); }", f"  .vb-cartao.cor-abaixo {COR[0]} .vb-cartao.cor-ok {COR[1]} .vb-cartao.cor-acima {COR[2]}\n  .vb-cartao.cor-ok .vb-aviso {{ color: var(--bom); }} .vb-cartao.cor-acima .vb-aviso {{ color: #C65A00; }}\n  .vb-cartao[class*=\"cor-\"] .vb-dir {{ background: rgba(255,255,255,.75); }}", o)
    s = troca(s, "function desenharVerba(d) {", "// Cor do bloco (31/12): projeção do mês × verba, igual à Visão geral. Abaixo vermelho · até 10% acima verde · mais que isso laranja; centavos não contam.\nconst corVerba = (vb) => (vb.dif <= -1 ? \"abaixo\" : vb.dif <= vb.v * 0.1 ? \"ok\" : \"acima\");\nfunction desenharVerba(d) {", o)
    s = troca(s, 'box.classList.toggle("alerta", !!(vb?.alerta || vb?.passou));', 'box.classList.remove("cor-abaixo", "cor-ok", "cor-acima"); if (d?.definida && vb) box.classList.add(`cor-${corVerba(vb)}`);\n  box.classList.toggle("alerta", !!vb?.alerta);', o)
    s = re.sub(r"  // Ritmo diário \(22/12\): o que a projeção diz que vai gastar por dia[^\n]*\n  // Abaixo = vermelho[^\n]*\n  const st = vb\.restantes > 0 \?[^\n]*\n", "  const st = corVerba(vb);\n", s); assert s.count("const st = corVerba(vb);") == 1
    s = troca(s, 'st === "abaixo" ? (vb.dif < 0 ? `sobram ${fVb.format(-vb.dif)}` : "ritmo diário abaixo do necessário") :', 'st === "abaixo" ? `sobram ${fVb.format(-vb.dif)}` :', o)
    # aviso de cima fala a mesma língua da cor
    s = troca(s, 'const aviso = vb.passou ? `⚠️ Já passou a verba de ${mes} em ${fVb.format(vb.gasto - vb.v)}`\n    : vb.alerta ? `⚠️ Falta', 'const aviso = vb.passou ? `${ok ? "" : "⚠️ "}Já passou a verba de ${mes} em ${fVb.format(vb.gasto - vb.v)}${ok ? ", dentro dos 10%" : ""}`\n    : vb.alerta ? `${ok ? "" : "⚠️ "}Falta', o)
    return troca(s, "Cor: o que a projeção diz que vai gastar por dia × o que precisa por dia para bater a verba (vermelho abaixo, verde até 10% acima, laranja mais de 10% acima).", "Cor do bloco: a projeção do mês comparada com a verba (vermelho: não bate; verde: bate ou passa até 10%; laranja: passa mais de 10%).", o)
modo = sys.argv[1]
for f in sys.argv[2:]:
    s = open(f, encoding="utf-8").read(); s = (tela if modo == "telas" else painel)(s, f); open(f, "w", encoding="utf-8").write(s); print("ok", f)
