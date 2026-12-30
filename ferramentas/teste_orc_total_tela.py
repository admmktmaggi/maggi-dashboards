# Calcular e bloco da verba com orçamento diário + total juntos (30/12)
src = open("teste_ajuste.py", encoding="utf-8").read().split("\nasync def main():")[0].replace("8875", "8876"); exec(src)
def d(n, v, i): return {"tipo": "diaria", "valor": v, "ate": None, "id": str(i), "nomes": [n]}
async def main():
    srv = subprocess.Popen(["python3", "-m", "http.server", "8876", "--bind", "127.0.0.1"], cwd=RAIZ, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1); ruim = 0
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            for arq in ("maggi-toyota-ickl0/index.html", "dash/google/index.html", "dash/meta/index.html"):
                for w in (1440, 390, 360):
                    ctx = await b.new_context(viewport={"width": w, "height": 1000}); pg = await ctx.new_page(); er = []; pg.on("pageerror", lambda e: er.append(str(e)))
                    await pg.route("https://cdn.jsdelivr.net/**", lambda r: r.fulfill(status=200, content_type="application/javascript", body=CHART)); await pg.route("https://fonts.g*/**", lambda r: r.abort())
                    await pg.goto(f"http://127.0.0.1:8876/{arq}?demo=1&c=x"); await pg.wait_for_timeout(2300)
                    h = await pg.evaluate("hojeISO()"); am = await pg.evaluate("somaDias(hojeISO(), 1)")
                    T = [d("[Pesquisa] [Varejo] - Indaiatuba", 152.2, 1), d("[Pesquisa] - Venda Direta", 130.45, 2), d("[Pesquisa] [Varejo] - Americana", 130.45, 3), d("[Pesquisa] [Varejo] - Registro", 43.5, 4), d("[Pesquisa] [Varejo] - Itu", 130.45, 5), d("[Pesquisa] [Varejo] - Pirassununga", 65.25, 6),
                         {"tipo": "total", "total": 3000, "resta": 439.05, "hoje": 92.22, "ate": h, "id": "7", "nomes": ["[Dez/26] [Display] [Pós] - Troca de óleo"]}, {"tipo": "total", "total": 230, "resta": 147.2, "hoje": 47.05, "ate": am, "id": "8", "nomes": ["[Dez/26] [Display] - Direta"]}]
                    await pg.evaluate(PREP, [T, 18000, 16063.06, 379.31, None, False, ["[Display] Reprovada"]]); await pg.evaluate("VERBA.semOrc = ['Campanha sem orçamento']; VERBA.fora = ['[Display] Reprovada']; desenharVerbaAtual()")
                    nome = f"ot-{arq.split('/')[0][:5]}{'m' if 'meta' in arq else ''}-{w}"; await pg.locator("#vbCartao").screenshot(path=nome + "-bloco.png"); bl = await pg.inner_text("#vbCartao")
                    await pg.click("[data-vb-calc]"); await pg.wait_for_timeout(500); await pg.screenshot(path=nome + "-calc.png"); L = await pg.evaluate(LE)
                    linhas = await pg.locator("#ajCorpo [data-aj]").count(); sw = await pg.evaluate("[document.documentElement.scrollWidth, document.getElementById('ajModal').scrollWidth - document.getElementById('ajModal').clientWidth]")
                    ok = linhas == 8 and "18.093,18" in bl and "Reprovada" in bl and "Campanha sem orçamento" in bl and sw[0] <= w and sw[1] <= 0 and not er; ruim += not ok
                    print("ok  " if ok else "RUIM", arq, w, linhas, sw, er[:2]); 
                    if w == 1440 and "toyota" in arq: print(json.dumps(L, ensure_ascii=False, indent=1))
                    await ctx.close()
            await b.close()
    finally: srv.terminate()
    print("TUDO OK" if not ruim else f"{ruim} RUINS")
asyncio.run(main())
