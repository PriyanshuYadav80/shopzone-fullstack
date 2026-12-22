/* ShopZone full-stack frontend - talks to the Node/SQLite REST API. */
(function () {
  'use strict';

  var user = null;
  var categories = [];
  var productColor = 'blue';
  var categoryColor = 'blue';

  function byId(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function money(n) { return '\u20B9' + Number(n).toLocaleString('en-IN'); }
  function accentFromThumb(cls) { return String(cls || '').replace('thumb-', '') || 'blue'; }
  function initials(name) {
    return String(name || 'U').trim().split(/\s+/).slice(0, 2)
      .map(function (w) { return w[0] ? w[0].toUpperCase() : ''; }).join('');
  }
  function sortList(list, sort) {
    var out = list.slice();
    if (sort === 'price-asc') out.sort(function (a, b) { return a.price - b.price; });
    else if (sort === 'price-desc') out.sort(function (a, b) { return b.price - a.price; });
    else if (sort === 'name-asc') out.sort(function (a, b) { return a.name.localeCompare(b.name); });
    return out;
  }
  function stockPill(stock) {
    if (stock <= 0) return '<span class="stock-pill stock-out">Out of stock</span>';
    if (stock <= 5) return '<span class="stock-pill stock-low">Low stock (' + stock + ')</span>';
    return '<span class="stock-pill stock-ok">In stock (' + stock + ')</span>';
  }

  async function api(path, options) {
    var opts = Object.assign({ credentials: 'same-origin' }, options || {});
    opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    var res = await fetch(path, opts);
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
    return data;
  }

  function message(id, text, ok) {
    var el = byId(id);
    if (!el) return;
    el.textContent = text;
    el.className = 'msg ' + (ok ? 'msg-ok' : 'msg-err');
    el.hidden = false;
  }

  function toast(text, ok) {
    var el = byId('toast');
    if (!el) return;
    el.textContent = (ok ? '✓ ' : '! ') + text;
    el.className = 'toast show ' + (ok ? 'msg-ok' : 'msg-err');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () { el.className = 'toast'; }, 3200);
  }

  function renderNav() {
    var nav = byId('mainNav');
    if (!nav) return;
    var links = [
      ['index.html', 'Home'],
      ['index.html#products', 'Products'],
      ['categories.html', 'Categories'],
      ['cart.html', '🛒 Cart <span class="cart-badge" id="cartBadge">0</span>', 'cart-link'],
    ];
    if (user) links.push(['orders.html', 'Orders']);
    if (user && user.role === 'admin') links.push(['admin.html', 'Admin']);
    if (user) {
      links.push(['#', '<span class="nav-user"><span class="avatar">' + esc(initials(user.name)) +
        '</span>' + esc(user.name) + '</span>']);
      links.push(['#', '<span id="logoutLink" class="nav-logout">Logout</span>']);
    } else {
      links.push(['login.html', 'Login']);
      links.push(['register.html', 'Register']);
    }
    nav.innerHTML = links.map(function (l) {
      return '<a href="' + l[0] + '"' + (l[2] ? ' class="' + l[2] + '"' : '') + '>' + l[1] + '</a>';
    }).join('');
    var logout = byId('logoutLink');
    if (logout) logout.addEventListener('click', async function (e) {
      e.preventDefault();
      await api('/api/auth/logout', { method: 'POST' });
      location.href = 'index.html';
    });
  }

  async function refreshCartBadge() {
    var badge = byId('cartBadge');
    if (!badge) return;
    if (!user) { badge.textContent = '0'; return; }
    try {
      var cart = await api('/api/cart');
      badge.textContent = cart.count;
    } catch (e) { badge.textContent = '0'; }
  }

  function categoryCard(c) {
    return '<a class="card category-card" href="categories.html?category=' +
      encodeURIComponent(c.name) + '">' +
      '<div class="category-icon tint-' + esc(c.accent || 'blue') + '" aria-hidden="true">' +
      esc(c.icon) + '</div>' +
      '<h3>' + esc(c.name) + '</h3>' +
      '<p>' + esc(c.description) + '</p>' +
      '<div class="category-foot"><span>' + c.productCount + ' products</span>' +
      '<span class="arrow">→</span></div></a>';
  }

  function productCard(p) {
    var accent = accentFromThumb(p.thumb_class);
    var action = p.stock > 0
      ? '<button class="btn btn-small add-to-cart" data-id="' + p.id + '">Add to cart</button>'
      : '<span class="out-of-stock">Out of stock</span>';
    return '<article class="card product-card">' +
      '<a href="product.html?id=' + p.id + '"><div class="product-media thumb-' + esc(accent) +
        '" aria-hidden="true"><span class="emoji">' + esc(p.icon) + '</span></div></a>' +
      '<div class="product-body">' +
      '<div class="product-top"><span class="chip">' + esc(p.category) + '</span>' +
        stockPill(p.stock) + '</div>' +
      '<h3><a href="product.html?id=' + p.id + '">' + esc(p.name) + '</a></h3>' +
      '<p class="product-desc">' + esc(p.description) + '</p>' +
      '<div class="product-bottom"><span class="price">' + money(p.price) + '</span></div>' +
      '<div class="card-actions">' +
        '<a class="btn btn-outline btn-small" href="product.html?id=' + p.id + '">View details</a>' + action +
      '</div></div></article>';
  }

  function bindAddToCart(root) {
    var buttons = (root || document).querySelectorAll('.add-to-cart');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener('click', async function () {
        var id = Number(this.getAttribute('data-id'));
        if (!user) {
          var next = encodeURIComponent(location.pathname.split('/').pop() + location.search);
          location.href = 'login.html?next=' + next;
          return;
        }
        try {
          await api('/api/cart', {
            method: 'POST',
            body: JSON.stringify({ productId: id, quantity: 1 }),
          });
          toast('Added to cart', true);
          refreshCartBadge();
        } catch (err) { toast(err.message, false); }
      });
    }
  }

  // ---------------- Home ----------------
  async function initHome() {
    try {
      var data = await api('/api/products');
      categories = (await api('/api/categories')).categories;
      var catBox = byId('categoryPreview');
      if (catBox) catBox.innerHTML = categories.map(categoryCard).join('');

      var grid = byId('productGrid');
      function paint(list) {
        grid.innerHTML = list.length
          ? list.map(productCard).join('')
          : '<div class="card"><p>No products matched your search. Try another word.</p></div>';
        bindAddToCart(grid);
        var count = byId('resultCount');
        if (count) count.textContent = 'Showing ' + list.length + ' of ' + data.products.length + ' products';
      }
      paint(data.products);
      function applyFilters() {
        var q = (byId('productSearch').value || '').trim().toLowerCase();
        var filtered = data.products.filter(function (p) {
          return (p.name + ' ' + p.description + ' ' + p.category).toLowerCase().includes(q);
        });
        paint(sortList(filtered, byId('productSort').value));
      }
      byId('productSearch').addEventListener('input', applyFilters);
      byId('productSort').addEventListener('change', applyFilters);
    } catch (err) { message('homeMsg', err.message, false); }
  }

  // ---------------- Categories ----------------
  async function initCategories() {
    var box = byId('categoryTabs');
    var grid = byId('categoryProducts');
    var selected = new URLSearchParams(location.search).get('category') || 'All';
    try {
      categories = (await api('/api/categories')).categories;
      var allProducts = (await api('/api/products')).products;
      var total = categories.reduce(function (s, c) { return s + c.productCount; }, 0);
      function paint(cat) {
        selected = cat;
        box.innerHTML = ['All'].concat(categories.map(function (c) { return c.name; })).map(function (n) {
          var c = categories.find(function (row) { return row.name === n; });
          var cnt = n === 'All' ? total : c.productCount;
          return '<button class="btn btn-small tab-btn ' + (n === cat ? '' : 'btn-outline') +
            '" data-cat="' + esc(n) + '">' + esc(n) + ' <span class="tab-count">' + cnt + '</span></button>';
        }).join(' ');
        var sort = byId('categorySort').value;
        var list = cat === 'All' ? allProducts : allProducts.filter(function (p) { return p.category === cat; });
        list = sortList(list, sort);
        grid.innerHTML = list.length
          ? list.map(productCard).join('')
          : '<div class="card"><p>No products in this category yet.</p></div>';
        byId('resultCount').textContent = list.length + (list.length === 1 ? ' product' : ' products') +
          (cat === 'All' ? ' across all categories' : ' in ' + cat);
        bindAddToCart(grid);
        var tabs = box.querySelectorAll('.tab-btn');
        for (var i = 0; i < tabs.length; i++) {
          tabs[i].addEventListener('click', function () { paint(this.getAttribute('data-cat')); });
        }
      }
      byId('categorySort').addEventListener('change', function () { paint(selected); });
      paint(categories.some(function (c) { return c.name === selected; }) ? selected : 'All');
    } catch (err) { message('catMsg', err.message, false); }
  }

  // ---------------- Product detail ----------------
  async function initProduct() {
    var id = Number(new URLSearchParams(location.search).get('id') || 1);
    var qty = 1;
    try {
      var all = (await api('/api/products')).products;
      var p = all.find(function (row) { return row.id === id; }) || all[0];
      if (!p) return;
      byId('breadcrumb').innerHTML = '<a href="index.html">Home</a> <span>›</span> ' +
        '<a href="categories.html?category=' + encodeURIComponent(p.category) + '">' + esc(p.category) +
        '</a> <span>›</span> <span>' + esc(p.name) + '</span>';
      var media = byId('detailThumb');
      media.className = 'detail-media thumb-' + esc(accentFromThumb(p.thumb_class));
      media.textContent = p.icon;
      byId('detailCategory').textContent = p.category;
      byId('detailStock').outerHTML = '<span class="detail-meta-stock">' + stockPill(p.stock) + '</span>';
      byId('detailName').textContent = p.name;
      byId('detailPrice').textContent = money(p.price);
      byId('detailDescription').textContent = p.description;
      byId('featureList').innerHTML = p.features.map(function (f) {
        return '<li>' + esc(f) + '</li>';
      }).join('');

      var related = all.filter(function (row) {
        return row.id !== p.id && row.category === p.category;
      }).slice(0, 3);
      all.forEach(function (row) {
        if (related.length < 4 && row.id !== p.id && related.indexOf(row) === -1) related.push(row);
      });
      byId('relatedGrid').innerHTML = related.map(productCard).join('');
      bindAddToCart(byId('relatedGrid'));

      var qtyEl = byId('detailQty');
      var btn = byId('detailAddBtn');
      function updateQty() {
        qtyEl.textContent = qty;
      }
      byId('detailQtyMinus').addEventListener('click', function () {
        if (qty > 1) { qty--; updateQty(); }
      });
      byId('detailQtyPlus').addEventListener('click', function () {
        if (qty < Math.max(1, p.stock)) { qty++; updateQty(); }
        else toast('Only ' + p.stock + ' in stock', false);
      });
      if (p.stock === 0) { btn.disabled = true; btn.textContent = 'Out of stock'; }
      btn.addEventListener('click', async function () {
        if (!user) {
          location.href = 'login.html?next=' + encodeURIComponent('product.html?id=' + p.id);
          return;
        }
        try {
          await api('/api/cart', { method: 'POST', body: JSON.stringify({ productId: p.id, quantity: qty }) });
          toast('Added ' + qty + ' × ' + p.name + ' to cart', true);
          refreshCartBadge();
        } catch (err) { toast(err.message, false); }
      });
    } catch (err) { message('detailMsg', err.message, false); }
  }

  // ---------------- Cart ----------------
  async function initCart() {
    var list = byId('cartList');
    if (!user) {
      list.innerHTML = '<div class="card"><p>Please <a href="login.html?next=cart.html">log in</a> to view your cart.</p></div>';
      byId('summaryBox').hidden = true;
      return;
    }
    byId('checkoutBtn').disabled = false;
    try {
      var cart = await api('/api/cart');
      if (!cart.items.length) {
        list.innerHTML = '<div class="card"><p>Your cart is empty. <a href="index.html#products">Browse products</a>.</p></div>';
        byId('summaryBox').hidden = true;
        return;
      }
      byId('summaryBox').hidden = false;
      list.innerHTML = cart.items.map(function (i) {
        return '<article class="card cart-item" data-id="' + i.productId + '">' +
          '<div class="cart-thumb thumb-' + esc(accentFromThumb(i.thumbClass)) + '" aria-hidden="true">' +
            esc(i.icon) + '</div>' +
          '<div class="cart-item-info"><h2>' + esc(i.name) + '</h2>' +
          '<p>' + money(i.price) + ' each &bull; Line total: <strong>' + money(i.lineTotal) + '</strong></p>' +
          '<p class="note-text">' + i.stock + ' available</p></div>' +
          '<div class="qty-controls">' +
            '<div class="qty-stepper">' +
              '<button class="qty-minus" data-id="' + i.productId + '" aria-label="Decrease quantity">−</button>' +
              '<span class="qty">' + i.quantity + '</span>' +
              '<button class="qty-plus" data-id="' + i.productId + '" aria-label="Increase quantity">+</button>' +
            '</div>' +
            '<button class="btn btn-danger btn-small remove-item" data-id="' + i.productId + '">Remove</button>' +
          '</div></article>';
      }).join('');
      byId('itemCountValue').textContent = cart.count + (cart.count === 1 ? ' item' : ' items');
      byId('subtotalValue').textContent = money(cart.subtotal);
      byId('totalValue').textContent = money(cart.subtotal);

      function bind() {
        var minus = list.querySelectorAll('.qty-minus');
        for (var a = 0; a < minus.length; a++) minus[a].addEventListener('click', function () {
          updateQty(Number(this.getAttribute('data-id')), -1);
        });
        var plus = list.querySelectorAll('.qty-plus');
        for (var b = 0; b < plus.length; b++) plus[b].addEventListener('click', function () {
          updateQty(Number(this.getAttribute('data-id')), 1);
        });
        var rem = list.querySelectorAll('.remove-item');
        for (var c = 0; c < rem.length; c++) rem[c].addEventListener('click', function () {
          api('/api/cart/' + this.getAttribute('data-id'), { method: 'DELETE' })
            .then(function () { initCart(); refreshCartBadge(); })
            .catch(function (err) { toast(err.message, false); });
        });
      }
      async function updateQty(pid, delta) {
        var item = cart.items.find(function (x) { return x.productId === pid; });
        var next = item.quantity + delta;
        try {
          if (next <= 0) {
            await api('/api/cart/' + pid, { method: 'DELETE' });
          } else {
            await api('/api/cart/' + pid, { method: 'PATCH', body: JSON.stringify({ quantity: next }) });
          }
          initCart(); refreshCartBadge();
        } catch (err) { toast(err.message, false); }
      }
      bind();
      byId('checkoutBtn').onclick = async function () {
        try {
          var result = await api('/api/orders', { method: 'POST' });
          toast('Order placed!', true);
          location.href = 'orders.html?placed=' + result.order.id;
        } catch (err) { toast(err.message, false); }
      };
    } catch (err) { message('cartMsg', err.message, false); }
  }

  // ---------------- Login / Register ----------------
  function nextUrl() {
    var next = new URLSearchParams(location.search).get('next');
    return next && next.indexOf('//') === -1 && !next.startsWith('http') ? next : 'index.html';
  }
  function initLogin() {
    byId('loginForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: byId('email').value, password: byId('password').value }),
        });
        location.href = nextUrl();
      } catch (err) { message('loginMsg', err.message, false); }
    });
  }
  function initRegister() {
    byId('registerForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var pass = byId('password').value;
      if (pass !== byId('repeatPassword').value) return message('registerMsg', 'Passwords do not match.', false);
      try {
        await api('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ name: byId('name').value, email: byId('email').value, password: pass }),
        });
        location.href = nextUrl();
      } catch (err) { message('registerMsg', err.message, false); }
    });
  }

  // ---------------- Orders ----------------
  async function initOrders() {
    if (!user) {
      byId('ordersBox').innerHTML = '<div class="card"><p>Please <a href="login.html?next=orders.html">log in</a> to see your orders.</p></div>';
      return;
    }
    var placed = new URLSearchParams(location.search).get('placed');
    if (placed) message('ordersMsg', 'Order #' + esc(placed) + ' placed successfully. Thank you!', true);
    try {
      var data = await api('/api/orders');
      if (!data.orders.length) {
        byId('ordersBox').innerHTML = '<div class="card"><p>No orders yet. <a href="index.html#products">Start shopping</a>.</p></div>';
        return;
      }
      byId('ordersBox').innerHTML = data.orders.map(function (o) {
        var items = o.items.map(function (i) {
          return '<div class="summary-row"><span>' + esc(i.name) + ' &times; ' + i.quantity +
            '</span><span>' + money(i.price * i.quantity) + '</span></div>';
        }).join('');
        return '<article class="card order-card"><div class="order-head">' +
          '<strong class="order-id">Order #' + o.id + '</strong> ' +
          '<span class="status-pill status-' + esc(o.status) + '">' + esc(o.status) + '</span>' +
          '<span class="note-text">' + esc(o.createdAt) + '</span></div>' +
          items + '<div class="summary-row summary-total"><span>Total</span><span>' + money(o.total) + '</span></div>' +
          '</article>';
      }).join('');
    } catch (err) { message('ordersMsg', err.message, false); }
  }

  // ---------------- Admin ----------------
  function bindSwatches(containerId, onPick) {
    var box = byId(containerId);
    if (!box) return;
    var swatches = box.querySelectorAll('.color-swatch');
    for (var i = 0; i < swatches.length; i++) {
      swatches[i].addEventListener('click', function () {
        for (var j = 0; j < swatches.length; j++) swatches[j].classList.remove('selected');
        this.classList.add('selected');
        onPick(this.getAttribute('data-color'));
      });
    }
  }
  function selectSwatch(containerId, color) {
    var box = byId(containerId);
    if (!box) return;
    var swatches = box.querySelectorAll('.color-swatch');
    for (var i = 0; i < swatches.length; i++) {
      swatches[i].classList.toggle('selected', swatches[i].getAttribute('data-color') === color);
    }
  }

  async function initAdmin() {
    if (!user || user.role !== 'admin') {
      byId('adminBox').innerHTML = '<div class="card"><p>Admin access required. <a href="login.html?next=admin.html">Log in as admin</a>.</p>' +
        '<p class="note-text">Demo admin: admin@shopzone.com / Admin@123</p></div>';
      return;
    }
    bindSwatches('colorChoices', function (c) { productColor = c; });
    bindSwatches('catColorChoices', function (c) { categoryColor = c; });
    try {
      await loadAdminStats();
      await loadCategories();
      await loadAdminProducts();
      await loadAdminOrders();
      bindAdminForms();
    } catch (err) { message('adminMsg', err.message, false); }
  }

  async function loadAdminStats() {
    var s = await api('/api/stats');
    var cards = [
      ['🗂️', 'tint-blue', s.categories, 'Categories'],
      ['🛍️', 'tint-green', s.products, 'Products'],
      ['📦', 'tint-orange', s.orders, 'Orders placed'],
      ['⚠️', 'tint-pink', s.lowStock, 'Low stock items (≤ 5)'],
    ];
    byId('statsGrid').innerHTML = cards.map(function (c) {
      return '<div class="stat-card"><div class="stat-icon ' + c[1] + '">' + c[0] +
        '</div><div><strong>' + c[2] + '</strong><small>' + c[3] + '</small></div></div>';
    }).join('');
  }

  async function loadCategories() {
    categories = (await api('/api/categories')).categories;
    var current = byId('productCategory').value;
    byId('productCategory').innerHTML = categories.map(function (c) {
      return '<option value="' + c.id + '">' + esc(c.name) + ' (' + c.productCount + ')</option>';
    }).join('');
    if (current) byId('productCategory').value = current;
  }

  async function loadAdminProducts() {
    var data = await api('/api/products');
    var html = '<table><thead><tr><th>ID</th><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Action</th></tr></thead><tbody>';
    data.products.forEach(function (p) {
      html += '<tr><td>' + p.id + '</td><td><strong>' + esc(p.icon) + ' ' + esc(p.name) +
        '</strong></td><td>' + esc(p.category) + '</td><td>' + money(p.price) + '</td><td>' +
        stockPill(p.stock) + '</td><td>' +
        '<button class="btn btn-outline btn-small edit-product" data-id="' + p.id + '">Edit</button> ' +
        '<button class="btn btn-danger btn-small delete-product" data-id="' + p.id + '">Delete</button></td></tr>';
    });
    byId('adminProductList').innerHTML = html + '</tbody></table>';
    var edits = document.querySelectorAll('.edit-product');
    for (var i = 0; i < edits.length; i++) edits[i].addEventListener('click', function () {
      var p = data.products.find(function (row) { return row.id === Number(this.getAttribute('data-id')); }, this);
      if (!p) return;
      byId('productId').value = p.id;
      byId('productName').value = p.name;
      byId('productCategory').value = p.category_id;
      byId('productPrice').value = p.price;
      byId('productStock').value = p.stock;
      byId('productDescription').value = p.description;
      byId('productIcon').value = p.icon;
      byId('productFeatures').value = p.features.join('\n');
      productColor = accentFromThumb(p.thumb_class);
      selectSwatch('colorChoices', productColor);
      byId('productFormTitle').textContent = 'Edit product #' + p.id;
      byId('productForm').scrollIntoView({ behavior: 'smooth' });
    });
    var dels = document.querySelectorAll('.delete-product');
    for (var j = 0; j < dels.length; j++) dels[j].addEventListener('click', async function () {
      if (!confirm('Delete this product?')) return;
      try {
        await api('/api/admin/products/' + this.getAttribute('data-id'), { method: 'DELETE' });
        toast('Product deleted', true);
        loadAdminProducts(); loadCategories(); loadAdminStats();
      } catch (err) { toast(err.message, false); }
    });
  }

  async function loadAdminOrders() {
    var data = await api('/api/orders?all=1');
    var html = '<table><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th></tr></thead><tbody>';
    data.orders.forEach(function (o) {
      var count = o.items.reduce(function (s, i) { return s + i.quantity; }, 0);
      html += '<tr><td>#' + o.id + '</td><td>' + esc(o.customerName) + '<br><span class="note-text">' +
        esc(o.customerEmail) + '</span></td><td>' + count + '</td><td>' + money(o.total) +
        '</td><td><select class="status-select" data-id="' + o.id + '">' +
        ['Placed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'].map(function (s) {
          return '<option ' + (s === o.status ? 'selected' : '') + '>' + s + '</option>';
        }).join('') + '</select></td></tr>';
    });
    if (!data.orders.length) html += '<tr><td colspan="5">No orders yet.</td></tr>';
    byId('adminOrderList').innerHTML = html + '</tbody></table>';
    var selects = document.querySelectorAll('.status-select');
    for (var i = 0; i < selects.length; i++) selects[i].addEventListener('change', async function () {
      try {
        await api('/api/orders/' + this.getAttribute('data-id'), {
          method: 'PATCH', body: JSON.stringify({ status: this.value }),
        });
        toast('Order status updated', true);
      } catch (err) { toast(err.message, false); }
    });
  }

  function bindAdminForms() {
    byId('productForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var id = byId('productId').value;
      var body = {
        name: byId('productName').value,
        categoryId: Number(byId('productCategory').value),
        price: Number(byId('productPrice').value),
        stock: Number(byId('productStock').value),
        description: byId('productDescription').value,
        icon: byId('productIcon').value,
        thumbClass: 'thumb-' + productColor,
        features: byId('productFeatures').value.split('\n'),
      };
      try {
        await api('/api/admin/products' + (id ? '/' + id : ''), {
          method: id ? 'PUT' : 'POST', body: JSON.stringify(body),
        });
        toast(id ? 'Product updated' : 'Product added', true);
        byId('productForm').reset();
        byId('productId').value = '';
        byId('productFormTitle').textContent = 'Add a new product';
        productColor = 'blue';
        selectSwatch('colorChoices', 'blue');
        loadAdminProducts(); loadCategories(); loadAdminStats();
      } catch (err) { message('adminMsg', err.message, false); }
    });

    byId('categoryForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var body = {
        name: byId('categoryName').value,
        description: byId('categoryDescription').value,
        icon: byId('categoryIcon').value,
        accent: categoryColor,
      };
      try {
        await api('/api/categories', { method: 'POST', body: JSON.stringify(body) });
        toast('Category added', true);
        byId('categoryForm').reset();
        categoryColor = 'blue';
        selectSwatch('catColorChoices', 'blue');
        loadCategories(); loadAdminStats();
      } catch (err) { message('adminMsg', err.message, false); }
    });
  }

  document.addEventListener('DOMContentLoaded', async function () {
    try { user = (await api('/api/auth/me')).user; } catch (e) { user = null; }
    renderNav();
    refreshCartBadge();
    var page = document.body.getAttribute('data-page');
    if (page === 'home') initHome();
    else if (page === 'categories') initCategories();
    else if (page === 'product') initProduct();
    else if (page === 'cart') initCart();
    else if (page === 'login') initLogin();
    else if (page === 'register') initRegister();
    else if (page === 'orders') initOrders();
    else if (page === 'admin') initAdmin();
  });
})();
