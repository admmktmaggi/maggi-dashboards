# Sininho → dash → janela de pausar → senha → histórico (31/12)
src = open("teste_continuas_painel.py", encoding="utf-8").read().split("\nasync def main():")[0].replace("8862", "8877"); exec(src)
from playwright.async_api import async_playwright
RAIZ = "/home/claude/cob"
NOMES = [f"[Pesquisa] [{t}] - {c}" for t in ("Varejo", "Direta") for c in ("Sorocaba", "Avaré", "Ourinhos", "Paranaguá", "Presidente Prudente", "Itapetininga", "Assis", "Paranavaí")] + ["[Pesquisa] [Varejo] - Itu"]
LISTA, IGN, HIST, PED, FALHA = [], [], [], [], set()
_ant2 = _resumo_antigo
def resumo_fin(cod, plat):
    r = _ant2(cod, plat)
    if not r: return r
    r["alertas"] = [a for a in r["alertas"] if a["id"] != "campanhas_continuas"]
    if cod.startswith("maggi-byd") and plat == "google":
        itens = [dict(x) for x in LISTA]; r["continuas"] = {"mes": "2026-12", "itens": itens, "ignoradas": [{"id": i, "nome": n} for i, n in IGN]}
        r["porDia"] = r.get("porDia") or {"2026-12-10": 10855.08}
        if itens: r["alertas"].append({"id": "campanhas_continuas", "nivel": "at", "texto": "Desligar hoje", "campanhas": itens})
    return r
H = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS"}
D = "() => { const w = document.getElementById('dash').contentWindow, d = w.document, m = d.getElementById('pzModal'); return { aberta: !!m?.open, txt: m?.innerText.replace(/\\s+/g, ' ').slice(0, 420), n: d.querySelectorAll('.pz-lista li').length, bt: [...d.querySelectorAll('[data-pz]')].length, todas: d.getElementById('pzTodas').hidden ? null : d.getElementById('pzTodas').textContent, conf: d.getElementById('apModal').open, msg: d.getElementById('apMsg').textContent, ok: [...d.querySelectorAll('.pz-ok')].map(x => x.textContent), larg: [m.scrollWidth - m.clientWidth, document.documentElement.scrollWidth - innerWidth] }; }"
async def main():
    srv = subprocess.Popen(["python3", "-m", "http.server", "8877", "--bind", "127.0.0.1"], cwd=RAIZ, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1); ruim = 0
    def ok(c, m, x=""):
        nonlocal ruim; ruim += not c; print("ok  " if c else "RUIM", m, "" if c else json.dumps(x, ensure_ascii=False)[:700])
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            for w in (1440, 390):
                LISTA[:] = [{"id": str(100 + i), "nome": n, "estado": "hoje"} for i, n in enumerate(NOMES)]; IGN.clear(); HIST.clear(); PED.clear(); FALHA.clear()
                preparar(); DB.clear(); VERBA.clear(); POSTS.clear(); globals()["resumo_fin"] = resumo_fin
                ctx = await b.new_context(viewport={"width": w, "height": 900}); pg = await ctx.new_page(); er = []; pg.on("pageerror", lambda e: er.append(str(e))); await rotas6(pg)
                async def rt(r):
                    q = r.request; u = urlparse(q.url)
                    if u.path == "/gestao/resumo" and q.method == "GET":
                        plat = "google" if "dash-google" in q.url else "meta"; cod = parse_qs(u.query).get("cliente", [""])[0]; x = resumo_fin(cod, plat)
                        if x: x.setdefault("porDia", {"2026-12-10": 10855.08}); return await r.fulfill(json=x, headers=H)
                    if u.path not in ("/gestao/continuas", "/gestao/pausar", "/gestao/aplicar", "/gestao/historico"): return await r.fallback()
                    if q.method == "OPTIONS": return await r.fulfill(status=204, headers=H)
                    if u.path == "/gestao/aplicar" and q.method == "GET": return await r.fulfill(json={"pode": True}, headers=H)
                    if u.path == "/gestao/historico": return await r.fulfill(json={"itens": list(reversed(HIST))}, headers=H)
                    c = json.loads(q.post_data or "{}"); PED.append([u.path, c, q.headers.get("x-gestao")])
                    if u.path == "/gestao/continuas":
                        if c["acao"] == "desfazer":
                            IGN[:] = [i for i in IGN if i[0] != c["id"]]; LISTA.append({"id": c["id"], "nome": c["nome"], "estado": "hoje"}); return await r.fulfill(json={"ok": True}, headers=H)
                        x = next(y for y in LISTA if y["id"] == c["id"]); LISTA.remove(x); IGN.append((x["id"], x["nome"])); return await r.fulfill(json={"ok": True}, headers=H)
                    if q.headers.get("x-gestao") != "certa": return await r.fulfill(status=401, json={"erro": "Senha da equipe incorreta"}, headers=H)
                    f = [dict(x, **({"erro": "Campanha travada"} if x["id"] in FALHA else {})) for x in c["itens"]]; certos = [x["id"] for x in f if not x.get("erro")]; LISTA[:] = [x for x in LISTA if x["id"] not in certos]
                    HIST.append({"id": len(HIST), "em": "2026-12-31T11:20:00Z", "origem": "painel", "acao": "pausar", "itens": [{k: v for k, v in x.items() if k != "id"} for x in f]}); return await r.fulfill(json={"ok": len(certos) == len(f), "feitos": len(certos), "itens": f, "historico": True}, headers=H)
                # o dash da simulação roda em demonstração: só estas rotas vão para o servidor simulado
                async def pag(r):
                    x = await r.fetch(); t = (await x.text()).replace("if (DEMO) return demoGestaoResp(rota);", 'if (DEMO && rota !== "/gestao/resumo") return demoGestaoResp(rota);').replace("if (DEMO) { const d = demoGestaoResp(rota, corpo);", 'if (DEMO && rota !== "/gestao/continuas") { const d = demoGestaoResp(rota, corpo);'); await r.fulfill(response=x, body=t)
                await pg.route("**/dash/*/?*", pag)
                for h in ("meta", "google"): await pg.route(f"https://maggi-dash-{h}.adm-maggi.workers.dev/**", rt)
                await pg.route("https://cdn.jsdelivr.net/**", lambda r: r.fulfill(status=200, content_type="application/javascript", body=open("/home/claude/testes/node_modules/chart.js/dist/chart.umd.js").read()))
                await pg.goto("http://127.0.0.1:8877/painel/"); await pg.fill("#senha", "x"); await pg.click("#entrar"); await pg.wait_for_timeout(3000); print("---", w)
                pend = await pg.evaluate("[...document.querySelectorAll('.pend [data-acao=pausar]')].map(b => b.innerText)"); ok(len(pend) >= 1 and "17 campanhas sem data final: pausar hoje" in pend[0], "card: Pendente curto", pend)
                await pg.click("#sino"); await pg.wait_for_timeout(500); t = await pg.inner_text("#sinoLista"); ok("17 campanhas sem data final: pausar hoje" in t and "e mais 14" in t and "Ok, desligo" not in t, "sininho da Visão geral resumido", t); await pg.locator("#sinoLista").screenshot(path=f"pz-sino-{w}.png")
                await pg.locator("#sinoLista .sino-ver", has_text="Pausar").first.click()
                for _ in range(40):
                    await pg.wait_for_timeout(300)
                    try: s = await pg.evaluate(D)
                    except Exception: s = {}
                    if s.get("n"): break
                ok(s.get("aberta") and s["n"] == 17 and s["todas"] == "Pausar todas (17)", "Pausar →: abre a marca, o Google e a janela com as 17", s); ok("gasto" in s["txt"], "mostra quanto falta da verba", s["txt"]); ok(max(s["larg"]) <= 0, "sem rolagem para o lado", s["larg"]); await pg.wait_for_timeout(700); await pg.screenshot(path=f"pz-lista-{w}.png")
                f = pg.frame_locator("#dash")
                await f.locator("[data-pz='0']").click(); await pg.wait_for_timeout(300); s = await pg.evaluate(D); ok(s["conf"], "individual: pede confirmação", s); await pg.screenshot(path=f"pz-conf-{w}.png")
                await f.locator("#apIr").click(); s = await pg.evaluate(D); ok("Digite a senha" in s["msg"] and not PED, "sem senha não envia", s["msg"]); await f.locator("#apSenha").fill("errada"); await f.locator("#apIr").click(); await pg.wait_for_timeout(400); s = await pg.evaluate(D); ok("incorreta" in s["msg"] and s["conf"] and not HIST, "senha errada avisa e continua aberta", s["msg"])
                await f.locator("#apSenha").fill("certa"); await f.locator("#apIr").click(); await pg.wait_for_timeout(700); s = await pg.evaluate(D); ok(not s["conf"] and s["ok"] == ["Pausada ✓"] and s["todas"] == "Pausar todas (16)" and "1 campanha pausada" in s["txt"], "individual: pausou uma, sobram 16", s)
                await f.locator("[data-pz-ign='16']").click(); await pg.wait_for_timeout(500)
                if await f.locator("#gSenhaModal[open]").count(): await f.locator("#gSenhaInput").fill("certa"); await f.locator("#gSenhaForm .g-pri").click(); await pg.wait_for_timeout(500)
                s = await pg.evaluate(D); ok(len(IGN) == 1 and s["todas"] == "Pausar todas (15)", "Ignorar no pop-up: sai da lista e não avisa mais", [s, IGN])
                await f.locator("[data-pz-volta='16']").click(); await pg.wait_for_timeout(400); s = await pg.evaluate(D); ok(not IGN and s["todas"] == "Pausar todas (16)", "desfazer no pop-up: volta para a lista", [s, IGN]); await f.locator("[data-pz-ign='16']").click(); await pg.wait_for_timeout(400); ok(len(IGN) == 1, "ignora de novo", IGN)
                FALHA.add("103"); await f.locator("#pzTodas").click(); await pg.wait_for_timeout(300); await f.locator("#apSenha").fill("certa"); await f.locator("#apIr").click(); await pg.wait_for_timeout(900); s = await pg.evaluate(D); ok(len(PED[-1][1]["itens"]) == 15 and "14 campanhas pausadas" in s["txt"] and "1 não pausou" in s["txt"] and s["bt"] == 1 and s["todas"] is None, "Pausar todas: 14 pausadas, 1 falhou e continua na lista", s); await pg.screenshot(path=f"pz-feito-{w}.png")
                await f.locator("#pzModal .g-sec").click(); await pg.wait_for_timeout(900); n = await pg.evaluate("SINO.filter(a => a.id === 'campanhas_continuas').flatMap(a => a.campanhas).length"); ok(n == 1, "sininho atualizou: sobrou 1", n)
                await pg.click("#hist"); await pg.wait_for_timeout(500); await pg.click("[data-hist-p='google']"); await pg.wait_for_timeout(500); t = await pg.inner_text("#histLista"); ok("14 campanhas pausadas" in t and "Campanha pausada" in t and "pelo painel" in t, "histórico mostra as pausas", t); await pg.locator("#histLista summary").first.click(); await pg.wait_for_timeout(200); t = await pg.inner_text("#histLista"); ok("não pausou: Campanha travada" in t, "histórico diz a que não pausou", t[:600]); await pg.locator("#histLista").screenshot(path=f"pz-hist-{w}.png"); await pg.keyboard.press("Escape")
                await pg.click("#voltar"); await pg.wait_for_timeout(700); await pg.locator(".pend [data-acao=pausar]").first.click(); 
                for _ in range(30):
                    await pg.wait_for_timeout(300)
                    try: s = await pg.evaluate(D)
                    except Exception: s = {}
                    if s.get("n"): break
                ok(s.get("n") == 1 and s["todas"] is None, "Pendente do card também abre a janela", s); 
                # Ignorar direto na notificação
                await f.locator("#pzModal .g-sec").click(); LISTA[:] = [{"id": str(300 + i), "nome": n, "estado": "hoje"} for i, n in enumerate(NOMES[:3])]; IGN.clear(); PED.clear(); await pg.click("#voltar"); await pg.wait_for_timeout(500); await pg.evaluate("Promise.all(marcas.filter(m => m.google).map(m => buscarGestao(m, 'google')))"); await pg.wait_for_timeout(500)
                await pg.click("#sino"); await pg.wait_for_timeout(400); b1 = pg.locator("#sinoLista [data-ign-todas]").first; await b1.scroll_into_view_if_needed(); await pg.locator("#sinoLista").screenshot(path=f"pz-ign-sino-{w}.png"); await b1.click(); await pg.wait_for_timeout(300)
                t = await pg.inner_text("#formG"); ok("Ignorar 3 campanhas" in t and NOMES[2] in t and not PED and await pg.evaluate("tela") == "inicio", "Ignorar na notificação: pede confirmação com os nomes, sem abrir o dash", t); await pg.screenshot(path=f"pz-ign-{w}.png")
                if await pg.locator("#formG [name=senhaEquipe]").count(): await pg.fill("#formG [name=senhaEquipe]", "certa")
                await pg.click("#gSalvar"); await pg.wait_for_timeout(1200); n = await pg.evaluate("SINO.filter(a => a.id === 'campanhas_continuas').length"); ok(len(IGN) == 3 and [x[1]["acao"] for x in PED] == ["ignorar"] * 3 and n == 0 and await pg.is_hidden("#modalG"), "as 3 ignoradas, notificação sumiu, nenhuma pausada", [IGN, PED, n])
                await pg.evaluate("abrirMarca('byd', 'google')"); await pg.wait_for_timeout(800); await pg.click("#sino"); await pg.wait_for_timeout(500); t = await pg.inner_text("#sinoLista"); ok("Ignoradas" in t and "voltar a avisar" in t, "sininho da marca: dá para voltar a avisar", t[-300:]); ok(await pg.evaluate("document.documentElement.scrollWidth <= innerWidth"), "sem rolagem para o lado")
                ok(not er, "sem erro na página", er); await ctx.close()
            await b.close()
    finally: srv.terminate()
    print("TUDO OK" if not ruim else f"{ruim} RUINS")
asyncio.run(main())
