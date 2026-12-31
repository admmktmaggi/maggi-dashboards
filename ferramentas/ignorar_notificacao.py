# "Ignorar" direto na notificação de campanha sem data final e no pop-up (31/12, 9h04, pedido do Murilo)
# uso: python3 ignorar_notificacao.py telas <dash.html ...> | painel <index.html>
import sys
def troca(s, a, b, o, n=1):
    assert s.count(a) == n, f"{o}: achei {s.count(a)} (esperado {n}): {a[:100]}"
    return s.replace(a, b)
def tela(s, o):
    s = troca(s, 'title="Não avisa mais sobre esta campanha, em nenhum mês" aria-label="Ignorar ${esc(x.nome)}: é contínua">É contínua</button>', 'title="Deixa rodando e não avisa mais desta campanha no fim do mês" aria-label="Ignorar ${esc(x.nome)}: deixar rodando">Ignorar</button>', o)
    s = troca(s, '${x.feito === "ignorada" ? "Contínua: não avisa mais" :', '${x.feito === "ignorada" ? `Ignorada · <button type="button" class="aj-volta" data-pz-volta="${i}" aria-label="Voltar a avisar sobre ${esc(x.nome)}">desfazer</button>` :', o)
    s = troca(s, "A pausa vale na hora: a campanha para de gastar assim que você confirma.</p>`}", "A pausa vale na hora: a campanha para de gastar assim que você confirma. <b>Ignorar</b> deixa a campanha rodando e não avisa mais dela no fim do mês.</p>`}", o)
    s = troca(s, '  const g = e.target.closest?.("[data-pz-ign]"); if (!g || !PZ) return;\n  const x = PZ.itens[+g.dataset.pzIgn]; g.disabled = true;\n  try { await gestaoPost("/gestao/continuas", { id: x.id, nome: x.nome, acao: "ignorar" }); x.feito = "ignorada"; x.erro = ""; desenharPausar(); }',
        '  const g = e.target.closest?.("[data-pz-ign], [data-pz-volta]"); if (!g || !PZ) return;\n  const volta = g.dataset.pzVolta != null, x = PZ.itens[+(volta ? g.dataset.pzVolta : g.dataset.pzIgn)]; g.disabled = true;\n  try { await gestaoPost("/gestao/continuas", { id: x.id, nome: x.nome, acao: volta ? "desfazer" : "ignorar" }); x.feito = volta ? "" : "ignorada"; x.erro = ""; PZ.dito = ""; desenharPausar(); }', o)
    return s
def painel(s, o):
    s = troca(s, '${platNome(a.p)}">Pausar →</button></span>`;', '${platNome(a.p)}">Pausar →</button><button type="button" class="sino-fbt" data-ign-todas="${i}" title="Deixa rodando e não avisa mais no fim do mês" aria-label="Ignorar: ${esc(texto)}, ${esc(a.m.nome)}, ${platNome(a.p)}">Ignorar</button></span>`;', o)
    s = troca(s, '$("sinoLista").addEventListener("click", async (e) => {\n  const b = e.target.closest("[data-fin], [data-fin-volta]"); if (!b) return;', r'''// Ignorar (31/12): deixa rodando e não avisa mais destas campanhas no fim do mês. Desfazer: "voltar a avisar" no sininho da marca
$("sinoLista").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ign-todas]"); if (!b) return;
  e.stopImmediatePropagation(); e.stopPropagation();
  const a = SINO[+b.dataset.ignTodas], L = a?.campanhas || []; if (!L.length) return;
  const { m, p } = a, um = L.length === 1; fecharSino();
  abrirJanelaG({ m, p, titulo: um ? "Ignorar esta campanha" : `Ignorar ${L.length} campanhas`,
    corpo: `<p class="dica"><b>${esc(m.nome)}</b> (${platNome(p)}): ${um ? "a campanha continua" : "as campanhas continuam"} rodando e o painel não avisa mais ${um ? "dela" : "delas"} no fim do mês. Para desfazer, use "voltar a avisar" no sininho da marca.</p><ul class="ign-lista">${L.map((c) => `<li>${esc(c.nome)}</li>`).join("")}</ul>${um ? "" : `<p class="dica">Quer ignorar só algumas? Cancele e clique em "Pausar →": lá dá para escolher uma por uma.</p>`}`,
    botao: um ? "Ignorar" : `Ignorar as ${L.length}`,
    salvar: async () => { let r; for (const c of L) r = await postGestao(m, p, "/gestao/continuas", { id: c.id, nome: c.nome, acao: "ignorar" }); return r; } }); // uma de cada vez: todas gravam no mesmo registro
});
$("sinoLista").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-fin], [data-fin-volta]"); if (!b) return;''', o)
    s = troca(s, "Marcadas como contínuas (não avisam no fim do mês): ", "Ignoradas (não avisam no fim do mês): ", o)
    s = troca(s, "  .sino-item.sino-cont { cursor: default; }\n", "  .ign-lista { margin: 0 0 10px; padding: 8px 12px 8px 28px; max-height: 220px; overflow-y: auto; border: 1px solid var(--linha); border-radius: 10px; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; overscroll-behavior: contain; }\n  .sino-item.sino-cont { cursor: default; }\n", o)
    return s
modo = sys.argv[1]
for f in sys.argv[2:]:
    s = open(f, encoding="utf-8").read(); s = (tela if modo == "telas" else painel)(s, f); open(f, "w", encoding="utf-8").write(s); print("ok", f)
