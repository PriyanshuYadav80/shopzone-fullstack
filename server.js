/* ShopZone full-stack e-commerce server.
   Built with Node.js built-in http + SQLite. Zero npm dependencies. */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, DB_PATH, hashPassword, verifyPassword } = require('./db');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const COOKIE = 'sz_session';
const SESSION_DAYS = 7;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function fail(res, status, message) {
  send(res, status, { error: message });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Request too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          return reject(new Error('Expected a JSON object'));
        }
        resolve(data);
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

function currentUser(req) {
  const token = cookies(req)[COOKIE];
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.name, u.email, u.role
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > datetime('now')
  `).get(token);
  return row ? { ...row } : null;
}

function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400 * 1000)
    .toISOString().replace('T', ' ').slice(0, 19);
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(token, userId, expires);
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`);
}

function endSession(req, res) {
  const token = cookies(req)[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

const THUMB_CLASSES = ['thumb-blue', 'thumb-green', 'thumb-orange', 'thumb-purple', 'thumb-teal', 'thumb-pink'];
function thumbClass(value, fallback = 'thumb-blue') {
  return THUMB_CLASSES.includes(value) ? value : fallback;
}

function productRows() {
  const rows = db.prepare(`
    SELECT p.id, p.name, p.category_id, c.name AS category, p.price,
           p.description, p.icon, p.thumb_class, p.features, p.stock
    FROM products p JOIN categories c ON c.id = p.category_id
    ORDER BY p.id ASC
  `).all();
  return rows.map((r) => ({ ...r, features: JSON.parse(r.features || '[]') }));
}

function cartFor(userId) {
  const rows = db.prepare(`
    SELECT ci.product_id AS productId, ci.quantity,
           p.name, p.price, p.icon, p.thumb_class AS thumbClass, p.stock
    FROM cart_items ci JOIN products p ON p.id = ci.product_id
    WHERE ci.user_id = ?
    ORDER BY ci.id ASC
  `).all(userId);
  const items = rows.map((r) => ({ ...r, lineTotal: r.price * r.quantity }));
  const subtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
  return { items, subtotal, count: items.reduce((sum, i) => sum + i.quantity, 0) };
}

function ordersFor(userId, all) {
  const sql = all
    ? `SELECT o.id, o.user_id AS userId, u.name AS customerName, u.email AS customerEmail,
              o.total, o.status, o.created_at AS createdAt
       FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.id DESC`
    : `SELECT o.id, o.user_id AS userId, u.name AS customerName, u.email AS customerEmail,
              o.total, o.status, o.created_at AS createdAt
       FROM orders o JOIN users u ON u.id = o.user_id WHERE o.user_id = ? ORDER BY o.id DESC`;
  const orders = (all ? db.prepare(sql).all() : db.prepare(sql).all(userId)).map((o) => ({ ...o }));
  const itemsStmt = db.prepare(
    'SELECT product_id AS productId, product_name AS name, price, quantity FROM order_items WHERE order_id = ?'
  );
  for (const o of orders) o.items = itemsStmt.all(o.id).map((i) => ({ ...i }));
  return orders;
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const method = req.method;
  const user = currentUser(req);
  const seg = pathname.split('/').filter(Boolean); // ['api', ...]

  // Health
  if (pathname === '/api/health' && method === 'GET') {
    return send(res, 200, {
      ok: true,
      database: DB_PATH,
      categories: db.prepare('SELECT COUNT(*) AS c FROM categories').get().c,
      products: db.prepare('SELECT COUNT(*) AS c FROM products').get().c,
    });
  }

  // Auth
  if (pathname === '/api/auth/me' && method === 'GET') {
    return send(res, 200, { user });
  }
  if (pathname === '/api/auth/register' && method === 'POST') {
    const { name, email, password } = await readJson(req);
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (cleanName.length < 2) return fail(res, 400, 'Name must be at least 2 characters.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return fail(res, 400, 'Enter a valid email.');
    if (String(password || '').length < 6) return fail(res, 400, 'Password must be at least 6 characters.');
    if (db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail)) {
      return fail(res, 409, 'That email is already registered.');
    }
    const info = db.prepare(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)'
    ).run(cleanName, cleanEmail, hashPassword(password), 'customer');
    startSession(res, Number(info.lastInsertRowid));
    return send(res, 201, { user: { id: Number(info.lastInsertRowid), name: cleanName, email: cleanEmail, role: 'customer' } });
  }
  if (pathname === '/api/auth/login' && method === 'POST') {
    const { email, password } = await readJson(req);
    const cleanEmail = String(email || '').trim().toLowerCase();
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);
    if (!row || !verifyPassword(password, row.password_hash)) {
      return fail(res, 401, 'Wrong email or password.');
    }
    startSession(res, row.id);
    return send(res, 200, { user: { id: row.id, name: row.name, email: row.email, role: row.role } });
  }
  if (pathname === '/api/auth/logout' && method === 'POST') {
    endSession(req, res);
    return send(res, 200, { ok: true });
  }

  // Categories and products
  if (pathname === '/api/categories') {
    if (method === 'GET') {
      const rows = db.prepare(`
        SELECT c.id, c.name, c.description, c.icon, c.accent,
               COUNT(p.id) AS productCount
        FROM categories c LEFT JOIN products p ON p.category_id = c.id
        GROUP BY c.id ORDER BY c.id ASC
      `).all();
      return send(res, 200, { categories: rows.map((c) => ({ ...c })) });
    }
    if (method === 'POST') {
      if (!user || user.role !== 'admin') return fail(res, 403, 'Admin access required.');
      const body = await readJson(req);
      const name = String(body.name || '').trim();
      const accents = ['blue', 'green', 'orange', 'purple', 'teal', 'pink'];
      const accent = accents.includes(body.accent) ? body.accent : 'blue';
      if (name.length < 2) return fail(res, 400, 'Category name must be at least 2 characters.');
      if (db.prepare('SELECT id FROM categories WHERE lower(name) = lower(?)').get(name)) {
        return fail(res, 409, 'That category already exists.');
      }
      const info = db.prepare(
        'INSERT INTO categories (name, description, icon, accent) VALUES (?, ?, ?, ?)'
      ).run(name, String(body.description || '').trim(), String(body.icon || '📦').trim(), accent);
      const cat = db.prepare(`
        SELECT c.id, c.name, c.description, c.icon, c.accent,
               COUNT(p.id) AS productCount
        FROM categories c LEFT JOIN products p ON p.category_id = c.id
        WHERE c.id = ? GROUP BY c.id
      `).get(Number(info.lastInsertRowid));
      return send(res, 201, { category: { ...cat } });
    }
  }
  if (pathname === '/api/products' && method === 'GET') {
    let rows = productRows();
    const category = url.searchParams.get('category');
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    if (category && category !== 'All') rows = rows.filter((p) => p.category.toLowerCase() === category.toLowerCase());
    if (q) rows = rows.filter((p) => (p.name + ' ' + p.description + ' ' + p.category).toLowerCase().includes(q));
    const sort = url.searchParams.get('sort');
    if (sort === 'price-asc') rows.sort((a, b) => a.price - b.price);
    else if (sort === 'price-desc') rows.sort((a, b) => b.price - a.price);
    else if (sort === 'name-asc') rows.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === 'newest') rows.sort((a, b) => b.id - a.id);
    return send(res, 200, { products: rows });
  }
  if (seg[1] === 'products' && seg.length === 3 && method === 'GET') {
    const p = productRows().find((row) => row.id === Number(seg[2]));
    if (!p) return fail(res, 404, 'Product not found.');
    return send(res, 200, { product: p });
  }

  // Cart (requires login)
  if (pathname === '/api/cart') {
    if (!user) return fail(res, 401, 'Please log in to use the cart.');
    if (method === 'GET') return send(res, 200, cartFor(user.id));
    if (method === 'POST') {
      const { productId, quantity } = await readJson(req);
      const pid = Number(productId);
      const qty = Number(quantity || 1);
      if (!Number.isInteger(pid) || !Number.isInteger(qty) || qty < 1 || qty > 99) {
        return fail(res, 400, 'Enter a valid product and quantity (1-99).');
      }
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(pid);
      if (!product) return fail(res, 404, 'Product not found.');
      const existing = db.prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND product_id = ?').get(user.id, pid);
      const nextQty = (existing ? existing.quantity : 0) + qty;
      if (nextQty > product.stock) return fail(res, 400, `Only ${product.stock} in stock.`);
      if (existing) {
        db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND product_id = ?').run(nextQty, user.id, pid);
      } else {
        db.prepare('INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?, ?, ?)').run(user.id, pid, qty);
      }
      return send(res, 200, cartFor(user.id));
    }
  }
  if (seg[1] === 'cart' && seg.length === 3 && user) {
    const pid = Number(seg[2]);
    if (method === 'PATCH') {
      const { quantity } = await readJson(req);
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty < 0 || qty > 99) return fail(res, 400, 'Invalid quantity.');
      if (qty === 0) {
        db.prepare('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?').run(user.id, pid);
      } else {
        const product = db.prepare('SELECT stock FROM products WHERE id = ?').get(pid);
        if (!product) return fail(res, 404, 'Product not found.');
        if (qty > product.stock) return fail(res, 400, `Only ${product.stock} in stock.`);
        const info = db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND product_id = ?').run(qty, user.id, pid);
        if (!info.changes) return fail(res, 404, 'Item not in cart.');
      }
      return send(res, 200, cartFor(user.id));
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?').run(user.id, pid);
      return send(res, 200, cartFor(user.id));
    }
  }

  // Checkout and orders
  if (pathname === '/api/orders' && method === 'POST') {
    if (!user) return fail(res, 401, 'Please log in to place an order.');
    const cart = cartFor(user.id);
    if (!cart.items.length) return fail(res, 400, 'Your cart is empty.');

    let orderId;
    try {
      db.exec('BEGIN IMMEDIATE');
      for (const item of cart.items) {
        const fresh = db.prepare('SELECT stock, name, price FROM products WHERE id = ?').get(item.productId);
        if (!fresh || fresh.stock < item.quantity) throw new Error(`Not enough stock for ${item.name}.`);
      }
      for (const item of cart.items) {
        db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(item.quantity, item.productId);
      }
      const orderInfo = db.prepare('INSERT INTO orders (user_id, total, status) VALUES (?, ?, ?)')
        .run(user.id, cart.subtotal, 'Placed');
      orderId = Number(orderInfo.lastInsertRowid);
      const insertItem = db.prepare(
        'INSERT INTO order_items (order_id, product_id, product_name, price, quantity) VALUES (?, ?, ?, ?, ?)'
      );
      for (const item of cart.items) {
        insertItem.run(orderId, item.productId, item.name, item.price, item.quantity);
      }
      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      return fail(res, 400, err.message || 'Could not place order.');
    }
    const order = ordersFor(user.id, false).find((o) => o.id === orderId);
    return send(res, 201, { order });
  }
  if (pathname === '/api/orders' && method === 'GET') {
    if (!user) return fail(res, 401, 'Please log in to view orders.');
    const all = user.role === 'admin' && url.searchParams.get('all') === '1';
    return send(res, 200, { orders: ordersFor(user.id, all) });
  }
  if (seg[1] === 'orders' && seg.length === 3 && method === 'PATCH') {
    if (!user || user.role !== 'admin') return fail(res, 403, 'Admin access required.');
    const { status } = await readJson(req);
    const allowed = ['Placed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'];
    if (!allowed.includes(status)) return fail(res, 400, 'Invalid order status.');
    const info = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, Number(seg[2]));
    if (!info.changes) return fail(res, 404, 'Order not found.');
    return send(res, 200, { ok: true });
  }

  // Admin stats (all computed from real database rows)
  if (pathname === '/api/stats' && method === 'GET') {
    if (!user || user.role !== 'admin') return fail(res, 403, 'Admin access required.');
    const products = db.prepare('SELECT COUNT(*) AS c FROM products').get().c;
    const categories = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c;
    const orders = db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;
    const lowStock = db.prepare('SELECT COUNT(*) AS c FROM products WHERE stock > 0 AND stock <= 5').get().c;
    const orderValue = db.prepare(
      "SELECT COALESCE(SUM(total), 0) AS total FROM orders WHERE status != 'Cancelled'"
    ).get().total;
    return send(res, 200, { products, categories, orders, lowStock, orderValue });
  }

  // Admin product management
  if (seg[1] === 'admin' && seg[2] === 'products') {
    if (!user || user.role !== 'admin') return fail(res, 403, 'Admin access required.');

    if (seg.length === 3 && method === 'POST') {
      const body = await readJson(req);
      const name = String(body.name || '').trim();
      const categoryId = Number(body.categoryId);
      const price = Number(body.price);
      const stock = Number(body.stock);
      if (name.length < 2 || !Number.isInteger(price) || price < 0 || !Number.isInteger(stock) || stock < 0) {
        return fail(res, 400, 'Provide a name, whole-number price and stock.');
      }
      if (!db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId)) {
        return fail(res, 400, 'Choose a valid category.');
      }
      const features = Array.isArray(body.features)
        ? body.features.map((f) => String(f).trim()).filter(Boolean)
        : String(body.features || '').split('\n').map((f) => f.trim()).filter(Boolean);
      const info = db.prepare(`
        INSERT INTO products (name, category_id, price, description, icon, thumb_class, features, stock)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        name, categoryId, price, String(body.description || '').trim(),
        String(body.icon || '🛍️').trim(), thumbClass(body.thumbClass, 'thumb-blue'),
        JSON.stringify(features), stock
      );
      return send(res, 201, { product: productRows().find((p) => p.id === Number(info.lastInsertRowid)) });
    }

    if (seg.length === 4 && method === 'PUT') {
      const body = await readJson(req);
      const id = Number(seg[3]);
      const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      if (!existing) return fail(res, 404, 'Product not found.');
      const name = String(body.name || existing.name).trim();
      const categoryId = body.categoryId !== undefined ? Number(body.categoryId) : existing.category_id;
      const price = body.price !== undefined ? Number(body.price) : existing.price;
      const stock = body.stock !== undefined ? Number(body.stock) : existing.stock;
      if (name.length < 2 || !Number.isInteger(price) || price < 0 || !Number.isInteger(stock) || stock < 0) {
        return fail(res, 400, 'Provide a name, whole-number price and stock.');
      }
      if (!db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId)) {
        return fail(res, 400, 'Choose a valid category.');
      }
      const features = body.features === undefined
        ? existing.features
        : JSON.stringify(Array.isArray(body.features)
          ? body.features.map((f) => String(f).trim()).filter(Boolean)
          : String(body.features).split('\n').map((f) => f.trim()).filter(Boolean));
      db.prepare(`
        UPDATE products
        SET name = ?, category_id = ?, price = ?, description = ?, icon = ?, thumb_class = ?, features = ?, stock = ?
        WHERE id = ?
      `).run(
        name, categoryId, price,
        body.description !== undefined ? String(body.description).trim() : existing.description,
        body.icon !== undefined ? String(body.icon).trim() : existing.icon,
        body.thumbClass !== undefined ? thumbClass(body.thumbClass, existing.thumb_class) : existing.thumb_class,
        features, stock, id
      );
      return send(res, 200, { product: productRows().find((p) => p.id === id) });
    }

    if (seg.length === 4 && method === 'DELETE') {
      const info = db.prepare('DELETE FROM products WHERE id = ?').run(Number(seg[3]));
      if (!info.changes) return fail(res, 404, 'Product not found.');
      return send(res, 200, { ok: true });
    }
  }

  return fail(res, 404, 'API endpoint not found.');
}

function serveStatic(req, res, pathname) {
  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== PUBLIC_DIR) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Method not allowed.');
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) fail(res, 500, 'Internal server error.');
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`ShopZone running at http://localhost:${PORT}`);
    console.log(`SQLite database: ${DB_PATH}`);
    console.log('Demo admin: admin@shopzone.com / Admin@123');
  });
}

module.exports = { server };
