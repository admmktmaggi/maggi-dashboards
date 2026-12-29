#!/usr/bin/env python3
"""29/12: o Meta desligou o parâmetro "ids" na v26; o Aplicar lê cada campanha/conjunto pelo próprio endereço.
Uso: python3 aplicar_meta_ids.py <worker-meta.js>"""
import sys
arq = sys.argv[1]; s = open(arq, encoding="utf-8").read()
if "lerUm" in s: print("já tem"); sys.exit()
def t(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a[:80]); s = s.replace(a, b)
t('''  const ler = async (L, campos) => (L.length ? graph(ctx, "", { ids: L.map((x) => x.id).join(","), fields: campos }) : {});
  const base = "id,name,account_id,daily_budget,lifetime_budget", conj = itens.filter((x) => x.conjunto), camp = itens.filter((x) => !x.conjunto);
  const A = { ...(await ler(conj, base)), ...(await ler(camp, base)) }, campo =''', '''  // Valor atual de cada uma, uma leitura por item, de 5 em 5 (o parâmetro "ids", que lia tudo junto, acabou na v26)
  const lerUm = (x) => graph(ctx, x.id, { fields: "id,name,account_id,daily_budget,lifetime_budget" }), A = {};
  for (let i = 0; i < itens.length; i += 5) for (const o of await Promise.all(itens.slice(i, i + 5).map(lerUm))) A[o.id] = o;
  const campo =''')
open(arq, "w", encoding="utf-8").write(s); print("ok")
