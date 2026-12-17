/** The snapshots of a made-up shop, in the order its tests take them. */
export const PAGE_NAMES = [
  "product.png",
  "home.png",
  "collection.png",
  "search.png",
  "account/orders.png",
  "account/settings.png",
  "checkout/cart.png",
  "checkout/shipping.png",
  "checkout/payment.png",
  "checkout/confirmation.png",
] as const;

export type PageName = (typeof PAGE_NAMES)[number];

type PotName = "mug" | "vase" | "bowl" | "lamp" | "plate" | "jar";

/** Background, color and drawing of each product. */
const POTS: Record<PotName, [string, string, string]> = {
  mug: [
    "#fde8d7",
    "#d9774b",
    `<rect x="34" y="38" width="38" height="42" rx="7" fill="C"/><path d="M72 47h7a9 9 0 0 1 0 20h-7" fill="none" stroke="C" stroke-width="5"/>`,
  ],
  vase: [
    "#e3ecfb",
    "#4c6fbf",
    `<path d="M48 22h16v12c0 8 14 16 14 32 0 14-10 22-22 22S34 80 34 66c0-16 14-24 14-32z" fill="C"/><path d="M56 22c0-8 4-13 10-15M56 22c-1-7-5-11-10-13" stroke="#5f8f63" stroke-width="3" fill="none"/>`,
  ],
  bowl: [
    "#e6f3e8",
    "#5f9468",
    `<path d="M26 48h60c0 20-12 32-30 32S26 68 26 48z" fill="C"/><rect x="46" y="79" width="20" height="5" rx="2.5" fill="C"/>`,
  ],
  lamp: [
    "#f7ecc9",
    "#c99a2e",
    `<path d="M44 24h24l12 30H32z" fill="C"/><rect x="53" y="54" width="6" height="24" fill="C"/><rect x="40" y="78" width="32" height="6" rx="3" fill="C"/>`,
  ],
  plate: [
    "#f3e4f3",
    "#9a5d9c",
    `<circle cx="56" cy="54" r="30" fill="C"/><circle cx="56" cy="54" r="19" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="3"/>`,
  ],
  jar: [
    "#e2f1f1",
    "#3d8b8b",
    `<rect x="36" y="36" width="40" height="48" rx="9" fill="C"/><rect x="41" y="25" width="30" height="9" rx="4" fill="C"/>`,
  ],
};

function drawPot(name: PotName, style = ""): string {
  const [background, color, drawing] = POTS[name];
  return `<div class="pot" style="background:${background};${style}"><svg viewBox="0 0 112 104">${drawing.replaceAll('"C"', `"${color}"`)}</svg></div>`;
}

const CSS = `
*{box-sizing:border-box;margin:0}
body{font-family:Inter,"Helvetica Neue",Arial,sans-serif;color:#1c1a17;background:#fff;-webkit-font-smoothing:antialiased}
.pot{display:flex;align-items:center;justify-content:center;border-radius:14px;overflow:hidden}
.pot svg{width:62%;height:auto}
header{display:flex;align-items:center;gap:32px;padding:22px 48px;border-bottom:1px solid #ece8e1;font-size:15px}
header b{font-size:21px;letter-spacing:-.02em}
header nav{display:flex;gap:26px;flex:1;color:#5d574e}
.btn{display:inline-flex;align-items:center;justify-content:center;background:#1f3d36;color:#fff;border-radius:8px;font-weight:600;font-size:16px;height:48px;padding:0 26px}
.ghost{background:#fff;color:#1f3d36;border:1.5px solid #1f3d36}
.muted{color:#77705f}
h1{font-size:46px;letter-spacing:-.03em;line-height:1.1}
h2{font-size:26px;letter-spacing:-.02em}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:24px}
.item .pot{height:190px}
.item p{margin-top:12px;font-weight:600;font-size:16px}
.item span{color:#77705f;font-size:15px}
.row{display:flex;justify-content:space-between;align-items:center}
.card{border:1px solid #e7e2d9;border-radius:12px;padding:22px}
.field{border:1px solid #d8d2c6;border-radius:8px;height:46px;padding:0 14px;display:flex;align-items:center;font-size:15px;color:#3a362f}
label{display:block;font-size:13px;font-weight:600;margin:16px 0 6px;color:#4c463b}
.m{padding:0 20px 24px;width:390px}
.m .bar{display:flex;align-items:center;justify-content:center;height:60px;font-weight:700;font-size:19px;border-bottom:1px solid #ece8e1;margin:0 -20px 22px}
.m h2{font-size:24px;margin-bottom:6px}
.m .btn{width:100%;height:52px;margin-top:22px}
.line{display:flex;gap:14px;align-items:center;padding:14px 0;border-bottom:1px solid #ece8e1;font-size:15px}
.line .pot{width:64px;height:64px;border-radius:10px}
`;

const HEADER = `<header><b>acme</b><nav><span>Tableware</span><span>Lighting</span><span>Plants</span><span>Gifts</span></nav><span class="muted">Search</span><span>Cart (2)</span></header>`;

type Product = [pot: PotName, title: string, price: string];

const PRODUCTS: Product[] = [
  ["mug", "Morning mug", "$24"],
  ["vase", "Stem vase", "$48"],
  ["bowl", "Soup bowl", "$32"],
  ["lamp", "Desk lamp", "$120"],
  ["plate", "Dinner plate", "$28"],
  ["jar", "Pantry jar", "$36"],
  ["mug", "Espresso cup", "$18"],
  ["bowl", "Salad bowl", "$54"],
];

function drawGrid(products: Product[]): string {
  const items = products.map(
    ([pot, title, price]) =>
      `<div class="item">${drawPot(pot)}<p>${title}</p><span>${price}</span></div>`,
  );
  return `<div class="grid">${items.join("")}</div>`;
}

function drawLine([pot, title, price]: Product): string {
  return `<div class="line">${drawPot(pot)}<span style="flex:1">${title}<br><span class="muted">Qty 1</span></span><b>${price}</b></div>`;
}

const LINES = [
  drawLine(["vase", "Stem vase", "$48.00"]),
  drawLine(["mug", "Morning mug", "$24.00"]),
].join("");

type ShopPage = {
  width: number;
  height: number;
  /** Draws the page as the baseline has it, or with what the branch changes. */
  draw: (changed: boolean) => string;
};

const PAGES: Record<PageName, ShopPage> = {
  "product.png": {
    width: 1280,
    height: 860,
    draw: (changed) =>
      HEADER +
      `<main style="padding:44px 48px;display:grid;grid-template-columns:560px 1fr;gap:56px">
      <div>${drawPot("vase", "height:520px")}<div style="display:flex;gap:14px;margin-top:14px">${(["vase", "jar", "mug"] as const).map((name) => drawPot(name, "width:104px;height:104px")).join("")}</div></div>
      <div><p class="muted" style="font-size:15px">Tableware / Vases</p><h1 style="margin:12px 0 10px">Stem vase</h1>
      <p style="font-size:24px;font-weight:600">$48.00 ${changed ? `<s class="muted" style="font-size:18px;font-weight:400;margin-left:8px">$60.00</s><span style="background:#fbe3dc;color:#a5401f;font-size:14px;border-radius:6px;padding:4px 9px;margin-left:10px;vertical-align:3px">Sale</span>` : ""}</p>
      <p class="muted" style="font-size:17px;line-height:1.6;margin:20px 0 28px;max-width:470px">A hand-thrown stoneware vase with a narrow neck, sized for a single stem or a small bunch. Dishwasher safe.</p>
      <label>Color</label><div style="display:flex;gap:12px">${["#4c6fbf", "#5f9468", "#d9774b"].map((c, i) => `<i style="width:34px;height:34px;border-radius:50%;background:${c};${i ? "" : "box-shadow:0 0 0 3px #fff,0 0 0 5px #1f3d36"}"></i>`).join("")}</div>
      <div style="display:flex;gap:14px;margin-top:34px"><span class="btn" style="${changed ? "height:72px;padding:0 54px;font-size:20px;border-radius:36px" : ""}">Add to cart</span><span class="btn ghost" style="${changed ? "height:72px" : ""}">Save</span></div>
      <div class="card" style="margin-top:34px;font-size:15px;line-height:1.7"><b>Free delivery over $80</b><br><span class="muted">Ships in 2 days. Return it within 30 days.</span></div></div></main>`,
  },
  "home.png": {
    width: 1280,
    height: 860,
    draw: (changed) =>
      (changed
        ? `<div style="background:#1f3d36;color:#fff;height:88px;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:600">Winter sale: 20% off tableware until Sunday</div>`
        : "") +
      HEADER +
      `<main style="padding:48px">
      <div style="background:#f5f0e6;border-radius:20px;padding:64px;display:grid;grid-template-columns:1fr 320px;align-items:center;margin-bottom:44px"><div><h1>Everyday ceramics,<br>made to last</h1><p class="muted" style="font-size:18px;margin:18px 0 28px">Thrown, glazed and fired in small batches.</p><span class="btn">${changed ? "Shop the sale" : "Shop tableware"}</span></div>${drawPot("lamp", "height:250px")}</div>
      <h2 style="margin-bottom:22px">Best sellers</h2>${drawGrid(PRODUCTS.slice(0, 4))}</main>`,
  },
  "collection.png": {
    width: 1280,
    height: 860,
    draw: () =>
      HEADER +
      `<main style="padding:40px 48px"><div class="row" style="margin-bottom:26px"><h2>Tableware</h2><span class="muted">Sort by: Featured</span></div>${drawGrid(PRODUCTS)}</main>`,
  },
  "search.png": {
    width: 1280,
    height: 860,
    draw: () =>
      HEADER +
      `<main style="padding:40px 48px"><div class="field" style="height:56px;font-size:18px;margin-bottom:30px">bowl</div><p class="muted" style="margin-bottom:20px">2 results</p>${drawGrid(PRODUCTS.filter(([pot]) => pot === "bowl"))}</main>`,
  },
  "account/orders.png": {
    width: 1280,
    height: 860,
    draw: (changed) =>
      HEADER +
      `<main style="padding:44px 160px"><h2 style="margin-bottom:24px">Orders</h2>${[
        ["#1042", "Stem vase, Morning mug", "Delivered", "$72.00"],
        ["#1037", "Desk lamp", "Shipped", "$120.00"],
        ["#1021", "Soup bowl, Pantry jar", "Delivered", "$68.00"],
      ]
        .map(
          ([n, t, s, p]) =>
            `<div class="card row" style="margin-bottom:16px;font-size:16px"><b>${n}</b><span style="flex:1;margin-left:40px">${t}</span><span style="${changed ? "background:#e6f3e8;color:#2f6b3a;border-radius:20px;padding:6px 14px;font-size:14px;font-weight:600" : "color:#77705f"};margin-right:40px">${s}</span><b>${p}</b></div>`,
        )
        .join("")}</main>`,
  },
  "account/settings.png": {
    width: 390,
    height: 844,
    draw: (changed) =>
      `<div class="m"><div class="bar">acme</div><h2>Account settings</h2><label>Name</label><div class="field">Ada Lovelace</div><label>Email</label><div class="field">ada@acme.com</div><label>Language</label><div class="field">English</div>${changed ? `<label>Currency</label><div class="field">US dollar</div>` : ""}<span class="btn">Save changes</span></div>`,
  },
  "checkout/cart.png": {
    width: 390,
    height: 844,
    draw: () =>
      `<div class="m"><div class="bar">acme</div><h2>Your cart</h2>${LINES}<div class="row" style="margin-top:20px;font-size:17px"><b>Total</b><b>$72.00</b></div><span class="btn">Check out</span></div>`,
  },
  "checkout/shipping.png": {
    width: 390,
    height: 844,
    draw: () =>
      `<div class="m"><div class="bar">acme</div><h2>Delivery</h2><label>Full name</label><div class="field">Ada Lovelace</div><label>Address</label><div class="field">12 Analytical Street</div><label>City</label><div class="field">London</div><label>Postcode</label><div class="field">W1U 6TJ</div><span class="btn">Continue to payment</span></div>`,
  },
  "checkout/payment.png": {
    width: 390,
    height: 844,
    draw: (changed) =>
      `<div class="m"><div class="bar">acme</div><h2>Payment</h2>${changed ? `<span class="btn" style="background:#000;margin-top:16px">Pay with one click</span><p class="muted" style="text-align:center;font-size:14px;margin:18px 0 2px">or pay by card</p>` : ""}<label>Card number</label><div class="field">4242 4242 4242 4242</div><label>Expiry date</label><div class="field">12 / 29</div><label>Security code</label><div class="field">•••</div><span class="btn">Pay $72.00</span></div>`,
  },
  "checkout/confirmation.png": {
    width: 390,
    height: 844,
    draw: (changed) =>
      `<div class="m"><div class="bar">acme</div><div style="text-align:center;padding:26px 0 18px"><div style="width:64px;height:64px;border-radius:50%;background:${changed ? "#1f3d36" : "#e6f3e8"};color:${changed ? "#fff" : "#2f6b3a"};font-size:30px;line-height:64px;margin:0 auto 18px">✓</div><h2>Thank you, Ada</h2><p class="muted" style="font-size:15px">Order #1042 is confirmed.</p></div>${LINES}${changed ? `<div class="card" style="margin-top:20px;font-size:15px;line-height:1.6"><b>Arrives Thursday</b><br><span class="muted">We email you when it ships.</span></div>` : ""}<span class="btn">Track your order</span></div>`,
  },
};

export function getShopPage(name: PageName) {
  const { width, height, draw } = PAGES[name];
  return {
    width,
    height,
    html: (changed: boolean) =>
      `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}body{width:${width}px}</style></head><body>${draw(changed)}</body></html>`,
  };
}
