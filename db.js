/* ShopZone database setup, migrations, seeding and password hashing.
   Uses Node's built-in SQLite (node:sqlite) - no external packages needed. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = process.env.SHOPZONE_DB || path.join(DATA_DIR, 'shopzone.db');

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return salt + ':' + hash;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const expected = Buffer.from(parts[1], 'hex');
  const actual = crypto.scryptSync(password, parts[0], expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function createSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer', 'admin')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT '📦',
      accent TEXT NOT NULL DEFAULT 'blue'
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category_id INTEGER NOT NULL REFERENCES categories(id),
      price INTEGER NOT NULL CHECK(price >= 0),
      description TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT '🛍️',
      thumb_class TEXT NOT NULL DEFAULT 'thumb-blue',
      features TEXT NOT NULL DEFAULT '[]',
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0)
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      UNIQUE(user_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      total INTEGER NOT NULL CHECK(total >= 0),
      status TEXT NOT NULL DEFAULT 'Placed',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      price INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0)
    );
  `);

  // Migration for databases created before category accents existed.
  const cols = db.prepare('PRAGMA table_info(categories)').all();
  if (!cols.some((c) => c.name === 'accent')) {
    db.exec("ALTER TABLE categories ADD COLUMN accent TEXT NOT NULL DEFAULT 'blue'");
  }

  // Migration: remove unreferenced duplicate products from older databases,
  // then enforce unique product names so seeding can never create duplicates.
  db.exec(`
    DELETE FROM products
    WHERE id NOT IN (SELECT MIN(id) FROM products GROUP BY name)
      AND id NOT IN (SELECT product_id FROM cart_items)
      AND id NOT IN (SELECT product_id FROM order_items);
  `);
  const dupes = db.prepare('SELECT COUNT(*) AS c FROM (SELECT name FROM products GROUP BY name HAVING COUNT(*) > 1)').get().c;
  if (dupes === 0) {
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_products_name ON products(name)');
  }
}

function seed() {
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (userCount === 0) {
    const insertUser = db.prepare(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)'
    );
    insertUser.run('ShopZone Admin', 'admin@shopzone.com', hashPassword('Admin@123'), 'admin');
    insertUser.run('Demo Customer', 'customer@shopzone.com', hashPassword('Customer@123'), 'customer');
  }

  const categories = [
    ['Tech', 'Headphones, watches, cameras and laptops.', '💻', 'blue'],
    ['Travel', 'Bags and accessories for everyday trips.', '🎒', 'green'],
    ['Lifestyle', 'Small things that make a big difference.', '☕', 'orange'],
    ['Home & Kitchen', 'Practical essentials for your desk and home.', '🏠', 'teal'],
    ['Fitness', 'Simple gear to keep your daily routine active.', '🏋️', 'purple'],
    ['Books & Stationery', 'Notebooks, pens and reads for study and work.', '📚', 'pink'],
  ];
  const insertCat = db.prepare(
    'INSERT OR IGNORE INTO categories (name, description, icon, accent) VALUES (?, ?, ?, ?)'
  );
  for (const c of categories) insertCat.run(...c);
  // Give older rows the accent colour they were missing.
  db.exec("UPDATE categories SET accent = 'blue' WHERE accent IS NULL OR accent = ''");

  const catId = (name) => db.prepare('SELECT id FROM categories WHERE name = ?').get(name).id;
  const products = [
    // Tech
    ['Wireless Headphones', 'Tech', 2499, 'Clean sound, soft ear cushions and a 20-hour battery.', '🎧', 'blue', ['20-hour battery life', 'Bluetooth 5.3', 'Soft ear cushions'], 12],
    ['Smart Watch', 'Tech', 3199, 'Track steps, sleep and notifications from your wrist.', '⌚', 'green', ['Step and sleep tracking', 'Phone notifications', '7-day battery'], 8],
    ['Compact Camera', 'Tech', 8999, 'A small camera with sharp photos and simple controls.', '📷', 'purple', ['24 MP sensor', 'Full HD video', 'Pocket-sized body'], 5],
    ['14-inch Laptop', 'Tech', 42990, 'Fast enough for study, work and a little gaming.', '💻', 'blue', ['14-inch Full HD display', '16 GB RAM', '512 GB SSD'], 4],
    // Travel
    ['Everyday Backpack', 'Travel', 1499, 'Lightweight, water resistant and roomy enough for work.', '🎒', 'green', ['Water-resistant fabric', '15-inch laptop sleeve', 'Multiple pockets'], 20],
    ['Travel Duffel Bag', 'Travel', 1999, 'A roomy weekend bag with a comfortable shoulder strap.', '🧳', 'orange', ['40 L capacity', 'Padded shoulder strap', 'Separate shoe pocket'], 9],
    ['Steel Water Bottle', 'Travel', 699, 'Keeps drinks cool through a long day on campus.', '🥤', 'teal', ['750 ml capacity', 'Leak-proof lid', 'BPA-free steel'], 25],
    ['Travel Neck Pillow', 'Travel', 899, 'Soft support for long bus and train journeys.', '🛏️', 'purple', ['Memory foam fill', 'Washable cover', 'Snap-on strap'], 14],
    // Lifestyle
    ['Coffee Mug', 'Lifestyle', 499, 'A sturdy ceramic mug for your morning routine.', '☕', 'orange', ['350 ml capacity', 'Dishwasher safe', 'Comfortable handle'], 30],
    ['Desk Plant', 'Lifestyle', 649, 'A low-maintenance green touch for your study desk.', '🪴', 'green', ['Easy to care for', 'Compact planter', 'Indoor friendly'], 16],
    ['Scented Candle', 'Lifestyle', 799, 'A calm fragrance for quiet evenings at home.', '🕯️', 'pink', ['Soy wax blend', '30-hour burn', 'Reusable jar'], 11],
    ['Keychain & Charm', 'Lifestyle', 299, 'A small everyday accessory for your keys or bag.', '🔑', 'orange', ['Metal finish', 'Lightweight', 'Split-ring clasp'], 40],
    // Home & Kitchen
    ['LED Desk Lamp', 'Home & Kitchen', 1299, 'Focused, adjustable light for late-night study sessions.', '💡', 'teal', ['Three brightness levels', 'Adjustable arm', 'USB powered'], 10],
    ['Desk Organiser', 'Home & Kitchen', 849, 'Keep pens, notes and cables in one tidy place.', '🗂️', 'blue', ['Multiple compartments', 'Compact footprint', 'Easy-clean surface'], 18],
    ['Lunch Box', 'Home & Kitchen', 699, 'A leak-resistant box for home-packed meals.', '🍱', 'orange', ['Two compartments', 'Microwave safe', 'Clip-on lid'], 22],
    ['Insulated Flask', 'Home & Kitchen', 999, 'Hot tea or cold water, whichever your day needs.', '🧴', 'teal', ['500 ml capacity', 'Double-wall insulation', 'Leak-proof cap'], 13],
    // Fitness
    ['Yoga Mat', 'Fitness', 1199, 'A grippy, cushioned mat for home workouts.', '🧘', 'purple', ['6 mm cushioning', 'Non-slip surface', 'Carry strap included'], 15],
    ['Resistance Band Set', 'Fitness', 599, 'Three tension levels for simple strength training.', '💪', 'pink', ['Three resistance levels', 'Lightweight', 'Carry pouch included'], 24],
    ['Jump Rope', 'Fitness', 399, 'Adjustable speed rope for a quick cardio session.', '🪢', 'green', ['Adjustable length', 'Comfort grips', 'Steel bearing rotation'], 28],
    ['Dumbbell Pair', 'Fitness', 1799, 'Compact weights for everyday home exercises.', '🏋️', 'blue', ['2 kg each', 'Non-slip grip', 'Neoprene coating'], 7],
    // Books & Stationery
    ['Notebook Set', 'Books & Stationery', 449, 'Three ruled notebooks for classes and notes.', '📓', 'pink', ['Pack of 3', '100 pages each', 'Smooth ruled paper'], 35],
    ['Gel Pen Pack', 'Books & Stationery', 249, 'Smooth blue and black ink for everyday writing.', '🖊️', 'blue', ['Pack of 8', 'Quick-dry ink', 'Comfort grip'], 45],
    ['Study Planner', 'Books & Stationery', 349, 'Plan your week, deadlines and revision time.', '🗓️', 'orange', ['Undated weekly pages', 'A5 size', 'Goal tracker'], 26],
    ['English Dictionary', 'Books & Stationery', 899, 'A handy desk reference for words and meanings.', '📖', 'teal', ['Compact edition', 'Clear definitions', 'Hardcover'], 12],
  ];

  const insertProduct = db.prepare(`
    INSERT OR IGNORE INTO products
      (name, category_id, price, description, icon, thumb_class, features, stock)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const productExists = db.prepare('SELECT id FROM products WHERE name = ?');
  for (const [name, category, price, description, icon, accent, features, stock] of products) {
    if (productExists.get(name)) continue;
    insertProduct.run(name, catId(category), price, description, icon, 'thumb-' + accent, JSON.stringify(features), stock);
  }
}

createSchema();
seed();

module.exports = {
  db,
  DB_PATH,
  hashPassword,
  verifyPassword,
};
