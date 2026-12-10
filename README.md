# maggi-dashboards

Painel de Performance e dashes de resultado (Google Ads e Meta Ads) das marcas da Empresas Maggi.
Publicado pelo GitHub Pages: https://admmktmaggi.github.io/maggi-dashboards/

| Pasta | O que é |
|---|---|
| `painel/` | Painel de Performance (login com senha). Mostra todas as marcas ligadas e abre o dash de cada uma. |
| `<codigo-da-marca>/` | Dash de uma marca numa plataforma (ex.: `maggi-toyota-ickl0/` = Google Ads da Maggi Toyota). |
| `modelos/` | Modelos dos dashes (Google e Meta) com a marca Maggi. Marca nova parte daqui. |
| `assets/` | Favicon. |

Sem segredo neste repositório: a senha do painel, a lista de marcas e as chaves do Google e do Meta ficam só no Cloudflare
(workers `maggi-painel`, `maggi-dash-google` e `maggi-dash-meta`, conta adm.maggi@gmail.com).
