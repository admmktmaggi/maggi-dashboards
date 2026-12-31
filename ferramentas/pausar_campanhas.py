# Pausar campanhas pelo painel (31/12/2026, pedido do Murilo): a notificação de campanha sem data final abre no dash uma janela
# com cada campanha, "Pausar" e "Pausar todas"; pede a senha da equipe e registra no histórico.
# uso: python3 pausar_campanhas.py workers <google.js> <meta.js> | telas <dash.html ...> | painel <index.html>
import sys
def troca(s, a, b, onde, n=1):
    assert s.count(a) == n, f"{onde}: achei {s.count(a)} (esperado {n}): {a[:110]}"
    return s.replace(a, b)

COMUM = r"""// ---------- Pausar campanhas pela notificação (31/12) ----------
// Sempre com a senha da equipe. Só mexe no status da campanha, só em campanha desta conta, e confere lendo de novo.
function conferirPausar(corpo) {
  const L = Array.isArray(corpo?.itens) ? corpo.itens : [], ids = new Set();
  if (!L.length || L.length > 60) throw new Error("Escolha de 1 a 60 campanhas por vez");
  return L.map((x) => {
    const id = String(x?.id || "");
    if (!/^\d{1,25}$/.test(id) || ids.has(id)) throw new Error("Pedido inválido: campanha sem identificação ou repetida");
    ids.add(id); return { id, nome: String(x?.nome || "").slice(0, 200) || id };
  });
}
async function responderPausar(env, plat, codigo, itens, executar) {
  const feitos = await executar(itens), certos = feitos.filter((x) => !x.erro), novas = certos.filter((x) => !x.ja); // ja = já estava pausada
  let historico = true;
  if (novas.length) { try { await gravarHistorico(env, `historico:${plat}:${codigo}`, { origem: "painel", acao: "pausar", titulo: novas.length === 1 ? "Campanha pausada" : `${novas.length} campanhas pausadas`, itens: feitos.filter((x) => !x.ja).map(({ id, ...x }) => x) }); } catch { historico = false; } }
  if (certos.length) {
    // a leitura reserva (usada quando a plataforma limita) também deixa de contar com elas
    try {
      const chave = `cru:${plat}:${codigo}`, g = await lerDash(env, chave), P = g?.corpo?.plano, ids = new Set(certos.map((x) => x.id)), nomes = new Set(certos.map((x) => x.nome));
      if (P) { if (P.continuas) P.continuas = P.continuas.filter((c) => !ids.has(String(c.id))); P.itens = (P.itens || []).filter((x) => !(x.nomes || []).length || x.nomes.some((n) => !nomes.has(n))); await guardarDash(env, chave, g.corpo); }
    } catch {}
    await apagarDash(env, `res3:${plat === "google" ? "g" : "m"}:${codigo}`); if (plat === "google") await apagarDash(env, `base2:g:${codigo}`);
  }
  return { ok: certos.length === feitos.length, feitos: novas.length, itens: feitos, historico };
}
"""
GOOGLE = COMUM + r"""async function pausarNoGoogle(ctx, itens) {
  const ler = async () => new Map((await gaql(ctx, `SELECT campaign.id, campaign.name, campaign.status, campaign.resource_name FROM campaign WHERE campaign.id IN (${itens.map((x) => x.id).join(", ")})`)).map((r) => [String(r.campaign?.id), r.campaign]));
  const A = await ler();
  for (const x of itens) { const c = A.get(x.id); if (!c?.resourceName || c.status === "REMOVED") throw new Error(`Não achei a campanha ${x.nome} nesta conta. Feche e abra a janela de novo.`); x.nome = c.name || x.nome; }
  const L = itens.filter((x) => A.get(x.id).status !== "PAUSED");
  if (!L.length) return itens.map((x) => ({ ...x, ja: true }));
  let falha = null;
  try {
    const r = await fetch(`https://googleads.googleapis.com/${API_VERSAO}/customers/${ctx.conta}/campaigns:mutate`, {
      method: "POST", headers: { Authorization: `Bearer ${ctx.token}`, "login-customer-id": MCC_ID, "Content-Type": "application/json" },
      body: JSON.stringify({ partialFailure: true, operations: L.map((x) => ({ updateMask: "status", update: { resourceName: A.get(x.id).resourceName, status: "PAUSED" } })) }),
    });
    const j = await r.json().catch(() => ({})), e = (j.error || j.partialFailureError)?.details?.flatMap((d) => d.errors || [])[0];
    if (!r.ok || j.partialFailureError) falha = e?.message || j.error?.message || j.partialFailureError?.message || `HTTP ${r.status}`;
  } catch (e) { falha = `sem resposta do Google (${String(e.message || e)})`; }
  // Vale o que está na conta, não o que a resposta disse
  let D = null; try { D = await ler(); } catch {}
  if (falha && (!D || !L.some((x) => D.get(x.id)?.status === "PAUSED"))) throw new Error(`O Google não aceitou: ${falha}`);
  return itens.map((x) => (!L.includes(x) ? { ...x, ja: true } : D && D.get(x.id)?.status !== "PAUSED" ? { ...x, erro: falha || "continua ativa no Google" } : x));
}

"""
META = COMUM + r"""async function pausarNoMeta(ctx, itens) {
  const lerUm = (x) => graph(ctx, x.id, { fields: "id,name,account_id,status,objective" }), A = {}; // objective: só campanha tem (conjunto e anúncio dão erro)
  for (let i = 0; i < itens.length; i += 5) for (const o of await Promise.all(itens.slice(i, i + 5).map(lerUm))) A[o.id] = o;
  for (const x of itens) { const o = A[x.id]; if (!o || String(o.account_id) !== String(ctx.conta)) throw new Error(`Não achei a campanha ${x.nome} nesta conta. Feche e abra a janela de novo.`); x.nome = o.name || x.nome; }
  const um = async (x) => {
    if (A[x.id].status === "PAUSED") return { ...x, ja: true };
    try {
      const r = await fetch(`https://graph.facebook.com/${META_API}/${x.id}`, { method: "POST", headers: { Authorization: `Bearer ${ctx.token}`, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ status: "PAUSED" }) });
      const j = await r.json().catch(() => ({})), e = j.error || {};
      if (!r.ok || j.error) return { ...x, erro: [10, 200, 294].includes(e.code) ? "o token do Meta não tem permissão para alterar (ads_management)" : e.error_user_msg || e.message || `HTTP ${r.status}` };
      const d = await lerUm(x).catch(() => null); // confere lendo de novo
      return d && d.status !== "PAUSED" ? { ...x, erro: "continua ativa no Meta" } : x;
    } catch (e) { return { ...x, erro: `sem resposta do Meta (${String(e.message || e)}): confira na plataforma` }; }
  };
  const R = []; for (let i = 0; i < itens.length; i += 5) R.push(...(await Promise.all(itens.slice(i, i + 5).map(um))));
  if (R.every((x) => x.erro)) throw new Error(`O Meta não aceitou: ${R[0].erro}`);
  return R;
}

"""
def worker(s, plat):
    s = troca(s, "async function continuasGestao(env, chave, corpo) {", (GOOGLE if plat == "google" else META) + "async function continuasGestao(env, chave, corpo) {", plat)
    ctx = 'const cred = JSON.parse(env.GOOGLE_ADS_CREDENTIALS || "{}"), ctx = { token: await pegarToken(cred), conta: cliente.google_ads.replace(/\\D/g, "") };' if plat == "google" else 'const ctx = { token: env.META_TOKEN, conta: String(cliente.meta_ads).replace(/\\D/g, "") };'
    rota = f"""  // Pausar campanhas (31/12): POST {{ itens: [{{ id, nome }}] }} (já passou pela senha da equipe)
  if (rota === "/gestao/pausar") {{
    if (!post) return resposta({{ erro: "Use POST" }}, 405);
    if (!env.GESTAO_CHAVE) return resposta({{ erro: "Crie a senha da equipe (GESTAO_CHAVE) neste worker" }}, 403);
    if (!env.DASH_DB) return resposta({{ erro: "Ligue o banco D1 como DASH_DB neste worker" }}, 500);
    try {{
      const itens = conferirPausar(corpo);
      {ctx}
      return resposta(await responderPausar(env, "{plat}", codigo, itens, (l) => pausarNo{'Google' if plat == 'google' else 'Meta'}(ctx, l)));
    }} catch (e) {{ return resposta({{ erro: String(e.message || e) }}, 400); }}
  }}
"""
    return troca(s, '  if (rota === "/gestao/historico") return', rota + '  if (rota === "/gestao/historico") return', plat)

# ---------------------------------------------------------------- dash
def tela(s, o):
    css = """  /* Pausar campanhas pela notificação (31/12) */
  #pzModal { width: min(640px, calc(100vw - 24px)); } #pzModal .g-pri { background: #1473E6; color: #fff; }
  #pzModal .g-acoes { position: sticky; bottom: 0; margin: 0 -20px -20px; padding: 12px 20px 14px; background: #fff; border-top: 1px solid var(--linha); }
  .pz-verba { margin: 0; padding: 9px 12px; border-radius: 10px; background: #F3F8FF; color: #1B3A63; font-size: 13px; line-height: 1.45; } .pz-verba b { font-variant-numeric: tabular-nums; }
  .pz-lista { list-style: none; margin: 0; padding: 0; } .pz-lista li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; align-items: center; padding: 9px 0; border-top: 1px solid var(--linha); font-size: 13.5px; } .pz-lista li:first-child { border-top: 0; }
  .pz-nome { overflow-wrap: anywhere; line-height: 1.35; font-weight: 600; } .pz-nome small { display: block; font-size: 11.5px; font-weight: 400; color: #8A1C12; }
  .pz-bts { display: flex; gap: 6px; } .pz-bts button { font: inherit; font-size: 12px; font-weight: 700; padding: 6px 14px; border-radius: 999px; border: 1px solid var(--linha); background: #fff; color: #1473E6; cursor: pointer; white-space: nowrap; } .pz-bts button:hover { border-color: #1473E6; }
  .pz-bts .pz-ir { background: #1473E6; border-color: #1473E6; color: #fff; } .pz-bts .pz-ir:hover { background: #0F5FC0; } .pz-bts button:disabled { background: #EEF1F5; border-color: #EEF1F5; color: #8A94A3; cursor: default; } .pz-bts button:focus-visible { outline: 2px solid #0B4FA8; outline-offset: 2px; }
  .pz-ok { font-size: 12.5px; font-weight: 700; color: #11663A; white-space: nowrap; } .pz-ok.cinza { color: var(--cinza); }
  @media (max-width: 720px) { .pz-lista li { grid-template-columns: 1fr; } .pz-bts button { flex: 1; } #pzModal .g-acoes { margin: 0 -14px -16px; padding: 12px 14px; } }
"""
    s = troca(s, "  .g-modal::backdrop { background: rgba(15,23,42,.45); }", css + "  .g-modal::backdrop { background: rgba(15,23,42,.45); }", o)
    s = troca(s, '<!-- Aplicar orçamento na plataforma (28/12) -->\n', """<!-- Pausar campanhas sem data final (31/12): aberta pela notificação do painel -->
<dialog class="g-modal" id="pzModal" aria-labelledby="pzTitulo">
  <div class="g-form">
    <div class="g-cab"><b id="pzTitulo">Pausar campanhas sem data final</b><button type="button" class="g-x" data-pz-fechar aria-label="Fechar">✕</button></div>
    <div class="g-form" id="pzCorpo" style="padding:0" aria-live="polite"></div>
    <div class="g-acoes"><button type="button" class="g-sec" data-pz-fechar>Fechar</button><button type="button" class="g-pri" id="pzTodas" hidden>Pausar todas</button></div>
  </div>
</dialog>
<!-- Aplicar orçamento na plataforma (28/12) -->
""", o)
    # a confirmação com senha é a mesma janela do Aplicar
    s = troca(s, 'AP.indo = true; msg.textContent = ""; $("apIr").disabled = true; $("apIr").textContent = "Aplicando…";', 'const pz = !!AP.pausar, rotulo = pz ? "Confirmar e pausar" : "Confirmar e aplicar";\n  AP.indo = true; msg.textContent = ""; $("apIr").disabled = true; $("apIr").textContent = pz ? "Pausando…" : "Aplicando…";', o)
    s = troca(s, '$("apIr").disabled = false; $("apIr").textContent = "Confirmar e aplicar"; if (AP) AP.indo = false; };', '$("apIr").disabled = false; $("apIr").textContent = rotulo; if (AP) AP.indo = false; };', o)
    s = troca(s, 'r = await fetch(`${API_ORIGEM}/gestao/aplicar?cliente=${encodeURIComponent(CONFIG.cliente)}`, { method: "POST"', 'r = await fetch(`${API_ORIGEM}/gestao/${pz ? "pausar" : "aplicar"}?cliente=${encodeURIComponent(CONFIG.cliente)}`, { method: "POST"', o)
    s = troca(s, '} catch { return volta(`A conexão caiu antes da resposta. Feche,', '} catch { return volta(pz ? `A conexão caiu antes da resposta. Confira no ${apPlat()} se já pausou antes de repetir.` : `A conexão caiu antes da resposta. Feche,', o)
    s = troca(s, "  if (!r.ok || j.erro) return volta(j.erro || `Erro ${r.status}`);\n  const erros = (j.itens || []).filter((x) => x.erro);\n", "  if (!r.ok || j.erro) return volta(j.erro || `Erro ${r.status}`);\n  if (pz) return pzPausou(j);\n  const erros = (j.itens || []).filter((x) => x.erro);\n", o)
    js = r"""// ---------- Pausar campanhas sem data final (31/12, pedido do Murilo) ----------
// A notificação do painel abre esta janela. Pausar pede a senha da equipe toda vez, confere na plataforma e entra no histórico.
let PZ = null;
const pzVivas = () => (PZ?.itens || []).filter((x) => !x.feito);
function desenharPausar() {
  const L = PZ.itens, vivas = pzVivas(), v = PZ.verba, p = apPlat(), falta = v ? v.v - v.gasto : 0;
  $("pzCorpo").innerHTML = `${PZ.dito ? `<p class="aj-feito">${esc(PZ.dito)}</p>` : ""}
    ${!L.length ? `<p class="g-dica">Nenhuma campanha para pausar: não há campanha ativa sem data final esperando aviso no ${p}.</p>` : `<p class="g-dica">Estas campanhas não têm data final e continuam rodando até alguém pausar. A pausa vale na hora: a campanha para de gastar assim que você confirma.</p>`}
    ${vivas.length && v?.v > 0 && v.restantes > 0 ? `<p class="pz-verba">Verba de ${nomeMesVb(hojeISO())}: gasto <b>${fVb.format(v.gasto)}</b> de <b>${fVb.format(v.v)}</b>. ${falta >= 1 ? `Ainda faltam <b>${fVb.format(falta)}</b>: se pausar agora, essa parte pode não ser gasta.` : "A verba já foi batida."}</p>` : ""}
    ${PZ.velho && vivas.length ? `<p class="aj-alerta">O ${p} limitou as leituras: esta é a última lista que consegui ler. Antes de pausar, o painel confere cada uma.</p>` : ""}
    ${PZ.pode === false && vivas.length ? `<p class="aj-alerta">Pausar pelo painel não está disponível agora. Pause direto no ${p}.</p>` : ""}
    ${L.length ? `<ul class="pz-lista">${L.map((x, i) => `<li><span class="pz-nome">${esc(x.nome)}${x.erro ? `<small>Não pausou: ${esc(x.erro)}</small>` : !x.feito && x.estado !== "hoje" ? `<small>${x.estado === "ok_rodando" ? "Alguém marcou Ok e ela ainda está rodando" : "O mês virou e ela continua rodando"}</small>` : ""}</span>${x.feito ? `<span class="pz-ok${x.feito === "ignorada" ? " cinza" : ""}">${x.feito === "ignorada" ? "Contínua: não avisa mais" : x.feito === "ja" ? "Já estava pausada ✓" : "Pausada ✓"}</span>` : `<span class="pz-bts"><button type="button" class="pz-ir" data-pz="${i}"${PZ.pode === false ? " disabled" : ""} aria-label="Pausar ${esc(x.nome)}">Pausar</button><button type="button" data-pz-ign="${i}" title="Não avisa mais sobre esta campanha, em nenhum mês" aria-label="Ignorar ${esc(x.nome)}: é contínua">É contínua</button></span>`}</li>`).join("")}</ul>` : ""}`;
  $("pzTodas").hidden = vivas.length < 2; $("pzTodas").disabled = PZ.pode === false; $("pzTodas").textContent = `Pausar todas (${vivas.length})`;
}
async function abrirPausar() {
  const dlg = $("pzModal"); PZ = null; $("pzTodas").hidden = true;
  $("pzCorpo").innerHTML = `<p class="g-dica">Lendo as campanhas de agora no ${apPlat()}…</p>`;
  if (!dlg.open) dlg.showModal();
  const [rs, pode] = await Promise.all([gestaoGet("/gestao/resumo", { fresco: "1" }).catch((e) => ({ erro: e.message })), fetch(`${API_ORIGEM}/gestao/aplicar?cliente=${encodeURIComponent(CONFIG.cliente)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : { pode: false })).then((j) => j.pode).catch(() => false)]);
  if (!dlg.open) return;
  if (!rs?.continuas || rs.continuas.erro) { $("pzCorpo").innerHTML = `<p class="aj-alerta">Não consegui ler as campanhas agora${rs?.erro || rs?.continuas?.erro ? ` (${esc(rs.erro || rs.continuas.erro)})` : ""}. Feche e tente de novo em alguns minutos.</p>`; ajPosicao(); return; }
  PZ = { itens: rs.continuas.itens.map((x) => ({ ...x })), verba: rs.verba, velho: !!rs.limitado, pode, dito: "" };
  desenharPausar(); ajPosicao();
}
function confirmarPausa(L) {
  if (!L.length) return;
  const um = L.length === 1; AP = { pausar: true, itens: L.map((x) => ({ id: x.id, nome: x.nome })) };
  $("apTitulo").textContent = `Pausar no ${apPlat()} Ads`;
  $("apCorpo").innerHTML = `<p class="g-dica">${um ? "Esta campanha vai ser pausada" : `Estas ${L.length} campanhas vão ser pausadas`} agora, direto no ${apPlat()}. Para voltar a rodar, ative de novo na plataforma.</p>
    <ul class="ap-lista">${L.map((x) => `<li><span>${esc(x.nome)}</span></li>`).join("")}</ul>
    <label class="g-campo">Senha da equipe<input type="password" id="apSenha" autocomplete="off" required></label>
    <p class="g-dica">Pedida toda vez, não fica guardada. A pausa entra no histórico, ao lado do sininho.</p>`;
  $("apMsg").textContent = ""; $("apIr").textContent = "Confirmar e pausar"; $("apIr").disabled = false;
  $("apModal").showModal(); $("apSenha").focus({ preventScroll: true });
}
function pzPausou(j) {
  AP = null; $("apModal").close(); avisarPainelSalvou("/gestao/pausar");
  if (!PZ) return;
  for (const f of j.itens || []) { const x = PZ.itens.find((y) => String(y.id) === String(f.id)); if (x) { if (f.erro) x.erro = f.erro; else { x.erro = ""; x.feito = f.ja ? "ja" : "pausada"; } } }
  const nao = (j.itens || []).filter((x) => x.erro).length;
  PZ.dito = `${j.feitos ? `✓ ${j.feitos === 1 ? "1 campanha pausada" : `${j.feitos} campanhas pausadas`} no ${apPlat()}.${j.historico === false ? " Só o registro no histórico falhou: anote." : " Está no histórico."}` : "Nenhuma campanha nova foi pausada."}${nao ? ` ${nao === 1 ? "1 não pausou" : `${nao} não pausaram`}: veja o motivo na lista.` : ""}`;
  PZ.mudou = true; desenharPausar(); ajPosicao(); $("pzCorpo").querySelector(".aj-feito")?.scrollIntoView({ block: "nearest" });
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-pz]"); if (b && PZ) return confirmarPausa([PZ.itens[+b.dataset.pz]]);
  if (e.target.id === "pzTodas" && PZ) return confirmarPausa(pzVivas());
  if (e.target.closest?.("[data-pz-fechar]")) { const leu = !!PZ?.mudou; $("pzModal").close(); if (leu) carregarVerba(); return; }
  const g = e.target.closest?.("[data-pz-ign]"); if (!g || !PZ) return;
  const x = PZ.itens[+g.dataset.pzIgn]; g.disabled = true;
  try { await gestaoPost("/gestao/continuas", { id: x.id, nome: x.nome, acao: "ignorar" }); x.feito = "ignorada"; x.erro = ""; desenharPausar(); }
  catch (er) { g.disabled = false; if (er?.message) { PZ.dito = `Não consegui salvar: ${er.message}`; desenharPausar(); } }
});

// ---------- Marcações do diário de otimizações (losango no gráfico de evolução) ----------
"""
    s = troca(s, "// ---------- Marcações do diário de otimizações (losango no gráfico de evolução) ----------\n", js, o)
    return s

# ---------------------------------------------------------------- painel
def painel(s, o):
    # sininho: em vez da lista comprida, um resumo e o botão que abre a janela no dash
    a = s.index("function itemContinuas(a, i, geral) {"); b = s.index("// Sininho da marca: as campanhas marcadas como contínuas", a)
    s = s[:a] + r"""// 31/12: a lista saiu do sininho; clicar abre no dash a janela com Pausar (uma ou todas) e "É contínua"
const textoContinuas = (a) => { const n = (a.campanhas || []).length; return `${n > 1 ? `${n} campanhas` : "1 campanha"} sem data final: ${a.nivel === "er" ? "ainda rodando, pausar" : "pausar hoje"}`; };
function itemContinuas(a, i, geral) {
  const L = a.campanhas || [], n = L.length, texto = textoContinuas(a);
  const nomes = `<span class="sino-camp-nota">${L.slice(0, 3).map((c) => esc(c.nome)).join(" · ")}${n > 3 ? ` e mais ${n - 3}` : ""}</span>`;
  const bt = `<span class="sino-acoes"><button type="button" class="sino-ver" data-sino="${i}" aria-label="Ver e pausar: ${esc(texto)}, ${esc(a.m.nome)}, ${platNome(a.p)}">Pausar →</button></span>`;
  return geral
    ? `<div class="sino-item com-marca ${a.nivel === "er" ? "er" : "at"}" role="group" data-sino="${i}"><span class="sino-logo" style="--cor:${esc(a.m.cor || "#4C5155")}">${quadroLogo(a.m)}</span><span><small><i aria-hidden="true"></i><b>${esc(a.m.nome)}</b> · ${platNome(a.p)}</small>${esc(texto)}${nomes}</span>${bt}</div>`
    : `<div class="sino-item ${a.nivel === "er" ? "er" : "at"}" role="group" data-sino="${i}"><i aria-hidden="true"></i><span><small>${platNome(a.p)}</small>${esc(texto)}${nomes}</span>${bt}</div>`;
}
""" + s[b:]
    s = troca(s, "  .sino-item.sino-cont { cursor: default; }\n", "  .sino-item .sino-camp-nota { display: block; margin-top: 2px; color: var(--cinza); font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }\n  .sino-item.sino-cont { cursor: default; }\n", o)
    s = troca(s, '// "Ok, desligo" esconde até o próximo dia útil (se ainda rodar, volta em vermelho); "Ignorar (é contínua)" vale para sempre.\n', '// "Ignorar (é contínua)" vale para sempre. (O "Ok, desligo" saiu em 31/12, quando entrou o Pausar.)\n', o)
    s = troca(s, 'const acao = a.id === "campanhas_continuas" || a.id === "cobranca_aguardando" ? "continuas"', 'const acao = a.id === "campanhas_continuas" ? "pausar" : a.id === "cobranca_aguardando" ? "continuas"', o)
    s = troca(s, '`${p === "google" ? "Google" : "Meta"}: ` : ""}${a.texto}`', '`${p === "google" ? "Google" : "Meta"}: ` : ""}${a.id === "campanhas_continuas" ? textoContinuas(a) : a.texto}`', o)
    s = troca(s, '  if (el.dataset.acao === "continuas") { abrirMarca', '  if (el.dataset.acao === "pausar") { abrirMarca(m.id, p); return irParaAlerta({ id: "campanhas_continuas", p }); } // sem data final: abre no dash a janela de pausar\n  if (el.dataset.acao === "continuas") { abrirMarca', o)
    s = troca(s, '} // campanhas contínuas: abre o sininho da marca (Ok / Ignorar)', '} // PIX aguardando: abre o sininho da marca', o)
    s = troca(s, '  if (a.id === "campanhas_continuas") return;\n', '  const pausar = a.id === "campanhas_continuas";\n', o)
    s = troca(s, '    const el = doc && mesmoDash(doc) ? doc.querySelector(alvo) : null;\n', '    // campanhas sem data final (31/12): abre no dash a janela de pausar\n    if (pausar) { const w = $("dash")?.contentWindow; if (doc && mesmoDash(doc) && doc.readyState === "complete" && typeof w?.abrirPausar === "function") return void w.abrirPausar(); await new Promise((r) => setTimeout(r, 250)); continue; }\n    const el = doc && mesmoDash(doc) ? doc.querySelector(alvo) : null;\n', o)
    s = troca(s, '  if (platAtual === "google" || platAtual === "meta") buscarGestao(atual, platAtual);\n});', '  if (platAtual === "google" || platAtual === "meta") buscarGestao(atual, platAtual);\n  if (["/gestao/pausar", "/gestao/aplicar"].includes(e.data.rota) && !$("histLista").hidden) lerHist();\n  if (e.data.rota === "/gestao/pausar") { const m = atual, p = platAtual; buscarCampanhas(m, p, true).then(() => { if (atual === m) desenharSino(); }); } // bolinhas VJ/VD/Pós\n});', o)
    s = troca(s, '  if (r.acao !== "orcamento") return `<div class="hist-reg">', '  if (r.acao === "pausar" && I.length) { const li = (x) => `<li>${quem(x)}${x.erro ? `<span><em>não pausou: ${esc(x.erro)}</em></span>` : ""}</li>`; return `<div class="hist-reg">${cab}<b>${certos.length === 1 ? "Campanha pausada" : `${certos.length} campanhas pausadas`}</b>${I.length === 1 ? `<ul>${li(I[0])}</ul>` : `<details><summary>ver campanhas</summary><ul>${I.map(li).join("")}</ul></details>`}</div>`; }\n  if (r.acao !== "orcamento") return `<div class="hist-reg">', o)
    return s

modo, arqs = sys.argv[1], sys.argv[2:]
for i, f in enumerate(arqs):
    s = open(f, encoding="utf-8").read(); assert "31/12" not in s or modo == "x" or "ausar campanhas" not in s, f"{f}: já aplicado"
    s = worker(s, "google" if i == 0 else "meta") if modo == "workers" else tela(s, f) if modo == "telas" else painel(s, f)
    open(f, "w", encoding="utf-8").write(s); print("ok", f)
