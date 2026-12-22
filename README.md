# ShopZone - Full-Stack E-Commerce Website

A complete, beginner-friendly e-commerce web app built by **Priyanshu Yadav** as a B.Tech IT project.

The frontend (HTML5, CSS3, vanilla JavaScript) talks to a real **Node.js REST API** backed by **SQLite**. There are **zero npm dependencies** - everything uses modules built into Node.js 22+ (`node:http`, `node:sqlite`, `node:crypto`, `node:fs`).

## Run locally

Requires **Node.js 22.5+** (tested on Node 26). No `npm install` needed.

```bat
cd ecommerce_fullstack
node server.js
```

Then open **http://localhost:3000** (or double-click `start.bat` on Windows).

### Demo accounts (seeded automatically on first run)

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@shopzone.com` | `Admin@123` |
| Customer | `customer@shopzone.com` | `Customer@123` |

You can also register a new customer account from the Register page.

## Features

**Customer**
- Register / log in / log out with salted `scrypt` password hashing and `HttpOnly` cookie sessions
- Browse categories, search and sort products (prices and stock come from the database)
- Product detail page with features and related items
- Persistent server-side cart: add, increase/decrease quantity, remove
- One-click checkout that validates stock, saves order + order items and reduces stock inside a **single SQLite transaction** (`BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`)
- Order history with itemised totals and status

**Admin**
- Add, edit and delete products (name, category, price, stock, description, icon, features)
- View all customer orders and update status (`Placed`, `Packed`, `Shipped`, `Delivered`, `Cancelled`)

## Project structure

```
ecommerce_fullstack/
├── server.js            # HTTP server, REST API, session handling, static files
├── db.js                # SQLite schema, seed data, password hashing
├── package.json         # npm start (no dependencies)
├── start.bat            # Windows one-click launcher
├── data/shopzone.db     # SQLite database (created automatically on first run)
└── public/
    ├── index.html       # Home + product listing + search
    ├── categories.html  # Category filtering
    ├── product.html     # Product detail
    ├── cart.html        # Cart + checkout
    ├── login.html       # Login
    ├── register.html    # Registration
    ├── orders.html      # Order history
    ├── admin.html       # Admin product & order management
    ├── app.js           # Frontend fetch() calls and DOM rendering
    └── styles.css       # Responsive layout (Grid, Flexbox, media queries)
```

## REST API

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/api/health` | Server + database status |
| POST | `/api/auth/register` | Create customer account |
| POST | `/api/auth/login` | Log in, sets session cookie |
| POST | `/api/auth/logout` | Destroy session |
| GET | `/api/auth/me` | Current logged-in user |
| GET | `/api/categories` | All categories |
| GET | `/api/products?category=&q=&sort=` | Product catalog with filters |
| GET | `/api/products/:id` | Single product |
| GET/POST | `/api/cart` | View cart / add item |
| PATCH/DELETE | `/api/cart/:productId` | Update quantity / remove item |
| GET/POST | `/api/orders` | My orders / place order |
| PATCH | `/api/orders/:id` | Admin: update order status |
| POST/PUT/DELETE | `/api/admin/products` | Admin: manage products |

## Interview talking points

- **Why SQLite?** Built into Node.js, zero setup, ideal for learning relational tables, foreign keys and transactions without running a separate database server.
- **How are passwords stored?** `crypto.scryptSync` with a random 16-byte salt per user; comparison uses `crypto.timingSafeEqual` to avoid timing attacks.
- **How is one checkout kept consistent?** `BEGIN IMMEDIATE` locks the database, re-checks every product's stock, decrements stock, inserts the order and order items, clears the cart, then `COMMIT` (or `ROLLBACK` on any error).
- **How is authorization handled?** Session tokens are stored in the `sessions` table and sent as an `HttpOnly`, `SameSite=Lax` cookie; admin routes check `user.role === 'admin'`.
- **What is missing for production?** Real payment gateway, HTTPS, CSRF protection, rate limiting, email verification and server-side input validation library. This is a learning/demo project - no real payments are processed.

## Note on deployment

GitHub Pages hosts **static files only**, so this full-stack version cannot run there. Run it locally with `node server.js`, or deploy `server.js` + `db.js` + `public/` to a Node host (Render, Railway, Fly.io, or any VPS) with a persistent disk for `data/shopzone.db`. The earlier static frontend-only version remains published at https://priyanshuyadav80.github.io/shopzone-ecommerce/ for quick browser sharing.
