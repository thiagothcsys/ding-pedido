"use strict";
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = cents => "R$ " + (Number(cents || 0) / 100).toFixed(2).replace(".", ",");
const centsOf = v => Math.round(parseFloat(String(v || "0").replace(/\./g, "").replace(",", ".")) * 100) || 0;
const reais = cents => (Number(cents || 0) / 100).toFixed(2).replace(".", ",");
const digits = v => String(v || "").replace(/\D/g, "");
const fmtDate = iso => iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
const STATUS = { new: "Novo", accepted: "Aceito", preparing: "Preparando", ready: "Pronto", delivering: "Saiu para entrega", delivered: "Entregue", canceled: "Cancelado" };
const PAYMENT = { pix: "Pix", card: "Cartão", cash: "Dinheiro" };
const TYPE = { delivery: "Entrega", pickup: "Retirada", table: "Mesa" };
let me = null; // {user, owner_exists, store}
let pollTimer = null;

function toast(msg, ms = 3400) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, ms);
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || "GET",
    headers: { "content-type": "application/json" },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Algo deu errado. Tente de novo.");
  return data;
}
function navigate(path) { history.pushState({}, "", path); render(); }
document.addEventListener("click", e => {
  const a = e.target.closest("a[data-link]");
  if (a) { e.preventDefault(); navigate(a.getAttribute("href")); }
});
window.addEventListener("popstate", render);
function stopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
function modal(html) {
  $("#modal-root").innerHTML = `<div class="modal-back" id="modal-back"><div class="modal">${html}</div></div>`;
  $("#modal-back").addEventListener("click", e => { if (e.target.id === "modal-back") closeModal(); });
}
function closeModal() { $("#modal-root").innerHTML = ""; }
function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    out[el.name] = el.type === "checkbox" ? el.checked : el.value.trim();
  }
  return out;
}
function logoImg(size = 40) { return `<img src="/brand/ding-pedido-simbolo.svg" alt="Ding Pedido" width="${size}" height="${size}">`; }
function qrSvg(text) {
  try {
    const qr = qrcode(0, "M"); qr.addData(text); qr.make();
    return qr.createSvgTag({ cellSize: 5, margin: 8, scalable: true });
  } catch { return `<p class="muted small">QR indisponível</p>`; }
}
function waLink(phone, text) { return `https://wa.me/${digits(phone)}?text=${encodeURIComponent(text)}`; }

const PLANS = [
  { id: "essencial", name: "Essencial", price: "R$ 149", tagline: "Para começar a vender pelo seu link, sem comissão por pedido.",
    features: ["Cardápio digital com link e QR Code", "Pedidos de delivery, retirada e mesa", "Painel com aviso sonoro de novo pedido", "Pix pela chave da loja, cartão e dinheiro com troco", "Cupons de desconto", "Gestão de pedidos e cardápio", "Relatórios básicos", "Suporte no painel"] },
  { id: "completo", name: "Completo", price: "R$ 249", tagline: "Para vender mais e cuidar dos clientes que já compraram.", featured: true,
    features: ["Tudo do Essencial, mais:", "Cashback e fidelidade", "Clientes inativos e recompra pelo WhatsApp", "Relatórios completos e fechamento de caixa", "Motoboys com fechamento por entregador", "Banner de promoção e “peça também” na sacola", "Taxa de entrega por bairro, agendamento e horário automático", "Meta Pixel e Google Analytics", "Suporte prioritário"] },
];
function planBanners() {
  return `<section class="plans" aria-label="Planos do Ding Pedido">
    <h2>Planos para o seu restaurante vender sem pagar comissão por pedido</h2>
    <p class="plans-sub"><b>7 dias grátis, sem cartão.</b> Sem multa de cancelamento.</p>
    <div class="plans-grid">${PLANS.map(p => `
      <article class="plan-card${p.featured ? " featured" : ""}">
        ${p.featured ? `<span class="plan-badge">Mais completo</span>` : ""}
        <h3>${p.name}</h3><p class="plan-tagline">${p.tagline}</p>
        <p class="plan-price">${p.price}<span>/mês</span></p>
        <ul class="plan-features">${p.features.map(f => `<li>${esc(f)}</li>`).join("")}</ul>
        <a class="btn ${p.featured ? "green" : "ghost"} block" href="/lojista/cadastro?plano=${p.id}" data-link>Testar 7 dias grátis</a>
      </article>`).join("")}
    </div></section>`;
}

async function viewHome() {
  app.innerHTML = `<div class="hero">${logoImg(84)}
    <h1>Pediu? <span class="red">Ding!</span></h1>
    <p>Cardápio digital, pedidos e painel com aviso sonoro para o seu restaurante vender pelo próprio link e QR Code — sem baixar aplicativo e sem comissão por pedido.</p></div>
    ${planBanners()}
    <h2 class="section-title">Lojas parceiras</h2>
    <div class="searchbar"><input id="store-search" type="search" placeholder="Buscar restaurante, cidade ou tipo de comida…"></div>
    <div id="stores" class="stores-grid"><p class="muted">Carregando lojas…</p></div>`;
  const data = await api("/api/public/home");
  const draw = filter => {
    const list = data.stores.filter(s => !filter ||
      `${s.name} ${s.city} ${s.food_type}`.toLowerCase().includes(filter.toLowerCase()));
    $("#stores").innerHTML = list.length ? list.map(s => `
      <a class="store-card" href="/loja/${esc(s.slug)}" data-link>
        <h3>${esc(s.name)}</h3>
        <p class="muted small" style="margin:2px 0">${esc(s.food_type || "Restaurante")}${s.city ? " · " + esc(s.city) : ""}</p>
        <p style="margin:8px 0 0"><span class="pill ${s.open_now ? "open" : "closed"}">${s.open_now ? "Aberta agora" : "Fechada"}</span>
        <span class="pill gray">Entrega ${money(s.delivery_fee_cents)}</span></p>
      </a>`).join("")
      : `<p class="muted">Nenhuma loja encontrada${data.stores.length ? " para essa busca" : " ainda — seja a primeira: teste 7 dias grátis"}.</p>`;
  };
  draw("");
  $("#store-search").addEventListener("input", e => draw(e.target.value));
}

// ---------- Loja pública / sacola ----------
let cart = []; // {item, qty, optionIds, options, notes, unit}
function cartKey(slug) { return "ding_cart_" + slug; }
function saveCart(slug) { localStorage.setItem(cartKey(slug), JSON.stringify(cart)); }
function loadCart(slug) { try { cart = JSON.parse(localStorage.getItem(cartKey(slug)) || "[]"); } catch { cart = []; } }
const cartSubtotal = () => cart.reduce((s, l) => s + l.unit * l.qty, 0);
const cartCount = () => cart.reduce((s, l) => s + l.qty, 0);

async function viewStore(slug, params) {
  loadCart(slug);
  const mesa = params.get("mesa") || "";
  const data = await api("/api/public/store/" + encodeURIComponent(slug));
  const s = data.store, menu = data.menu;
  if (s.meta_pixel_id && !window._dingPixel) {
    window._dingPixel = true;
    const scr = document.createElement("script");
    scr.textContent = `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${s.meta_pixel_id}');fbq('track','PageView');`;
    document.head.appendChild(scr);
  }
  if (s.ga4_id && !window._dingGa) {
    window._dingGa = true;
    const scr = document.createElement("script"); scr.async = true;
    scr.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(s.ga4_id);
    document.head.appendChild(scr);
    const init = document.createElement("script");
    init.textContent = `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${s.ga4_id}');`;
    document.head.appendChild(init);
  }
  const catName = id => (menu.categories.find(c => c.id === id) || {}).name || "Outros";
  const groups = {};
  for (const item of menu.items) (groups[catName(item.category_id)] ||= []).push(item);
  app.innerHTML = `
    <div class="card" style="border-top:6px solid ${esc(s.color || "#dc2626")}">
      ${s.image_url ? `<img src="${esc(s.image_url)}" alt="" style="width:100%;max-height:220px;object-fit:cover;border-radius:12px">` : ""}
      <h1 style="margin:10px 0 4px">${esc(s.name)}</h1>
      <p class="muted" style="margin:0">${esc(s.description || "")}</p>
      <p class="small muted">${esc(s.food_type)}${s.city ? " · " + esc(s.city) : ""}${s.hours ? " · " + esc(s.hours) : ""} · Preparo ~${s.prep_time_min} min</p>
      <p><span class="pill ${s.open_now ? "open" : "closed"}">${s.open_now ? "Aberta agora" : "Fechada agora"}</span>
      <span class="pill gray">Entrega ${money(s.delivery_fee_cents)}${s.free_delivery_above_cents ? " · grátis acima de " + money(s.free_delivery_above_cents) : ""}</span>
      ${s.min_order_cents ? `<span class="pill gray">Mínimo ${money(s.min_order_cents)}</span>` : ""}
      ${mesa ? `<span class="pill trial">Mesa ${esc(mesa)}</span>` : ""}</p>
      ${!data.subscription_ok ? `<div class="alert red">Esta loja parou de receber pedidos no momento.</div>` : ""}
      ${data.subscription_ok && !s.open_now ? `<div class="alert yellow">A loja está fechada agora${s.accepts_scheduling ? " — você pode agendar o pedido no fechamento" : ""}.</div>` : ""}
    </div>
    ${s.banner_text || s.banner_image_url ? `<div class="banner-promo">${s.banner_image_url ? `<img src="${esc(s.banner_image_url)}" alt="">` : ""}${esc(s.banner_text)}</div>` : ""}
    <div class="searchbar"><input id="menu-search" type="search" placeholder="Buscar no cardápio…"></div>
    <div id="menu"></div>
    <div id="cart-bar"></div>`;
  const drawMenu = filter => {
    $("#menu").innerHTML = Object.entries(groups).map(([cat, items]) => {
      const visible = items.filter(i => !filter || `${i.name} ${i.description}`.toLowerCase().includes(filter.toLowerCase()));
      if (!visible.length) return "";
      return `<h3 class="cat-title">${esc(cat)}</h3>` + visible.map(i => `
        <div class="menu-item">
          ${i.image_url ? `<img src="${esc(i.image_url)}" alt="">` : ""}
          <div class="grow"><h4>${esc(i.name)}</h4>
            <p class="muted small" style="margin:0">${esc(i.description)}</p>
            <p style="margin:6px 0 0"><span class="price">${money(i.price_cents)}</span>${i.old_price_cents > i.price_cents ? `<span class="old-price">${money(i.old_price_cents)}</span>` : ""}</p></div>
          <button class="btn small" data-add="${i.id}" ${!i.available ? "disabled" : ""}>${i.available ? "Adicionar" : "Esgotado"}</button>
        </div>`).join("");
    }).join("") || `<p class="muted">Nenhum item encontrado.</p>`;
    document.querySelectorAll("[data-add]").forEach(b => b.addEventListener("click", () => {
      const item = menu.items.find(i => i.id === b.dataset.add);
      openItem(item, slug, () => drawCartBar(s, mesa));
    }));
  };
  const drawCartBar = () => {
    $("#cart-bar").innerHTML = cartCount() ? `<div class="cart-bar">
      <span><b>${cartCount()} item(ns)</b> · ${money(cartSubtotal())}</span>
      <button class="btn green" id="open-cart">Ver sacola</button></div>` : "";
    const b = $("#open-cart");
    if (b) b.addEventListener("click", () => openCheckout(s, menu, mesa));
  };
  drawMenu(""); drawCartBar();
  $("#menu-search").addEventListener("input", e => drawMenu(e.target.value));
}
function openItem(item, slug, onDone) {
  modal(`<h2 style="margin-top:0">${esc(item.name)}</h2>
    ${item.image_url ? `<img src="${esc(item.image_url)}" style="width:100%;max-height:240px;object-fit:cover;border-radius:14px">` : ""}
    <p class="muted">${esc(item.description)}</p>
    <p class="price" style="font-size:20px">${money(item.price_cents)}</p>
    <form id="item-form">
      ${item.groups.map(g => `<fieldset style="border:1px solid var(--line);border-radius:12px;margin:12px 0">
        <legend><b>${esc(g.name)}</b>${g.required ? ' <span class="pill red">obrigatório</span>' : ""} <span class="muted small">até ${g.max_select}</span></legend>
        ${g.options.map(o => `<label class="check" style="font-weight:500">
          <input type="${g.max_select === 1 ? "radio" : "checkbox"}" name="grp_${g.id}" value="${o.id}" data-price="${o.price_cents}" data-name="${esc(o.name)}">
          ${esc(o.name)}${o.price_cents ? ` <span class="price">+ ${money(o.price_cents)}</span>` : ""}</label>`).join("")}
      </fieldset>`).join("")}
      <label>Observações</label><input name="notes" placeholder="Ex.: sem cebola">
      <label>Quantidade</label>
      <div class="qty"><button type="button" id="q-minus">−</button><b id="q-val">1</b><button type="button" id="q-plus">+</button></div>
      <p style="margin-top:16px"><button class="btn block" type="submit" id="item-submit">Adicionar à sacola</button></p>
      <button class="btn ghost block" type="button" onclick="document.getElementById('modal-root').innerHTML=''">Cancelar</button>
    </form>`);
  let qty = 1;
  const update = () => {
    $("#q-val").textContent = qty;
    const extra = [...document.querySelectorAll("#item-form input:checked")].reduce((sum, i) => sum + Number(i.dataset.price || 0), 0);
    $("#item-submit").textContent = `Adicionar ${qty} · ${money((item.price_cents + extra) * qty)}`;
  };
  $("#q-minus").onclick = () => { qty = Math.max(1, qty - 1); update(); };
  $("#q-plus").onclick = () => { qty = Math.min(50, qty + 1); update(); };
  $("#item-form").addEventListener("change", e => {
    if (e.target.type === "checkbox") {
      const group = item.groups.find(g => "grp_" + g.id === e.target.name);
      const checked = document.querySelectorAll(`input[name="${e.target.name}"]:checked`);
      if (group && checked.length > group.max_select) { e.target.checked = false; toast(`Você pode escolher até ${group.max_select} em “${group.name}”.`); }
    }
    update();
  });
  update();
  $("#item-form").addEventListener("submit", e => {
    e.preventDefault();
    const chosen = [...document.querySelectorAll("#item-form input:checked")];
    for (const g of item.groups) {
      const inGroup = chosen.filter(i => i.name === "grp_" + g.id);
      if (g.required && inGroup.length < Math.max(1, g.min_select)) { toast(`Escolha uma opção em “${g.name}”.`); return; }
    }
    const unit = item.price_cents + chosen.reduce((sum, i) => sum + Number(i.dataset.price || 0), 0);
    cart.push({
      item_id: item.id, name: item.name, qty, unit,
      option_ids: chosen.map(i => i.value),
      options: chosen.map(i => ({ name: i.dataset.name, price_cents: Number(i.dataset.price || 0) })),
      notes: formData(e.target).notes || "",
    });
    saveCart(slug); closeModal(); toast("Item adicionado à sacola."); onDone && onDone();
  });
}
function openCheckout(s, menu, mesa) {
  const upsell = s.plan === "completo" ? menu.items.filter(i => i.available &&
    !cart.some(l => l.item_id === i.id) &&
    /bebida|refrigerante|suco|sobremesa|doce|acompanhamento/i.test(
      (menu.categories.find(c => c.id === i.category_id) || {}).name || "")).slice(0, 4) : [];
  modal(`<h2 style="margin-top:0">Sua sacola — ${esc(s.name)}</h2>
    <div id="cart-lines"></div>
    ${upsell.length ? `<h3>Peça também</h3>${upsell.map(i => `<div class="cart-line"><span>${esc(i.name)} · <b>${money(i.price_cents)}</b></span>
      <button class="btn small ghost" data-upsell="${i.id}">Adicionar</button></div>`).join("")}` : ""}
    <form id="checkout-form">
      <label>Seu nome *</label><input name="customer_name" required autocomplete="name">
      <label>Seu WhatsApp (com DDD) *</label><input name="phone" required inputmode="tel" placeholder="(87) 99999-9999">
      <div id="cashback-box"></div>
      <label>Como você quer receber?</label>
      <select name="type" id="co-type">
        <option value="delivery" ${mesa ? "" : "selected"}>Entrega</option>
        <option value="pickup">Retirada no balcão</option>
        <option value="table" ${mesa ? "selected" : ""}>Na mesa</option>
      </select>
      <div id="co-address"><label>Endereço de entrega *</label><input name="address" placeholder="Rua, número, bairro, referência">
      ${s.neighborhood_fees && s.neighborhood_fees.length ? `<label>Bairro</label><select name="neighborhood">
        <option value="">Outro bairro (taxa padrão ${money(s.delivery_fee_cents)})</option>
        ${s.neighborhood_fees.map(n => `<option value="${esc(n.neighborhood)}">${esc(n.neighborhood)} — ${money(n.fee_cents)}</option>`).join("")}
      </select>` : `<input type="hidden" name="neighborhood" value="">`}</div>
      <div id="co-table" hidden><label>Número da mesa *</label><input name="table_number" value="${esc(mesa)}"></div>
      <label>Pagamento</label>
      <select name="payment" id="co-payment">
        <option value="pix">Pix${s.pix_key ? " (chave da loja)" : ""}</option>
        <option value="card">Cartão na entrega/retirada</option>
        <option value="cash">Dinheiro</option>
      </select>
      <div id="co-pix">${s.pix_key ? `<div class="alert gray">Chave Pix da loja: <b id="pix-key">${esc(s.pix_key)}</b>${s.pix_name ? ` (${esc(s.pix_name)})` : ""}
        <button type="button" class="btn small ghost" id="copy-pix">Copiar chave</button><br>
        <span class="small">Pague e envie o comprovante para a loja confirmar.</span></div>` : ""}</div>
      <div id="co-change" hidden><label>Troco para quanto? (R$)</label><input name="change_for" inputmode="decimal" placeholder="Ex.: 50,00"></div>
      <label>Cupom de desconto</label><input name="coupon_code" placeholder="Ex.: BEMVINDO10" style="text-transform:uppercase">
      ${s.accepts_scheduling ? `<label>Agendar para (opcional)</label><input name="scheduled_for" type="datetime-local">` : ""}
      <label>Observações do pedido</label><input name="notes">
      <div id="co-totals" style="margin:14px 0"></div>
      <button class="btn green block" type="submit" id="co-submit">Enviar pedido</button>
      <p class="muted small center">Os valores são conferidos no servidor ao enviar.</p>
    </form>`);
  const drawLines = () => {
    $("#cart-lines").innerHTML = cart.length ? cart.map((l, idx) => `<div class="cart-line">
      <span><b>${l.qty}× ${esc(l.name)}</b>${l.options.length ? `<br><span class="muted small">${l.options.map(o => esc(o.name)).join(", ")}</span>` : ""}
      ${l.notes ? `<br><span class="muted small">Obs.: ${esc(l.notes)}</span>` : ""}</span>
      <span style="text-align:right"><b>${money(l.unit * l.qty)}</b><br>
      <span class="qty"><button type="button" data-dec="${idx}">−</button><button type="button" data-inc="${idx}">+</button>
      <button type="button" data-del="${idx}" title="Remover">×</button></span></span></div>`).join("")
      : `<p class="muted">Sacola vazia.</p>`;
    document.querySelectorAll("[data-inc]").forEach(b => b.onclick = () => { cart[+b.dataset.inc].qty++; saveCart(s.slug); drawLines(); drawTotals(); });
    document.querySelectorAll("[data-dec]").forEach(b => b.onclick = () => { const l = cart[+b.dataset.dec]; l.qty--; if (l.qty < 1) cart.splice(+b.dataset.dec, 1); saveCart(s.slug); drawLines(); drawTotals(); });
    document.querySelectorAll("[data-del]").forEach(b => b.onclick = () => { cart.splice(+b.dataset.del, 1); saveCart(s.slug); drawLines(); drawTotals(); });
  };
  const drawTotals = () => {
    const type = $("#co-type").value;
    let fee = type === "delivery" ? s.delivery_fee_cents : 0;
    const nb = document.querySelector('[name="neighborhood"]');
    if (type === "delivery" && nb && nb.value) {
      const m = (s.neighborhood_fees || []).find(n => n.neighborhood === nb.value);
      if (m) fee = m.fee_cents;
    }
    if (s.free_delivery_above_cents && cartSubtotal() >= s.free_delivery_above_cents) fee = 0;
    $("#co-totals").innerHTML = `<div class="kv"><span>Subtotal</span><b>${money(cartSubtotal())}</b></div>
      <div class="kv"><span>Entrega</span><b>${type === "delivery" ? money(fee) : "—"}</b></div>
      <div class="kv"><span>Total estimado</span><b>${money(cartSubtotal() + fee)}</b></div>
      ${s.cashback_percent ? `<p class="muted small">Você ganha ${s.cashback_percent}% de cashback neste pedido.</p>` : ""}`;
  };
  drawLines(); drawTotals();
  document.querySelectorAll("[data-upsell]").forEach(b => b.onclick = () => {
    const item = menu.items.find(i => i.id === b.dataset.upsell);
    cart.push({ item_id: item.id, name: item.name, qty: 1, unit: item.price_cents, option_ids: [], options: [], notes: "" });
    saveCart(s.slug); drawLines(); drawTotals(); b.disabled = true; b.textContent = "Adicionado";
  });
  const syncType = () => {
    const type = $("#co-type").value;
    $("#co-address").hidden = type !== "delivery";
    $("#co-table").hidden = type !== "table";
    drawTotals();
  };
  $("#co-type").addEventListener("change", syncType); syncType();
  const nb = document.querySelector('[name="neighborhood"]');
  if (nb) nb.addEventListener("change", drawTotals);
  $("#co-payment").addEventListener("change", e => {
    $("#co-change").hidden = e.target.value !== "cash";
    $("#co-pix").hidden = e.target.value !== "pix";
  });
  const copyBtn = $("#copy-pix");
  if (copyBtn) copyBtn.onclick = async () => { await navigator.clipboard.writeText(s.pix_key); toast("Chave Pix copiada."); };
  const phoneInput = document.querySelector('[name="phone"]');
  phoneInput.addEventListener("blur", async () => {
    if (s.plan !== "completo" || digits(phoneInput.value).length < 10) return;
    try {
      const r = await api("/api/public/cashback", { method: "POST", body: { slug: s.slug, phone: phoneInput.value } });
      $("#cashback-box").innerHTML = r.cashback_cents > 0
        ? `<label class="check"><input type="checkbox" name="use_cashback"> Usar meu cashback de ${money(r.cashback_cents)}</label>` : "";
    } catch { /* silencioso */ }
  });
  $("#checkout-form").addEventListener("submit", async e => {
    e.preventDefault();
    if (!cart.length) { toast("Sua sacola está vazia."); return; }
    const f = formData(e.target);
    const btn = $("#co-submit"); btn.disabled = true; btn.textContent = "Enviando…";
    try {
      const order = await api("/api/public/orders", { method: "POST", body: {
        slug: s.slug, customer_name: f.customer_name, phone: f.phone, type: f.type,
        address: f.address || "", neighborhood: f.neighborhood || "", table_number: f.table_number || "",
        payment: f.payment, change_for: f.change_for ? centsOf(f.change_for) / 100 : 0,
        coupon_code: f.coupon_code || "", notes: f.notes || "",
        scheduled_for: f.scheduled_for ? new Date(f.scheduled_for).toISOString() : null,
        use_cashback: !!f.use_cashback,
        items: cart.map(l => ({ item_id: l.item_id, qty: l.qty, option_ids: l.option_ids, notes: l.notes })),
      }});
      cart = []; saveCart(s.slug);
      localStorage.setItem("ding_last_order", order.code);
      closeModal();
      toast("Pedido enviado! Acompanhe pelo código " + order.code);
      navigate("/pedido/" + order.code);
    } catch (err2) {
      toast(err2.message, 5200);
      btn.disabled = false; btn.textContent = "Enviar pedido";
    }
  });
}
async function viewOrder(code) {
  const draw = async () => {
    const data = await api("/api/public/orders/" + encodeURIComponent(code));
    const o = data.order;
    const steps = ["new", "accepted", "preparing", "ready", "delivering", "delivered"];
    const idx = steps.indexOf(o.status);
    app.innerHTML = `<div class="card center">
      ${logoImg(56)}
      <h1 style="margin:8px 0 2px">Pedido ${esc(o.code)}</h1>
      <p class="muted">${esc(data.store.name)} · ${TYPE[o.type]}${o.type === "table" ? " " + esc(o.table_number) : ""} · ${PAYMENT[o.payment]}</p>
      ${o.status === "canceled" ? `<div class="alert red">Este pedido foi cancelado pela loja.</div>` : `
      <div class="steps" style="text-align:left;max-width:460px;margin:16px auto">
        ${steps.map((st, i) => `<li class="${i <= idx ? "done" : ""}"><span class="dot">${i <= idx ? "✓" : i + 1}</span>
          <span><b>${STATUS[st]}</b>${i === idx ? " — agora" : ""}</span></li>`).join("")}
      </div>`}
      <div style="text-align:left;max-width:460px;margin:0 auto">
        ${o.items.map(i => `<div class="kv"><span>${i.qty}× ${esc(i.name)}${i.options.length ? ` <span class="muted small">(${i.options.map(x => esc(x.name)).join(", ")})</span>` : ""}</span><b>${money(i.price_cents * i.qty)}</b></div>`).join("")}
        <div class="kv"><span>Subtotal</span><span>${money(o.subtotal_cents)}</span></div>
        ${o.discount_cents ? `<div class="kv"><span>Desconto ${esc(o.coupon_code)}</span><span>− ${money(o.discount_cents)}</span></div>` : ""}
        <div class="kv"><span>Entrega</span><span>${money(o.delivery_fee_cents)}</span></div>
        ${o.cashback_used_cents ? `<div class="kv"><span>Cashback usado</span><span>− ${money(o.cashback_used_cents)}</span></div>` : ""}
        <div class="kv"><span><b>Total</b></span><b>${money(o.total_cents)}</b></div>
        ${o.payment === "cash" && o.change_for_cents ? `<p class="muted small">Troco para ${money(o.change_for_cents)}.</p>` : ""}
        ${o.scheduled_for ? `<p class="muted small">Agendado para ${fmtDate(o.scheduled_for)}.</p>` : ""}
      </div>
      <p class="muted small">Guarde o código <b>${esc(o.code)}</b> para acompanhar. Atualiza sozinho.</p>
      ${data.store.whatsapp ? `<a class="btn green" target="_blank" rel="noopener" href="${waLink(data.store.whatsapp, "Olá! Sobre meu pedido " + o.code + " no Ding Pedido…")}">Falar com a loja no WhatsApp</a>` : ""}
    </div>`;
  };
  await draw();
  stopPoll(); pollTimer = setInterval(() => draw().catch(() => {}), 6000);
}
function viewMyOrder() {
  const last = localStorage.getItem("ding_last_order") || "";
  app.innerHTML = `<div class="card" style="max-width:520px;margin:24px auto">
    <h2>Meu Pedido</h2>
    <p class="muted">Digite o código do pedido (ex.: DP-ABC123XYZ9) para acompanhar.</p>
    <form id="my-order-form"><label>Código do pedido</label>
      <input name="code" value="${esc(last)}" required style="text-transform:uppercase">
      <p><button class="btn block" type="submit">Acompanhar pedido</button></p></form>
    ${last ? `<p class="center"><a href="/pedido/${esc(last)}" data-link>Ver meu último pedido (${esc(last)})</a></p>` : ""}
  </div>`;
  $("#my-order-form").addEventListener("submit", e => {
    e.preventDefault();
    navigate("/pedido/" + formData(e.target).code.toUpperCase());
  });
}

// ---------- Login / cadastro ----------
function authCard(title, inner) {
  return `<div class="card" style="max-width:520px;margin:24px auto">
    <div class="center">${logoImg(64)}<h2 style="margin:8px 0 2px">${title}</h2>
    <p class="muted small" style="margin:0">Ding Pedido — Pediu? Ding!</p></div>${inner}</div>`;
}
function viewMerchantLogin(params) {
  if (me && me.user && me.user.role === "merchant") return viewMerchantPanel();
  if (me && me.user && me.user.role === "owner") {
    app.innerHTML = authCard("Área do lojista", `
      <div class="alert gray">Você está conectado como <b>dono da plataforma</b>. Para abrir o painel de uma loja, entre na Área do Dono e toque em “Painel da loja” no cliente.</div>
      <a class="btn block" href="/dono" data-link>Ir para a Área do Dono</a>
      <p><button class="btn ghost block" id="logout-btn">Sair</button></p>`);
    $("#logout-btn").onclick = logout;
    return;
  }
  app.innerHTML = authCard("Área do lojista", `
    <p style="margin-top:18px"><a class="btn green block" href="/lojista/cadastro" data-link>Criar conta grátis — 7 dias de teste</a></p>
    <p class="center muted small">Essencial R$ 149/mês · Completo R$ 249/mês · sem cartão</p>
    <hr style="border:0;border-top:1px solid var(--line);margin:18px 0">
    <form id="login-form">
      <label>E-mail</label><input name="email" type="email" required autocomplete="email">
      <label>Senha</label><input name="password" type="password" required autocomplete="current-password">
      <p><button class="btn block" type="submit">Entrar no meu restaurante</button></p>
    </form>
    <p class="muted small center">Esqueceu a senha? Nesta fase não há recuperação por e-mail:
    peça ao suporte do Ding Pedido para redefinir seu acesso.</p>`);
  $("#login-form").addEventListener("submit", async e => {
    e.preventDefault();
    try {
      await api("/api/auth/login", { method: "POST", body: formData(e.target) });
      await refreshMe(); toast("Bem-vindo de volta!"); render();
    } catch (err2) { toast(err2.message, 5000); }
  });
}
function viewMerchantSignup(params) {
  const plan = params.get("plano") === "completo" ? "completo" : "essencial";
  app.innerHTML = `<div class="card" style="max-width:640px;margin:24px auto">
    <div class="center">${logoImg(64)}<h2 style="margin:8px 0 2px">Criar conta grátis no Ding Pedido</h2>
    <p class="muted" style="margin:0"><b>7 dias de teste, sem cartão.</b> Sem multa de cancelamento.</p></div>
    <form id="signup-form">
      <label>Plano</label>
      <select name="plan" id="signup-plan">
        <option value="essencial" ${plan === "essencial" ? "selected" : ""}>Essencial — R$ 149/mês</option>
        <option value="completo" ${plan === "completo" ? "selected" : ""}>Completo — R$ 249/mês (mais completo)</option>
      </select>
      <p class="muted small" id="plan-summary"></p>
      <div class="grid2">
        <div><label>Seu nome *</label><input name="name" required autocomplete="name"></div>
        <div><label>WhatsApp da loja *</label><input name="whatsapp" required inputmode="tel" placeholder="(87) 99999-9999"></div>
      </div>
      <label>E-mail de acesso *</label><input name="email" type="email" required autocomplete="email">
      <label>Crie uma senha (mín. 8 caracteres) *</label><input name="password" type="password" required autocomplete="new-password">
      <label>Nome da loja *</label><input name="store_name" required placeholder="Ex.: Burger da Praça">
      <div class="grid2">
        <div><label>Tipo de comida</label><input name="food_type" placeholder="Ex.: Hamburgueria"></div>
        <div><label>Cidade</label><input name="city" placeholder="Ex.: Arcoverde"></div>
      </div>
      <p><button class="btn green block" type="submit">Criar minha loja e começar os 7 dias grátis</button></p>
      <p class="muted small center">A loja nasce fechada: você monta o cardápio e abre quando estiver pronta.
      Um teste por e-mail/conta.</p>
    </form>
    <p class="center"><a href="/lojista" data-link>Já tenho conta — entrar</a></p>
  </div>${planBanners()}`;
  const summary = () => {
    const p = PLANS.find(x => x.id === $("#signup-plan").value);
    $("#plan-summary").textContent = `${p.name}: ${p.features.slice(0, 4).join(" · ")}…`;
  };
  $("#signup-plan").addEventListener("change", summary); summary();
  $("#signup-form").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true;
    try {
      const r = await api("/api/auth/signup", { method: "POST", body: formData(e.target) });
      await refreshMe();
      toast("Conta criada! Seu teste de 7 dias começou.");
      navigate("/lojista");
    } catch (err2) { toast(err2.message, 5600); btn.disabled = false; }
  });
}
async function logout() {
  await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
  stopPoll(); await refreshMe(); navigate("/");
}
async function refreshMe() { me = await api("/api/auth/me"); return me; }

// ---------- Painel do lojista ----------
let panel = null; // bootstrap
let panelStoreId = null; // quando dono abre painel de uma loja
let soundOn = false, audioCtx = null, lastNewCount = 0;
function bell() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t = audioCtx.currentTime;
    // Compressor + volume no máximo: telefone antigo bem alto, sem estourar
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 14;
    comp.attack.value = 0.002; comp.release.value = 0.18;
    const master = audioCtx.createGain();
    master.gain.value = 1.0;
    comp.connect(master).connect(audioCtx.destination);
    // Telefone antigo: duas campainhas de metal batendo alternadas, rápido,
    // em rajada longa de toque (cerca de 2,6 segundos), repetindo a cada 5s
    const bells = [1244, 1568];
    const strikes = 52; // uma batida a cada 50ms
    for (let i = 0; i < strikes; i++) {
      const start = t + i * 0.05;
      const freq = bells[i % 2];
      [[freq, 0.85, "triangle"], [freq * 2.02, 0.4, "sine"], [freq * 2.94, 0.2, "sine"], [freq * 4.2, 0.08, "sine"]].forEach(([f, vol, type]) => {
        const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
        osc.frequency.value = f; osc.type = type;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(vol, start + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.09);
        osc.connect(gain).connect(comp);
        osc.start(start); osc.stop(start + 0.1);
      });
    }
    if (navigator.vibrate) navigator.vibrate([600, 150, 600, 150, 900]);
  } catch { /* sem áudio */ }
}
async function loadPanel() {
  const q = panelStoreId ? "?store_id=" + encodeURIComponent(panelStoreId) : "";
  panel = await api("/api/merchant/bootstrap" + q);
  return panel;
}
async function viewMerchantPanel(storeId = null) {
  panelStoreId = storeId;
  await loadPanel();
  const s = panel.store;
  const newCount = panel.orders.filter(o => o.status === "new").length;
  lastNewCount = newCount;
  const steps = [
    { done: panel.menu.items.length > 0, label: "Montar o cardápio", hint: "Categorias, itens, fotos e adicionais", tab: "cardapio" },
    { done: !!s.pix_key, label: "Configurar Pix, entrega e horário", hint: "Chave Pix, taxa de entrega e funcionamento", tab: "config" },
    { done: !!s.is_open, label: "Abrir a loja", hint: "Ligue “Loja aberta” nas configurações", tab: "config" },
    { done: false, label: "Compartilhar link e QR Code", hint: location.origin + "/loja/" + s.slug, tab: "qr" },
  ];
  app.innerHTML = `
    <div class="row" style="align-items:flex-start">
      <div><h1 style="margin:4px 0">${esc(s.name)}</h1>
      <p class="muted small" style="margin:0">Plano ${s.plan === "completo" ? "Completo R$ 249/mês" : "Essencial R$ 149/mês"} ·
      <a href="/loja/${esc(s.slug)}" data-link>${location.host}/loja/${esc(s.slug)}</a></p></div>
      <button class="btn ghost small" id="logout-btn">Sair</button>
    </div>
    ${s.subscription_status === "trial" && s.subscription_ok ? `<div class="alert yellow">Teste grátis: restam <b>${s.trial_days_left} dia(s)</b>. Depois, ${money(s.monthly_fee_cents)}/mês para continuar recebendo pedidos.</div>` : ""}
    ${!s.subscription_ok ? `<div class="alert red"><b>Assinatura suspensa:</b> o teste/assinatura terminou e a loja parou de receber pedidos. Fale com o suporte do Ding Pedido para assinar e reativar na hora.</div>` : ""}
    ${me.user.must_change ? `<div class="alert yellow">Você entrou com uma senha inicial. Troque sua senha em <b>Meu acesso</b>.</div>` : ""}
    <div id="new-order-alert"></div>
    <div class="card"><h3>Primeiros passos</h3>
      <ul class="steps">${steps.map((st, i) => `<li class="${st.done ? "done" : ""}"><span class="dot">${st.done ? "✓" : i + 1}</span>
        <span style="flex:1"><b>${st.label}</b><br><span class="muted small">${esc(st.hint)}</span></span>
        <button class="btn small ghost" data-goto="${st.tab}">Abrir</button></li>`).join("")}</ul>
      <p style="margin:14px 0 0"><button class="btn ${soundOn ? "green" : ""}" id="sound-btn">${soundOn ? "🔔 Aviso sonoro ativado" : "Ativar aviso sonoro"}</button>
      <span class="muted small">O toque de telefone antigo toca bem alto e repete a cada 5 segundos até aceitar ou cancelar o pedido novo. Deixe o volume do aparelho no máximo.</span></p>
    </div>
    <div class="tabs" id="panel-tabs">
      ${[["pedidos", "Pedidos"], ["cardapio", "Cardápio"], ["cupons", "Cupons"], ["clientes", "Clientes"],
         ["motoboys", "Motoboys"], ["relatorios", "Relatórios"], ["qr", "QR Codes"], ["config", "Configurações"],
         ["suporte", "Suporte"], ["acesso", "Meu acesso"]]
        .map(([id, label]) => `<button data-tab="${id}">${label}${id === "pedidos" && newCount ? `<span class="count">${newCount}</span>` : ""}</button>`).join("")}
    </div>
    <div id="tab-body"></div>`;
  $("#logout-btn").onclick = logout;
  $("#sound-btn").onclick = () => { soundOn = true; bell(); $("#sound-btn").textContent = "🔔 Aviso sonoro ativado"; $("#sound-btn").classList.add("green"); toast("Aviso sonoro ativado."); };
  document.querySelectorAll("[data-goto]").forEach(b => b.onclick = () => showTab(b.dataset.goto));
  document.querySelectorAll("#panel-tabs button").forEach(b => b.onclick = () => showTab(b.dataset.tab));
  showTab("pedidos");
  stopPoll();
  pollTimer = setInterval(async () => {
    try {
      const q = panelStoreId ? "?store_id=" + encodeURIComponent(panelStoreId) : "";
      const data = await api("/api/merchant/orders" + q);
      const count = data.orders.filter(o => o.status === "new").length;
      panel.orders = data.orders; panel.store = data.store;
      const alertBox = $("#new-order-alert");
      if (alertBox) alertBox.innerHTML = count
        ? `<div class="alert yellow">🔔 <b>${count} pedido(s) novo(s)</b> esperando aceite.</div>` : "";
      if (count > 0 && soundOn) bell();
      if (count !== lastNewCount) {
        lastNewCount = count;
        const tabBtn = document.querySelector('[data-tab="pedidos"]');
        if (tabBtn) tabBtn.innerHTML = `Pedidos${count ? `<span class="count">${count}</span>` : ""}`;
        if ($("#tab-body").dataset.tab === "pedidos") showTab("pedidos", true);
      }
    } catch { /* tenta de novo no próximo ciclo */ }
  }, 5000);
}
function showTab(tab, keepScroll = false) {
  document.querySelectorAll("#panel-tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  const body = $("#tab-body"); body.dataset.tab = tab;
  const y = window.scrollY;
  ({ pedidos: tabOrders, cardapio: tabMenu, cupons: tabCoupons, clientes: tabCustomers,
     motoboys: tabDrivers, relatorios: tabReports, qr: tabQr, config: tabConfig,
     suporte: tabSupport, acesso: tabAccess }[tab] || tabOrders)(body);
  if (keepScroll) window.scrollTo(0, y);
}
async function panelPost(path, body) {
  const payload = panelStoreId ? { ...body, store_id: panelStoreId } : body;
  return api(path, { method: "POST", body: payload });
}
function orderCard(o, { ownerView = false } = {}) {
  const next = { new: ["accepted", "Aceitar pedido"], accepted: ["preparing", "Começar preparo"],
    preparing: ["ready", "Marcar pronto"], ready: [o.type === "delivery" ? "delivering" : "delivered", o.type === "delivery" ? "Saiu para entrega" : "Entregar"],
    delivering: ["delivered", "Marcar entregue"] }[o.status];
  return `<div class="order-card${o.status === "new" ? " is-new" : ""}">
    <div class="order-head"><span><b>${esc(o.code)}</b> · ${esc(o.customer_name)} · ${esc(o.phone)}</span>
      <span class="pill ${o.status === "new" ? "trial" : o.status === "canceled" ? "red" : "green"}">${STATUS[o.status]}</span></div>
    <p class="muted small" style="margin:4px 0">${fmtDate(o.created_at)} · ${TYPE[o.type]}${o.type === "table" ? " " + esc(o.table_number) : ""}
      ${o.address ? " · " + esc(o.address) : ""}${o.neighborhood ? " (" + esc(o.neighborhood) + ")" : ""}
      · ${PAYMENT[o.payment]}${o.payment === "cash" && o.change_for_cents ? " · troco para " + money(o.change_for_cents) : ""}
      ${o.scheduled_for ? " · agendado " + fmtDate(o.scheduled_for) : ""}</p>
    ${o.items.map(i => `<div class="kv"><span>${i.qty}× ${esc(i.name)}${i.options.length ? ` <span class="muted small">(${i.options.map(x => esc(x.name)).join(", ")})</span>` : ""}${i.notes ? `<br><span class="muted small">Obs.: ${esc(i.notes)}</span>` : ""}</span><b>${money(i.price_cents * i.qty)}</b></div>`).join("")}
    ${o.notes ? `<p class="small">Obs. do pedido: ${esc(o.notes)}</p>` : ""}
    <div class="kv"><span>Subtotal ${money(o.subtotal_cents)}${o.discount_cents ? " · desconto −" + money(o.discount_cents) : ""} · entrega ${money(o.delivery_fee_cents)}${o.cashback_used_cents ? " · cashback −" + money(o.cashback_used_cents) : ""}</span>
      <b>Total ${money(o.total_cents)}</b></div>
    ${ownerView ? "" : `<div class="row no-print" style="margin-top:12px">
      ${next ? `<button class="btn green small" data-status="${next[0]}" data-order="${o.id}">${next[1]}</button>` : ""}
      ${o.status !== "canceled" && o.status !== "delivered" ? `<button class="btn ghost small" data-status="canceled" data-order="${o.id}">Cancelar</button>` : ""}
      <button class="btn dark small" data-print="${o.id}">Imprimir comanda</button>
      ${panel.store.plan === "completo" && o.type === "delivery" ? `<select data-driver="${o.id}" style="flex:0 0 auto;width:auto">
        <option value="">Motoboy…</option>${panel.drivers.map(d => `<option value="${d.id}" ${o.driver_id === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("")}
      </select>` : ""}
    </div>`}
  </div>`;
}
function bindOrderButtons(root) {
  root.querySelectorAll("[data-status]").forEach(b => b.onclick = async () => {
    if (b.dataset.status === "canceled" && !confirm("Cancelar este pedido?")) return;
    try {
      await panelPost("/api/merchant/order-status", { order_id: b.dataset.order, status: b.dataset.status });
      await loadPanel(); showTab("pedidos", true);
    } catch (e) { toast(e.message, 5000); }
  });
  root.querySelectorAll("[data-driver]").forEach(sel => sel.onchange = async () => {
    try { await panelPost("/api/merchant/order-driver", { order_id: sel.dataset.driver, driver_id: sel.value }); toast("Motoboy atribuído."); }
    catch (e) { toast(e.message, 5000); }
  });
  root.querySelectorAll("[data-print]").forEach(b => b.onclick = () => {
    const o = panel.orders.find(x => x.id === b.dataset.print);
    const area = document.createElement("div");
    area.className = "print-area";
    area.innerHTML = `<div class="ticket">
      <h2>${esc(panel.store.name)}</h2>
      <p class="ticket-code">COMANDA ${esc(o.code)}</p>
      <p>${fmtDate(o.created_at)}</p>
      <div class="ticket-line"></div>
      <p><b>${esc(o.customer_name)}</b> · ${esc(o.phone)}</p>
      <p><b>${TYPE[o.type]}${o.type === "table" ? " · Mesa " + esc(o.table_number) : ""}</b>${o.address ? "<br>" + esc(o.address) + (o.neighborhood ? " (" + esc(o.neighborhood) + ")" : "") : ""}${o.scheduled_for ? "<br>Agendado: " + fmtDate(o.scheduled_for) : ""}</p>
      <div class="ticket-line"></div>
      ${o.items.map(i => `<div class="ticket-item"><span><b>${i.qty}× ${esc(i.name)}</b>${i.options.length ? i.options.map(x => "<br>&nbsp;&nbsp;+ " + esc(x.name)).join("") : ""}${i.notes ? "<br>&nbsp;&nbsp;Obs.: " + esc(i.notes) : ""}</span><b>${money(i.price_cents * i.qty)}</b></div>`).join("")}
      ${o.notes ? `<p><b>Obs. do pedido:</b> ${esc(o.notes)}</p>` : ""}
      <div class="ticket-line"></div>
      <div class="ticket-item"><span>Subtotal</span><span>${money(o.subtotal_cents)}</span></div>
      ${o.discount_cents ? `<div class="ticket-item"><span>Desconto</span><span>− ${money(o.discount_cents)}</span></div>` : ""}
      <div class="ticket-item"><span>Entrega</span><span>${money(o.delivery_fee_cents)}</span></div>
      ${o.cashback_used_cents ? `<div class="ticket-item"><span>Cashback</span><span>− ${money(o.cashback_used_cents)}</span></div>` : ""}
      <div class="ticket-total"><span>TOTAL</span><span>${money(o.total_cents)}</span></div>
      <p><b>${PAYMENT[o.payment]}</b>${o.payment === "cash" && o.change_for_cents ? " · troco para " + money(o.change_for_cents) : ""}</p>
      <div class="ticket-line"></div>
      <p class="ticket-foot">Ding Pedido — Pediu? Ding!</p>
    </div>`;
    document.body.appendChild(area);
    document.body.classList.add("printing-ticket");
    const cleanup = () => { document.body.classList.remove("printing-ticket"); area.remove(); window.removeEventListener("afterprint", cleanup); };
    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(cleanup, 1000);
  });
}
function tabOrders(body) {
  const filter = body.dataset.filter || "all";
  const list = panel.orders.filter(o => filter === "all" ? true :
    filter === "open" ? !["delivered", "canceled"].includes(o.status) : o.status === filter);
  body.innerHTML = `<div class="row no-print" style="margin-bottom:6px">
      ${[["all", "Todos"], ["new", "Novos"], ["open", "Em andamento"], ["delivered", "Entregues"], ["canceled", "Cancelados"]]
        .map(([id, label]) => `<button class="btn small ${filter === id ? "" : "ghost"}" data-filter="${id}">${label}</button>`).join("")}
    </div>
    ${list.length ? list.map(o => orderCard(o)).join("") : `<div class="card center muted">Nenhum pedido aqui ainda. Compartilhe seu link e QR Code para começar a receber.</div>`}`;
  body.querySelectorAll("[data-filter]").forEach(b => b.onclick = () => { body.dataset.filter = b.dataset.filter; tabOrders(body); });
  bindOrderButtons(body);
}

function tabMenu(body) {
  const s = panel.store;
  body.innerHTML = `<div class="row"><h3 style="flex:1;margin:6px 0">Cardápio</h3>
      <button class="btn small ghost" id="new-cat">+ Categoria</button>
      <button class="btn small" id="new-item">+ Item</button></div>
    <p class="muted small">Foto do item por link (URL) nesta fase. Importação rápida: cole linhas
    <code>categoria;item;descrição;preço</code> no botão abaixo.</p>
    <button class="btn small ghost" id="import-csv">Importar cardápio (colar lista)</button>
    ${panel.menu.categories.map(c => `<div class="card"><div class="row">
        <h3 style="flex:1;margin:0">${esc(c.name)}</h3>
        <button class="btn small ghost" data-edit-cat="${c.id}">Editar</button>
        <button class="btn small ghost" data-del-cat="${c.id}">Excluir</button></div>
      ${panel.menu.items.filter(i => i.category_id === c.id).map(i => itemRow(i)).join("") || `<p class="muted small">Sem itens nesta categoria.</p>`}
    </div>`).join("")}
    ${panel.menu.items.filter(i => !panel.menu.categories.some(c => c.id === i.category_id)).length
      ? `<div class="card"><h3>Sem categoria</h3>${panel.menu.items.filter(i => !panel.menu.categories.some(c => c.id === i.category_id)).map(i => itemRow(i)).join("")}</div>` : ""}`;
  const itemRowFn = null;
  body.querySelector("#new-cat").onclick = () => editCategory();
  body.querySelector("#new-item").onclick = () => editItem();
  body.querySelector("#import-csv").onclick = importCsv;
  body.querySelectorAll("[data-edit-cat]").forEach(b => b.onclick = () => editCategory(panel.menu.categories.find(c => c.id === b.dataset.editCat)));
  body.querySelectorAll("[data-del-cat]").forEach(b => b.onclick = async () => {
    if (!confirm("Excluir esta categoria? Os itens ficam sem categoria.")) return;
    await panelPost("/api/merchant/category-delete", { id: b.dataset.delCat });
    await loadPanel(); showTab("cardapio", true);
  });
  body.querySelectorAll("[data-edit-item]").forEach(b => b.onclick = () => editItem(panel.menu.items.find(i => i.id === b.dataset.editItem)));
  body.querySelectorAll("[data-del-item]").forEach(b => b.onclick = async () => {
    if (!confirm("Excluir este item do cardápio?")) return;
    await panelPost("/api/merchant/item-delete", { id: b.dataset.delItem });
    await loadPanel(); showTab("cardapio", true);
  });
  body.querySelectorAll("[data-toggle-item]").forEach(b => b.onclick = async () => {
    const item = panel.menu.items.find(i => i.id === b.dataset.toggleItem);
    await panelPost("/api/merchant/item", { ...item, available: !item.available, groups: item.groups });
    await loadPanel(); showTab("cardapio", true);
  });
}
function itemRow(i) {
  return `<div class="menu-item">${i.image_url ? `<img src="${esc(i.image_url)}" alt="">` : ""}
    <div class="grow"><h4>${esc(i.name)} ${i.available ? "" : '<span class="pill red">Esgotado</span>'}</h4>
    <p class="muted small" style="margin:0">${esc(i.description)}</p>
    <p style="margin:5px 0 0"><span class="price">${money(i.price_cents)}</span>
    ${i.groups.length ? `<span class="muted small"> · ${i.groups.map(g => esc(g.name)).join(", ")}</span>` : ""}</p></div>
    <div style="display:grid;gap:6px">
      <button class="btn small ghost" data-edit-item="${i.id}">Editar</button>
      <button class="btn small ghost" data-toggle-item="${i.id}">${i.available ? "Esgotar" : "Voltar"}</button>
      <button class="btn small ghost" data-del-item="${i.id}">Excluir</button>
    </div></div>`;
}
function editCategory(cat = null) {
  modal(`<h2 style="margin-top:0">${cat ? "Editar" : "Nova"} categoria</h2>
    <form id="cat-form"><label>Nome</label><input name="name" value="${esc(cat ? cat.name : "")}" required>
    <label>Ordem</label><input name="sort" type="number" value="${cat ? cat.sort : 0}">
    <p><button class="btn block" type="submit">Salvar categoria</button></p></form>`);
  $("#cat-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = formData(e.target);
    await panelPost("/api/merchant/category", { id: cat ? cat.id : undefined, name: f.name, sort: Number(f.sort) || 0 });
    closeModal(); await loadPanel(); showTab("cardapio", true); toast("Categoria salva.");
  });
}
function editItem(item = null) {
  const groups = item ? item.groups : [];
  modal(`<h2 style="margin-top:0">${item ? "Editar" : "Novo"} item</h2>
    <form id="item-edit-form">
      <label>Nome *</label><input name="name" value="${esc(item ? item.name : "")}" required>
      <label>Descrição</label><textarea name="description" rows="2">${esc(item ? item.description : "")}</textarea>
      <div class="grid2">
        <div><label>Preço (R$) *</label><input name="price" inputmode="decimal" value="${item ? reais(item.price_cents) : ""}" required></div>
        <div><label>Preço antigo (promoção)</label><input name="old_price" inputmode="decimal" value="${item && item.old_price_cents ? reais(item.old_price_cents) : ""}"></div>
      </div>
      <label>Categoria</label><select name="category_id"><option value="">Sem categoria</option>
        ${panel.menu.categories.map(c => `<option value="${c.id}" ${item && item.category_id === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
      <label>Foto por link (URL)</label><input name="image_url" value="${esc(item ? item.image_url : "")}" placeholder="https://…">
      <label class="check"><input type="checkbox" name="available" ${!item || item.available ? "checked" : ""}> Disponível para pedir</label>
      <h3>Adicionais / opções</h3>
      <p class="muted small">Um grupo por bloco. Formato das opções: <code>Nome = preço</code>, uma por linha. Ex.: <code>Bacon extra = 6,00</code></p>
      <div id="groups-box"></div>
      <button class="btn small ghost" type="button" id="add-group">+ Grupo de opções</button>
      <p><button class="btn block" type="submit">Salvar item</button></p>
    </form>`);
  const groupHtml = (g = {}) => `<fieldset class="group-box" style="border:1px solid var(--line);border-radius:12px;margin:10px 0">
    <label>Nome do grupo</label><input class="g-name" value="${esc(g.name || "")}" placeholder="Ex.: Ponto da carne">
    <div class="grid2">
      <div><label>Máx. escolhas</label><input class="g-max" type="number" min="1" value="${g.max_select || 1}"></div>
      <div><label class="check" style="margin-top:34px"><input type="checkbox" class="g-required" ${g.required ? "checked" : ""}> Obrigatório</label></div>
    </div>
    <label>Opções (Nome = preço)</label>
    <textarea class="g-options" rows="3" placeholder="Ao ponto = 0&#10;Bem passado = 0&#10;Bacon extra = 6,00">${esc((g.options || []).map(o => `${o.name} = ${reais(o.price_cents)}`).join("\n"))}</textarea>
    <button class="btn small ghost" type="button" onclick="this.closest('fieldset').remove()">Remover grupo</button>
  </fieldset>`;
  $("#groups-box").innerHTML = groups.map(groupHtml).join("");
  $("#add-group").onclick = () => $("#groups-box").insertAdjacentHTML("beforeend", groupHtml());
  $("#item-edit-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = formData(e.target);
    const parsedGroups = [...document.querySelectorAll(".group-box")].map(box => ({
      name: box.querySelector(".g-name").value.trim(),
      required: box.querySelector(".g-required").checked,
      min_select: box.querySelector(".g-required").checked ? 1 : 0,
      max_select: Number(box.querySelector(".g-max").value) || 1,
      options: box.querySelector(".g-options").value.split("\n").map(line => {
        const [name, price] = line.split("=").map(x => (x || "").trim());
        return name ? { name, price_cents: centsOf(price || "0") } : null;
      }).filter(Boolean),
    })).filter(g => g.name);
    try {
      await panelPost("/api/merchant/item", {
        id: item ? item.id : undefined, name: f.name, description: f.description,
        price_cents: centsOf(f.price), old_price_cents: centsOf(f.old_price || "0"),
        category_id: f.category_id, image_url: f.image_url, available: !!f.available, groups: parsedGroups,
      });
      closeModal(); await loadPanel(); showTab("cardapio", true); toast("Item salvo.");
    } catch (err2) { toast(err2.message, 5000); }
  });
}
function importCsv() {
  modal(`<h2 style="margin-top:0">Importar cardápio</h2>
    <p class="muted">Cole uma linha por item, neste formato:<br><code>categoria;item;descrição;preço</code><br>
    Ex.: <code>Burgers;Clássico;Pão brioche e carne 150g;24,90</code></p>
    <form id="csv-form"><textarea name="csv" rows="10" required placeholder="Lanches;X-Burger;Carne, queijo e molho;19,90"></textarea>
    <p><button class="btn block" type="submit">Importar itens</button></p></form>`);
  $("#csv-form").addEventListener("submit", async e => {
    e.preventDefault();
    const lines = formData(e.target).csv.split("\n").map(l => l.trim()).filter(Boolean);
    let ok = 0, fail = 0;
    for (const line of lines) {
      const [cat, name, desc, price] = line.split(";").map(x => (x || "").trim());
      if (!name || !price) { fail++; continue; }
      try {
        let category = panel.menu.categories.find(c => c.name.toLowerCase() === (cat || "").toLowerCase());
        if (cat && !category) {
          const r = await panelPost("/api/merchant/category", { name: cat });
          await loadPanel();
          category = panel.menu.categories.find(c => c.id === r.id);
        }
        await panelPost("/api/merchant/item", {
          name, description: desc || "", price_cents: centsOf(price),
          category_id: category ? category.id : "", available: true, groups: [],
        });
        ok++;
      } catch { fail++; }
    }
    closeModal(); await loadPanel(); showTab("cardapio", true);
    toast(`Importação: ${ok} item(ns) criado(s)${fail ? `, ${fail} linha(s) com erro` : ""}.`, 5200);
  });
}
function tabCoupons(body) {
  body.innerHTML = `<div class="row"><h3 style="flex:1;margin:6px 0">Cupons de desconto</h3>
    <button class="btn small" id="new-coupon">+ Cupom</button></div>
    ${panel.coupons.length ? `<div class="card"><table><tr><th>Código</th><th>Desconto</th><th>Usos</th><th>Validade</th><th></th></tr>
      ${panel.coupons.map(c => `<tr><td><b>${esc(c.code)}</b>${c.active ? "" : ' <span class="pill gray">inativo</span>'}</td>
        <td>${c.type === "percent" ? c.value + "%" : c.type === "fixed" ? money(c.value) : "Entrega grátis"}${c.min_order_cents ? `<br><span class="muted small">mín. ${money(c.min_order_cents)}</span>` : ""}</td>
        <td>${c.uses}${c.max_uses ? " / " + c.max_uses : ""}</td>
        <td>${c.expires_at ? fmtDate(c.expires_at) : "—"}</td>
        <td><button class="btn small ghost" data-edit-coupon="${c.id}">Editar</button>
            <button class="btn small ghost" data-del-coupon="${c.id}">Excluir</button></td></tr>`).join("")}
    </table></div>` : `<div class="card center muted">Nenhum cupom ainda. Crie um como BEMVINDO10 para atrair o primeiro pedido.</div>`}`;
  body.querySelector("#new-coupon").onclick = () => editCoupon();
  body.querySelectorAll("[data-edit-coupon]").forEach(b => b.onclick = () => editCoupon(panel.coupons.find(c => c.id === b.dataset.editCoupon)));
  body.querySelectorAll("[data-del-coupon]").forEach(b => b.onclick = async () => {
    if (!confirm("Excluir este cupom?")) return;
    await panelPost("/api/merchant/coupon-delete", { id: b.dataset.delCoupon });
    await loadPanel(); showTab("cupons", true);
  });
}
function editCoupon(coupon = null) {
  modal(`<h2 style="margin-top:0">${coupon ? "Editar" : "Novo"} cupom</h2>
    <form id="coupon-form">
      <label>Código *</label><input name="code" value="${esc(coupon ? coupon.code : "")}" required style="text-transform:uppercase">
      <label>Tipo</label><select name="type">
        <option value="percent" ${coupon && coupon.type === "percent" ? "selected" : ""}>Percentual (%)</option>
        <option value="fixed" ${coupon && coupon.type === "fixed" ? "selected" : ""}>Valor fixo (R$)</option>
        <option value="free_delivery" ${coupon && coupon.type === "free_delivery" ? "selected" : ""}>Entrega grátis</option>
      </select>
      <label>Valor (% ou R$)</label><input name="value" inputmode="decimal" value="${coupon ? (coupon.type === "fixed" ? reais(coupon.value) : coupon.value) : ""}">
      <div class="grid2">
        <div><label>Pedido mínimo (R$)</label><input name="min_order" inputmode="decimal" value="${coupon ? reais(coupon.min_order_cents) : "0,00"}"></div>
        <div><label>Limite de usos (0 = sem limite)</label><input name="max_uses" type="number" min="0" value="${coupon ? coupon.max_uses : 0}"></div>
      </div>
      <label>Validade (opcional)</label><input name="expires_at" type="date" value="${coupon && coupon.expires_at ? coupon.expires_at.slice(0, 10) : ""}">
      <label class="check"><input type="checkbox" name="active" ${!coupon || coupon.active ? "checked" : ""}> Cupom ativo</label>
      <p><button class="btn block" type="submit">Salvar cupom</button></p>
    </form>`);
  $("#coupon-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = formData(e.target);
    try {
      await panelPost("/api/merchant/coupon", {
        id: coupon ? coupon.id : undefined, code: f.code, type: f.type,
        value: f.type === "fixed" ? centsOf(f.value) : Math.round(parseFloat(String(f.value).replace(",", ".")) || 0),
        min_order_cents: centsOf(f.min_order), max_uses: Number(f.max_uses) || 0,
        expires_at: f.expires_at ? new Date(f.expires_at + "T23:59:59").toISOString() : null,
        active: !!f.active,
      });
      closeModal(); await loadPanel(); showTab("cupons", true); toast("Cupom salvo.");
    } catch (err2) { toast(err2.message, 5000); }
  });
}
function tabCustomers(body) {
  const completo = panel.store.plan === "completo";
  const now = Date.now();
  const inactive = days => panel.customers.filter(c => c.last_order_at && now - new Date(c.last_order_at).getTime() > days * 86400000);
  const row = c => `<tr><td><b>${esc(c.name)}</b><br><span class="muted small">${esc(c.phone)}</span></td>
    <td>${c.orders_count}</td><td>${money(c.total_cents)}</td>
    <td>${completo ? money(c.cashback_cents) : "—"}</td><td>${fmtDate(c.last_order_at)}</td>
    <td>${completo ? `<a class="btn small green" target="_blank" rel="noopener"
      href="${waLink(c.phone, `Oi, ${c.name}! Sentimos sua falta na ${panel.store.name}. Que tal pedir de novo? ${location.origin}/loja/${panel.store.slug}`)}">Recompra no WhatsApp</a>` : ""}</td></tr>`;
  body.innerHTML = `<h3>Clientes da loja</h3>
    ${completo ? `<div class="grid3">
      <div class="stat"><b>${panel.customers.length}</b><span>clientes registrados</span></div>
      <div class="stat"><b>${inactive(15).length}</b><span>inativos há 15+ dias</span></div>
      <div class="stat"><b>${inactive(30).length}</b><span>inativos há 30+ dias</span></div></div>
      <p class="muted small">Use o botão de recompra para chamar quem sumiu — a mensagem já vai pronta no WhatsApp dele. Sem disparo automático: você aprova cada envio.</p>`
    : `<div class="alert gray">Clientes inativos, recompra pelo WhatsApp e cashback fazem parte do <b>plano Completo (R$ 249/mês)</b>. A lista básica de clientes continua aqui.</div>`}
    ${panel.customers.length ? `<div class="card" style="overflow-x:auto"><table>
      <tr><th>Cliente</th><th>Pedidos</th><th>Total</th><th>Cashback</th><th>Último pedido</th><th></th></tr>
      ${panel.customers.map(row).join("")}</table></div>`
    : `<div class="card center muted">Nenhum cliente ainda. Eles entram automaticamente a partir do primeiro pedido.</div>`}`;
}
function tabDrivers(body) {
  if (panel.store.plan !== "completo") {
    body.innerHTML = `<div class="alert gray"><b>Motoboys</b> fazem parte do plano Completo (R$ 249/mês): cadastro, atribuição no pedido e fechamento por entregador. Fale com o suporte para mudar de plano.</div>`;
    return;
  }
  body.innerHTML = `<div class="row"><h3 style="flex:1;margin:6px 0">Motoboys</h3>
    <button class="btn small" id="new-driver">+ Motoboy</button></div>
    ${panel.drivers.length ? panel.drivers.map(d => `<div class="card row">
      <span style="flex:1"><b>${esc(d.name)}</b> ${d.active ? "" : '<span class="pill gray">inativo</span>'}
      <br><span class="muted small">${esc(d.phone)}</span></span>
      <button class="btn small ghost" data-edit-driver="${d.id}">Editar</button>
      <button class="btn small ghost" data-del-driver="${d.id}">Excluir</button></div>`).join("")
    : `<div class="card center muted">Nenhum motoboy cadastrado.</div>`}
    <p class="muted small">O fechamento por entregador (entregas e taxas a pagar) fica em Relatórios → avançado.</p>`;
  body.querySelector("#new-driver").onclick = () => editDriver();
  body.querySelectorAll("[data-edit-driver]").forEach(b => b.onclick = () => editDriver(panel.drivers.find(d => d.id === b.dataset.editDriver)));
  body.querySelectorAll("[data-del-driver]").forEach(b => b.onclick = async () => {
    if (!confirm("Excluir este motoboy?")) return;
    await panelPost("/api/merchant/driver-delete", { id: b.dataset.delDriver });
    await loadPanel(); showTab("motoboys", true);
  });
}
function editDriver(driver = null) {
  modal(`<h2 style="margin-top:0">${driver ? "Editar" : "Novo"} motoboy</h2>
    <form id="driver-form"><label>Nome *</label><input name="name" value="${esc(driver ? driver.name : "")}" required>
    <label>WhatsApp</label><input name="phone" inputmode="tel" value="${esc(driver ? driver.phone : "")}">
    <label class="check"><input type="checkbox" name="active" ${!driver || driver.active ? "checked" : ""}> Ativo</label>
    <p><button class="btn block" type="submit">Salvar motoboy</button></p></form>`);
  $("#driver-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = formData(e.target);
    await panelPost("/api/merchant/driver", { id: driver ? driver.id : undefined, name: f.name, phone: f.phone, active: !!f.active });
    closeModal(); await loadPanel(); showTab("motoboys", true); toast("Motoboy salvo.");
  });
}
async function tabReports(body) {
  const completo = panel.store.plan === "completo";
  body.innerHTML = `<h3>Relatórios${completo ? " e fechamento de caixa" : " básicos"}</h3>
    <div class="row">${[1, 7, 30].map(d => `<button class="btn small ghost" data-days="${d}">${d === 1 ? "Hoje" : d + " dias"}</button>`).join("")}</div>
    <div id="report-body" style="margin-top:14px"><p class="muted">Carregando…</p></div>
    ${completo ? "" : `<div class="alert gray">Relatórios completos, fechamento de caixa e fechamento de motoboys fazem parte do <b>plano Completo (R$ 249/mês)</b>.</div>`}`;
  const load = async days => {
    const q = new URLSearchParams({ days, advanced: completo ? "1" : "0" });
    if (panelStoreId) q.set("store_id", panelStoreId);
    const r = await api("/api/merchant/report?" + q);
    const peak = Object.entries(r.by_hour).sort((a, b) => b[1] - a[1])[0];
    $("#report-body").innerHTML = `
      <div class="grid3">
        <div class="stat"><b>${money(r.revenue_cents)}</b><span>faturamento (${days === 1 ? "hoje" : days + " dias"})</span></div>
        <div class="stat"><b>${r.orders_count}</b><span>pedidos</span></div>
        <div class="stat"><b>${money(r.avg_ticket_cents)}</b><span>ticket médio</span></div>
      </div>
      <div class="card"><h3>Fechamento</h3>
        <div class="kv"><span>Pix</span><b>${money(r.by_payment.pix || 0)}</b></div>
        <div class="kv"><span>Cartão</span><b>${money(r.by_payment.card || 0)}</b></div>
        <div class="kv"><span>Dinheiro</span><b>${money(r.by_payment.cash || 0)}</b></div>
        <div class="kv"><span>Taxas de entrega</span><b>${money(r.delivery_fees_cents)}</b></div>
        <div class="kv"><span>Descontos de cupom</span><b>− ${money(r.discounts_cents)}</b></div>
        <div class="kv"><span>Entrega / retirada / mesa</span><b>${r.by_type.delivery || 0} / ${r.by_type.pickup || 0} / ${r.by_type.table || 0}</b></div>
        ${peak ? `<div class="kv"><span>Horário de pico</span><b>${peak[0]}h (${peak[1]} pedidos)</b></div>` : ""}
        <p class="no-print"><button class="btn small dark" onclick="window.print()">Imprimir relatório</button></p>
      </div>
      ${r.top_items.length ? `<div class="card"><h3>Itens mais vendidos</h3>
        ${r.top_items.map(i => `<div class="kv"><span>${esc(i.name)}</span><b>${i.qty}× · ${money(i.total)}</b></div>`).join("")}</div>` : ""}
      ${completo && r.driver_settlement.length ? `<div class="card"><h3>Fechamento de motoboys</h3>
        <table><tr><th>Motoboy</th><th>Entregas</th><th>Taxas a pagar</th></tr>
        ${r.driver_settlement.map(d => `<tr><td>${esc(d.name)}</td><td>${d.deliveries}</td><td>${money(d.fees_cents)}</td></tr>`).join("")}
        </table></div>` : ""}`;
  };
  body.querySelectorAll("[data-days]").forEach(b => b.onclick = () => load(Number(b.dataset.days)));
  await load(7);
}
function tabQr(body) {
  const s = panel.store;
  const base = `${location.origin}/loja/${s.slug}`;
  body.innerHTML = `<h3>QR Codes da loja</h3>
    <p class="muted">Link do cardápio: <b>${esc(base)}</b>
    <button class="btn small ghost" id="copy-link">Copiar link</button></p>
    <div class="row no-print"><div><label>Quantas mesas?</label><input id="qr-tables" type="number" min="0" max="100" value="10"></div>
    <button class="btn" id="qr-print">Imprimir folha de QR Codes</button></div>
    <div class="qr-grid" id="qr-grid" style="margin-top:16px"></div>`;
  const draw = () => {
    const n = Math.min(100, Math.max(0, Number($("#qr-tables").value) || 0));
    $("#qr-grid").innerHTML = `
      <div class="qr-card">${logoImg(36)}<h4 style="margin:6px 0">${esc(s.name)}</h4>
        ${qrSvg(base)}<p class="small"><b>Peça pelo QR Code</b><br>${esc(base)}</p></div>
      ${Array.from({ length: n }, (_, i) => `<div class="qr-card">${logoImg(36)}
        <h4 style="margin:6px 0">${esc(s.name)} · Mesa ${i + 1}</h4>
        ${qrSvg(`${base}?mesa=${i + 1}`)}<p class="small"><b>Aponte a câmera e peça</b><br>Mesa ${i + 1}</p></div>`).join("")}`;
  };
  draw();
  $("#qr-tables").addEventListener("input", draw);
  $("#copy-link").onclick = async () => { await navigator.clipboard.writeText(base); toast("Link copiado."); };
  $("#qr-print").onclick = () => window.print();
}
function tabConfig(body) {
  const s = panel.store, completo = s.plan === "completo";
  const neighborhoods = (s.neighborhood_fees || []).map(n => `${n.neighborhood} = ${reais(n.fee_cents)}`).join("\n");
  body.innerHTML = `<form id="config-form" class="card"><h3>Configurações da loja</h3>
    <div class="grid2">
      <div><label>Nome da loja</label><input name="name" value="${esc(s.name)}"></div>
      <div><label>WhatsApp</label><input name="whatsapp" value="${esc(s.whatsapp)}" inputmode="tel"></div>
    </div>
    <label>Descrição</label><textarea name="description" rows="2">${esc(s.description)}</textarea>
    <div class="grid2">
      <div><label>Cidade</label><input name="city" value="${esc(s.city)}"></div>
      <div><label>Tipo de comida</label><input name="food_type" value="${esc(s.food_type)}"></div>
    </div>
    <label>Endereço</label><input name="address" value="${esc(s.address)}">
    <label>Foto da loja por link (URL)</label><input name="image_url" value="${esc(s.image_url)}" placeholder="https://…">
    <label>Cor da loja</label><input name="color" type="color" value="${esc(s.color || "#dc2626")}" style="height:48px">
    <label class="check"><input type="checkbox" name="is_open" ${s.is_open ? "checked" : ""}> Loja aberta para pedidos</label>
    <label class="check"><input type="checkbox" name="is_paused" ${s.is_paused ? "checked" : ""}> Pausa temporária (para de receber agora)</label>
    <div class="grid2">
      <div><label>Horário (texto)</label><input name="hours" value="${esc(s.hours)}" placeholder="Seg a Dom, 17h às 23h"></div>
      <div><label>Tempo de preparo (min)</label><input name="prep_time_min" type="number" value="${s.prep_time_min}"></div>
    </div>
    ${completo ? `<div class="grid2">
      <div><label>Abre às (automático)</label><input name="opening_time" type="time" value="${esc(s.opening_time)}"></div>
      <div><label>Fecha às (automático)</label><input name="closing_time" type="time" value="${esc(s.closing_time)}"></div>
    </div>
    <label class="check"><input type="checkbox" name="accepts_scheduling" ${s.accepts_scheduling ? "checked" : ""}> Aceitar agendamento quando fechada</label>`
    : `<input type="hidden" name="opening_time" value=""><input type="hidden" name="closing_time" value="">
       <p class="muted small">Horário automático e agendamento: plano Completo.</p>`}
    <div class="grid3">
      <div><label>Taxa de entrega (R$)</label><input name="delivery_fee" inputmode="decimal" value="${reais(s.delivery_fee_cents)}"></div>
      <div><label>Entrega grátis acima de (R$)</label><input name="free_above" inputmode="decimal" value="${reais(s.free_delivery_above_cents)}"></div>
      <div><label>Pedido mínimo (R$)</label><input name="min_order" inputmode="decimal" value="${reais(s.min_order_cents)}"></div>
    </div>
    ${completo ? `<label>Taxa por bairro (um por linha: Bairro = valor)</label>
      <textarea name="neighborhoods" rows="4" placeholder="Centro = 3,00&#10;São Cristóvão = 5,00">${esc(neighborhoods)}</textarea>` : ""}
    <div class="grid2">
      <div><label>Chave Pix da loja</label><input name="pix_key" value="${esc(s.pix_key)}"></div>
      <div><label>Nome do recebedor Pix</label><input name="pix_name" value="${esc(s.pix_name)}"></div>
    </div>
    ${completo ? `<label>Banner de promoção (texto)</label><input name="banner_text" value="${esc(s.banner_text)}" placeholder="Ex.: 10% OFF com o cupom BEMVINDO10">
    <label>Banner de promoção (imagem por link)</label><input name="banner_image_url" value="${esc(s.banner_image_url)}" placeholder="https://…">
    <div class="grid3">
      <div><label>Cashback (%)</label><input name="cashback_percent" type="number" min="0" max="50" value="${s.cashback_percent}"></div>
      <div><label>Meta Pixel ID</label><input name="meta_pixel_id" value="${esc(s.meta_pixel_id)}"></div>
      <div><label>Google Analytics (GA4)</label><input name="ga4_id" value="${esc(s.ga4_id)}" placeholder="G-XXXXXXX"></div>
    </div>` : `<div class="alert gray">Banner de promoção, cashback, taxa por bairro, Pixel e Analytics fazem parte do <b>plano Completo (R$ 249/mês)</b>.</div>`}
    <p><button class="btn block" type="submit">Salvar configurações</button></p>
  </form>`;
  $("#config-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = formData(e.target);
    try {
      await panelPost("/api/merchant/store", {
        name: f.name, whatsapp: f.whatsapp, description: f.description, city: f.city, food_type: f.food_type,
        address: f.address, image_url: f.image_url, color: f.color, is_open: !!f.is_open, is_paused: !!f.is_paused,
        hours: f.hours, prep_time_min: Number(f.prep_time_min) || 35,
        opening_time: f.opening_time || "", closing_time: f.closing_time || "",
        accepts_scheduling: !!f.accepts_scheduling,
        delivery_fee_cents: centsOf(f.delivery_fee), free_delivery_above_cents: centsOf(f.free_above),
        min_order_cents: centsOf(f.min_order), pix_key: f.pix_key, pix_name: f.pix_name,
        banner_text: f.banner_text || "", banner_image_url: f.banner_image_url || "",
        cashback_percent: Number(f.cashback_percent) || 0,
        meta_pixel_id: f.meta_pixel_id || "", ga4_id: f.ga4_id || "",
        neighborhood_fees: (f.neighborhoods || "").split("\n").map(line => {
          const [neighborhood, fee] = line.split("=").map(x => (x || "").trim());
          return neighborhood ? { neighborhood, fee_cents: centsOf(fee || "0") } : null;
        }).filter(Boolean),
      });
      await loadPanel(); toast("Configurações salvas."); showTab("config", true);
    } catch (err2) { toast(err2.message, 5000); }
  });
}
function tabSupport(body) {
  const wa = panel.support_whatsapp;
  body.innerHTML = `<div class="card"><h3>Suporte Ding Pedido</h3>
    <p>Plano atual: <b>${panel.store.plan === "completo" ? "Completo R$ 249/mês — suporte prioritário" : "Essencial R$ 149/mês"}</b></p>
    ${wa ? `<p><a class="btn green" target="_blank" rel="noopener"
      href="${waLink(wa, "Olá! Sou da loja " + panel.store.name + " e preciso de ajuda no Ding Pedido.")}">Chamar suporte no WhatsApp</a></p>`
    : `<p class="muted">O WhatsApp de suporte ainda não foi configurado pelo dono da plataforma.</p>`}
    <h4>Perguntas frequentes</h4>
    <p><b>Como o cliente pede?</b><br><span class="muted">Pelo link da sua loja ou QR Code da loja/mesa. Abre no navegador, sem baixar aplicativo.</span></p>
    <p><b>Como sei que chegou pedido?</b><br><span class="muted">Ative o aviso sonoro no painel: a campainha repete a cada 5 segundos até aceitar ou cancelar.</span></p>
    <p><b>O Pix confirma sozinho?</b><br><span class="muted">Nesta fase, o cliente paga na sua chave Pix e você confere o comprovante. Confirmação automática entra numa fase seguinte.</span></p>
    <p><b>Esqueci minha senha.</b><br><span class="muted">Peça ao suporte para redefinir seu acesso; depois troque a senha em Meu acesso.</span></p>
  </div>`;
}
function tabAccess(body) {
  body.innerHTML = `<div class="card" style="max-width:520px"><h3>Meu acesso</h3>
    <p class="muted">${esc(me.user.name)} · ${esc(me.user.email)}</p>
    <form id="pass-form">
      ${me.user.must_change ? `<div class="alert yellow">Troque a senha inicial agora.</div>` :
        `<label>Senha atual</label><input name="current_password" type="password" autocomplete="current-password">`}
      <label>Nova senha (mín. 8 caracteres)</label><input name="new_password" type="password" required autocomplete="new-password">
      <p><button class="btn block" type="submit">Trocar senha</button></p>
    </form></div>`;
  $("#pass-form").addEventListener("submit", async e => {
    e.preventDefault();
    try {
      await api("/api/auth/change-password", { method: "POST", body: formData(e.target) });
      await refreshMe(); toast("Senha trocada."); showTab("acesso", true);
    } catch (err2) { toast(err2.message, 5000); }
  });
}

// ---------- Área do dono ----------
let ownerData = null;
function viewOwner() {
  if (!me.user) {
    if (!me.owner_exists) {
      app.innerHTML = authCard("Criar acesso de dono", `
        <div class="alert yellow" style="margin-top:16px">Primeiro acesso: crie <b>seu</b> e-mail e senha de dono do Ding Pedido.
        Faça isso logo depois de publicar, antes de divulgar o link — depois que o dono existe, ninguém mais cria outro por aqui.</div>
        <form id="owner-setup-form">
          <label>Seu nome</label><input name="name" required autocomplete="name">
          <label>Seu e-mail</label><input name="email" type="email" required autocomplete="email">
          <label>Crie sua senha (mín. 8 caracteres)</label><input name="password" type="password" required autocomplete="new-password">
          <p><button class="btn block" type="submit">Criar meu acesso de dono</button></p>
        </form>`);
      $("#owner-setup-form").addEventListener("submit", async e => {
        e.preventDefault();
        try {
          await api("/api/auth/owner-setup", { method: "POST", body: formData(e.target) });
          await refreshMe(); toast("Acesso de dono criado. Bem-vindo, Thiago!"); render();
        } catch (err2) { toast(err2.message, 5600); }
      });
      return;
    }
    app.innerHTML = authCard("Área do dono", `
      <form id="owner-login-form" style="margin-top:16px">
        <label>E-mail</label><input name="email" type="email" required autocomplete="email">
        <label>Senha</label><input name="password" type="password" required autocomplete="current-password">
        <p><button class="btn block" type="submit">Entrar como dono</button></p>
      </form>
      <p class="muted small center">Lojista entra em <a href="/lojista" data-link>Lojista</a>, com o acesso da loja dele.</p>`);
    $("#owner-login-form").addEventListener("submit", async e => {
      e.preventDefault();
      try {
        const r = await api("/api/auth/login", { method: "POST", body: formData(e.target) });
        if (r.user.role !== "owner") { toast("Este acesso é de lojista, não de dono.", 5000); await logout(); return; }
        await refreshMe(); render();
      } catch (err2) { toast(err2.message, 5000); }
    });
    return;
  }
  if (me.user.role !== "owner") {
    app.innerHTML = authCard("Área do dono", `
      <div class="alert red" style="margin-top:16px">Você está conectado como lojista. Esta área é só do dono da plataforma.</div>
      <a class="btn block" href="/lojista" data-link>Ir para o painel da minha loja</a>
      <p><button class="btn ghost block" id="logout-btn">Sair</button></p>`);
    $("#logout-btn").onclick = logout;
    return;
  }
  return viewOwnerDashboard();
}
async function viewOwnerDashboard() {
  ownerData = await api("/api/owner/dashboard");
  const d = ownerData;
  const active = d.stores.filter(s => s.status === "active" && s.subscription_ok).length;
  const trial = d.stores.filter(s => s.subscription_status === "trial" && s.subscription_ok).length;
  const alerts = d.stores.filter(s =>
    (s.subscription_status === "trial" && s.trial_days_left !== null && s.trial_days_left <= 2) ||
    !s.subscription_ok && s.status === "active");
  app.innerHTML = `
    <div class="row" style="align-items:flex-start">
      <div><h1 style="margin:4px 0">Área do Dono</h1>
      <p class="muted small" style="margin:0">${esc(me.user.name)} · ${esc(me.user.email)}</p></div>
      <button class="btn ghost small" id="logout-btn">Sair</button>
    </div>
    <div class="grid3" style="margin-top:14px">
      <div class="stat"><b>${money(d.mrr_cents)}</b><span>MRR previsto (teste + ativas)</span></div>
      <div class="stat"><b>${d.stores.length}</b><span>clientes · ${active} recebendo pedidos · ${trial} em teste</span></div>
      <div class="stat"><b>${money(d.month.gmv_cents)}</b><span>vendas das lojas em 30 dias · ${d.month.orders} pedidos</span></div>
    </div>
    <div class="grid3">
      <div class="stat"><b>${d.today.orders}</b><span>pedidos hoje · ${money(d.today.gmv_cents)}</span></div>
      <div class="stat"><b>${d.week.orders}</b><span>pedidos em 7 dias · ${money(d.week.gmv_cents)}</span></div>
      <div class="stat"><b>${d.month.orders ? money(Math.round(d.month.gmv_cents / d.month.orders)) : "R$ 0,00"}</b><span>ticket médio geral (30 dias)</span></div>
    </div>
    ${alerts.length ? `<div class="alert yellow"><b>Atenção:</b> ${alerts.map(s =>
      `${esc(s.name)} (${s.subscription_ok ? "teste acaba em " + s.trial_days_left + " dia(s)" : "parou de receber pedidos"})`).join(" · ")}</div>` : ""}
    <div class="tabs" id="owner-tabs">
      <button data-otab="clientes" class="active">Clientes</button>
      <button data-otab="pedidos">Pedidos recentes</button>
      <button data-otab="config">Configurações</button>
    </div>
    <div id="owner-body"></div>`;
  $("#logout-btn").onclick = logout;
  document.querySelectorAll("#owner-tabs button").forEach(b => b.onclick = () => {
    document.querySelectorAll("#owner-tabs button").forEach(x => x.classList.toggle("active", x === b));
    ({ clientes: ownerClients, pedidos: ownerOrders, config: ownerConfig }[b.dataset.otab])($("#owner-body"));
  });
  ownerClients($("#owner-body"));
}
function storeStatusPill(s) {
  if (s.status === "suspended") return `<span class="pill red">Suspensa</span>`;
  if (s.status === "archived") return `<span class="pill gray">Arquivada</span>`;
  if (!s.subscription_ok) return `<span class="pill red">Teste/assinatura vencida</span>`;
  if (s.subscription_status === "trial") return `<span class="pill trial">Teste · ${s.trial_days_left} dia(s)</span>`;
  return `<span class="pill green">Ativa</span>`;
}
function ownerClients(body) {
  const d = ownerData;
  body.innerHTML = `
    <div class="row"><h3 style="flex:1;margin:6px 0">Clientes (${d.stores.length})</h3>
      <button class="btn" id="new-client">+ Novo cliente</button></div>
    <div class="searchbar"><input id="client-search" type="search" placeholder="Buscar cliente, cidade ou e-mail…"></div>
    <div id="client-list"></div>
    <div class="card"><h3>Loja de demonstração</h3>
      <p class="muted">Cria uma loja de exemplo (com cupom BEMVINDO10) só para testar pedidos.
      Ela não entra sozinha: só aparece se você criar aqui, e dá para arquivar depois.</p>
      <button class="btn ghost" id="demo-store">Criar loja de demonstração</button></div>`;
  const draw = filter => {
    const list = d.stores.filter(s => !filter ||
      `${s.name} ${s.city} ${s.owner_email}`.toLowerCase().includes(filter.toLowerCase()));
    $("#client-list").innerHTML = list.length ? list.map(s => `<div class="card">
      <div class="row" style="align-items:flex-start">
        <div style="flex:1;min-width:220px">
          <h3 style="margin:0">${esc(s.name)} ${storeStatusPill(s)}
            ${s.signup_source === "self" ? `<span class="pill trial">Cadastro próprio</span>` : ""}</h3>
          <p class="muted small" style="margin:4px 0">
            ${s.plan === "completo" ? "Completo" : "Essencial"} · ${money(s.monthly_fee_cents)}/mês
            ${s.setup_fee_cents ? " · setup " + money(s.setup_fee_cents) : ""}
            · ${s.city ? esc(s.city) + " · " : ""}<a href="/loja/${esc(s.slug)}" data-link>/loja/${esc(s.slug)}</a><br>
            ${s.owner_name ? esc(s.owner_name) + " · " : ""}${esc(s.owner_email || "")}${s.whatsapp ? " · " + esc(s.whatsapp) : ""}<br>
            ${s.subscription_status === "trial" ? "Teste até " + fmtDate(s.trial_ends_at) :
              s.next_due_date ? "Vence em " + s.next_due_date.split("-").reverse().join("/") : ""}
            · ${s.orders_30d} pedidos/30d · ${money(s.gmv_30d_cents)}
            ${s.merchants.length ? "<br>Acesso lojista: " + s.merchants.map(m => esc(m.email) + (m.active ? "" : " (desativado)")).join(", ") : "<br><b>Sem acesso de lojista</b>"}
          </p>
        </div>
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn small green" data-action="mark-paid" data-store="${s.id}">Marcar pago (+30 dias)</button>
        <button class="btn small ghost" data-action="extend-trial" data-store="${s.id}">Estender teste +7</button>
        <button class="btn small ghost" data-edit-store="${s.id}">Editar plano</button>
        <button class="btn small ghost" data-access="${s.id}">Acesso do lojista</button>
        <button class="btn small dark" data-panel="${s.id}">Painel da loja</button>
        ${s.status === "active" ? `<button class="btn small ghost" data-action="suspend" data-store="${s.id}">Suspender</button>` : ""}
        ${s.status === "suspended" ? `<button class="btn small ghost" data-action="reactivate" data-store="${s.id}">Reativar</button>` : ""}
        ${s.status !== "archived" ? `<button class="btn small ghost" data-action="archive" data-store="${s.id}">Arquivar</button>`
          : `<button class="btn small ghost" data-action="restore" data-store="${s.id}">Restaurar</button>`}
        ${s.whatsapp ? `<a class="btn small ghost" target="_blank" rel="noopener"
          href="${waLink(s.whatsapp, `Oi! Aqui é do Ding Pedido, sobre a loja ${s.name}.`)}">Cobrar no WhatsApp</a>` : ""}
      </div>
    </div>`).join("") : `<div class="card center muted">Nenhum cliente ainda. Cadastre o primeiro em “+ Novo cliente” ou divulgue o cadastro com 7 dias grátis.</div>`;
    body.querySelectorAll("[data-action]").forEach(b => b.onclick = async () => {
      if (["suspend", "archive"].includes(b.dataset.action) && !confirm("Confirmar esta ação na loja?")) return;
      try {
        await api("/api/owner/store-action", { method: "POST", body: { store_id: b.dataset.store, action: b.dataset.action } });
        toast("Feito."); viewOwnerDashboard();
      } catch (e) { toast(e.message, 5000); }
    });
    body.querySelectorAll("[data-edit-store]").forEach(b => b.onclick = () =>
      editStoreForm(d.stores.find(s => s.id === b.dataset.editStore)));
    body.querySelectorAll("[data-access]").forEach(b => b.onclick = () =>
      merchantAccessForm(d.stores.find(s => s.id === b.dataset.access)));
    body.querySelectorAll("[data-panel]").forEach(b => b.onclick = async () => {
      stopPoll(); await viewMerchantPanel(b.dataset.panel);
    });
  };
  draw("");
  $("#client-search").addEventListener("input", e => draw(e.target.value));
  $("#new-client").onclick = () => editStoreForm(null);
  $("#demo-store").onclick = async () => {
    const r = await api("/api/owner/demo-store", { method: "POST", body: {} });
    toast(r.already ? "A loja de demonstração já existe." : "Loja de demonstração criada.");
    viewOwnerDashboard();
  };
}
function editStoreForm(store) {
  const plan = store ? store.plan : "essencial";
  modal(`<h2 style="margin-top:0">${store ? "Editar cliente" : "+ Novo cliente"}</h2>
    <form id="store-form">
      <label>Nome da loja *</label><input name="name" value="${esc(store ? store.name : "")}" required>
      <div class="grid2">
        <div><label>Responsável</label><input name="owner_name" value="${esc(store ? store.owner_name : "")}"></div>
        <div><label>WhatsApp</label><input name="whatsapp" inputmode="tel" value="${esc(store ? store.whatsapp : "")}"></div>
      </div>
      <div class="grid2">
        <div><label>E-mail do responsável</label><input name="owner_email" type="email" value="${esc(store ? store.owner_email : "")}"></div>
        <div><label>Cidade</label><input name="city" value="${esc(store ? store.city : "")}"></div>
      </div>
      <label>Tipo de comida</label><input name="food_type" value="${esc(store ? store.food_type : "")}">
      <label>Plano</label><select name="plan" id="store-plan">
        <option value="essencial" ${plan === "essencial" ? "selected" : ""}>Essencial — R$ 149/mês</option>
        <option value="completo" ${plan === "completo" ? "selected" : ""}>Completo — R$ 249/mês</option>
      </select>
      <div class="grid2">
        <div><label>Mensalidade (R$)</label><input name="monthly_fee" inputmode="decimal" value="${reais(store ? store.monthly_fee_cents : 14900)}"></div>
        <div><label>Setup (R$)</label><input name="setup_fee" inputmode="decimal" value="${reais(store ? store.setup_fee_cents : 0)}"></div>
      </div>
      ${store ? `<label>Status da assinatura</label><select name="subscription_status">
          ${[["trial", "Em teste"], ["active", "Ativa"], ["overdue", "Inadimplente"], ["canceled", "Cancelada"]]
            .map(([v, l]) => `<option value="${v}" ${store.subscription_status === v ? "selected" : ""}>${l}</option>`).join("")}
        </select>
        <div class="grid2">
          <div><label>Fim do teste</label><input name="trial_ends_at" type="date" value="${store.trial_ends_at ? store.trial_ends_at.slice(0, 10) : ""}"></div>
          <div><label>Próximo vencimento</label><input name="next_due_date" type="date" value="${store.next_due_date || ""}"></div>
        </div>`
      : `<label>Dias de teste</label><input name="trial_days" type="number" min="0" max="60" value="14">
         <p class="muted small">Cliente cadastrado por você: 14 dias. Cadastro próprio pelo site: 7 dias.</p>`}
      <label>Observações internas (só você vê)</label><textarea name="internal_notes" rows="2">${esc(store ? store.internal_notes : "")}</textarea>
      <p><button class="btn block" type="submit">${store ? "Salvar cliente" : "Criar cliente"}</button></p>
    </form>`);
  $("#store-plan").addEventListener("change", e => {
    document.querySelector('[name="monthly_fee"]').value = e.target.value === "completo" ? "249,00" : "149,00";
  });
  $("#store-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = formData(e.target);
    try {
      const r = await api("/api/owner/store", { method: "POST", body: {
        id: store ? store.id : undefined, name: f.name, owner_name: f.owner_name, whatsapp: f.whatsapp,
        owner_email: f.owner_email, city: f.city, food_type: f.food_type, plan: f.plan,
        monthly_fee_cents: centsOf(f.monthly_fee), setup_fee_cents: centsOf(f.setup_fee),
        subscription_status: f.subscription_status, trial_days: Number(f.trial_days) || 14,
        trial_ends_at: f.trial_ends_at ? new Date(f.trial_ends_at + "T23:59:59").toISOString() : null,
        next_due_date: f.next_due_date || null, internal_notes: f.internal_notes,
      }});
      closeModal(); toast(store ? "Cliente salvo." : "Cliente criado em teste. Agora crie o acesso do lojista.");
      await viewOwnerDashboard();
      if (!store) {
        const created = ownerData.stores.find(s => s.id === r.id);
        if (created) merchantAccessForm(created);
      }
    } catch (err2) { toast(err2.message, 5600); }
  });
}
function merchantAccessForm(store) {
  const existing = store.merchants[0];
  modal(`<h2 style="margin-top:0">Acesso do lojista — ${esc(store.name)}</h2>
    <p class="muted">Crie ou redefina o e-mail e a senha inicial. Envie para o lojista pelo WhatsApp;
    no primeiro acesso ele troca a senha. Sem recuperação por e-mail nesta fase: se ele esquecer, você redefine aqui.</p>
    <form id="access-form">
      <label>Nome do lojista</label><input name="name" value="${esc(existing ? existing.name : store.owner_name || "")}">
      <label>E-mail de acesso *</label><input name="email" type="email" required value="${esc(existing ? existing.email : store.owner_email || "")}">
      <label>Senha inicial (mín. 8 caracteres) *</label>
      <div class="row"><input name="password" id="access-pass" required>
      <button class="btn small ghost" type="button" id="gen-pass">Gerar senha</button></div>
      <p><button class="btn block" type="submit">${existing ? "Redefinir acesso" : "Criar acesso do lojista"}</button></p>
    </form>
    ${store.merchants.map(m => `<div class="kv"><span>${esc(m.email)} ${m.active ? "" : "(desativado)"}</span>
      <button class="btn small ghost" data-toggle-access="${m.id}" data-active="${m.active ? 0 : 1}">${m.active ? "Desativar" : "Reativar"}</button></div>`).join("")}`);
  $("#gen-pass").onclick = () => {
    const abc = "abcdefghjkmnpqrstuvwxyz23456789";
    $("#access-pass").value = "ding-" + [...crypto.getRandomValues(new Uint8Array(8))].map(b => abc[b % abc.length]).join("");
  };
  document.querySelectorAll("[data-toggle-access]").forEach(b => b.onclick = async () => {
    await api("/api/owner/merchant-deactivate", { method: "POST", body: { user_id: b.dataset.toggleAccess, active: b.dataset.active === "1" } });
    closeModal(); toast("Acesso atualizado."); viewOwnerDashboard();
  });
  $("#access-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = formData(e.target);
    try {
      await api("/api/owner/merchant-access", { method: "POST", body: { store_id: store.id, ...f } });
      const text = `Oi! Seu acesso ao Ding Pedido da loja ${store.name} está pronto.\n\n` +
        `Entre em: ${location.origin}/lojista\nE-mail: ${f.email}\nSenha inicial: ${f.password}\n\n` +
        `No primeiro acesso, troque a senha em Meu acesso. Pediu? Ding!`;
      modal(`<h2 style="margin-top:0">Acesso pronto</h2>
        <p>Envie os dados para o lojista:</p>
        <textarea rows="8" readonly>${esc(text)}</textarea>
        <p class="row"><button class="btn ghost" id="copy-access">Copiar texto</button>
        ${store.whatsapp ? `<a class="btn green" target="_blank" rel="noopener" href="${waLink(store.whatsapp, text)}">Enviar no WhatsApp</a>` : ""}
        <button class="btn" id="close-access">Fechar</button></p>`);
      $("#copy-access").onclick = async () => { await navigator.clipboard.writeText(text); toast("Texto copiado."); };
      $("#close-access").onclick = () => { closeModal(); viewOwnerDashboard(); };
    } catch (err2) { toast(err2.message, 5600); }
  });
}
function ownerOrders(body) {
  body.innerHTML = `<h3>Pedidos recentes de todas as lojas</h3>
    <p class="muted small">Somente leitura, para suporte. Quem opera o pedido é o lojista no painel dele.</p>
    ${ownerData.recent_orders.length ? ownerData.recent_orders.map(o => {
      const store = ownerData.stores.find(s => s.id === o.store_id);
      return `<p class="muted small" style="margin:14px 0 0"><b>${esc(store ? store.name : "")}</b></p>` + orderCard(o, { ownerView: true });
    }).join("") : `<div class="card center muted">Nenhum pedido ainda.</div>`}`;
}
function ownerConfig(body) {
  const st = ownerData.settings;
  body.innerHTML = `<form id="owner-settings" class="card" style="max-width:560px"><h3>Configurações da plataforma</h3>
    <label>WhatsApp de suporte (aparece no painel do lojista)</label>
    <input name="support_whatsapp" inputmode="tel" value="${esc(st.support_whatsapp || "")}" placeholder="(87) 99999-9999">
    <div class="grid2">
      <div><label>Mensalidade padrão (R$)</label><input name="default_monthly_fee" inputmode="decimal" value="${reais(Number(st.default_monthly_fee_cents || 14900))}"></div>
      <div><label>Setup padrão (R$)</label><input name="default_setup_fee" inputmode="decimal" value="${reais(Number(st.default_setup_fee_cents || 0))}"></div>
    </div>
    <label>Dias de teste do cliente cadastrado por você</label>
    <input name="default_trial_days" type="number" min="0" max="60" value="${esc(st.default_trial_days || "14")}">
    <p class="muted small">Planos fechados: Essencial R$ 149/mês e Completo R$ 249/mês.
    Cadastro próprio pelo site sempre começa com 7 dias grátis.</p>
    <p><button class="btn block" type="submit">Salvar configurações</button></p>
  </form>
  <div class="card" style="max-width:560px"><h3>Meu acesso de dono</h3>
    <p class="muted">${esc(me.user.name)} · ${esc(me.user.email)}</p>
    <form id="owner-pass-form">
      <label>Senha atual</label><input name="current_password" type="password" autocomplete="current-password">
      <label>Nova senha (mín. 8 caracteres)</label><input name="new_password" type="password" required autocomplete="new-password">
      <p><button class="btn block" type="submit">Trocar minha senha</button></p>
    </form></div>`;
  $("#owner-settings").addEventListener("submit", async e => {
    e.preventDefault();
    const f = formData(e.target);
    await api("/api/owner/settings", { method: "POST", body: {
      support_whatsapp: f.support_whatsapp,
      default_monthly_fee_cents: centsOf(f.default_monthly_fee),
      default_setup_fee_cents: centsOf(f.default_setup_fee),
      default_trial_days: Number(f.default_trial_days) || 14,
    }});
    toast("Configurações salvas."); viewOwnerDashboard();
  });
  $("#owner-pass-form").addEventListener("submit", async e => {
    e.preventDefault();
    try {
      await api("/api/auth/change-password", { method: "POST", body: formData(e.target) });
      await refreshMe(); toast("Senha de dono trocada.");
    } catch (err2) { toast(err2.message, 5000); }
  });
}

// ---------- Roteador ----------
async function render() {
  stopPoll();
  const url = new URL(location.href);
  const path = url.pathname;
  try {
    if (!me) await refreshMe();
    if (path === "/" ) return await viewHome();
    if (path === "/meu-pedido") return viewMyOrder();
    if (path.startsWith("/loja/")) return await viewStore(decodeURIComponent(path.slice(6)), url.searchParams);
    if (path.startsWith("/pedido/")) return await viewOrder(decodeURIComponent(path.slice(8)));
    if (path === "/lojista/cadastro") return viewMerchantSignup(url.searchParams);
    if (path === "/lojista") return viewMerchantLogin(url.searchParams);
    if (path === "/dono") return viewOwner();
    app.innerHTML = `<div class="card center"><h2>Página não encontrada</h2>
      <p><a class="btn" href="/" data-link>Voltar ao início</a></p></div>`;
  } catch (e) {
    app.innerHTML = `<div class="card center"><h2>Ops…</h2><p class="muted">${esc(e.message)}</p>
      <p><button class="btn" onclick="location.reload()">Tentar de novo</button></p></div>`;
  }
  window.scrollTo(0, 0);
}
render();
