#!/usr/bin/env python3
"""29/12 (pedido do Murilo): botão "Abrir no Google Ads / Meta Ads" ao lado do nome, em cada dash. Abre as campanhas da conta numa aba nova.
A conta sai do link de pagamento que o worker já manda (ocid no Google, asset_id no Meta).
Uso: python3 dash_abrir_plataforma.py <google|meta> <index.html>"""
import sys
plat, arq = sys.argv[1:3]; s = open(arq, encoding="utf-8").read()
if 'id="abrirPlat"' in s: print("já tem"); sys.exit()
def t(a, b, n=1):
    global s
    assert (s.count(a) == n if n else s.count(a) >= 1), (s.count(a), a[:90]); s = s.replace(a, b)
nome, padrao = ("Google Ads", "https://ads.google.com/aw/campaigns") if plat == "google" else ("Meta Ads", "https://adsmanager.facebook.com/adsmanager/manage/campaigns")
t("  .camp-nota { font-size: 12.5px; margin: 6px 0 0; }\n", """  /* Abrir as campanhas na plataforma, em outra aba (só na visão do gestor) */
  .abrir-plat { display: inline-flex; align-items: center; justify-content: center; gap: 9px; min-height: 40px; padding: 0 16px 0 13px; border-radius: 999px; border: 1px solid var(--linha); background: #fff; color: inherit; font-size: 14px; font-weight: 600; text-decoration: none; white-space: nowrap; box-shadow: 0 1px 2px rgba(15,23,42,.06); } .abrir-plat[hidden] { display: none; }
  .abrir-plat:hover { border-color: var(--ouro); color: var(--ouro); } .abrir-plat:focus-visible { outline: 2px solid var(--ouro); outline-offset: 2px; }
  .abrir-plat i { width: 16px; height: 16px; border-radius: 5px; flex: none; background: """ + ("conic-gradient(#4285F4 0 25%, #34A853 0 50%, #FBBC05 0 75%, #EA4335 0)" if plat == "google" else "linear-gradient(135deg, #0866FF, #8A3FFC)") + """; } .abrir-plat svg { width: 14px; height: 14px; flex: none; opacity: .65; }
  @media (max-width: 600px) { .abrir-plat { width: 100%; } }
  .camp-nota { font-size: 12.5px; margin: 6px 0 0; }
""")
a = '<option value="">Campanha inteira · todos os grupos</option></select></div>\n' if plat == "google" else None
if a is None or s.count(a) != 1:
    i = s.index('id="grupoSel"'); a = s[s.index("</select></div>\n", i) - 40 : s.index("</select></div>\n", i) + len("</select></div>\n")]
t(a, a + f'''        <a class="abrir-plat" id="abrirPlat" href="{padrao}" target="_blank" rel="noopener" title="Abrir as campanhas desta conta no {nome}, em outra aba" hidden><i aria-hidden="true"></i>Abrir no {nome}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg></a>
''')
t('if (GESTAO) document.documentElement.classList.add("gestao");', '''if (GESTAO) document.documentElement.classList.add("gestao");
if (GESTAO && $("abrirPlat")) $("abrirPlat").hidden = false;''')
troca = '''const e = u.searchParams.get("ocid") ? "ocid" : "__e", v = u.searchParams.get(e); if (v) a.href = `https://ads.google.com/aw/campaigns?${e}=${encodeURIComponent(v)}`;''' if plat == "google" else '''const v = u.searchParams.get("asset_id"); if (v) a.href = `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${encodeURIComponent(v)}`;'''
t("function usarResumo(r) { ", f'''// Botão "Abrir no {nome}": tira a conta do link de pagamento que o worker manda
function linkPlat(cobranca) {{
  const a = $("abrirPlat"); if (!a || !/^https:/.test(cobranca || "")) return;
  try {{ const u = new URL(cobranca); {troca} }} catch {{}}
}}
function usarResumo(r) {{ linkPlat(r.saldo?.cobranca); ''')
t('if (sd.cobranca) $("aSaldo").href = sd.cobranca;', 'if (sd.cobranca) { $("aSaldo").href = sd.cobranca; linkPlat(sd.cobranca); }', 0)
open(arq, "w", encoding="utf-8").write(s); print("ok", arq)
