# Nome do painel: "Painel de Performance" -> "Painel de Mídias Pagas" (29/12/2026, pedido do Murilo)
# uso: python3 nome_midias_pagas.py <arquivo.html> [...]
import sys
for f in sys.argv[1:]:
    s = open(f, encoding="utf-8").read(); n = s.count("Painel de Performance")
    open(f, "w", encoding="utf-8").write(s.replace("Painel de Performance", "Painel de Mídias Pagas")); print(f, n)
