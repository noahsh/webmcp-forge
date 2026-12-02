import http from 'node:http';
import { URL, fileURLToPath } from 'node:url';
import path from 'node:path';

const INITIAL_PRODUCTS = [
  {
    sku: 'AT-MON-02',
    slug: 'studio-monitors',
    name: 'Atelier Studio Monitors MK-II',
    category: 'audio',
    price: 890,
    latency: '0.4 ms',
    weight: '6.8 kg',
    stock: 14,
    summary:
      'Active near-field reference monitors machined from billet aluminum with planar ribbon tweeters, DSP room boundary compensation, and balanced XLR/TRS inputs for mastering suites.',
    specs: 'Frequency response 36 Hz - 42 kHz (+/-1.5 dB), 180W Class-AB bi-amplification, 24-bit/192 kHz internal DAC calibration.',
  },
  {
    sku: 'AT-KEY-75',
    slug: 'tactile-keyboard',
    name: 'K-75 Tactile Mechanical Keyboard',
    category: 'input',
    price: 260,
    latency: '0.8 ms',
    weight: '1.4 kg',
    stock: 32,
    summary:
      'Gasket-mounted 75% anodized workstation keyboard running open-source QMK/VIA firmware with hot-swappable tactile switches and dual USB-C low-latency polling.',
    specs: '1000 Hz native USB-C polling, CNC 6063 aluminum chassis, PBT dye-sublimated legends, acoustic Poron plate dampener.',
  },
  {
    sku: 'AT-DIS-5K',
    slug: 'reference-display',
    name: 'Lumia 5K Reference Display',
    category: 'display',
    price: 1490,
    latency: '4.2 ms',
    weight: '7.2 kg',
    stock: 7,
    summary:
      '27-inch 5120x2880 IPS Black calibration monitor with factory 3D LUT profile, anti-reflective nano-etch glass, and single-cable 96W Thunderbolt upstream delivery.',
    specs: '218 PPI, 99.8% DCI-P3 coverage, Delta-E < 0.7 factory certified, 600 nits sustained brightness, hardware KVM switch.',
  },
  {
    sku: 'AT-DAC-01',
    slug: 'pulse-dac-amp',
    name: 'Pulse DAC/Amp Mini',
    category: 'audio',
    price: 340,
    latency: '0.2 ms',
    weight: '0.5 kg',
    stock: 21,
    summary:
      'Desktop balanced DAC and reference headphone amplifier featuring a stepped resistor ladder volume control, dual ESS Sabre conversion, and zero-noise linear rail regulation.',
    specs: '131 dB DNR, 3.2W @ 32 Ohm balanced 4.4mm output, USB-C UAC2 & optical TOSLINK inputs, machined steel volume encoder.',
  },
  {
    sku: 'AT-TRK-03',
    slug: 'carbon-trackpad',
    name: 'Carbon Precision Trackpad',
    category: 'input',
    price: 185,
    latency: '1.1 ms',
    weight: '0.4 kg',
    stock: 0,
    summary:
      'Large-format etched glass haptic trackpad engineered for CAD manipulation, timeline scrubbing, and multi-finger gesture workflows across Linux, macOS, and Windows.',
    specs: '160x115 mm micro-textured glass surface, linear resonant haptic actuator, 240 Hz capacitive scan rate, braided USB-C cable.',
  },
  {
    sku: 'AT-ISO-04',
    slug: 'desk-isolator-set',
    name: 'Acoustic Desk Isolator Set',
    category: 'audio',
    price: 125,
    latency: '0.0 ms',
    weight: '2.1 kg',
    stock: 46,
    summary:
      'Matched pair of viscoelastic elastomer and stainless steel decoupling stands that eliminate desk resonance below 250 Hz and tilt studio monitors by 6 degrees.',
    specs: 'Supports up to 18 kg per stand, dual-durometer Sorbothane cores, laser-etched alignment scale, anodized matte slate finish.',
  },
];

const INITIAL_ORDERS = [
  {
    orderId: 'ORD-8401',
    customerName: 'Elena Rostova',
    email: 'elena@studio-nord.io',
    sku: 'AT-MON-02',
    quantity: 2,
    shippingTier: 'express',
    status: 'Dispatched',
    total: 1780,
    createdAt: '2026-11-28T10:15:00Z',
  },
  {
    orderId: 'ORD-8402',
    customerName: 'Marcus Chen',
    email: 'm.chen@foundry-labs.dev',
    sku: 'AT-KEY-75',
    quantity: 1,
    shippingTier: 'standard',
    status: 'Delivered',
    total: 260,
    createdAt: '2026-11-29T14:42:00Z',
  },
  {
    orderId: 'ORD-8403',
    customerName: 'Sora Takahashi',
    email: 'sora@kinetics.jp',
    sku: 'AT-DIS-5K',
    quantity: 1,
    shippingTier: 'overnight',
    status: 'Processing',
    total: 1535,
    createdAt: '2026-12-01T08:05:00Z',
  },
];

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderLayout({ title, description, activePath, cartCount, body }) {
  const navLinks = [
    { href: '/', label: 'Catalog' },
    { href: '/compare', label: 'Specs Comparison' },
    { href: '/orders', label: 'Orders & Checkout' },
    { href: '/support', label: 'Support' },
  ];

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} — Atelier Hardware</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <style>
    :root {
      --bg: #ffffff;
      --surface: #f9fafb;
      --border: #e5e7eb;
      --ink: #111827;
      --muted: #4b5563;
      --accent: #2563eb;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.55;
    }
    .container { max-width: 1120px; margin: 0 auto; padding: 0 24px; }
    header {
      border-bottom: 1px solid var(--border);
      background: var(--bg);
    }
    .header-inner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 64px;
      gap: 24px;
    }
    .brand { font-weight: 700; font-size: 16px; letter-spacing: -0.02em; text-decoration: none; color: var(--ink); }
    nav { display: flex; align-items: center; gap: 20px; }
    nav a {
      text-decoration: none;
      color: var(--muted);
      font-size: 14px;
      font-weight: 500;
      padding: 6px 10px;
      border-radius: 6px;
    }
    nav a[aria-current="page"], nav a:hover { color: var(--ink); background: var(--surface); }
    .cart-pill {
      font-size: 13px;
      font-weight: 600;
      padding: 6px 12px;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: var(--surface);
    }
    main { padding: 36px 0 64px; }
    h1 { font-size: 32px; letter-spacing: -0.03em; margin: 0 0 8px; }
    h2 { font-size: 20px; letter-spacing: -0.02em; margin: 32px 0 12px; }
    p.lead { color: var(--muted); font-size: 16px; max-width: 720px; margin: 0 0 24px; }
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 20px;
      margin-bottom: 24px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
      gap: 18px;
      margin-top: 16px;
    }
    .card {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 18px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .sku { font-family: ui-monospace, monospace; font-size: 12px; color: var(--muted); }
    .price { font-weight: 700; font-size: 18px; margin: 8px 0; }
    .specs { font-size: 13px; color: var(--muted); margin: 8px 0 16px; }
    .form-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; align-items: end; }
    label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px; }
    input, select, textarea {
      width: 100%;
      padding: 8px 10px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--bg);
      color: var(--ink);
      font-size: 14px;
    }
    button {
      background: var(--accent);
      color: #ffffff;
      border: none;
      border-radius: 6px;
      padding: 9px 14px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button.secondary {
      background: var(--bg);
      color: var(--ink);
      border: 1px solid var(--border);
    }
    table { width: 100%; border-collapse: collapse; background: var(--bg); border: 1px solid var(--border); }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); font-size: 14px; }
    th { background: var(--surface); font-weight: 600; }
    .status-box {
      padding: 10px 14px;
      border-radius: 8px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1e40af;
      font-size: 14px;
      margin-top: 12px;
    }
    footer {
      border-top: 1px solid var(--border);
      padding: 24px 0;
      color: var(--muted);
      font-size: 13px;
      background: var(--surface);
    }
  </style>
</head>
<body>
  <header role="banner">
    <div class="container header-inner">
      <a href="/" class="brand">ATELIER HARDWARE</a>
      <nav aria-label="Primary Navigation">
        ${navLinks
          .map(
            (link) =>
              `<a href="${link.href}"${activePath === link.href ? ' aria-current="page"' : ''}>${escapeHtml(link.label)}</a>`
          )
          .join('')}
      </nav>
      <div class="cart-pill" data-testid="cart-badge" aria-live="polite">Cart: ${cartCount}</div>
    </div>
  </header>
  <main role="main" class="container">
    ${body}
  </main>
  <footer role="contentinfo">
    <div class="container">
      Atelier Hardware Precision Instruments · Direct Factory Fulfillment · Reference Demo Storefront for WebMCP Forge
    </div>
  </footer>
</body>
</html>`;
}

function renderCatalogPage(products, cart) {
  const cartCount = cart.reduce((acc, item) => acc + item.quantity, 0);
  const cards = products
    .map(
      (p) => `<article class="card" data-sku="${escapeHtml(p.sku)}">
        <div>
          <div class="sku">${escapeHtml(p.sku)} · ${escapeHtml(p.category.toUpperCase())}</div>
          <h3 style="margin:6px 0 4px;font-size:17px;">${escapeHtml(p.name)}</h3>
          <div class="price">$${p.price}</div>
          <p style="font-size:14px;color:#374151;margin:0 0 8px;">${escapeHtml(p.summary)}</p>
          <p class="specs"><strong>Specs:</strong> ${escapeHtml(p.specs)} Stock: ${p.stock > 0 ? `${p.stock} units` : 'Backordered'}.</p>
        </div>
        <button
          type="button"
          data-testid="add-to-cart-${escapeHtml(p.slug)}"
          aria-label="Add ${escapeHtml(p.name)} to cart"
          data-sku="${escapeHtml(p.sku)}"
          onclick="addToCart('${escapeHtml(p.sku)}', '${escapeHtml(p.name)}')"
        >Add to Cart</button>
      </article>`
    )
    .join('');

  return renderLayout({
    title: 'Precision Audio & Workstation Hardware',
    description:
      'Atelier Hardware builds reference studio monitors, tactile QMK keyboards, calibrated 5K displays, and balanced desktop DAC hardware.',
    activePath: '/',
    cartCount,
    body: `
      <h1>Reference Audio &amp; Developer Hardware</h1>
      <p class="lead">
        Precision-machined workstation instruments calibrated in small batches. Browse specifications, filter inventory in real time, configure an order, or open a factory engineering ticket.
      </p>

      <search role="search" class="panel" aria-label="Catalog Search">
        <form id="product-search-form" data-testid="product-search-form" aria-label="Search Hardware Catalog">
          <div class="form-row">
            <div>
              <label for="search-q">Search Query</label>
              <input id="search-q" name="q" type="text" placeholder="e.g. monitor, tactile, DAC" />
            </div>
            <div>
              <label for="search-category">Category</label>
              <select id="search-category" name="category">
                <option value="all">all</option>
                <option value="audio">audio</option>
                <option value="input">input</option>
                <option value="display">display</option>
              </select>
            </div>
            <div>
              <label for="search-max-price">Max Price (USD)</label>
              <input id="search-max-price" name="maxPrice" type="number" min="50" max="5000" placeholder="2000" />
            </div>
            <div style="display:flex;align-items:center;gap:8px;padding-bottom:8px;">
              <input id="search-instock" name="inStockOnly" type="checkbox" style="width:auto;" />
              <label for="search-instock" style="margin:0;">In-Stock Only</label>
            </div>
            <div>
              <button type="submit" data-testid="filter-catalog-btn">Filter Catalog</button>
            </div>
          </div>
        </form>
        <div id="search-status" data-testid="search-status" class="status-box" role="status">
          Showing ${products.length} instruments in factory catalog.
        </div>
      </search>

      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:24px;">
        <h2 style="margin:0;">Hardware Catalog</h2>
        <button type="button" class="secondary" data-testid="clear-cart-btn" aria-label="Clear Cart" onclick="clearCart()">Clear Cart</button>
      </div>
      <div id="action-toast" data-testid="action-toast" class="status-box" role="status" style="display:none;"></div>

      <section aria-label="Product Grid">
        <div id="product-grid" class="grid">${cards}</div>
      </section>

      <aside role="complementary" class="panel" style="margin-top:36px;" aria-label="Engineering Release Notes">
        <h2 style="margin-top:0;">Release Dispatches &amp; Calibration Bulletins</h2>
        <p style="font-size:14px;color:#4b5563;margin-top:0;">
          Receive firmware notes, acoustic measurement whitepapers, and batch allocation windows directly from our Zurich and Kyoto assembly floors.
        </p>
        <form id="newsletter-form" data-testid="newsletter-form" aria-label="Subscribe to Hardware Releases">
          <div class="form-row">
            <div>
              <label for="news-email">Work Email</label>
              <input id="news-email" name="email" type="email" required placeholder="alex@studio.dev" />
            </div>
            <div>
              <label for="news-role">Primary Discipline</label>
              <select id="news-role" name="role">
                <option value="engineer">engineer</option>
                <option value="designer">designer</option>
                <option value="studio">studio</option>
              </select>
            </div>
            <div>
              <button type="submit">Subscribe to Releases</button>
            </div>
          </div>
        </form>
        <div id="newsletter-status" data-testid="newsletter-status" class="status-box" role="status" style="display:none;"></div>
      </aside>

      <script>
        async function refreshCartBadge() {
          const res = await fetch('/api/cart');
          const data = await res.json();
          document.querySelector('[data-testid="cart-badge"]').textContent = 'Cart: ' + data.totalItems;
        }
        async function addToCart(sku, name) {
          const res = await fetch('/api/cart/add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sku, quantity: 1 })
          });
          const data = await res.json();
          document.querySelector('[data-testid="cart-badge"]').textContent = 'Cart: ' + data.totalItems;
          const toast = document.getElementById('action-toast');
          toast.style.display = 'block';
          toast.textContent = 'Added ' + name + ' (' + sku + ') to cart. Cart items: ' + data.totalItems;
        }
        async function clearCart() {
          const res = await fetch('/api/cart/clear', { method: 'POST' });
          const data = await res.json();
          document.querySelector('[data-testid="cart-badge"]').textContent = 'Cart: ' + data.totalItems;
          const toast = document.getElementById('action-toast');
          toast.style.display = 'block';
          toast.textContent = 'Cart cleared. Active items: 0';
        }
        document.getElementById('product-search-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const form = e.target;
          const params = new URLSearchParams();
          if (form.q.value.trim()) params.set('q', form.q.value.trim());
          if (form.category.value && form.category.value !== 'all') params.set('category', form.category.value);
          if (form.maxPrice.value) params.set('maxPrice', form.maxPrice.value);
          if (form.inStockOnly.checked) params.set('inStockOnly', 'true');
          const res = await fetch('/api/products?' + params.toString());
          const data = await res.json();
          const grid = document.getElementById('product-grid');
          grid.innerHTML = data.products.map(p => (
            '<article class="card" data-sku="' + p.sku + '">' +
            '<div><div class="sku">' + p.sku + ' · ' + p.category.toUpperCase() + '</div>' +
            '<h3 style="margin:6px 0 4px;font-size:17px;">' + p.name + '</h3>' +
            '<div class="price">$' + p.price + '</div>' +
            '<p style="font-size:14px;color:#374151;margin:0 0 8px;">' + p.summary + '</p>' +
            '<p class="specs"><strong>Specs:</strong> ' + p.specs + ' Stock: ' + (p.stock > 0 ? p.stock + ' units' : 'Backordered') + '.</p></div>' +
            '<button type="button" data-testid="add-to-cart-' + p.slug + '" aria-label="Add ' + p.name + ' to cart" onclick="addToCart(\\'' + p.sku + '\\', \\'' + p.name.replace(/'/g, '') + '\\')">Add to Cart</button>' +
            '</article>'
          )).join('');
          document.getElementById('search-status').textContent =
            'Filtered catalog: ' + data.products.length + ' matching instrument(s).';
        });
        document.getElementById('newsletter-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const form = e.target;
          const res = await fetch('/api/newsletter', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: form.email.value, role: form.role.value })
          });
          const data = await res.json();
          const el = document.getElementById('newsletter-status');
          el.style.display = 'block';
          el.textContent = 'Subscribed ' + data.email + ' (' + data.role + ') to Atelier release bulletins.';
        });
        window.addEventListener('DOMContentLoaded', () => {
          fetch('/api/products').catch(() => {});
          refreshCartBadge().catch(() => {});
        });
      </script>
    `,
  });
}

function renderComparePage(products, cart) {
  const cartCount = cart.reduce((acc, item) => acc + item.quantity, 0);
  const rows = products
    .map(
      (p) => `<tr>
        <td><code>${escapeHtml(p.sku)}</code></td>
        <td>${escapeHtml(p.name)}</td>
        <td>${escapeHtml(p.category)}</td>
        <td>$${p.price}</td>
        <td>${escapeHtml(p.latency)}</td>
        <td>${escapeHtml(p.weight)}</td>
        <td>${p.stock > 0 ? `${p.stock} in stock` : 'Backordered'}</td>
      </tr>`
    )
    .join('');

  return renderLayout({
    title: 'Hardware Specifications Comparison',
    description: 'Side-by-side acoustic, input latency, weight, and stock comparison across Atelier Hardware instruments.',
    activePath: '/compare',
    cartCount,
    body: `
      <h1>Technical Specifications Matrix</h1>
      <p class="lead">
        Verified bench measurements recorded at 23 degrees Celsius ambient temperature with calibrated Audio Precision APx555 and high-speed optical latency analyzers.
      </p>

      <section aria-label="Hardware Specifications Table">
        <table id="hardware-specs-table" data-testid="hardware-specs-table" aria-label="Hardware Specifications">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Product</th>
              <th>Category</th>
              <th>Price</th>
              <th>Latency</th>
              <th>Weight</th>
              <th>Stock</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </section>

      <section class="panel" style="margin-top:28px;" aria-label="Engineering Buying Guide">
        <h2 style="margin-top:0;">Acoustic &amp; Ergonomic Integration Guide</h2>
        <p style="font-size:14px;color:#374151;">
          <strong>Mastering &amp; Audio Production:</strong> Pair the Atelier Studio Monitors MK-II with the Pulse DAC/Amp Mini via balanced TRS interconnects and mount the monitors on the Acoustic Desk Isolator Set to decouple desk boundary reflections below 250 Hz. Every monitor pair ships with an individual anechoic sweep certificate matched within 0.3 dB across the midrange crossover band.
        </p>
        <p style="font-size:14px;color:#374151;">
          <strong>Software &amp; Systems Engineering:</strong> The Lumia 5K Reference Display delivers crisp 218 PPI subpixel rendering for dense terminal layouts and long-duration code inspection without PWM flicker. Combine with the K-75 Tactile Mechanical Keyboard running deterministic 1000 Hz USB-C polling and the Carbon Precision Trackpad for zero-fatigue navigation.
        </p>
      </section>
    `,
  });
}

function renderOrdersPage(products, orders, cart) {
  const cartCount = cart.reduce((acc, item) => acc + item.quantity, 0);
  const orderRows = orders
    .map(
      (o) => `<tr>
        <td><code>${escapeHtml(o.orderId)}</code></td>
        <td>${escapeHtml(o.customerName)}</td>
        <td><code>${escapeHtml(o.sku)}</code></td>
        <td>${o.quantity}</td>
        <td>${escapeHtml(o.shippingTier)}</td>
        <td>$${o.total}</td>
        <td>${escapeHtml(o.status)}</td>
      </tr>`
    )
    .join('');

  return renderLayout({
    title: 'Orders & Direct Checkout',
    description: 'Place direct factory hardware orders and inspect recent fulfillment batches.',
    activePath: '/orders',
    cartCount,
    body: `
      <h1>Orders &amp; Direct Factory Checkout</h1>
      <p class="lead">
        Submit a direct purchase order for calibrated hardware instruments or inspect active dispatch statuses from our fulfillment center.
      </p>

      <section class="panel" aria-label="Checkout Form">
        <h2 style="margin-top:0;">Place Hardware Order</h2>
        <form id="checkout-form" data-testid="checkout-form" aria-label="Place Hardware Order">
          <div class="form-row">
            <div>
              <label for="order-customer">Customer Name</label>
              <input id="order-customer" name="customerName" type="text" required placeholder="Ada Lovelace" />
            </div>
            <div>
              <label for="order-email">Receipt Email</label>
              <input id="order-email" name="email" type="email" required placeholder="ada@analytical.org" />
            </div>
            <div>
              <label for="order-sku">Hardware SKU</label>
              <select id="order-sku" name="sku" required>
                ${products.map((p) => `<option value="${escapeHtml(p.sku)}">${escapeHtml(p.sku)} (${escapeHtml(p.name)})</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="form-row" style="margin-top:12px;">
            <div>
              <label for="order-qty">Quantity</label>
              <input id="order-qty" name="quantity" type="number" min="1" max="10" value="1" required />
            </div>
            <div>
              <label for="order-tier">Shipping Tier</label>
              <select id="order-tier" name="shippingTier">
                <option value="standard">standard</option>
                <option value="express">express</option>
                <option value="overnight">overnight</option>
              </select>
            </div>
            <div>
              <label for="order-promo">Promo Code (Optional)</label>
              <input id="order-promo" name="promoCode" type="text" placeholder="ATELIER10" />
            </div>
            <div>
              <button type="submit" data-testid="place-order-btn">Place Order</button>
            </div>
          </div>
        </form>
        <div id="order-confirmation" data-testid="order-confirmation" class="status-box" role="status" style="display:none;"></div>
      </section>

      <section aria-label="Recent Orders Table">
        <h2>Recent Factory Orders</h2>
        <table id="recent-orders-table" data-testid="recent-orders-table" aria-label="Recent Orders">
          <thead>
            <tr>
              <th>Order ID</th>
              <th>Customer</th>
              <th>SKU</th>
              <th>Qty</th>
              <th>Shipping</th>
              <th>Total</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody id="orders-tbody">${orderRows}</tbody>
        </table>
      </section>

      <script>
        document.getElementById('checkout-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const form = e.target;
          const payload = {
            customerName: form.customerName.value,
            email: form.email.value,
            sku: form.sku.value,
            quantity: Number(form.quantity.value || 1),
            shippingTier: form.shippingTier.value,
            promoCode: form.promoCode.value
          };
          const res = await fetch('/api/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          const el = document.getElementById('order-confirmation');
          el.style.display = 'block';
          if (res.ok) {
            el.textContent = 'Order ' + data.order.orderId + ' confirmed for ' + data.order.customerName + ' ($' + data.order.total + ').';
            const tbody = document.getElementById('orders-tbody');
            const tr = document.createElement('tr');
            tr.innerHTML = '<td><code>' + data.order.orderId + '</code></td><td>' + data.order.customerName + '</td><td><code>' + data.order.sku + '</code></td><td>' + data.order.quantity + '</td><td>' + data.order.shippingTier + '</td><td>$' + data.order.total + '</td><td>' + data.order.status + '</td>';
            tbody.prepend(tr);
          } else {
            el.textContent = 'Order error: ' + (data.error || 'Unknown error');
          }
        });
        window.addEventListener('DOMContentLoaded', () => {
          fetch('/api/orders').catch(() => {});
        });
      </script>
    `,
  });
}

function renderSupportPage(cart) {
  const cartCount = cart.reduce((acc, item) => acc + item.quantity, 0);
  return renderLayout({
    title: 'Engineering Support & Warranty',
    description: 'Submit technical warranty, firmware, or RMA support tickets directly to Atelier Hardware engineers.',
    activePath: '/support',
    cartCount,
    body: `
      <h1>Engineering Support &amp; Warranty</h1>
      <p class="lead">
        Every Atelier Hardware instrument includes a 5-year transferable hardware warranty, published schematic repair guides, and direct firmware support.
      </p>

      <section class="panel" aria-label="Support Ticket Form">
        <h2 style="margin-top:0;">Submit Support Ticket</h2>
        <form id="support-ticket-form" data-testid="support-ticket-form" aria-label="Submit Support Ticket">
          <div class="form-row">
            <div>
              <label for="ticket-order">Order ID (Optional)</label>
              <input id="ticket-order" name="orderId" type="text" placeholder="ORD-8401" />
            </div>
            <div>
              <label for="ticket-email">Contact Email</label>
              <input id="ticket-email" name="email" type="email" required placeholder="engineer@company.com" />
            </div>
            <div>
              <label for="ticket-topic">Topic</label>
              <select id="ticket-topic" name="topic">
                <option value="warranty">warranty</option>
                <option value="firmware">firmware</option>
                <option value="shipping">shipping</option>
                <option value="returns">returns</option>
              </select>
            </div>
            <div>
              <label for="ticket-priority">Priority</label>
              <select id="ticket-priority" name="priority">
                <option value="normal">normal</option>
                <option value="urgent">urgent</option>
              </select>
            </div>
          </div>
          <div style="margin-top:12px;">
            <label for="ticket-message">Technical Description</label>
            <textarea id="ticket-message" name="message" rows="4" required placeholder="Describe symptom, firmware revision, or shipping issue..."></textarea>
          </div>
          <div style="margin-top:12px;">
            <button type="submit" data-testid="submit-ticket-btn">Submit Ticket</button>
          </div>
        </form>
        <div id="ticket-confirmation" data-testid="ticket-confirmation" class="status-box" role="status" style="display:none;"></div>
      </section>

      <section class="panel" aria-label="Technical FAQ">
        <h2 style="margin-top:0;">Frequently Asked Technical Questions</h2>
        <p style="font-size:14px;color:#374151;">
          <strong>How do I re-flash QMK firmware on the K-75 keyboard?</strong> Hold the recessed hardware bootloader switch under the spacebar while connecting USB-C, then flash the signed UF2 image using standard DFU tools.
        </p>
        <p style="font-size:14px;color:#374151;">
          <strong>Are replacement tweeter ribbons and DAC rotary encoders stocked?</strong> Yes. All mechanical wear components remain stocked for a minimum of 10 years from production close under our Right-to-Repair commitment.
        </p>
      </section>

      <script>
        document.getElementById('support-ticket-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const form = e.target;
          const res = await fetch('/api/support', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              orderId: form.orderId.value,
              email: form.email.value,
              topic: form.topic.value,
              priority: form.priority.value,
              message: form.message.value
            })
          });
          const data = await res.json();
          const el = document.getElementById('ticket-confirmation');
          el.style.display = 'block';
          el.textContent = 'Ticket ' + data.ticket.ticketId + ' logged (' + data.ticket.topic + ', ' + data.ticket.priority + ') for ' + data.ticket.email + '.';
        });
      </script>
    `,
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export async function startDemoStore(port = 0) {
  let products = structuredClone(INITIAL_PRODUCTS);
  let orders = structuredClone(INITIAL_ORDERS);
  let cart = [];
  let tickets = [];
  let newsletterSubscribers = [];

  const resetState = () => {
    products = structuredClone(INITIAL_PRODUCTS);
    orders = structuredClone(INITIAL_ORDERS);
    cart = [];
    tickets = [];
    newsletterSubscribers = [];
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;

    const sendHtml = (html, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    };
    const sendJson = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };

    try {
      if (req.method === 'GET' && pathname === '/') {
        return sendHtml(renderCatalogPage(products, cart));
      }
      if (req.method === 'GET' && pathname === '/compare') {
        return sendHtml(renderComparePage(products, cart));
      }
      if (req.method === 'GET' && pathname === '/orders') {
        return sendHtml(renderOrdersPage(products, orders, cart));
      }
      if (req.method === 'GET' && pathname === '/support') {
        return sendHtml(renderSupportPage(cart));
      }

      if (req.method === 'GET' && pathname === '/api/products') {
        const q = (reqUrl.searchParams.get('q') || '').trim().toLowerCase();
        const category = (reqUrl.searchParams.get('category') || 'all').trim().toLowerCase();
        const maxPrice = Number(reqUrl.searchParams.get('maxPrice') || 0);
        const inStockOnly = reqUrl.searchParams.get('inStockOnly') === 'true';

        const filtered = products.filter((p) => {
          if (category && category !== 'all' && p.category.toLowerCase() !== category) return false;
          if (maxPrice > 0 && p.price > maxPrice) return false;
          if (inStockOnly && p.stock <= 0) return false;
          if (q) {
            const hay = `${p.sku} ${p.name} ${p.category} ${p.summary} ${p.specs}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        return sendJson({ count: filtered.length, products: filtered });
      }

      if (req.method === 'GET' && pathname === '/api/cart') {
        const totalItems = cart.reduce((acc, item) => acc + item.quantity, 0);
        return sendJson({ totalItems, items: cart });
      }

      if (req.method === 'POST' && pathname === '/api/cart/add') {
        const body = await readJsonBody(req);
        const sku = String(body.sku || '');
        const qty = Math.max(1, Number(body.quantity || 1));
        const existing = cart.find((c) => c.sku === sku);
        if (existing) existing.quantity += qty;
        else cart.push({ sku, quantity: qty });
        const totalItems = cart.reduce((acc, item) => acc + item.quantity, 0);
        return sendJson({ ok: true, totalItems, items: cart });
      }

      if (req.method === 'POST' && pathname === '/api/cart/clear') {
        cart = [];
        return sendJson({ ok: true, totalItems: 0, items: [] });
      }

      if (req.method === 'GET' && pathname === '/api/orders') {
        return sendJson({ count: orders.length, orders });
      }

      if (req.method === 'POST' && pathname === '/api/orders') {
        const body = await readJsonBody(req);
        const product = products.find((p) => p.sku === body.sku);
        if (!product) {
          return sendJson({ ok: false, error: `Unknown SKU: ${body.sku}` }, 400);
        }
        const quantity = Math.max(1, Math.min(10, Number(body.quantity || 1)));
        const shippingCost = body.shippingTier === 'overnight' ? 45 : body.shippingTier === 'express' ? 20 : 0;
        const discount = String(body.promoCode || '').toUpperCase() === 'ATELIER10' ? 0.9 : 1;
        const order = {
          orderId: `ORD-${8404 + orders.length}`,
          customerName: String(body.customerName || 'Guest Buyer'),
          email: String(body.email || 'guest@example.com'),
          sku: product.sku,
          quantity,
          shippingTier: String(body.shippingTier || 'standard'),
          status: 'Confirmed',
          total: Math.round(product.price * quantity * discount + shippingCost),
          createdAt: new Date().toISOString(),
        };
        orders.unshift(order);
        return sendJson({ ok: true, order }, 201);
      }

      if (req.method === 'POST' && pathname === '/api/support') {
        const body = await readJsonBody(req);
        const ticket = {
          ticketId: `TKT-${1001 + tickets.length}`,
          orderId: String(body.orderId || ''),
          email: String(body.email || ''),
          topic: String(body.topic || 'warranty'),
          priority: String(body.priority || 'normal'),
          message: String(body.message || ''),
          createdAt: new Date().toISOString(),
        };
        tickets.push(ticket);
        return sendJson({ ok: true, ticket }, 201);
      }

      if (req.method === 'POST' && pathname === '/api/newsletter') {
        const body = await readJsonBody(req);
        const entry = {
          email: String(body.email || ''),
          role: String(body.role || 'engineer'),
          subscribedAt: new Date().toISOString(),
        };
        newsletterSubscribers.push(entry);
        return sendJson({ ok: true, ...entry }, 201);
      }

      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    }
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const url = `http://127.0.0.1:${actualPort}`;

  return {
    server,
    port: actualPort,
    url,
    resetState,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const portArgIdx = process.argv.indexOf('--port');
  const requestedPort = portArgIdx !== -1 ? Number(process.argv[portArgIdx + 1]) : 3456;
  startDemoStore(Number.isFinite(requestedPort) ? requestedPort : 3456).then((inst) => {
    console.log(`Atelier Hardware demo store running at ${inst.url}`);
  });
}
