# Cor do acompanhamento de verba (31/12): Visão geral × dash, com as 26 contas reais de 31/12 e casos de limite
import asyncio, subprocess, time
from playwright.async_api import async_playwright
RAIZ = "/home/claude/cob"; CHART = open("node_modules/chart.js/dist/chart.umd.js").read()
R = [("BYD M",16944,16792.21,16943.98,1,"v"),("Caminhões M",6980,7640.39,7640.39,0,"v"),("Citroën M",4200,4247.25,4247.25,1,"v"),("Denza M",7044,7723.06,7766.86,1,"l"),("Fiat M",6200,6263.42,6263.42,1,"v"),("Itu M",8000,7101.01,7199.9,1,"r"),("Kia M",3500,3534.64,3534.64,1,"v"),("JLR M",5500,5554.44,5554.44,1,"v"),("Multi M",15500,15579.68,15579.68,1,"v"),("Peugeot M",4300,4344.08,4344.08,0,"v"),("Toyota M",20100,20116.25,20116.25,1,"v"),("VW M",15800,16762.54,16762.54,0,"v"),("Volvo M",6640,6598.07,6598.07,1,"r"),
     ("BYD G",11000,10951.54,11499.44,1,"v"),("Caminhões G",3420,3775.81,3775.81,0,"l"),("Citroën G",2000,2036.09,2036.09,1,"v"),("Denza G",9270,9423.86,9423.86,0,"v"),("Fiat G",6000,6241.8,6346.76,1,"v"),("Itu G",3000,1458.59,1503.8,1,"r"),("Kia G",3000,3075.95,3075.95,0,"v"),("JLR G",3640,3688.61,3688.61,0,"v"),("Multi G",10500,10683.19,10683.19,0,"v"),("Peugeot G",3500,3609.21,3609.21,0,"v"),("Toyota G",18000,17663.4,18041.68,1,"v"),("VW G",19260,19390.41,20153.99,1,"v"),("Volvo G",6464.04,7320.55,7320.55,0,"l"),
     ("exato",1000,900,1000,1,"v"),("faltam 99 centavos",1000,900,999.01,1,"v"),("falta R$ 1",1000,900,999,1,"r"),("10% cravado",1000,900,1100,5,"v"),("10% e 1 centavo",1000,900,1100.01,5,"l"),("meio do mês, abaixo",10000,3000,9000,15,"r")]
N = {"v": ("bate", "ok"), "l": ("acima", "acima"), "r": ("abaixo", "abaixo")}
async def main():
    srv = subprocess.Popen(["python3", "-m", "http.server", "8878", "--bind", "127.0.0.1"], cwd=RAIZ, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1); ruim = 0
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={"width": 1180, "height": 900}); er = []; pg.on("pageerror", lambda e: er.append(str(e)))
        await pg.route("https://fonts.g*/**", lambda r: r.abort()); await pg.route("https://cdn.jsdelivr.net/**", lambda r: r.fulfill(status=200, content_type="application/javascript", body=CHART)); await pg.goto("http://127.0.0.1:8878/painel/"); await pg.wait_for_timeout(500)
        L = await pg.evaluate("""(C) => C.map(([n, v, g, pr, rs], i) => { const m = { id: 'x' + i, nome: n, google: { codigo: 'x', url: 'x' } }, dia = 32 - rs; GEST['x' + i + ':google'] = { ok: true, dados: { mes: '2026-12', verba: { valor: v, v, gasto: g, proj: pr, restantes: rs, fimDia: 31, base: 'orcamento', passou: g > v, alerta: rs > 0 && rs <= 3 && (pr / v < .99 || pr / v > 1.05), ritmoDia: 1, precisaDia: 1 }, saldo: {}, alertas: [] } }; const d = document.createElement('div'); d.innerHTML = blocoGestao(m, 'google'); document.body.append(d); const x = d.querySelector('.gst'); const o = [x.className, d.querySelector('.gst-ritmo').className, d.querySelector('.gst-barra').className, getComputedStyle(x).backgroundColor]; d.remove(); return o; })""", [r[:5] for r in R])
        for arq in ("dash/google/index.html", "dash/meta/index.html", "maggi-toyota-ickl0/index.html"):
            await pg.goto(f"http://127.0.0.1:8878/{arq}?demo=1&c=x"); await pg.wait_for_timeout(2200); await pg.add_style_tag(content="*{transition:none!important}")  # lê a cor final, sem esperar a transição
            D = await pg.evaluate("""(C) => C.map(([n, v, g, pr, rs]) => { const vb = { v, gasto: g, proj: pr, dif: pr - v, restantes: rs, dia: 32 - rs, fimDia: 31, base: 'orcamento', passou: g > v, alerta: rs > 0 && rs <= 3 && (pr / v < .99 || pr / v > 1.05), ritmoDia: 100, precisaDia: 100, ideal: v }; desenharVerba({ definida: true, verba: vb, info: { mes: '2026-12' }, dir: v }); const x = document.getElementById('vbCartao'); return [x.className, x.querySelector('.vb-barra').className, getComputedStyle(x).backgroundColor, x.querySelector('.vb-aviso')?.innerText || '', getComputedStyle(x.querySelector('.vb-nums b[style]')).color, x.querySelector('.vb-aviso') ? getComputedStyle(x.querySelector('.vb-aviso')).color : null]; })""", [r[:5] for r in R])
            for r, a, d in zip(R, L, D):
                pn, dn = N[r[5]]; cls = {"v": "bom", "l": "alto", "r": "ruim"}[r[5]]; ok = a[0] == f"gst cor-{pn}" and a[1] == f"gst-ritmo {cls}" and a[2].endswith(pn) and f"cor-{dn}" in d[0] and d[0].count("cor-") == 1 and a[3] == d[2] and (d[5] is None or d[5] == d[4]) and (r[5] != "v" or "⚠" not in d[3])
                ruim += not ok
                if not ok: print("RUIM", arq, r, a, d)
            if "google" in arq:
                for n, i in (("r", 5), ("v", 24), ("l", 25)):
                    await pg.evaluate("""([n, v, g, pr, rs]) => desenharVerba({ definida: true, verba: { v, gasto: g, proj: pr, dif: pr - v, restantes: rs, dia: 32 - rs, fimDia: 31, base: 'orcamento', passou: g > v, alerta: rs > 0 && (pr / v < .99 || pr / v > 1.05), ritmoDia: 100, precisaDia: 100, ideal: v }, info: { mes: '2026-12' }, dir: v })""", list(R[i][:5])); await pg.locator("#vbCartao").screenshot(path=f"cv-{n}.png")
            await pg.evaluate("desenharVerba({ definida: false, info: { mes: '2026-12' } })"); c = await pg.evaluate("document.getElementById('vbCartao').className"); ruim += "cor-" in c; print(arq, "sem verba:", c)
        print("erros", er); await b.close()
    srv.terminate(); print(f"{len(R)} casos,", "TUDO OK" if not ruim and not er else f"{ruim} RUINS")
asyncio.run(main())
