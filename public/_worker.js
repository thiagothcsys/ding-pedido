// Ding Pedido — Cloudflare Pages (modo avançado) + D1 (binding DB)
// Sem segredos no código. Senhas: PBKDF2/SHA-256 com salt por usuário.
// Sessão: token aleatório; no banco fica só o hash. Cookie httpOnly.
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const SESSION_DAYS = 30;
const PLANS = { essencial: 14900, completo: 24900 };

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extra } });
}
function err(message, status = 400) { return json({ error: message }, status); }
const nowIso = () => new Date().toISOString();
const uid = (p = "") => p + [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, "0")).join("");
function orderCode() {
  const abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return "DP-" + [...bytes].map(b => abc[b % abc.length]).join("");
}
const clean = (v, max = 300) => String(v ?? "").trim().slice(0, max);
const onlyDigits = v => String(v ?? "").replace(/\D/g, "");
const validEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
function slugify(v) {
  return clean(v, 80).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "loja";
}
const toCents = v => Math.max(0, Math.round(Number(v || 0) * 100));
const int = (v, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function hashPassword(password, saltHex) {
  const salt = saltHex
    ? Uint8Array.from(saltHex.match(/../g).map(h => parseInt(h, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  return {
    hash: [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, "0")).join(""),
    salt: [...salt].map(b => b.toString(16).padStart(2, "0")).join(""),
  };
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- Banco: tabelas criadas sozinhas na primeira abertura ----------
let schemaReady = null;
function ensureSchema(db) {
  if (!schemaReady) {
    schemaReady = (async () => {
      const stmts = [
        `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, role TEXT NOT NULL, store_id TEXT, active INTEGER NOT NULL DEFAULT 1, must_change INTEGER NOT NULL DEFAULT 0, failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT, created_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS stores (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, owner_name TEXT NOT NULL DEFAULT '', owner_email TEXT NOT NULL DEFAULT '', whatsapp TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', food_type TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', hours TEXT NOT NULL DEFAULT '', opening_time TEXT NOT NULL DEFAULT '', closing_time TEXT NOT NULL DEFAULT '', is_open INTEGER NOT NULL DEFAULT 0, is_paused INTEGER NOT NULL DEFAULT 0, accepts_scheduling INTEGER NOT NULL DEFAULT 0, delivery_fee_cents INTEGER NOT NULL DEFAULT 500, free_delivery_above_cents INTEGER NOT NULL DEFAULT 0, min_order_cents INTEGER NOT NULL DEFAULT 0, prep_time_min INTEGER NOT NULL DEFAULT 35, pix_key TEXT NOT NULL DEFAULT '', pix_name TEXT NOT NULL DEFAULT '', banner_text TEXT NOT NULL DEFAULT '', banner_image_url TEXT NOT NULL DEFAULT '', image_url TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#dc2626', neighborhood_fees_json TEXT NOT NULL DEFAULT '[]', meta_pixel_id TEXT NOT NULL DEFAULT '', ga4_id TEXT NOT NULL DEFAULT '', cashback_percent INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', plan TEXT NOT NULL DEFAULT 'essencial', monthly_fee_cents INTEGER NOT NULL DEFAULT 14900, setup_fee_cents INTEGER NOT NULL DEFAULT 0, subscription_status TEXT NOT NULL DEFAULT 'trial', trial_ends_at TEXT, next_due_date TEXT, signup_source TEXT NOT NULL DEFAULT 'self', internal_notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, category_id TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', price_cents INTEGER NOT NULL DEFAULT 0, old_price_cents INTEGER NOT NULL DEFAULT 0, image_url TEXT NOT NULL DEFAULT '', available INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS option_groups (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, item_id TEXT NOT NULL, name TEXT NOT NULL, required INTEGER NOT NULL DEFAULT 0, min_select INTEGER NOT NULL DEFAULT 0, max_select INTEGER NOT NULL DEFAULT 1)`,
        `CREATE TABLE IF NOT EXISTS options (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, store_id TEXT NOT NULL, name TEXT NOT NULL, price_cents INTEGER NOT NULL DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS coupons (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, code TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'percent', value INTEGER NOT NULL DEFAULT 0, min_order_cents INTEGER NOT NULL DEFAULT 0, max_uses INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0, expires_at TEXT, active INTEGER NOT NULL DEFAULT 1)`,
        `CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL, orders_count INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0, cashback_cents INTEGER NOT NULL DEFAULT 0, last_order_at TEXT, created_at TEXT NOT NULL, UNIQUE(store_id, phone))`,
        `CREATE TABLE IF NOT EXISTS drivers (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1)`,
        `CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, store_id TEXT NOT NULL, customer_name TEXT NOT NULL, phone TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'delivery', table_number TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', neighborhood TEXT NOT NULL DEFAULT '', payment TEXT NOT NULL DEFAULT 'pix', change_for_cents INTEGER NOT NULL DEFAULT 0, subtotal_cents INTEGER NOT NULL DEFAULT 0, discount_cents INTEGER NOT NULL DEFAULT 0, delivery_fee_cents INTEGER NOT NULL DEFAULT 0, cashback_used_cents INTEGER NOT NULL DEFAULT 0, cashback_earned_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0, coupon_code TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new', notes TEXT NOT NULL DEFAULT '', scheduled_for TEXT, driver_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS order_items (id TEXT PRIMARY KEY, order_id TEXT NOT NULL, store_id TEXT NOT NULL, item_id TEXT NOT NULL, name TEXT NOT NULL, price_cents INTEGER NOT NULL, qty INTEGER NOT NULL, options_json TEXT NOT NULL DEFAULT '[]', notes TEXT NOT NULL DEFAULT '')`,
        `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
        `CREATE INDEX IF NOT EXISTS idx_items_store ON items(store_id)`,
        `CREATE INDEX IF NOT EXISTS idx_orders_store ON orders(store_id, created_at)`,
        `CREATE INDEX IF NOT EXISTS idx_customers_store ON customers(store_id)`,
        `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
      ];
      for (const s of stmts) await db.prepare(s).run();
      const defaults = { support_whatsapp: "", default_monthly_fee_cents: "14900", default_setup_fee_cents: "0", default_trial_days: "14" };
      for (const [k, v] of Object.entries(defaults))
        await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").bind(k, v).run();
    })();
  }
  return schemaReady;
}
const all = async (db, sql, ...binds) => (await db.prepare(sql).bind(...binds).all()).results || [];
const first = async (db, sql, ...binds) => (await db.prepare(sql).bind(...binds).first()) || null;
const run = async (db, sql, ...binds) => db.prepare(sql).bind(...binds).run();
async function getSettings(db) {
  const rows = await all(db, "SELECT key, value FROM settings");
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

// ---------- Sessão ----------
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
async function currentUser(db, req) {
  const token = parseCookies(req).ding_session;
  if (!token) return null;
  const hash = await sha256(token);
  const row = await first(db,
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`, hash, nowIso());
  return row || null;
}
async function createSession(db, userId) {
  const token = uid() + uid();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  await run(db, "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    await sha256(token), userId, expires, nowIso());
  return `ding_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}; Secure`;
}
const clearCookie = "ding_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure";
function publicUser(u) {
  return u ? { id: u.id, name: u.name, email: u.email, role: u.role, store_id: u.store_id, must_change: !!u.must_change } : null;
}

// ---------- Loja: assinatura, horário, plano ----------
function subscriptionAllows(store) {
  if (!store || store.status !== "active") return false;
  const now = Date.now();
  if (store.subscription_status === "trial") return store.trial_ends_at && new Date(store.trial_ends_at).getTime() > now;
  if (store.subscription_status === "active") {
    if (!store.next_due_date) return true;
    return new Date(store.next_due_date + "T23:59:59-03:00").getTime() + 3 * 86400000 > now;
  }
  return false;
}
function trialDaysLeft(store) {
  if (store.subscription_status !== "trial" || !store.trial_ends_at) return null;
  return Math.max(0, Math.ceil((new Date(store.trial_ends_at).getTime() - Date.now()) / 86400000));
}
function spMinutes(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  const [h, m] = parts.split(":").map(Number);
  return (h % 24) * 60 + m;
}
function withinHours(store) {
  if (!store.opening_time || !store.closing_time) return true;
  const [oh, om] = store.opening_time.split(":").map(Number);
  const [ch, cm] = store.closing_time.split(":").map(Number);
  const open = oh * 60 + om, close = ch * 60 + cm, now = spMinutes();
  if (close === open) return true;
  return close > open ? (now >= open && now < close) : (now >= open || now < close);
}
function storeOpenNow(store) {
  if (!subscriptionAllows(store)) return false;
  if (!store.is_open || store.is_paused) return false;
  if (store.plan === "completo" && !withinHours(store)) return false;
  return true;
}
function publicStore(s) {
  const completo = s.plan === "completo";
  return {
    id: s.id, slug: s.slug, name: s.name, whatsapp: s.whatsapp, city: s.city, food_type: s.food_type,
    description: s.description, address: s.address, hours: s.hours, opening_time: s.opening_time,
    closing_time: s.closing_time, is_open: !!s.is_open, is_paused: !!s.is_paused, open_now: storeOpenNow(s),
    accepts_scheduling: completo && !!s.accepts_scheduling,
    delivery_fee_cents: s.delivery_fee_cents, free_delivery_above_cents: s.free_delivery_above_cents,
    min_order_cents: s.min_order_cents, prep_time_min: s.prep_time_min, pix_key: s.pix_key, pix_name: s.pix_name,
    banner_text: completo ? s.banner_text : "", banner_image_url: completo ? s.banner_image_url : "",
    image_url: s.image_url, color: s.color, plan: s.plan,
    neighborhood_fees: completo ? safeJson(s.neighborhood_fees_json, []) : [],
    cashback_percent: completo ? s.cashback_percent : 0,
    meta_pixel_id: completo ? s.meta_pixel_id : "", ga4_id: completo ? s.ga4_id : "",
  };
}
function safeJson(v, fallback) { try { return JSON.parse(v); } catch { return fallback; } }
function merchantStore(s) {
  return { ...s, neighborhood_fees: safeJson(s.neighborhood_fees_json, []), trial_days_left: trialDaysLeft(s), subscription_ok: subscriptionAllows(s), open_now: storeOpenNow(s) };
}
async function uniqueSlug(db, base) {
  let slug = slugify(base), n = 2;
  while (await first(db, "SELECT id FROM stores WHERE slug = ?", slug)) slug = `${slugify(base)}-${n++}`;
  return slug;
}
async function menuFor(db, storeId) {
  const [categories, items, groups, options] = await Promise.all([
    all(db, "SELECT * FROM categories WHERE store_id = ? ORDER BY sort, name", storeId),
    all(db, "SELECT * FROM items WHERE store_id = ? ORDER BY sort, name", storeId),
    all(db, "SELECT * FROM option_groups WHERE store_id = ?", storeId),
    all(db, "SELECT * FROM options WHERE store_id = ?", storeId),
  ]);
  return {
    categories,
    items: items.map(i => ({
      ...i, available: !!i.available,
      groups: groups.filter(g => g.item_id === i.id).map(g => ({ ...g, required: !!g.required, options: options.filter(o => o.group_id === g.id) })),
    })),
  };
}
async function ordersWithItems(db, rows) {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const items = await all(db, `SELECT * FROM order_items WHERE order_id IN (${ids.map(() => "?").join(",")})`, ...ids);
  return rows.map(o => ({ ...o, items: items.filter(i => i.order_id === o.id).map(i => ({ ...i, options: safeJson(i.options_json, []) })) }));
}

// ---------- Pedido público: tudo recalculado no servidor ----------
async function createPublicOrder(db, body) {
  const slug = clean(body.slug, 60);
  const store = await first(db, "SELECT * FROM stores WHERE slug = ?", slug);
  if (!store || store.status === "archived") return err("Loja não encontrada.", 404);
  if (store.status === "suspended") return err("Esta loja está temporariamente indisponível.", 403);
  if (!subscriptionAllows(store)) return err("O teste/assinatura desta loja terminou e ela parou de receber pedidos.", 403);
  const type = ["delivery", "pickup", "table"].includes(body.type) ? body.type : "delivery";
  const scheduledFor = clean(body.scheduled_for, 40) || null;
  const openNow = storeOpenNow(store);
  if (!openNow) {
    const canSchedule = store.plan === "completo" && store.accepts_scheduling && scheduledFor &&
      new Date(scheduledFor).getTime() > Date.now() - 60000;
    if (!canSchedule) return err(store.is_paused ? "A loja está em pausa temporária." : "A loja está fechada agora.", 403);
  }
  const name = clean(body.customer_name, 80);
  const phone = onlyDigits(body.phone);
  if (name.length < 2) return err("Informe seu nome.");
  if (phone.length < 10 || phone.length > 13) return err("Informe um telefone/WhatsApp válido com DDD.");
  if (type === "delivery" && clean(body.address, 200).length < 8) return err("Informe o endereço de entrega.");
  if (type === "table" && !clean(body.table_number, 20)) return err("Informe o número da mesa.");
  const cart = Array.isArray(body.items) ? body.items.slice(0, 60) : [];
  if (!cart.length) return err("Sua sacola está vazia.");

  const menu = await menuFor(db, store.id);
  const itemById = new Map(menu.items.map(i => [i.id, i]));
  let subtotal = 0;
  const lines = [];
  for (const entry of cart) {
    const item = itemById.get(clean(entry.item_id, 60));
    const qty = Math.min(50, Math.max(1, int(entry.qty, 1)));
    if (!item) return err("Um item da sacola não existe mais nesta loja. Atualize o cardápio.");
    if (!item.available) return err(`O item “${item.name}” está esgotado.`);
    const chosen = Array.isArray(entry.option_ids) ? entry.option_ids.map(x => clean(x, 60)) : [];
    const chosenOptions = [];
    for (const group of item.groups) {
      const inGroup = group.options.filter(o => chosen.includes(o.id));
      const min = group.required ? Math.max(1, group.min_select) : group.min_select;
      if (inGroup.length < min) return err(`Escolha uma opção em “${group.name}” (${item.name}).`);
      if (group.max_select > 0 && inGroup.length > group.max_select)
        return err(`Em “${group.name}” você pode escolher até ${group.max_select} opção(ões).`);
      chosenOptions.push(...inGroup);
    }
    const unit = item.price_cents + chosenOptions.reduce((s, o) => s + o.price_cents, 0);
    subtotal += unit * qty;
    lines.push({ item, qty, unit, options: chosenOptions.map(o => ({ name: o.name, price_cents: o.price_cents })), notes: clean(entry.notes, 200) });
  }
  if (store.min_order_cents > 0 && subtotal < store.min_order_cents)
    return err(`Pedido mínimo de R$ ${(store.min_order_cents / 100).toFixed(2).replace(".", ",")} nesta loja.`);

  // Cupom validado e consumido no servidor
  let discount = 0, freeDelivery = false, coupon = null;
  const couponCode = clean(body.coupon_code, 40).toUpperCase();
  if (couponCode) {
    coupon = await first(db, "SELECT * FROM coupons WHERE store_id = ? AND upper(code) = ? AND active = 1", store.id, couponCode);
    if (!coupon) return err("Cupom não encontrado ou desativado.");
    if (coupon.expires_at && new Date(coupon.expires_at).getTime() < Date.now()) return err("Este cupom venceu.");
    if (coupon.max_uses > 0 && coupon.uses >= coupon.max_uses) return err("Este cupom atingiu o limite de usos.");
    if (subtotal < coupon.min_order_cents) return err("Este cupom exige um pedido mínimo maior.");
    if (coupon.type === "percent") discount = Math.round(subtotal * Math.min(100, coupon.value) / 100);
    else if (coupon.type === "fixed") discount = Math.min(subtotal, coupon.value);
    else if (coupon.type === "free_delivery") freeDelivery = true;
  }

  // Taxa de entrega
  let fee = 0;
  const neighborhood = clean(body.neighborhood, 80);
  if (type === "delivery") {
    fee = store.delivery_fee_cents;
    if (store.plan === "completo" && neighborhood) {
      const match = safeJson(store.neighborhood_fees_json, []).find(n =>
        String(n.neighborhood || "").trim().toLowerCase() === neighborhood.toLowerCase());
      if (match) fee = Math.max(0, int(match.fee_cents, fee));
    }
    if (freeDelivery) fee = 0;
    if (store.free_delivery_above_cents > 0 && subtotal - discount >= store.free_delivery_above_cents) fee = 0;
  }

  // Cashback (Completo): saldo pelo telefone, nunca acima do total
  let cashbackUsed = 0;
  const customer = await first(db, "SELECT * FROM customers WHERE store_id = ? AND phone = ?", store.id, phone);
  if (body.use_cashback && store.plan === "completo" && customer && customer.cashback_cents > 0)
    cashbackUsed = Math.min(customer.cashback_cents, Math.max(0, subtotal - discount + fee));
  const total = Math.max(0, subtotal - discount + fee - cashbackUsed);
  const cashbackEarned = store.plan === "completo" && store.cashback_percent > 0
    ? Math.round(total * store.cashback_percent / 100) : 0;

  const payment = ["pix", "card", "cash"].includes(body.payment) ? body.payment : "pix";
  const changeFor = payment === "cash" ? toCents(body.change_for) : 0;
  if (payment === "cash" && changeFor > 0 && changeFor < total) return err("O valor para troco é menor que o total do pedido.");

  if (coupon) {
    const res = await run(db,
      "UPDATE coupons SET uses = uses + 1 WHERE id = ? AND (max_uses = 0 OR uses < max_uses)", coupon.id);
    if (!res.meta || res.meta.changes === 0) return err("Este cupom acabou de atingir o limite de usos.");
  }

  const orderId = uid("ord_"), code = orderCode(), now = nowIso();
  await run(db, `INSERT INTO orders (id, code, store_id, customer_name, phone, type, table_number, address, neighborhood,
    payment, change_for_cents, subtotal_cents, discount_cents, delivery_fee_cents, cashback_used_cents,
    cashback_earned_cents, total_cents, coupon_code, status, notes, scheduled_for, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)`,
    orderId, code, store.id, name, phone, type, clean(body.table_number, 20),
    type === "delivery" ? clean(body.address, 200) : "", neighborhood, payment, changeFor,
    subtotal, discount, fee, cashbackUsed, cashbackEarned, total, couponCode,
    clean(body.notes, 300), scheduledFor, now, now);
  for (const l of lines)
    await run(db, `INSERT INTO order_items (id, order_id, store_id, item_id, name, price_cents, qty, options_json, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      uid("oi_"), orderId, store.id, l.item.id, l.item.name, l.unit, l.qty, JSON.stringify(l.options), l.notes);

  // Cliente registrado/atualizado pelo telefone
  if (customer) {
    await run(db, `UPDATE customers SET name = ?, orders_count = orders_count + 1, total_cents = total_cents + ?,
      cashback_cents = cashback_cents - ? + ?, last_order_at = ? WHERE id = ?`,
      name, total, cashbackUsed, cashbackEarned, now, customer.id);
  } else {
    await run(db, `INSERT INTO customers (id, store_id, name, phone, orders_count, total_cents, cashback_cents, last_order_at, created_at)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      uid("cus_"), store.id, name, phone, total, cashbackEarned, now, now);
  }
  return json({ code, total_cents: total, subtotal_cents: subtotal, discount_cents: discount, delivery_fee_cents: fee, cashback_used_cents: cashbackUsed, cashback_earned_cents: cashbackEarned, store_name: store.name, pix_key: store.pix_key, pix_name: store.pix_name }, 201);
}

// ---------- Autenticação ----------
async function createUser(db, { name, email, password, role, storeId, mustChange = 0 }) {
  const { hash, salt } = await hashPassword(password);
  const id = uid("usr_");
  await run(db, `INSERT INTO users (id, name, email, pass_hash, salt, role, store_id, must_change, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, name, email, hash, salt, role, storeId || null, mustChange, nowIso());
  return id;
}
async function login(db, body) {
  const email = clean(body.email, 120).toLowerCase();
  const password = String(body.password || "");
  const user = await first(db, "SELECT * FROM users WHERE email = ?", email);
  if (!user || !user.active) return err("E-mail ou senha incorretos.", 401);
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now())
    return err("Muitas tentativas erradas. Aguarde 5 minutos e tente de novo.", 429);
  const { hash } = await hashPassword(password, user.salt);
  if (!timingSafeEqual(hash, user.pass_hash)) {
    const attempts = user.failed_attempts + 1;
    const locked = attempts >= 5 ? new Date(Date.now() + 5 * 60000).toISOString() : null;
    await run(db, "UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?",
      locked ? 0 : attempts, locked, user.id);
    return err(locked ? "Muitas tentativas erradas. Acesso bloqueado por 5 minutos." : "E-mail ou senha incorretos.", 401);
  }
  await run(db, "UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?", user.id);
  const cookie = await createSession(db, user.id);
  return json({ user: publicUser(user) }, 200, { "set-cookie": cookie });
}
function validateAccount(body) {
  const name = clean(body.name, 80), email = clean(body.email, 120).toLowerCase(), password = String(body.password || "");
  if (name.length < 2) return { error: "Informe seu nome." };
  if (!validEmail(email)) return { error: "Digite um e-mail válido." };
  if (password.length < 8) return { error: "A senha precisa ter pelo menos 8 caracteres." };
  return { name, email, password };
}
async function ownerSetup(db, body) {
  const existing = await first(db, "SELECT id FROM users WHERE role = 'owner'");
  if (existing) return err("O acesso de dono já foi criado. Entre com e-mail e senha.", 409);
  const v = validateAccount(body);
  if (v.error) return err(v.error);
  if (await first(db, "SELECT id FROM users WHERE email = ?", v.email)) return err("Este e-mail já tem conta.", 409);
  const id = await createUser(db, { ...v, role: "owner", storeId: null });
  const cookie = await createSession(db, id);
  return json({ user: { id, name: v.name, email: v.email, role: "owner", store_id: null } }, 201, { "set-cookie": cookie });
}
async function merchantSignup(db, body) {
  const v = validateAccount(body);
  if (v.error) return err(v.error);
  const storeName = clean(body.store_name, 80);
  const whatsapp = onlyDigits(body.whatsapp);
  if (storeName.length < 2) return err("Informe o nome da loja.");
  if (whatsapp.length < 10 || whatsapp.length > 13) return err("Informe o WhatsApp da loja com DDD.");
  const plan = body.plan === "completo" ? "completo" : "essencial";
  const existingUser = await first(db, "SELECT * FROM users WHERE email = ?", v.email);
  if (existingUser) return err("Este e-mail já tem conta. Entre em Lojista — um teste por e-mail/conta.", 409);
  const existingStore = await first(db, "SELECT id FROM stores WHERE owner_email = ?", v.email);
  if (existingStore) return err("Este e-mail já usou o teste de 7 dias. Fale com o suporte para assinar.", 409);
  const storeId = uid("sto_"), slug = await uniqueSlug(db, storeName), now = nowIso();
  const trialEnds = new Date(Date.now() + 7 * 86400000).toISOString();
  await run(db, `INSERT INTO stores (id, slug, name, owner_name, owner_email, whatsapp, city, food_type, is_open, status,
    plan, monthly_fee_cents, subscription_status, trial_ends_at, signup_source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, 'trial', ?, 'self', ?, ?)`,
    storeId, slug, storeName, v.name, v.email, whatsapp, clean(body.city, 60), clean(body.food_type, 60),
    plan, PLANS[plan], trialEnds, now, now);
  const userId = await createUser(db, { ...v, role: "merchant", storeId });
  const cookie = await createSession(db, userId);
  return json({ user: { id: userId, name: v.name, email: v.email, role: "merchant", store_id: storeId }, store_slug: slug, trial_ends_at: trialEnds }, 201, { "set-cookie": cookie });
}

// ---------- Acesso à loja (separação total) ----------
async function resolveStore(db, user, requestedStoreId) {
  if (!user) return { error: err("Entre com seu e-mail e senha.", 401) };
  if (user.role === "owner") {
    const id = clean(requestedStoreId, 60);
    if (!id) return { error: err("Informe a loja.", 400) };
    const store = await first(db, "SELECT * FROM stores WHERE id = ?", id);
    if (!store) return { error: err("Loja não encontrada.", 404) };
    return { store };
  }
  if (user.role !== "merchant" || !user.store_id) return { error: err("Sua conta não está vinculada a uma loja.", 403) };
  if (requestedStoreId && clean(requestedStoreId, 60) !== user.store_id)
    return { error: err("Você só tem acesso à sua própria loja.", 403) };
  const store = await first(db, "SELECT * FROM stores WHERE id = ?", user.store_id);
  if (!store) return { error: err("Loja não encontrada.", 404) };
  return { store };
}
function requireCompleto(store, feature) {
  return store.plan === "completo" ? null
    : err(`${feature} faz parte do plano Completo (R$ 249/mês). Fale com o suporte para mudar de plano.`, 403);
}
async function ownResource(db, table, id, storeId) {
  const row = await first(db, `SELECT * FROM ${table} WHERE id = ?`, clean(id, 60));
  if (!row) return { error: err("Registro não encontrado.", 404) };
  if (row.store_id !== storeId) return { error: err("Este registro pertence a outra loja.", 403) };
  return { row };
}

// ---------- Painel do lojista ----------
async function merchantApi(db, user, method, parts, query, body) {
  const requested = query.get("store_id") || body.store_id;
  const { store, error } = await resolveStore(db, user, requested);
  if (error) return error;
  const sid = store.id;
  const sub = parts[2] || "";

  if (method === "GET" && sub === "bootstrap") {
    const [menu, orders, coupons, customers, drivers, settings] = await Promise.all([
      menuFor(db, sid),
      all(db, "SELECT * FROM orders WHERE store_id = ? ORDER BY created_at DESC LIMIT 200", sid),
      all(db, "SELECT * FROM coupons WHERE store_id = ? ORDER BY code", sid),
      all(db, "SELECT * FROM customers WHERE store_id = ? ORDER BY last_order_at DESC LIMIT 300", sid),
      all(db, "SELECT * FROM drivers WHERE store_id = ? ORDER BY name", sid),
      getSettings(db),
    ]);
    return json({
      store: merchantStore(store), menu, orders: await ordersWithItems(db, orders), coupons,
      customers: store.plan === "completo" ? customers : customers.map(c => ({ ...c, phone: c.phone })),
      drivers, support_whatsapp: settings.support_whatsapp || "",
      plans: { essencial: 14900, completo: 24900 },
    });
  }
  if (method === "GET" && sub === "orders") {
    const rows = await all(db, "SELECT * FROM orders WHERE store_id = ? ORDER BY created_at DESC LIMIT 200", sid);
    return json({ orders: await ordersWithItems(db, rows), store: merchantStore(store) });
  }
  if (method === "POST" && sub === "order-status") {
    const { row, error: e } = await ownResource(db, "orders", body.order_id, sid);
    if (e) return e;
    const status = clean(body.status, 20);
    if (!["new", "accepted", "preparing", "ready", "delivering", "delivered", "canceled"].includes(status))
      return err("Status inválido.");
    if (status === "canceled" && row.status !== "canceled") {
      // Devolve cashback usado e retira o ganho; cupom volta a ficar disponível
      const customer = await first(db, "SELECT * FROM customers WHERE store_id = ? AND phone = ?", sid, row.phone);
      if (customer) await run(db, `UPDATE customers SET cashback_cents = MAX(0, cashback_cents + ? - ?),
        orders_count = MAX(0, orders_count - 1), total_cents = MAX(0, total_cents - ?) WHERE id = ?`,
        row.cashback_used_cents, row.cashback_earned_cents, row.total_cents, customer.id);
      if (row.coupon_code) await run(db, "UPDATE coupons SET uses = MAX(0, uses - 1) WHERE store_id = ? AND upper(code) = ?", sid, row.coupon_code.toUpperCase());
    }
    await run(db, "UPDATE orders SET status = ?, updated_at = ? WHERE id = ?", status, nowIso(), row.id);
    return json({ ok: true });
  }
  if (method === "POST" && sub === "order-driver") {
    const gate = requireCompleto(store, "Motoboys"); if (gate) return gate;
    const { row, error: e } = await ownResource(db, "orders", body.order_id, sid);
    if (e) return e;
    let driverId = clean(body.driver_id, 60) || null;
    if (driverId) { const d = await ownResource(db, "drivers", driverId, sid); if (d.error) return d.error; }
    await run(db, "UPDATE orders SET driver_id = ?, updated_at = ? WHERE id = ?", driverId, nowIso(), row.id);
    return json({ ok: true });
  }
  if (method === "POST" && sub === "store") {
    // Lojista edita a própria loja — nunca plano, preço, status ou assinatura
    const completo = store.plan === "completo";
    const neighborhoods = Array.isArray(body.neighborhood_fees) ? body.neighborhood_fees.slice(0, 60).map(n => ({
      neighborhood: clean(n.neighborhood, 60), fee_cents: Math.max(0, int(n.fee_cents, 0)),
    })).filter(n => n.neighborhood) : safeJson(store.neighborhood_fees_json, []);
    await run(db, `UPDATE stores SET name = ?, description = ?, whatsapp = ?, city = ?, food_type = ?, address = ?,
      hours = ?, opening_time = ?, closing_time = ?, is_open = ?, is_paused = ?, accepts_scheduling = ?,
      delivery_fee_cents = ?, free_delivery_above_cents = ?, min_order_cents = ?, prep_time_min = ?,
      pix_key = ?, pix_name = ?, banner_text = ?, banner_image_url = ?, image_url = ?, color = ?,
      neighborhood_fees_json = ?, meta_pixel_id = ?, ga4_id = ?, cashback_percent = ?, updated_at = ? WHERE id = ?`,
      clean(body.name, 80) || store.name, clean(body.description, 300), onlyDigits(body.whatsapp) || store.whatsapp,
      clean(body.city, 60), clean(body.food_type, 60), clean(body.address, 200), clean(body.hours, 80),
      clean(body.opening_time, 5), clean(body.closing_time, 5), body.is_open ? 1 : 0, body.is_paused ? 1 : 0,
      completo && body.accepts_scheduling ? 1 : 0,
      Math.max(0, int(body.delivery_fee_cents, store.delivery_fee_cents)),
      Math.max(0, int(body.free_delivery_above_cents, 0)), Math.max(0, int(body.min_order_cents, 0)),
      Math.min(240, Math.max(1, int(body.prep_time_min, 35))), clean(body.pix_key, 120), clean(body.pix_name, 80),
      completo ? clean(body.banner_text, 160) : store.banner_text,
      completo ? clean(body.banner_image_url, 500) : store.banner_image_url,
      clean(body.image_url, 500), /^#[0-9a-f]{6}$/i.test(body.color || "") ? body.color : store.color,
      JSON.stringify(completo ? neighborhoods : safeJson(store.neighborhood_fees_json, [])),
      completo ? clean(body.meta_pixel_id, 40).replace(/[^0-9]/g, "") : store.meta_pixel_id,
      completo ? clean(body.ga4_id, 40).replace(/[^A-Za-z0-9-]/g, "") : store.ga4_id,
      completo ? Math.min(50, Math.max(0, int(body.cashback_percent, 0))) : store.cashback_percent,
      nowIso(), sid);
    const updated = await first(db, "SELECT * FROM stores WHERE id = ?", sid);
    return json({ store: merchantStore(updated) });
  }
  if (method === "POST" && sub === "category") {
    const name = clean(body.name, 60);
    if (!name) return err("Informe o nome da categoria.");
    if (body.id) {
      const { error: e } = await ownResource(db, "categories", body.id, sid); if (e) return e;
      await run(db, "UPDATE categories SET name = ?, sort = ? WHERE id = ?", name, int(body.sort, 0), body.id);
      return json({ ok: true, id: body.id });
    }
    const id = uid("cat_");
    await run(db, "INSERT INTO categories (id, store_id, name, sort) VALUES (?, ?, ?, ?)", id, sid, name, int(body.sort, 0));
    return json({ ok: true, id }, 201);
  }
  if (method === "POST" && sub === "category-delete") {
    const { error: e } = await ownResource(db, "categories", body.id, sid); if (e) return e;
    await run(db, "UPDATE items SET category_id = '' WHERE store_id = ? AND category_id = ?", sid, body.id);
    await run(db, "DELETE FROM categories WHERE id = ?", body.id);
    return json({ ok: true });
  }
  if (method === "POST" && sub === "item") {
    const name = clean(body.name, 90);
    if (!name) return err("Informe o nome do item.");
    const categoryId = clean(body.category_id, 60);
    if (categoryId) { const c = await ownResource(db, "categories", categoryId, sid); if (c.error) return c.error; }
    let itemId = clean(body.id, 60);
    if (itemId) {
      const { error: e } = await ownResource(db, "items", itemId, sid); if (e) return e;
      await run(db, `UPDATE items SET category_id = ?, name = ?, description = ?, price_cents = ?, old_price_cents = ?,
        image_url = ?, available = ?, sort = ? WHERE id = ?`,
        categoryId, name, clean(body.description, 300), Math.max(0, int(body.price_cents, 0)),
        Math.max(0, int(body.old_price_cents, 0)), clean(body.image_url, 500), body.available === false ? 0 : 1,
        int(body.sort, 0), itemId);
    } else {
      itemId = uid("itm_");
      await run(db, `INSERT INTO items (id, store_id, category_id, name, description, price_cents, old_price_cents, image_url, available, sort)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        itemId, sid, categoryId, name, clean(body.description, 300), Math.max(0, int(body.price_cents, 0)),
        Math.max(0, int(body.old_price_cents, 0)), clean(body.image_url, 500), body.available === false ? 0 : 1, int(body.sort, 0));
    }
    // Grupos de adicionais substituídos por completo (sempre da própria loja)
    if (Array.isArray(body.groups)) {
      const oldGroups = await all(db, "SELECT id FROM option_groups WHERE store_id = ? AND item_id = ?", sid, itemId);
      for (const g of oldGroups) await run(db, "DELETE FROM options WHERE group_id = ? AND store_id = ?", g.id, sid);
      await run(db, "DELETE FROM option_groups WHERE store_id = ? AND item_id = ?", sid, itemId);
      for (const g of body.groups.slice(0, 10)) {
        const gname = clean(g.name, 60); if (!gname) continue;
        const gid = uid("grp_");
        const maxSelect = Math.max(1, int(g.max_select, 1));
        await run(db, `INSERT INTO option_groups (id, store_id, item_id, name, required, min_select, max_select)
          VALUES (?, ?, ?, ?, ?, ?, ?)`, gid, sid, itemId, gname, g.required ? 1 : 0,
          g.required ? Math.max(1, int(g.min_select, 1)) : Math.max(0, int(g.min_select, 0)), maxSelect);
        for (const o of (Array.isArray(g.options) ? g.options : []).slice(0, 40)) {
          const oname = clean(o.name, 70); if (!oname) continue;
          await run(db, "INSERT INTO options (id, group_id, store_id, name, price_cents) VALUES (?, ?, ?, ?, ?)",
            uid("opt_"), gid, sid, oname, Math.max(0, int(o.price_cents, 0)));
        }
      }
    }
    return json({ ok: true, id: itemId });
  }
  if (method === "POST" && sub === "item-delete") {
    const { error: e } = await ownResource(db, "items", body.id, sid); if (e) return e;
    const groups = await all(db, "SELECT id FROM option_groups WHERE store_id = ? AND item_id = ?", sid, body.id);
    for (const g of groups) await run(db, "DELETE FROM options WHERE group_id = ? AND store_id = ?", g.id, sid);
    await run(db, "DELETE FROM option_groups WHERE store_id = ? AND item_id = ?", sid, body.id);
    await run(db, "DELETE FROM items WHERE id = ?", body.id);
    return json({ ok: true });
  }
  if (method === "POST" && sub === "coupon") {
    const code = clean(body.code, 40).toUpperCase();
    if (!code) return err("Informe o código do cupom.");
    const type = ["percent", "fixed", "free_delivery"].includes(body.type) ? body.type : "percent";
    const value = type === "percent" ? Math.min(100, Math.max(0, int(body.value, 0))) : Math.max(0, int(body.value, 0));
    if (body.id) {
      const { error: e } = await ownResource(db, "coupons", body.id, sid); if (e) return e;
      await run(db, `UPDATE coupons SET code = ?, type = ?, value = ?, min_order_cents = ?, max_uses = ?, expires_at = ?, active = ? WHERE id = ?`,
        code, type, value, Math.max(0, int(body.min_order_cents, 0)), Math.max(0, int(body.max_uses, 0)),
        clean(body.expires_at, 40) || null, body.active === false ? 0 : 1, body.id);
      return json({ ok: true, id: body.id });
    }
    const id = uid("cup_");
    await run(db, `INSERT INTO coupons (id, store_id, code, type, value, min_order_cents, max_uses, expires_at, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`, id, sid, code, type, value,
      Math.max(0, int(body.min_order_cents, 0)), Math.max(0, int(body.max_uses, 0)), clean(body.expires_at, 40) || null);
    return json({ ok: true, id }, 201);
  }
  if (method === "POST" && sub === "coupon-delete") {
    const { error: e } = await ownResource(db, "coupons", body.id, sid); if (e) return e;
    await run(db, "DELETE FROM coupons WHERE id = ?", body.id);
    return json({ ok: true });
  }
  if (method === "GET" && sub === "customers") {
    const rows = await all(db, "SELECT * FROM customers WHERE store_id = ? ORDER BY last_order_at DESC LIMIT 500", sid);
    return json({ customers: rows });
  }
  if (method === "POST" && sub === "driver") {
    const gate = requireCompleto(store, "Motoboys"); if (gate) return gate;
    const name = clean(body.name, 70);
    if (!name) return err("Informe o nome do motoboy.");
    if (body.id) {
      const { error: e } = await ownResource(db, "drivers", body.id, sid); if (e) return e;
      await run(db, "UPDATE drivers SET name = ?, phone = ?, active = ? WHERE id = ?",
        name, onlyDigits(body.phone), body.active === false ? 0 : 1, body.id);
      return json({ ok: true, id: body.id });
    }
    const id = uid("drv_");
    await run(db, "INSERT INTO drivers (id, store_id, name, phone, active) VALUES (?, ?, ?, ?, 1)",
      id, sid, name, onlyDigits(body.phone));
    return json({ ok: true, id }, 201);
  }
  if (method === "POST" && sub === "driver-delete") {
    const gate = requireCompleto(store, "Motoboys"); if (gate) return gate;
    const { error: e } = await ownResource(db, "drivers", body.id, sid); if (e) return e;
    await run(db, "UPDATE orders SET driver_id = NULL WHERE store_id = ? AND driver_id = ?", sid, body.id);
    await run(db, "DELETE FROM drivers WHERE id = ?", body.id);
    return json({ ok: true });
  }
  if (method === "GET" && sub === "report") {
    const days = [1, 7, 30].includes(int(query.get("days"), 7)) ? int(query.get("days"), 7) : 7;
    const advanced = query.get("advanced") === "1";
    if (advanced) { const gate = requireCompleto(store, "Relatórios completos e fechamento de caixa"); if (gate) return gate; }
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const rows = await all(db, `SELECT * FROM orders WHERE store_id = ? AND created_at >= ? AND status != 'canceled'
      ORDER BY created_at DESC`, sid, since);
    const revenue = rows.reduce((s, o) => s + o.total_cents, 0);
    const byPayment = {}, byType = {}, byHour = {};
    for (const o of rows) {
      byPayment[o.payment] = (byPayment[o.payment] || 0) + o.total_cents;
      byType[o.type] = (byType[o.type] || 0) + 1;
      const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }).format(new Date(o.created_at));
      byHour[hour] = (byHour[hour] || 0) + 1;
    }
    let topItems = [], driverSettlement = [];
    if (rows.length) {
      const ids = rows.map(r => r.id);
      const items = await all(db, `SELECT name, SUM(qty) AS qty, SUM(price_cents * qty) AS total FROM order_items
        WHERE store_id = ? AND order_id IN (${ids.map(() => "?").join(",")}) GROUP BY name ORDER BY qty DESC LIMIT 10`, sid, ...ids);
      topItems = items;
    }
    if (advanced) {
      driverSettlement = await all(db, `SELECT d.id, d.name, COUNT(o.id) AS deliveries,
        COALESCE(SUM(o.delivery_fee_cents), 0) AS fees_cents FROM drivers d
        LEFT JOIN orders o ON o.driver_id = d.id AND o.store_id = d.store_id AND o.created_at >= ? AND o.status != 'canceled'
        WHERE d.store_id = ? GROUP BY d.id, d.name ORDER BY d.name`, since, sid);
    }
    return json({
      days, orders_count: rows.length, revenue_cents: revenue,
      avg_ticket_cents: rows.length ? Math.round(revenue / rows.length) : 0,
      by_payment: byPayment, by_type: byType, by_hour: byHour, top_items: topItems,
      driver_settlement: driverSettlement,
      delivery_fees_cents: rows.reduce((s, o) => s + o.delivery_fee_cents, 0),
      discounts_cents: rows.reduce((s, o) => s + o.discount_cents, 0),
    });
  }
  return err("Rota não encontrada.", 404);
}

// ---------- Área do dono ----------
async function ownerApi(db, user, method, parts, query, body) {
  if (!user) return err("Entre com seu e-mail e senha de dono.", 401);
  if (user.role !== "owner") return err("Esta área é só do dono da plataforma.", 403);
  const sub = parts[2] || "";

  if (method === "GET" && sub === "dashboard") {
    const [stores, orders, settings, merchants] = await Promise.all([
      all(db, "SELECT * FROM stores ORDER BY created_at DESC"),
      all(db, "SELECT * FROM orders ORDER BY created_at DESC LIMIT 2000"),
      getSettings(db),
      all(db, "SELECT id, name, email, store_id, active, must_change, created_at FROM users WHERE role = 'merchant'"),
    ]);
    const since = days => Date.now() - days * 86400000;
    const stats = days => {
      const rows = orders.filter(o => new Date(o.created_at).getTime() >= since(days) && o.status !== "canceled");
      return { orders: rows.length, gmv_cents: rows.reduce((s, o) => s + o.total_cents, 0) };
    };
    const mrr = stores.filter(s => s.status === "active" && ["trial", "active"].includes(s.subscription_status) && subscriptionAllows(s))
      .reduce((sum, s) => sum + s.monthly_fee_cents, 0);
    return json({
      stores: stores.map(s => ({
        ...merchantStore(s),
        orders_30d: orders.filter(o => o.store_id === s.id && new Date(o.created_at).getTime() >= since(30)).length,
        gmv_30d_cents: orders.filter(o => o.store_id === s.id && o.status !== "canceled" && new Date(o.created_at).getTime() >= since(30)).reduce((sum, o) => sum + o.total_cents, 0),
        merchants: merchants.filter(m => m.store_id === s.id),
      })),
      mrr_cents: mrr, today: stats(1), week: stats(7), month: stats(30),
      recent_orders: await ordersWithItems(db, orders.slice(0, 50)),
      settings,
    });
  }
  if (method === "POST" && sub === "store") {
    const name = clean(body.name, 80);
    if (!name) return err("Informe o nome da loja.");
    const plan = ["essencial", "completo"].includes(body.plan) ? body.plan : "essencial";
    const settings = await getSettings(db);
    if (body.id) {
      const store = await first(db, "SELECT * FROM stores WHERE id = ?", clean(body.id, 60));
      if (!store) return err("Loja não encontrada.", 404);
      await run(db, `UPDATE stores SET name = ?, owner_name = ?, owner_email = ?, whatsapp = ?, city = ?, food_type = ?,
        plan = ?, monthly_fee_cents = ?, setup_fee_cents = ?, subscription_status = ?, trial_ends_at = ?,
        next_due_date = ?, internal_notes = ?, updated_at = ? WHERE id = ?`,
        name, clean(body.owner_name, 80), clean(body.owner_email, 120).toLowerCase(), onlyDigits(body.whatsapp),
        clean(body.city, 60), clean(body.food_type, 60), plan,
        Math.max(0, int(body.monthly_fee_cents, PLANS[plan])), Math.max(0, int(body.setup_fee_cents, 0)),
        ["trial", "active", "overdue", "canceled"].includes(body.subscription_status) ? body.subscription_status : store.subscription_status,
        clean(body.trial_ends_at, 40) || null, clean(body.next_due_date, 20) || null,
        clean(body.internal_notes, 500), nowIso(), store.id);
      return json({ ok: true, id: store.id });
    }
    const id = uid("sto_"), slug = await uniqueSlug(db, body.slug || name), now = nowIso();
    const trialDays = Math.max(0, int(body.trial_days, int(settings.default_trial_days, 14)));
    await run(db, `INSERT INTO stores (id, slug, name, owner_name, owner_email, whatsapp, city, food_type, address, pix_key,
      is_open, status, plan, monthly_fee_cents, setup_fee_cents, subscription_status, trial_ends_at, signup_source, internal_notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, ?, 'trial', ?, 'owner', ?, ?, ?)`,
      id, slug, name, clean(body.owner_name, 80), clean(body.owner_email, 120).toLowerCase(), onlyDigits(body.whatsapp),
      clean(body.city, 60), clean(body.food_type, 60), clean(body.address, 200), clean(body.pix_key, 120),
      plan, Math.max(0, int(body.monthly_fee_cents, PLANS[plan])),
      Math.max(0, int(body.setup_fee_cents, int(settings.default_setup_fee_cents, 0))),
      new Date(Date.now() + trialDays * 86400000).toISOString(), clean(body.internal_notes, 500), now, now);
    return json({ ok: true, id, slug }, 201);
  }
  if (method === "POST" && sub === "store-action") {
    const store = await first(db, "SELECT * FROM stores WHERE id = ?", clean(body.store_id, 60));
    if (!store) return err("Loja não encontrada.", 404);
    const action = clean(body.action, 30), now = nowIso();
    if (action === "mark-paid") {
      const base = store.next_due_date && new Date(store.next_due_date).getTime() > Date.now()
        ? new Date(store.next_due_date + "T12:00:00-03:00") : new Date();
      base.setDate(base.getDate() + 30);
      await run(db, "UPDATE stores SET subscription_status = 'active', status = 'active', next_due_date = ?, updated_at = ? WHERE id = ?",
        base.toISOString().slice(0, 10), now, store.id);
    } else if (action === "extend-trial") {
      const base = store.trial_ends_at && new Date(store.trial_ends_at).getTime() > Date.now()
        ? new Date(store.trial_ends_at) : new Date();
      base.setDate(base.getDate() + 7);
      await run(db, "UPDATE stores SET subscription_status = 'trial', status = 'active', trial_ends_at = ?, updated_at = ? WHERE id = ?",
        base.toISOString(), now, store.id);
    } else if (action === "suspend") {
      await run(db, "UPDATE stores SET status = 'suspended', updated_at = ? WHERE id = ?", now, store.id);
    } else if (action === "reactivate") {
      await run(db, "UPDATE stores SET status = 'active', updated_at = ? WHERE id = ?", now, store.id);
    } else if (action === "archive") {
      await run(db, "UPDATE stores SET status = 'archived', is_open = 0, updated_at = ? WHERE id = ?", now, store.id);
    } else if (action === "restore") {
      await run(db, "UPDATE stores SET status = 'active', updated_at = ? WHERE id = ?", now, store.id);
    } else return err("Ação inválida.");
    const updated = await first(db, "SELECT * FROM stores WHERE id = ?", store.id);
    return json({ ok: true, store: merchantStore(updated) });
  }
  if (method === "POST" && sub === "merchant-access") {
    const store = await first(db, "SELECT * FROM stores WHERE id = ?", clean(body.store_id, 60));
    if (!store) return err("Loja não encontrada.", 404);
    const email = clean(body.email, 120).toLowerCase();
    const password = String(body.password || "");
    if (!validEmail(email)) return err("Digite um e-mail válido para o lojista.");
    if (password.length < 8) return err("A senha inicial precisa ter pelo menos 8 caracteres.");
    const existing = await first(db, "SELECT * FROM users WHERE email = ?", email);
    if (existing && existing.role === "owner") return err("Este e-mail é do dono da plataforma.", 409);
    if (existing && existing.store_id && existing.store_id !== store.id)
      return err("Este e-mail já está vinculado a outra loja.", 409);
    if (existing) {
      const { hash, salt } = await hashPassword(password);
      await run(db, "UPDATE users SET pass_hash = ?, salt = ?, store_id = ?, active = 1, must_change = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?",
        hash, salt, store.id, existing.id);
      await run(db, "DELETE FROM sessions WHERE user_id = ?", existing.id);
      return json({ ok: true, reset: true });
    }
    await createUser(db, { name: clean(body.name, 80) || store.owner_name || store.name, email, password, role: "merchant", storeId: store.id, mustChange: 1 });
    return json({ ok: true, created: true }, 201);
  }
  if (method === "POST" && sub === "merchant-deactivate") {
    const target = await first(db, "SELECT * FROM users WHERE id = ? AND role = 'merchant'", clean(body.user_id, 60));
    if (!target) return err("Acesso não encontrado.", 404);
    await run(db, "UPDATE users SET active = ? WHERE id = ?", body.active ? 1 : 0, target.id);
    if (!body.active) await run(db, "DELETE FROM sessions WHERE user_id = ?", target.id);
    return json({ ok: true });
  }
  if (method === "POST" && sub === "settings") {
    const values = {
      support_whatsapp: onlyDigits(body.support_whatsapp),
      default_monthly_fee_cents: String(Math.max(0, int(body.default_monthly_fee_cents, 14900))),
      default_setup_fee_cents: String(Math.max(0, int(body.default_setup_fee_cents, 0))),
      default_trial_days: String(Math.min(60, Math.max(0, int(body.default_trial_days, 14)))),
    };
    for (const [k, v] of Object.entries(values))
      await run(db, "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", k, v);
    return json({ ok: true, settings: values });
  }
  if (method === "POST" && sub === "demo-store") {
    // Loja de demonstração criada só quando o dono pede — nunca misturada por padrão
    const existing = await first(db, "SELECT * FROM stores WHERE slug = 'loja-demonstracao'");
    if (existing) return json({ ok: true, id: existing.id, slug: existing.slug, already: true });
    const id = uid("sto_"), now = nowIso();
    await run(db, `INSERT INTO stores (id, slug, name, owner_name, whatsapp, city, food_type, description, hours, is_open, status,
      plan, monthly_fee_cents, subscription_status, trial_ends_at, signup_source, banner_text, cashback_percent, created_at, updated_at)
      VALUES (?, 'loja-demonstracao', 'Loja Demonstração', 'Demonstração', '5587000000000', 'Arcoverde', 'Lanches',
      'Loja de exemplo para testar pedidos. Apague/arquive quando quiser.', 'Seg a Dom, 17h às 23h', 1, 'active',
      'completo', 24900, 'trial', ?, 'owner', '10% OFF com o cupom BEMVINDO10', 5, ?, ?)`,
      id, new Date(Date.now() + 30 * 86400000).toISOString(), now, now);
    const catId = uid("cat_"), itemId = uid("itm_"), groupId = uid("grp_");
    await run(db, "INSERT INTO categories (id, store_id, name, sort) VALUES (?, ?, 'Lanches', 1)", catId, id);
    await run(db, `INSERT INTO items (id, store_id, category_id, name, description, price_cents, image_url, available, sort)
      VALUES (?, ?, ?, 'Burger Clássico', 'Pão brioche, carne 150g, queijo e molho da casa.', 2490, '', 1, 1)`, itemId, id, catId);
    await run(db, `INSERT INTO option_groups (id, store_id, item_id, name, required, min_select, max_select)
      VALUES (?, ?, ?, 'Ponto da carne', 1, 1, 1)`, groupId, id, itemId);
    for (const [name, price] of [["Ao ponto", 0], ["Bem passado", 0], ["Bacon extra", 600]])
      await run(db, "INSERT INTO options (id, group_id, store_id, name, price_cents) VALUES (?, ?, ?, ?, ?)", uid("opt_"), groupId, id, name, price);
    await run(db, `INSERT INTO coupons (id, store_id, code, type, value, min_order_cents, max_uses, active)
      VALUES (?, ?, 'BEMVINDO10', 'percent', 10, 0, 0, 1)`, uid("cup_"), id);
    return json({ ok: true, id, slug: "loja-demonstracao" }, 201);
  }
  return err("Rota não encontrada.", 404);
}

// ---------- Roteador ----------
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (!path.startsWith("/api/")) {
      // Arquivos estáticos e rotas da SPA (/loja/..., /lojista, /dono)
      if (env.ASSETS) {
        const asset = await env.ASSETS.fetch(req);
        if (asset.status !== 404) return asset;
        return env.ASSETS.fetch(new Request(new URL("/index.html", url), req));
      }
      return new Response("Ding Pedido", { headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    if (!env.DB) return err("Banco D1 não ligado. Ligue o binding DB ao banco ding-pedido na Cloudflare e republique.", 500);
    const db = env.DB;
    try {
      await ensureSchema(db);
      const method = req.method;
      const parts = path.split("/").filter(Boolean); // ["api", ...]
      const body = method === "POST" ? await req.json().catch(() => ({})) : {};
      const user = await currentUser(db, req);

      if (method === "GET" && path === "/api/health") return json({ ok: true, app: "Ding Pedido" });
      if (method === "GET" && path === "/api/auth/me") {
        const ownerExists = !!(await first(db, "SELECT id FROM users WHERE role = 'owner'"));
        let store = null;
        if (user && user.role === "merchant" && user.store_id) {
          const s = await first(db, "SELECT * FROM stores WHERE id = ?", user.store_id);
          if (s) store = merchantStore(s);
        }
        return json({ user: publicUser(user), owner_exists: ownerExists, store });
      }
      if (method === "POST" && path === "/api/auth/owner-setup") return ownerSetup(db, body);
      if (method === "POST" && path === "/api/auth/signup") return merchantSignup(db, body);
      if (method === "POST" && path === "/api/auth/login") return login(db, body);
      if (method === "POST" && path === "/api/auth/logout") {
        const token = parseCookies(req).ding_session;
        if (token) await run(db, "DELETE FROM sessions WHERE token_hash = ?", await sha256(token));
        return json({ ok: true }, 200, { "set-cookie": clearCookie });
      }
      if (method === "POST" && path === "/api/auth/change-password") {
        if (!user) return err("Entre com seu e-mail e senha.", 401);
        const current = String(body.current_password || ""), next = String(body.new_password || "");
        if (next.length < 8) return err("A nova senha precisa ter pelo menos 8 caracteres.");
        if (!user.must_change) {
          const { hash } = await hashPassword(current, user.salt);
          if (!timingSafeEqual(hash, user.pass_hash)) return err("Senha atual incorreta.", 401);
        }
        const { hash, salt } = await hashPassword(next);
        await run(db, "UPDATE users SET pass_hash = ?, salt = ?, must_change = 0 WHERE id = ?", hash, salt, user.id);
        await run(db, "DELETE FROM sessions WHERE user_id = ?", user.id);
        const cookie = await createSession(db, user.id);
        return json({ ok: true }, 200, { "set-cookie": cookie });
      }
      if (method === "GET" && path === "/api/public/home") {
        const stores = await all(db, "SELECT * FROM stores WHERE status = 'active' ORDER BY created_at DESC");
        const settings = await getSettings(db);
        return json({ stores: stores.filter(s => subscriptionAllows(s)).map(publicStore), support_whatsapp: settings.support_whatsapp || "" });
      }
      if (method === "GET" && parts[1] === "public" && parts[2] === "store" && parts[3]) {
        const store = await first(db, "SELECT * FROM stores WHERE slug = ?", decodeURIComponent(parts[3]));
        if (!store || store.status === "archived") return err("Loja não encontrada.", 404);
        const menu = await menuFor(db, store.id);
        return json({ store: publicStore(store), menu, subscription_ok: subscriptionAllows(store) });
      }
      if (method === "POST" && path === "/api/public/cashback") {
        const store = await first(db, "SELECT * FROM stores WHERE slug = ?", clean(body.slug, 60));
        if (!store || store.plan !== "completo") return json({ cashback_cents: 0 });
        const customer = await first(db, "SELECT cashback_cents FROM customers WHERE store_id = ? AND phone = ?",
          store.id, onlyDigits(body.phone));
        return json({ cashback_cents: customer ? customer.cashback_cents : 0 });
      }
      if (method === "POST" && path === "/api/public/orders") return createPublicOrder(db, body);
      if (method === "GET" && parts[1] === "public" && parts[2] === "orders" && parts[3]) {
        const order = await first(db, "SELECT * FROM orders WHERE code = ?", decodeURIComponent(parts[3]).toUpperCase());
        if (!order) return err("Pedido não encontrado. Confira o código.", 404);
        const store = await first(db, "SELECT name, slug, whatsapp, prep_time_min FROM stores WHERE id = ?", order.store_id);
        const [withItems] = await ordersWithItems(db, [order]);
        // Público nunca vê telefone/endereço do cliente
        const { phone, address, ...safe } = withItems;
        return json({ order: safe, store });
      }
      if (parts[1] === "merchant") return merchantApi(db, user, method, parts, url.searchParams, body);
      if (parts[1] === "owner") return ownerApi(db, user, method, parts, url.searchParams, body);
      return err("Rota não encontrada.", 404);
    } catch (e) {
      console.error(e);
      return err("Erro interno. Tente de novo em instantes.", 500);
    }
  },
};
