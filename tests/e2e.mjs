// Teste de ponta a ponta do Ding Pedido (Cloudflare) com D1 emulado via node:sqlite.
// Roda: npm test
import { DatabaseSync } from "node:sqlite";
import worker from "../public/_worker.js";

function makeD1() {
  const db = new DatabaseSync(":memory:");
  const wrap = sql => {
    let binds = [];
    return {
      bind(...args) { binds = args; return this; },
      async first() { return db.prepare(sql).get(...binds) || null; },
      async all() { return { results: db.prepare(sql).all(...binds) }; },
      async run() {
        const r = db.prepare(sql).run(...binds);
        return { meta: { changes: Number(r.changes) } };
      },
    };
  };
  return { prepare: wrap, _db: db };
}
const env = {
  DB: makeD1(),
  ASSETS: { fetch: async req => new Response("asset:" + new URL(req.url).pathname, { status: 200 }) },
};
let passed = 0, failed = 0;
function check(name, cond, extra = "") {
  if (cond) { passed++; console.log("  ✓", name); }
  else { failed++; console.log("  ✗ FALHOU:", name, extra); }
}
async function call(path, { method = "GET", body, cookie } = {}) {
  const req = new Request("http://localhost" + path, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(req, env);
  const data = await res.json().catch(() => ({}));
  const setCookie = res.headers.get("set-cookie") || "";
  const session = (setCookie.match(/ding_session=([^;]+)/) || [])[1];
  return { status: res.status, data, cookie: session ? `ding_session=${session}` : cookie };
}
const sql = (q, ...b) => env.DB._db.prepare(q).run(...b);
const one = (q, ...b) => env.DB._db.prepare(q).get(...b);

console.log("Ding Pedido — testes Cloudflare/D1");

// Dono: primeiro acesso e trava
let r = await call("/api/auth/me");
check("sem dono no início", r.data.owner_exists === false);
r = await call("/api/auth/owner-setup", { method: "POST", body: { name: "Thiago", email: "dono@exemplo.com", password: "senha-dono-123" } });
check("cria dono", r.status === 201 && r.data.user.role === "owner", JSON.stringify(r.data));
const owner = r.cookie;
r = await call("/api/auth/owner-setup", { method: "POST", body: { name: "Outro", email: "outro@exemplo.com", password: "senha-outro-123" } });
check("segundo dono recusado", r.status === 409);

// Cadastro próprio de 2 lojas
r = await call("/api/auth/signup", { method: "POST", body: { name: "Ana", email: "ana@burger.com", password: "senha-ana-123", store_name: "Burger da Ana", whatsapp: "87999990001", city: "Arcoverde", food_type: "Hamburgueria", plan: "completo" } });
check("cadastro próprio loja A (Completo)", r.status === 201 && r.data.store_slug === "burger-da-ana", JSON.stringify(r.data));
const ana = r.cookie, storeA = r.data.user.store_id;
const trialDays = Math.round((new Date(r.data.trial_ends_at) - Date.now()) / 86400000);
check("teste de 7 dias", trialDays === 7, "dias=" + trialDays);
r = await call("/api/auth/signup", { method: "POST", body: { name: "Ana", email: "ana@burger.com", password: "senha-ana-123", store_name: "Outra Loja", whatsapp: "87999990001" } });
check("mesmo e-mail não cria segundo teste", r.status === 409);
r = await call("/api/auth/signup", { method: "POST", body: { name: "Beto", email: "beto@pizza.com", password: "senha-beto-123", store_name: "Pizza do Beto", whatsapp: "87999990002", city: "Pesqueira", food_type: "Pizzaria", plan: "essencial" } });
check("cadastro próprio loja B (Essencial)", r.status === 201);
const beto = r.cookie, storeB = r.data.user.store_id;

// Lojas nascem fechadas; montar cardápio e abrir
r = await call("/api/merchant/bootstrap", { cookie: ana });
check("loja A nasce fechada", r.data.store.is_open === 0 && r.data.store.plan === "completo" && r.data.store.monthly_fee_cents === 24900);
const cat = await call("/api/merchant/category", { method: "POST", cookie: ana, body: { name: "Lanches" } });
const item = await call("/api/merchant/item", { method: "POST", cookie: ana, body: {
  name: "Burger Clássico", description: "Carne 150g", price_cents: 2490, category_id: cat.data.id, available: true,
  groups: [{ name: "Ponto da carne", required: true, min_select: 1, max_select: 1,
    options: [{ name: "Ao ponto", price_cents: 0 }, { name: "Bacon extra", price_cents: 600 }] }],
}});
check("item com adicional criado", item.status === 200);
const itemA = item.data.id;
await call("/api/merchant/coupon", { method: "POST", cookie: ana, body: { code: "BEMVINDO10", type: "percent", value: 10 } });
await call("/api/merchant/store", { method: "POST", cookie: ana, body: {
  name: "Burger da Ana", whatsapp: "87999990001", is_open: true, delivery_fee_cents: 500,
  pix_key: "ana@pix.com", pix_name: "Ana", cashback_percent: 10,
  neighborhood_fees: [{ neighborhood: "Centro", fee_cents: 300 }],
}});
const catB = await call("/api/merchant/category", { method: "POST", cookie: beto, body: { name: "Pizzas" } });
const itemB = await call("/api/merchant/item", { method: "POST", cookie: beto, body: {
  name: "Pizza Calabresa", price_cents: 3990, category_id: catB.data.id, available: true, groups: [] } });
await call("/api/merchant/store", { method: "POST", cookie: beto, body: {
  name: "Pizza do Beto", whatsapp: "87999990002", is_open: true, delivery_fee_cents: 400, pix_key: "beto@pix.com" } });

// Isolamento loja contra loja
r = await call(`/api/merchant/bootstrap?store_id=${storeB}`, { cookie: ana });
check("lojista A não lê painel da loja B", r.status === 403);
r = await call("/api/merchant/item", { method: "POST", cookie: ana, body: { id: itemB.data.id, name: "Hackeado", price_cents: 1, available: true } });
check("lojista A não edita item da loja B", r.status === 403);
r = await call("/api/merchant/report?days=7&advanced=1", { cookie: beto });
check("Essencial sem relatório avançado", r.status === 403);
r = await call("/api/merchant/driver", { method: "POST", cookie: beto, body: { name: "Moto Zé" } });
check("Essencial sem motoboys", r.status === 403);
r = await call("/api/owner/dashboard", { cookie: ana });
check("lojista sem acesso à área do dono", r.status === 403);
r = await call("/api/merchant/bootstrap");
check("sem login não abre painel", r.status === 401);

// Público: vitrine e cardápio sem dados sensíveis
r = await call("/api/public/home");
check("vitrine lista as 2 lojas", r.data.stores.length === 2);
check("vitrine não vaza cobrança", !JSON.stringify(r.data).includes("monthly_fee") && !JSON.stringify(r.data).includes("internal_notes"));
r = await call("/api/public/store/burger-da-ana");
const optBacon = r.data.menu.items[0].groups[0].options.find(o => o.name === "Bacon extra");
check("cardápio público com adicionais", !!optBacon);

// Pedido público completo: adicional + cupom + bairro + troco, total recalculado
// 2 x (2490+600)=6180; cupom 10% = 618; bairro Centro = 300; total = 5862
r = await call("/api/public/orders", { method: "POST", body: {
  slug: "burger-da-ana", customer_name: "Cliente Teste", phone: "87988887777", type: "delivery",
  address: "Rua Exemplo, 100", neighborhood: "Centro", payment: "cash", change_for: 100,
  coupon_code: "BEMVINDO10",
  items: [{ item_id: itemA, qty: 2, option_ids: [optBacon.id], notes: "sem cebola" }],
}});
check("pedido criado com total recalculado no servidor", r.status === 201 && r.data.total_cents === 5862, JSON.stringify(r.data));
const codeA = r.data.code;
check("cashback ganho 10% (Completo)", r.data.cashback_earned_cents === 586);
r = await call("/api/public/orders", { method: "POST", body: {
  slug: "burger-da-ana", customer_name: "Sem Opção", phone: "87988887777", type: "pickup", payment: "pix",
  items: [{ item_id: itemA, qty: 1, option_ids: [] }] } });
check("pedido sem opção obrigatória recusado", r.status === 400);
r = await call("/api/public/orders/" + codeA);
check("acompanhamento público sem telefone/endereço", r.status === 200 && !("phone" in r.data.order) && !("address" in r.data.order));
r = await call("/api/public/cashback", { method: "POST", body: { slug: "burger-da-ana", phone: "87988887777" } });
check("saldo de cashback consultável", r.data.cashback_cents === 586);

// Lojista B não mexe no pedido da loja A
const orderA = one("SELECT id FROM orders WHERE code = ?", codeA);
r = await call("/api/merchant/order-status", { method: "POST", cookie: beto, body: { order_id: orderA.id, status: "accepted" } });
check("lojista B não altera pedido da loja A", r.status === 403);
r = await call("/api/merchant/orders", { cookie: beto });
check("lojista B só vê pedidos dele (0)", r.data.orders.length === 0);
r = await call("/api/merchant/order-status", { method: "POST", cookie: ana, body: { order_id: orderA.id, status: "accepted" } });
check("lojista A aceita o próprio pedido", r.status === 200);

// Mesa via QR (?mesa=) vira pedido de mesa
r = await call("/api/public/orders", { method: "POST", body: {
  slug: "pizza-do-beto", customer_name: "Mesa Teste", phone: "87977776666", type: "table", table_number: "7",
  payment: "pix", items: [{ item_id: itemB.data.id, qty: 1, option_ids: [] }] } });
check("pedido de mesa criado", r.status === 201 && r.data.total_cents === 3990, JSON.stringify(r.data));

// Dono vê tudo, MRR e ações
r = await call("/api/owner/dashboard", { cookie: owner });
check("dono vê 2 clientes", r.data.stores.length === 2);
check("MRR = 249 + 149", r.data.mrr_cents === 24900 + 14900, "mrr=" + r.data.mrr_cents);
check("cadastro próprio marcado", r.data.stores.every(s => s.signup_source === "self"));

// Suspensão bloqueia pedido; reativar libera
await call("/api/owner/store-action", { method: "POST", cookie: owner, body: { store_id: storeB, action: "suspend" } });
r = await call("/api/public/orders", { method: "POST", body: {
  slug: "pizza-do-beto", customer_name: "X", phone: "87977776666", type: "pickup", payment: "pix",
  items: [{ item_id: itemB.data.id, qty: 1, option_ids: [] }] } });
check("loja suspensa recusa pedido", r.status === 403);
await call("/api/owner/store-action", { method: "POST", cookie: owner, body: { store_id: storeB, action: "reactivate" } });

// Teste vencido bloqueia; estender e marcar pago reativam
sql("UPDATE stores SET trial_ends_at = ? WHERE id = ?", new Date(Date.now() - 86400000).toISOString(), storeA);
r = await call("/api/public/orders", { method: "POST", body: {
  slug: "burger-da-ana", customer_name: "X", phone: "87988887777", type: "pickup", payment: "pix",
  items: [{ item_id: itemA, qty: 1, option_ids: [optBacon.id] }] } });
check("teste vencido recusa pedido", r.status === 403);
r = await call("/api/merchant/bootstrap", { cookie: ana });
check("lojista vê assinatura vencida", r.data.store.subscription_ok === false);
await call("/api/owner/store-action", { method: "POST", cookie: owner, body: { store_id: storeA, action: "extend-trial" } });
r = await call("/api/public/orders", { method: "POST", body: {
  slug: "burger-da-ana", customer_name: "Voltou", phone: "87988887777", type: "pickup", payment: "pix",
  use_cashback: true, items: [{ item_id: itemA, qty: 1, option_ids: [optBacon.id] }] } });
check("estender teste reativa e usa cashback", r.status === 201 && r.data.cashback_used_cents === 586, JSON.stringify(r.data));
await call("/api/owner/store-action", { method: "POST", cookie: owner, body: { store_id: storeA, action: "mark-paid" } });
const storeRow = one("SELECT subscription_status, next_due_date FROM stores WHERE id = ?", storeA);
check("marcar pago ativa +30 dias", storeRow.subscription_status === "active" && !!storeRow.next_due_date);

// Dono cadastra cliente manual + acesso do lojista
r = await call("/api/owner/store", { method: "POST", cookie: owner, body: { name: "Açaí da Carol", owner_name: "Carol", owner_email: "carol@acai.com", whatsapp: "87999990003", city: "Arcoverde", plan: "essencial", monthly_fee_cents: 14900, trial_days: 14 } });
check("dono cadastra cliente manual", r.status === 201);
const storeC = r.data.id;
r = await call("/api/owner/merchant-access", { method: "POST", cookie: owner, body: { store_id: storeC, name: "Carol", email: "carol@acai.com", password: "ding-inicial-1" } });
check("dono cria acesso do lojista", r.status === 201);
r = await call("/api/auth/login", { method: "POST", body: { email: "carol@acai.com", password: "ding-inicial-1" } });
check("lojista entra com senha inicial", r.status === 200 && r.data.user.must_change === true);
let carol = r.cookie;
r = await call("/api/auth/change-password", { method: "POST", cookie: carol, body: { new_password: "senha-nova-carol" } });
check("lojista troca a senha inicial", r.status === 200);
carol = r.cookie; // troca de senha renova a sessão
r = await call("/api/merchant/bootstrap", { cookie: carol });
check("lojista manual só vê a loja dela", r.data.store.id === storeC);

// Senha errada e bloqueio
for (let i = 0; i < 5; i++)
  r = await call("/api/auth/login", { method: "POST", body: { email: "beto@pizza.com", password: "errada-12345" } });
check("5 senhas erradas bloqueiam", r.status === 401 && /bloqueado/.test(r.data.error));
r = await call("/api/auth/login", { method: "POST", body: { email: "beto@pizza.com", password: "senha-beto-123" } });
check("bloqueio segura até a senha certa", r.status === 429);

// Relatórios e isolamento de clientes
r = await call("/api/merchant/report?days=7&advanced=1", { cookie: ana });
check("relatório completo da loja A", r.status === 200 && r.data.orders_count >= 2 && r.data.revenue_cents > 0);
r = await call("/api/merchant/customers", { cookie: beto });
check("clientes da loja B não incluem cliente da A", !r.data.customers.some(c => c.phone === "87988887777"));

// Senhas nunca em texto puro
const userRow = one("SELECT pass_hash, salt FROM users WHERE email = 'ana@burger.com'");
check("senha guardada com hash+salt", userRow.pass_hash.length === 64 && !userRow.pass_hash.includes("senha"));
const sessRow = one("SELECT token_hash FROM sessions LIMIT 1");
check("sessão guardada só como hash", sessRow.token_hash.length === 64);

console.log(`\nResultado: ${passed} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
