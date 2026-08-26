// ================================================================
// ORDERS
// ================================================================

var DASHBOARD_NOTIFICATION_SOUND_URL = "/static/audio/technology-new-notification-036-485897.mp3";

var orderPaginationState = {
  status: "",
  paymentStatus: "",
  paymentMethod: "",
  fulfillmentStatus: "",
  q: "",
  startDate: "",
  endDate: "",
  page: 1,
  limit: 5,
  total: 0,
  totalPages: 1
};

var orderFilterDebounceTimer = null;

var orderNotificationState = {
  initialized: false,
  seenIds: new Set(),
  expandedIds: new Set(),
  highlightedIds: new Set(),
  timer: null,
  audioEnabled: true,
  audioContext: null,
  audioElement: null,
  audioUnavailable: false,
  audioUnlockBound: false,
  pollMs: 10000,
  storageKey: "sukumba-dashboard-notification-sound",
  audioBlockedNoticeShown: false,
  browserNotificationStorageKey: "sukumba-dashboard-browser-notification",
  browserNotificationNoticeShown: false,
  visibilityCheckBound: false
};

function orderSafeText(value){
  if (typeof escHtml === "function") return escHtml(value || "");
  return String(value || "").replace(/[&<>"']/g, function(ch){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch];
  });
}

function orderSelectHtml(id, name, value, options){
  return '<select class="input order-inline-input" id="' + id + '-' + name + '">' + options.map(function(opt){
    var selected = String(value || '') === opt[0] ? ' selected' : '';
    return '<option value="' + orderSafeText(opt[0]) + '"' + selected + '>' + orderSafeText(opt[1]) + '</option>';
  }).join('') + '</select>';
}

function orderInputHtml(id, name, value, placeholder){
  return '<input class="input order-inline-input" id="' + id + '-' + name + '" value="' + orderSafeText(value || '') + '" placeholder="' + orderSafeText(placeholder || '') + '">';
}

function orderTextareaHtml(id, name, value, placeholder){
  return '<textarea class="input order-inline-input" id="' + id + '-' + name + '" rows="2" placeholder="' + orderSafeText(placeholder || '') + '">' + orderSafeText(value || '') + '</textarea>';
}

function orderFieldValue(id, name){
  var el = document.getElementById(id + '-' + name);
  return el ? el.value : '';
}

function orderPaymentMethod(order){
  var explicit = String((order && order.payment_method) || "").toLowerCase();
  if (explicit === "cod") return { code: 'COD', label: 'COD', className: 'order-payment-cod' };
  if (explicit === "transfer") return { code: 'TF', label: 'Transfer', className: 'order-payment-transfer' };
  if (explicit === "unknown") return { code: '-', label: 'Belum jelas', className: 'order-payment-unknown' };
  var notes = String((order && order.notes) || '').toLowerCase();
  var source = String((order && order.source) || '').toLowerCase();
  var joined = notes + ' ' + source;
  if (/\b(cod|bayar\s+di\s+tempat|cash\s+on\s+delivery)\b/i.test(joined)) {
    return { code: 'COD', label: 'COD', className: 'order-payment-cod' };
  }
  if (/\b(pembayaran\s*:\s*)?(tf|trf|transfer)|\b(bank|bca|bri|mandiri|bni)\b/i.test(joined)) {
    return { code: 'TF', label: 'Transfer', className: 'order-payment-transfer' };
  }
  return { code: '-', label: 'Belum jelas', className: 'order-payment-unknown' };
}

function orderPaymentMethodBadge(method){
  return '<span class="order-payment-method-badge ' + orderSafeText(method.className) + '">' + orderSafeText(method.code) + '</span>';
}

function orderPaymentStatusLabel(status){
  var labels = {
    unpaid: "Belum bayar",
    waiting_verification: "Menunggu verifikasi",
    paid: "Sudah bayar",
    rejected: "Ditolak"
  };
  return labels[status] || status || "-";
}

function orderPaymentProofBadge(status) {
  var labels = {pending: "Menunggu cek", valid: "Valid", invalid: "Tidak valid"};
  var classes = {pending: "badge badge-amber", valid: "badge badge-green", invalid: "badge badge-red"};
  return '<span class="' + (classes[status] || "badge badge-blue") + '">' + orderSafeText(labels[status] || status || "-") + '</span>';
}

function orderProofMediaHtml(proof) {
  if (!proof || !proof.media_url) return '<span class="order-proof-empty">Tanpa media</span>';
  if (typeof renderMedia === "function") {
    return renderMedia(proof.media_url, { previewModal: true, title: "Bukti pembayaran #" + proof.id });
  }
  return '<a class="order-proof-link" href="' + orderSafeText(proof.media_url) + '" target="_blank" rel="noopener">Lihat bukti</a>';
}

function cleanOrderDisplayValue(value){
  var text = String(value || '').trim();
  return text && text !== '-' ? text : '';
}

function parseOrderAuditJson(order){
  if (!order || !order.shipping_audit_json) return {};
  if (typeof order.shipping_audit_json === 'object') return order.shipping_audit_json || {};
  try {
    return JSON.parse(order.shipping_audit_json) || {};
  } catch (e) {
    return {};
  }
}

function renderOrderAudit(order) {
  var audit = parseOrderAuditJson(order);
  var rate = audit.rate || {};
  var warehouse = audit.warehouse || rate.warehouse || {};
  var items = [
    ['Subtotal Produk', cleanOrderDisplayValue(order.order_subtotal) || audit.subtotal_label],
    ['Ongkir RajaOngkir', cleanOrderDisplayValue(order.shipping_base) || audit.base_shipping_cost_label || rate.base_shipping_cost_label],
    ['Ongkir Final', cleanOrderDisplayValue(order.shipping_cost) || audit.shipping_cost_label || rate.shipping_cost_label],
    ['Fee COD Internal', cleanOrderDisplayValue(order.cod_fee) || audit.cod_fee_label],
    ['Gudang', cleanOrderDisplayValue(order.warehouse_name) || warehouse.name || rate.warehouse_name],
  ].filter(function(item){ return cleanOrderDisplayValue(item[1]); });
  if (!items.length) {
    if (cleanOrderDisplayValue(order.total)) {
      return '<div class="order-note-strip order-audit-strip"><span>Audit Total</span><strong>Belum tersedia untuk order ini. Biasanya order dibuat sebelum fitur audit aktif atau gateway belum restart.</strong></div>';
    }
    return '';
  }
  return '<div class="order-note-strip order-audit-strip"><span>Audit Total</span><strong>'
    + items.map(function(item){ return orderSafeText(item[0] + ': ' + item[1]); }).join(' | ')
    + '</strong></div>';
}

function renderOrderPaymentProofs(order) {
  var proofs = Array.isArray(order.payment_proofs) ? order.payment_proofs : [];
  var orderIdLabel = order && (order.public_order_id || order.id) ? String(order.public_order_id || order.id) : "-";
  if (!proofs.length) {
    return '<div class="order-proof-panel order-proof-empty-panel"><div><strong>Bukti Pembayaran</strong><span>Belum ada bukti transfer terhubung ke pesanan ini</span></div></div>';
  }
  return '<div class="order-proof-panel">'
    + '<div class="order-proof-panel-head"><div><strong>Bukti Pembayaran</strong><span>' + orderSafeText(String(order.payment_proof_count || proofs.length)) + ' bukti terhubung</span></div></div>'
    + proofs.map(function(proof){
      var pendingActions = proof.status === "pending"
        ? '<div class="order-proof-actions"><button class="btn btn-primary btn-xs" type="button" data-proof-id="' + orderSafeText(proof.id) + '" data-proof-status="valid">Valid</button><button class="btn btn-danger btn-xs" type="button" data-proof-id="' + orderSafeText(proof.id) + '" data-proof-status="invalid">Tidak valid</button></div>'
        : '';
      return '<div class="order-proof-item">'
        + '<div class="order-proof-thumb">' + orderProofMediaHtml(proof) + '</div>'
        + '<div class="order-proof-copy"><div class="order-proof-title">#' + orderSafeText(orderIdLabel) + ' ' + orderPaymentProofBadge(proof.status) + '</div>'
        + '<div class="order-proof-meta">' + orderSafeText(proof.created_at || "-") + (proof.amount ? ' · ' + orderSafeText(proof.amount) : '') + '</div>'
        + (proof.caption ? '<div class="order-proof-caption">' + orderSafeText(proof.caption) + '</div>' : '')
        + (proof.reviewer_note ? '<div class="order-proof-note">' + orderSafeText(proof.reviewer_note) + '</div>' : '')
        + pendingActions
        + '</div></div>';
    }).join('')
    + '</div>';
}

function orderFilterValue(id){
  var el = document.getElementById(id);
  return el ? el.value.trim() : "";
}

function syncOrderFilterState(){
  orderPaginationState.q = orderFilterValue("order-search");
  orderPaginationState.paymentStatus = orderFilterValue("order-payment-filter");
  orderPaginationState.paymentMethod = orderFilterValue("order-payment-method-filter");
  orderPaginationState.fulfillmentStatus = orderFilterValue("order-fulfillment-filter");
  orderPaginationState.startDate = orderFilterValue("order-export-start");
  orderPaginationState.endDate = orderFilterValue("order-export-end");
}

function applyOrderFilters(){
  syncOrderFilterState();
  if (orderPaginationState.startDate && orderPaginationState.endDate && orderPaginationState.startDate > orderPaginationState.endDate) {
    toast("Tanggal mulai tidak boleh lebih besar dari tanggal akhir", "var(--red)");
    return;
  }
  loadOrders(orderPaginationState.status, null, 1);
}

function debounceOrderFilters(){
  window.clearTimeout(orderFilterDebounceTimer);
  orderFilterDebounceTimer = window.setTimeout(applyOrderFilters, 300);
}

function resetOrderFilters(){
  ["order-search", "order-payment-filter", "order-payment-method-filter", "order-fulfillment-filter", "order-export-status", "order-export-start", "order-export-end"].forEach(function(id){
    var el = document.getElementById(id);
    if (el) el.value = "";
  });
  applyOrderFilters();
}

function bindOrderFilters(){
  var search = document.getElementById("order-search");
  var payment = document.getElementById("order-payment-filter");
  var fulfillment = document.getElementById("order-fulfillment-filter");
  var paymentMethod = document.getElementById("order-payment-method-filter");
  var startDate = document.getElementById("order-export-start");
  var endDate = document.getElementById("order-export-end");
  if (search && !search.dataset.orderFilterBound) {
    search.dataset.orderFilterBound = "1";
    search.addEventListener("input", debounceOrderFilters);
  }
  [payment, paymentMethod, fulfillment, startDate, endDate].forEach(function(el){
    if (!el || el.dataset.orderFilterBound) return;
    el.dataset.orderFilterBound = "1";
    el.addEventListener("change", applyOrderFilters);
  });
}

function appendActiveOrderFilters(params){
  syncOrderFilterState();
  if (orderPaginationState.q) params.set("q", orderPaginationState.q);
  if (orderPaginationState.paymentStatus) params.set("payment_status", orderPaginationState.paymentStatus);
  if (orderPaginationState.paymentMethod) params.set("payment_method", orderPaginationState.paymentMethod);
  if (orderPaginationState.fulfillmentStatus) params.set("fulfillment_status", orderPaginationState.fulfillmentStatus);
  if (orderPaginationState.startDate) params.set("start_date", orderPaginationState.startDate);
  if (orderPaginationState.endDate) params.set("end_date", orderPaginationState.endDate);
}


function renderOrderPagination(meta){
  var host = document.getElementById("orders-pagination");
  if (!host) return;
  meta = meta || {};
  orderPaginationState.page = meta.page || orderPaginationState.page || 1;
  orderPaginationState.total = meta.total || 0;
  orderPaginationState.totalPages = meta.total_pages || 1;

  var start = orderPaginationState.total ? ((orderPaginationState.page - 1) * orderPaginationState.limit) + 1 : 0;
  var end = Math.min(orderPaginationState.page * orderPaginationState.limit, orderPaginationState.total);
  host.innerHTML = '<div class="orders-page-info">Menampilkan <strong>' + start + '-' + end + '</strong> dari <strong>' + orderPaginationState.total + '</strong> pesanan</div>'
    + '<div class="orders-page-actions">'
    + '<button class="btn btn-ghost btn-xs" type="button" data-order-page="prev"' + (meta.has_prev ? '' : ' disabled') + '>Sebelumnya</button>'
    + '<span class="orders-page-current">Halaman ' + orderPaginationState.page + ' / ' + orderPaginationState.totalPages + '</span>'
    + '<button class="btn btn-ghost btn-xs" type="button" data-order-page="next"' + (meta.has_next ? '' : ' disabled') + '>Berikutnya</button>'
    + '</div>';

  var prev = host.querySelector('[data-order-page="prev"]');
  var next = host.querySelector('[data-order-page="next"]');
  if (prev) prev.onclick = function(){ loadOrders(orderPaginationState.status, null, orderPaginationState.page - 1); };
  if (next) next.onclick = function(){ loadOrders(orderPaginationState.status, null, orderPaginationState.page + 1); };
}


function exportOrders(format){
  var status = document.getElementById("order-export-status");
  var start = document.getElementById("order-export-start");
  var end = document.getElementById("order-export-end");
  var exportStatus = status ? status.value : "";
  var startDate = start ? start.value : "";
  var endDate = end ? end.value : "";
  if (startDate && endDate && startDate > endDate) {
    toast("Tanggal mulai tidak boleh lebih besar dari tanggal akhir", "var(--red)");
    return;
  }
  format = format || "xlsx";
  var params = new URLSearchParams();
  params.set("format", format);
  if (exportStatus) params.set("status", exportStatus);
  appendActiveOrderFilters(params);
  if (startDate) params.set("start_date", startDate);
  if (endDate) params.set("end_date", endDate);
  var url = "/api/orders/export" + (params.toString() ? "?" + params.toString() : "");
  window.location.href = url;
  toast(format === "csv" ? "Export CSV sedang disiapkan" : "Export Excel sedang disiapkan");
}


function orderConfirm(options){
  options = options || {};
  return new Promise(function(resolve){
    var existing = document.getElementById("order-confirm-overlay");
    if (existing) existing.remove();

    var overlay = document.createElement("div");
    overlay.id = "order-confirm-overlay";
    overlay.className = "ai-confirm-overlay";
    overlay.innerHTML = '<div class="ai-confirm-dialog order-confirm-dialog" role="dialog" aria-modal="true">'
      + '<div class="order-confirm-head">'
      + '<div class="modal-title order-confirm-title">' + orderSafeText(options.title || "Konfirmasi") + '</div>'
      + '<button class="order-confirm-close" type="button" data-confirm="no" aria-label="Tutup">&times;</button>'
      + '</div>'
      + '<p class="order-confirm-message">' + orderSafeText(options.message || "Lanjutkan aksi ini?") + '</p>'
      + '<div class="order-confirm-actions">'
      + '<button class="btn btn-ghost" type="button" data-confirm="no">' + orderSafeText(options.cancelText || "Batal") + '</button>'
      + '<button class="btn btn-primary" type="button" data-confirm="yes">' + orderSafeText(options.okText || "Ya") + '</button>'
      + '</div>'
      + '</div>';

    function close(value){
      overlay.remove();
      resolve(value);
    }

    document.body.appendChild(overlay);
    overlay.querySelectorAll('[data-confirm="no"]').forEach(function(btn){
      btn.onclick = function(){ close(false); };
    });
    overlay.querySelector('[data-confirm="yes"]').onclick = function(){ close(true); };
    overlay.addEventListener("click", function(event){
      if (event.target === overlay) close(false);
    });
    document.addEventListener("keydown", function onKey(event){
      if (!document.getElementById("order-confirm-overlay")) return document.removeEventListener("keydown", onKey);
      if (event.key === "Escape") close(false);
      if (event.key === "Enter") close(true);
    });
    window.setTimeout(function(){
      var btn = overlay.querySelector('[data-confirm="yes"]');
      if (btn) btn.focus();
    }, 0);
  });
}



function loadDashboardSoundPreference(){
  try {
    var saved = localStorage.getItem(orderNotificationState.storageKey);
    if (saved === "0") orderNotificationState.audioEnabled = false;
    if (saved === "1") orderNotificationState.audioEnabled = true;
  } catch (e) {}
}

function saveDashboardSoundPreference(enabled){
  try { localStorage.setItem(orderNotificationState.storageKey, enabled ? "1" : "0"); } catch (e) {}
}

function saveDashboardBrowserNotificationPreference(enabled){
  try { localStorage.setItem(orderNotificationState.browserNotificationStorageKey, enabled ? "1" : "0"); } catch (e) {}
}

function dashboardBrowserNotificationEnabled(){
  if (!("Notification" in window)) return false;
  try {
    return localStorage.getItem(orderNotificationState.browserNotificationStorageKey) === "1" && Notification.permission === "granted";
  } catch (e) {
    return Notification.permission === "granted";
  }
}

function requestDashboardNotificationPermission(){
  if (!("Notification" in window)) return Promise.resolve(false);
  if (Notification.permission === "granted") {
    saveDashboardBrowserNotificationPreference(true);
    return Promise.resolve(true);
  }
  if (Notification.permission === "denied") {
    if (typeof toast === "function") toast("Izin notifikasi browser diblokir. Aktifkan dari pengaturan browser.", "error");
    return Promise.resolve(false);
  }
  return Notification.requestPermission().then(function(permission){
    var enabled = permission === "granted";
    saveDashboardBrowserNotificationPreference(enabled);
    if (!enabled && typeof toast === "function") toast("Izin notifikasi browser belum aktif", "error");
    return enabled;
  });
}

function showDashboardBrowserNotification(options){
  options = options || {};
  if (!dashboardBrowserNotificationEnabled()) return;
  if (document.visibilityState === "visible" && document.hasFocus()) return;
  try {
    var notification = new Notification(options.title || "Notifikasi Sukumba", {
      body: options.body || "",
      tag: options.tag || "sukumba-dashboard",
      renotify: true,
      icon: "/static/uploads/LOGO-CLOSINGIN-AI.png"
    });
    notification.onclick = function(){
      window.focus();
      if (options.section && typeof showSection === "function") showSection(options.section);
      notification.close();
    };
    window.setTimeout(function(){ notification.close(); }, 15000);
  } catch (e) {
    if (!orderNotificationState.browserNotificationNoticeShown && typeof toast === "function") {
      orderNotificationState.browserNotificationNoticeShown = true;
      toast("Notifikasi browser belum bisa ditampilkan", "error");
    }
  }
}

function notifyDashboardSoundBlocked(){
  if (orderNotificationState.audioBlockedNoticeShown) return;
  orderNotificationState.audioBlockedNoticeShown = true;
  if (typeof toast === "function") {
    toast("Klik tombol Aktifkan Suara di Pengaturan agar notifikasi bisa berbunyi", "error");
  }
}

function updateOrderBadgeFromList(orders){
  var b = document.getElementById("new-order-count");
  if (!b) return;
  var nc = orders.filter(function(o){ return o.status === "new"; }).length;
  b.textContent = nc;
  b.style.display = nc ? "inline" : "none";
}

function dashboardNotificationSoundUrl(){
  return DASHBOARD_NOTIFICATION_SOUND_URL + "?v=" + Date.now();
}

function updateOrderSoundButton(label){
  var btn = document.getElementById("order-sound-toggle");
  if (!btn) return;
  btn.classList.toggle("active", orderNotificationState.audioEnabled);
  btn.setAttribute("aria-pressed", orderNotificationState.audioEnabled ? "true" : "false");
  var text = btn.querySelector(".order-sound-text");
  if (text) text.textContent = label || (orderNotificationState.audioEnabled ? "Suara Aktif" : "Aktifkan Suara");
  btn.title = orderNotificationState.audioEnabled ? "Suara notifikasi pesanan dan pembayaran aktif" : "Aktifkan suara notifikasi pesanan dan pembayaran";
}

function getOrderAudioContext(){
  if (!orderNotificationState.audioContext) {
    var AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    orderNotificationState.audioContext = new AudioCtor();
  }
  return orderNotificationState.audioContext;
}

function getDashboardNotificationAudio(){
  if (!orderNotificationState.audioElement) {
    var audio = new Audio(dashboardNotificationSoundUrl());
    audio.preload = "auto";
    audio.volume = 0.85;
    audio.addEventListener("error", function(){
      orderNotificationState.audioUnavailable = true;
    });
    orderNotificationState.audioElement = audio;
  }
  return orderNotificationState.audioElement;
}

function playFallbackNotificationTone(){
  var ctx = getOrderAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") ctx.resume().catch(function(){});

  var now = ctx.currentTime;
  [
    {freq: 880, start: 0, duration: 0.12},
    {freq: 1175, start: 0.13, duration: 0.22}
  ].forEach(function(note){
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(note.freq, now + note.start);
    gain.gain.setValueAtTime(0.0001, now + note.start);
    gain.gain.exponentialRampToValueAtTime(0.55, now + note.start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + note.start);
    osc.stop(now + note.start + note.duration + 0.02);
  });
}

function unlockOrderAudio(){
  var ctx = getOrderAudioContext();
  if (ctx && ctx.state === "suspended") ctx.resume().catch(function(){});

  var audio = getDashboardNotificationAudio();
  if (!audio || orderNotificationState.audioUnavailable) return;
  audio.muted = true;
  audio.currentTime = 0;
  audio.play().then(function(){
    audio.pause();
    audio.currentTime = 0;
    audio.muted = false;
  }).catch(function(){
    audio.muted = false;
  });
}

function autoUnlockOrderAudio(){
  if (!orderNotificationState.audioEnabled) return;
  orderNotificationState.audioBlockedNoticeShown = false;
  unlockOrderAudio();
  document.removeEventListener("pointerdown", autoUnlockOrderAudio, true);
  document.removeEventListener("keydown", autoUnlockOrderAudio, true);
  document.removeEventListener("touchstart", autoUnlockOrderAudio, true);
  orderNotificationState.audioUnlockBound = false;
}

function bindOrderAudioAutoUnlock(){
  if (orderNotificationState.audioUnlockBound) return;
  orderNotificationState.audioUnlockBound = true;
  document.addEventListener("pointerdown", autoUnlockOrderAudio, true);
  document.addEventListener("keydown", autoUnlockOrderAudio, true);
  document.addEventListener("touchstart", autoUnlockOrderAudio, true);
}

function playDashboardNotificationSound(){
  if (!orderNotificationState.audioEnabled) return Promise.resolve();

  var audio = getDashboardNotificationAudio();
  if (audio && !orderNotificationState.audioUnavailable) {
    var clip = audio.cloneNode(true);
    clip.volume = audio.volume;
    clip.currentTime = 0;
    return clip.play().catch(function(err){
      playFallbackNotificationTone();
      notifyDashboardSoundBlocked();
      throw err;
    });
  }

  playFallbackNotificationTone();
  notifyDashboardSoundBlocked();
  return Promise.reject(new Error("Audio notifikasi belum tersedia"));
}

function playOrderNotificationSound(){
  return playDashboardNotificationSound();
}

function enableOrderSound(){
  orderNotificationState.audioElement = null;
  orderNotificationState.audioBlockedNoticeShown = false;
  orderNotificationState.audioUnavailable = false;
  unlockOrderAudio();
  orderNotificationState.audioEnabled = true;
  updateOrderSoundButton("Memutar...");
  requestDashboardNotificationPermission();
  playDashboardNotificationSound().then(function(){
    saveDashboardSoundPreference(true);
    updateOrderSoundButton("Suara Aktif");
    toast("Suara notifikasi aktif");
  }).catch(function(){
    updateOrderSoundButton("Coba Lagi");
    toast("Audio notifikasi belum bisa diputar. Refresh halaman lalu klik lagi.");
  });
}

function ensureOrderAlertHost(){
  var host = document.getElementById("order-alert-host");
  if (host) return host;
  host = document.createElement("div");
  host.id = "order-alert-host";
  host.className = "order-alert-host";
  document.body.appendChild(host);
  return host;
}

function showOrderVisualAlert(order){
  var host = ensureOrderAlertHost();
  var displayId = order.public_order_id || order.id;
  var node = document.createElement("div");
  node.className = "order-alert";
  node.innerHTML = '<div class="order-alert-signal"><span></span></div>'
    + '<div class="order-alert-copy">'
    + '<strong>Pesanan baru masuk</strong>'
    + '<span>#' + orderSafeText(displayId) + ' - ' + orderSafeText(order.user_name || "Customer") + '</span>'
    + '</div>'
    + '<button class="btn btn-primary btn-xs" type="button">Lihat</button>'
    + '<button class="order-alert-close" type="button" aria-label="Tutup">&times;</button>';

  node.querySelector(".btn").onclick = function(){
    if (typeof showSection === "function") showSection("orders");
    node.remove();
  };
  node.querySelector(".order-alert-close").onclick = function(){
    node.remove();
  };
  host.prepend(node);
  window.setTimeout(function(){ node.remove(); }, 12000);
}

function markOrderHighlighted(orderId){
  orderNotificationState.highlightedIds.add(String(orderId));
  window.setTimeout(function(){
    orderNotificationState.highlightedIds.delete(String(orderId));
    var card = document.querySelector('[data-order-card-id="' + String(orderId) + '"]');
    if (card) card.classList.remove("order-card-new");
  }, 30000);
}

function handleIncomingOrders(orders){
  if (!Array.isArray(orders)) return;
  updateOrderBadgeFromList(orders);

  if (!orderNotificationState.initialized) {
    orders.forEach(function(order){
      orderNotificationState.seenIds.add(String(order.id));
    });
    orderNotificationState.initialized = true;
    return;
  }

  var incoming = orders.filter(function(order){
    return !orderNotificationState.seenIds.has(String(order.id));
  });

  incoming.forEach(function(order){
    orderNotificationState.seenIds.add(String(order.id));
    markOrderHighlighted(order.id);
    showOrderVisualAlert(order);
  });

  if (incoming.length) {
    playOrderNotificationSound().catch(function(err){
      console.warn("Gagal memutar suara order:", err);
    });
    showDashboardBrowserNotification({
      title: incoming.length === 1 ? "Pesanan baru masuk" : incoming.length + " pesanan baru masuk",
      body: incoming.length === 1 ? "#" + (incoming[0].public_order_id || incoming[0].id) + " - " + (incoming[0].user_name || "Customer") : "Buka dashboard untuk melihat detail pesanan.",
      tag: "sukumba-order-" + incoming.map(function(order){ return order.id; }).join("-"),
      section: "orders"
    });
    toast(incoming.length === 1 ? "Pesanan baru masuk" : incoming.length + " pesanan baru masuk");
    var activeOrders = document.getElementById("section-orders");
    if (activeOrders && activeOrders.classList.contains("active")) {
      loadOrders(orderPaginationState.status, null, orderPaginationState.page);
    }
  }
}

async function checkNewOrdersForNotification(){
  try {
    var orders = await (await fetch("/api/orders?status=new")).json();
    handleIncomingOrders(orders);
  } catch (err) {
    console.warn("Gagal memeriksa order baru:", err);
  }
}

function startOrderNotifications(){
  loadDashboardSoundPreference();
  updateOrderSoundButton();
  bindOrderAudioAutoUnlock();
  checkNewOrdersForNotification();
  if (!orderNotificationState.visibilityCheckBound) {
    orderNotificationState.visibilityCheckBound = true;
    document.addEventListener("visibilitychange", function(){
      if (document.visibilityState === "visible") checkNewOrdersForNotification();
    });
  }
  if (orderNotificationState.timer) return;
  orderNotificationState.timer = window.setInterval(checkNewOrdersForNotification, orderNotificationState.pollMs);
}

function toggleOrderExpand(orderId){
  var key = String(orderId);
  var card = document.querySelector('[data-order-card-id="' + key + '"]');
  if (!card) return;
  var expanded = !card.classList.contains("order-card-expanded");
  card.classList.toggle("order-card-expanded", expanded);
  if (expanded) orderNotificationState.expandedIds.add(key);
  else orderNotificationState.expandedIds.delete(key);
}


function closeOrderEditModal(){
  var overlay = document.getElementById("order-edit-overlay");
  if (overlay) overlay.remove();
}

async function confirmCloseOrderEditModal(){
  var ok = await orderConfirm({
    title: "Batalkan Edit?",
    message: "Perubahan yang belum disimpan akan hilang. Tutup modal edit pesanan?",
    okText: "Tutup",
    cancelText: "Lanjut Edit"
  });
  if (ok) closeOrderEditModal();
}

function openOrderEditModal(orderId){
  var order = (window.currentOrders || []).find(function(item){ return Number(item.id) === Number(orderId); });
  if (!order) return toast("Order tidak ditemukan", "var(--red)");
  closeOrderEditModal();
  var overlay = document.createElement("div");
  overlay.id = "order-edit-overlay";
  overlay.className = "ai-confirm-overlay";
  overlay.innerHTML = '<div class="ai-confirm-dialog order-edit-dialog" role="dialog" aria-modal="true">'
    + '<div class="order-confirm-head">'
    + '<div><div class="modal-title order-confirm-title">Edit Pesanan</div><div class="order-edit-sub">#' + orderSafeText(order.public_order_id || order.id) + ' - ' + orderSafeText(order.user_name || "Customer") + '</div></div>'
    + '<button class="order-confirm-close" type="button" data-order-edit-close aria-label="Tutup">&times;</button>'
    + '</div>'
    + '<div class="order-edit-body">'
    + '<div class="order-form-grid order-edit-grid">'
    + '<div class="order-field"><div class="order-field-label">Order</div>'+orderSelectHtml(order.id, "status", order.status || "new", [["new","Baru"],["process","Proses"],["done","Selesai"],["cancelled","Batal"]])+'</div>'
    + '<div class="order-field"><div class="order-field-label">Pembayaran</div>'+orderSelectHtml(order.id, "payment_status", order.payment_status || "unpaid", [["unpaid","Belum bayar"],["waiting_verification","Menunggu verifikasi"],["paid","Sudah bayar"],["rejected","Ditolak"]])+'</div>'
    + '<div class="order-field"><div class="order-field-label">Metode Pembayaran</div>'+orderSelectHtml(order.id, "payment_method", order.payment_method || orderPaymentMethod(order).code.toLowerCase().replace("tf", "transfer").replace("-", "unknown"), [["unknown","Belum jelas"],["cod","COD"],["transfer","Transfer"]])+'</div>'
    + '<div class="order-field"><div class="order-field-label">Pengiriman</div>'+orderSelectHtml(order.id, "fulfillment_status", order.fulfillment_status || "pending", [["pending","Pending"],["packed","Dikemas"],["shipped","Dikirim"],["delivered","Diterima"],["cancelled","Batal"],["complaint","Komplain"]])+'</div>'
    + '<div class="order-field"><div class="order-field-label">Kurir</div>'+orderInputHtml(order.id, "courier", order.courier || "", "JNE/J&T")+'</div>'
    + '<div class="order-field"><div class="order-field-label">Layanan</div>'+orderInputHtml(order.id, "shipping_service", order.shipping_service || "", "REG/EZ")+'</div>'
    + '<div class="order-field"><div class="order-field-label">Nomor Resi</div>'+orderInputHtml(order.id, "tracking_number", order.tracking_number || "", "Nomor resi")+'</div>'
    + '</div>'
    + '<div class="order-note-field"><div class="order-field-label">Catatan Internal</div>'+orderTextareaHtml(order.id, "admin_note", order.admin_note || "", "Catatan internal untuk admin")+'</div>'
    + '</div>'
    + '<div class="order-edit-actions">'
    + '<button class="btn btn-ghost" type="button" data-order-edit-close>Batal</button>'
    + '<button class="btn btn-ghost" type="button" data-order-edit-notify>Kirim Resi WA</button>'
    + '<button class="btn btn-danger" type="button" data-order-edit-delete>Hapus</button>'
    + '<button class="btn btn-primary" type="button" data-order-edit-save>Simpan Status</button>'
    + '</div>'
    + '</div>';
  document.body.appendChild(overlay);
  overlay.querySelectorAll('[data-order-edit-close]').forEach(function(btn){
    btn.onclick = btn.classList.contains("order-confirm-close") ? closeOrderEditModal : confirmCloseOrderEditModal;
  });
  overlay.querySelector('[data-order-edit-save]').onclick = function(){ saveOrderDetail(order.id); };
  overlay.querySelector('[data-order-edit-notify]').onclick = function(){ notifyOrderShipping(order.id); };
  overlay.querySelector('[data-order-edit-delete]').onclick = function(){ deleteOrder(order.id); };
  overlay.querySelectorAll('[data-proof-id][data-proof-status]').forEach(function(btn){
    btn.onclick = function(event){
      updateOrderPaymentProof(parseInt(this.dataset.proofId), this.dataset.proofStatus);
    };
  });
  overlay.addEventListener("click", function(event){ if (event.target === overlay) closeOrderEditModal(); });
  document.addEventListener("keydown", function onKey(event){
    if (!document.getElementById("order-edit-overlay")) return document.removeEventListener("keydown", onKey);
    if (event.key === "Escape") closeOrderEditModal();
  });
}

async function loadOrders(status, tabEl, page){
  bindOrderFilters();
  syncOrderFilterState();
  if (typeof status === "string") orderPaginationState.status = status;
  status = typeof status === "string" ? status : orderPaginationState.status;
  if (tabEl) {
    document.querySelectorAll("#section-orders .filter-tab").forEach(function(t){ t.classList.remove("active"); });
    tabEl.classList.add("active");
    orderPaginationState.page = 1;
    var exportStatus = document.getElementById("order-export-status");
    if (exportStatus) exportStatus.value = status || "";
  }
  orderPaginationState.page = Math.max(page || orderPaginationState.page || 1, 1);
  var params = new URLSearchParams({paginated: "1", page: String(orderPaginationState.page), limit: String(orderPaginationState.limit)});
  if (status) params.set("status", status);
  appendActiveOrderFilters(params);
  var payload = await (await fetch("/api/orders?" + params.toString())).json();
  var orders = Array.isArray(payload) ? payload : (payload.items || []);
  if (!Array.isArray(payload) && !orders.length && payload.total > 0 && orderPaginationState.page > 1) {
    return loadOrders(status, null, orderPaginationState.page - 1);
  }
  updateOrderBadgeFromList(orders);
  if (!Array.isArray(payload)) renderOrderPagination(payload);
  document.getElementById("orders-empty").style.display = orders.length ? "none" : "block";
  var list = document.getElementById("orders-list");
  window.currentOrders = orders;
  list.innerHTML = "";
  function formatDateTime(str) {
    if (!str || str === "-") return "-";
    var isoStr = str.replace(" ", "T");
    if (isoStr.length === 19 && !isoStr.endsWith("Z")) isoStr += "Z";
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) return str;
    var formatter = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    });
    var parts = formatter.formatToParts(d), p = {};
    parts.forEach(part => { p[part.type] = part.value; });
    if (p.day && p.month && p.year && p.hour && p.minute) {
      return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute} WIB`;
    }
    return formatter.format(d).replace(/\//g, '-').replace(/\./g, ':').replace(',', '') + " WIB";
  }

  orders.forEach(function(o){
    var displayId = o.public_order_id || o.id;
    var statusBadges = {new:'<span class="badge badge-blue">Baru</span>', process:'<span class="badge badge-amber">Proses</span>', done:'<span class="badge badge-green">Selesai</span>', cancelled:'<span class="badge badge-red">Batal</span>'};
    var fulfillmentBadges = {pending:'<span class="badge badge-blue">Pending</span>', packed:'<span class="badge badge-amber">Dikemas</span>', shipped:'<span class="badge badge-green">Dikirim</span>', delivered:'<span class="badge badge-green">Diterima</span>', cancelled:'<span class="badge badge-red">Batal</span>', complaint:'<span class="badge badge-red">Komplain</span>'};
    var paymentMethod = orderPaymentMethod(o);
    var waDigits = String(o.user_number || "").replace(/\D/g, "");
    var phoneDigits = String(o.phone || "").replace(/\D/g, "");
    var phoneDetailTile = (o.phone && phoneDigits && phoneDigits !== waDigits)
      ? '<div class="order-info-tile order-address-wide"><div class="order-field-label">Telepon Alternatif</div><div class="order-field-value">'+orderSafeText(o.phone || "-")+'</div></div>'
      : '';
    var addressTileClass = " order-address-wide";
    var div = document.createElement("div");
    div.className = "order-card";
    if (orderNotificationState.highlightedIds.has(String(o.id))) div.classList.add("order-card-new");
    div.setAttribute("data-order-card-id", o.id);
    var isExpanded = orderNotificationState.expandedIds.has(String(o.id));
    if (isExpanded) div.classList.add("order-card-expanded");
    div.innerHTML = '<div class="order-header-new">'
      + '<div class="order-user-info">'
      + '<div class="order-avatar">' + orderSafeText(o.user_name ? o.user_name.charAt(0).toUpperCase() : "?") + '</div>'
      + '<div>'
      + '<div class="order-customer-name-new">'+orderSafeText(o.user_name || "Unknown")+'</div>'
      + '<div class="order-meta-new"><span class="order-id-new">#'+orderSafeText(displayId)+'</span> &bull; '+orderSafeText(formatDateTime(o.timestamp))+'</div>'
      + '</div>'
      + '</div>'
      + '<div class="order-status-actions">'
      + '<span class="badge '+(o.payment_status === 'paid' ? 'badge-green' : 'badge-amber')+'">'+orderSafeText(orderPaymentStatusLabel(o.payment_status || "unpaid"))+'</span>'
      + '<div id="oa-'+o.id+'" class="order-action-container"></div>'
      + '</div>'
      + '</div>'
      + '<div class="order-details-grid">'
      + '<div class="order-detail-item"><div class="order-detail-label">Produk</div><div class="order-detail-value">'+orderSafeText(o.product || "-")+' <span class="order-qty">x'+orderSafeText(o.quantity || 1)+'</span></div></div>'
      + '<div class="order-detail-item"><div class="order-detail-label">Total Bayar</div><div class="order-detail-value order-total-highlight">'+orderSafeText(o.total || "-")+'</div></div>'
      + '<div class="order-detail-item"><div class="order-detail-label">WhatsApp</div><div class="order-detail-value">'+orderSafeText(o.user_number || "-")+'</div></div>'
      + '</div>'
      + '<div class="order-collapse-body">'
      + '<div class="order-summary-grid-new">'
      + '<div class="order-info-tile-new order-address-tile-new'+addressTileClass+'"><div class="order-field-label-new">Alamat Kirim</div><div class="order-address-new">'+orderSafeText(o.address || "-")+'</div></div>'
      + (phoneDetailTile ? phoneDetailTile.replace('order-info-tile', 'order-info-tile-new').replace('order-field-label', 'order-field-label-new').replace('order-field-value', 'order-field-value-new') : '')
      + '</div>'
      + (cleanOrderDisplayValue(o.notes) ? '<div class="order-note-strip-new"><div class="order-field-label-new">Catatan Customer</div><div class="order-note-value">'+orderSafeText(o.notes)+'</div></div>' : "")
      + renderOrderAudit(o)
      + (o.last_status_notified_at ? '<div class="order-footer-new"><div class="order-notified-new">Resi terakhir dikirim: '+orderSafeText(o.last_status_notified_at)+'</div></div>' : '')
      + '</div>'
      + '<div class="order-expand-indicator"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg></div>';
    list.appendChild(div);
    div.onclick = function(event){
      if (event.target.closest("button, a, input, select, textarea, label, .media-thumb")) return;
      toggleOrderExpand(o.id);
    };
    var actions = document.getElementById("oa-"+o.id);
    var editBtn = document.createElement("button");
    editBtn.className = "btn btn-primary btn-xs"; editBtn.textContent = "Edit";
    editBtn.setAttribute("data-oid", o.id);
    editBtn.onclick = function(event){
      event.stopPropagation();
      openOrderEditModal(parseInt(this.dataset.oid));
    };
    actions.appendChild(editBtn);
    div.querySelectorAll('[data-proof-id][data-proof-status]').forEach(function(btn){
      btn.onclick = function(event){
        event.stopPropagation();
        updateOrderPaymentProof(parseInt(this.dataset.proofId), this.dataset.proofStatus);
      };
    });
  });
}
async function updateOrderPaymentProof(id, status){
  if (typeof updatePaymentProof === "function") {
    await updatePaymentProof(id, status, { skipReload: true });
  } else {
    var confirmed = await orderConfirm({
      title: "Validasi Pembayaran",
      message: "Ubah status bukti pembayaran ini?",
      okText: "Lanjutkan",
      cancelText: "Batal"
    });
    if (!confirmed) return;
    var note = "";
    if (status === "invalid") {
      note = await appPrompt({
        title: "Catatan Penolakan",
        message: "Tambahkan catatan agar CS tahu alasan bukti pembayaran ditolak.",
        placeholder: "Contoh: nominal tidak sesuai atau gambar kurang jelas",
        multiline: true,
        rows: 4,
        okText: "Simpan Catatan",
        cancelText: "Lewati"
      });
      if (note === null) note = "";
    }
    var res = await fetch("/api/payment-proofs/" + id, {
      method: "PUT",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({status: status, reviewer_note: note})
    });
    var data = await res.json().catch(function(){ return {}; });
    if (!res.ok || data.success === false) return toast(data.error || "Gagal validasi pembayaran", "var(--red)");
  }
  loadOrders(orderPaginationState.status, null, orderPaginationState.page);
}

async function updateOrder(id, status){
  await fetch("/api/orders/"+id, {method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify({status:status})});
  loadOrders(orderPaginationState.status, null, orderPaginationState.page); toast("Status pembayaran berhasil diperbarui", "success");
}
async function saveOrderDetail(id){
  var ok = await orderConfirm({
    title: "Simpan Status?",
    message: "Simpan perubahan status dan detail pesanan ini?",
    okText: "Simpan",
    cancelText: "Batal"
  });
  if(!ok) return;

  var payload = {
    status: orderFieldValue(id, "status"),
    payment_status: orderFieldValue(id, "payment_status"),
    payment_method: orderFieldValue(id, "payment_method"),
    fulfillment_status: orderFieldValue(id, "fulfillment_status"),
    courier: orderFieldValue(id, "courier"),
    shipping_service: orderFieldValue(id, "shipping_service"),
    tracking_number: orderFieldValue(id, "tracking_number"),
    admin_note: orderFieldValue(id, "admin_note")
  };
  var res = await fetch("/api/orders/"+id, {method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)});
  var data = await res.json().catch(function(){ return {}; });
  if (!res.ok || data.success === false) return toast(data.error || "Gagal menyimpan order", "var(--red)");
  closeOrderEditModal();
  loadOrders(orderPaginationState.status, null, orderPaginationState.page); toast("Status pesanan berhasil diperbarui", "success");
}
async function notifyOrderShipping(id){
  var ok = await orderConfirm({
    title: "Kirim Resi WA",
    message: "Kirim info resi pesanan ini ke WhatsApp customer?",
    okText: "Kirim Resi",
    cancelText: "Batal"
  });
  if(!ok) return;
  var res = await fetch("/api/orders/"+id+"/notify-shipping", {method:"POST", headers:{"Content-Type":"application/json"}});
  var data = await res.json().catch(function(){ return {}; });
  if (!res.ok || data.success === false) return toast(data.error || data.wa_error || "Gagal kirim resi", "var(--red)");
  closeOrderEditModal();
  loadOrders(orderPaginationState.status, null, orderPaginationState.page); toast("Resi dikirim ke WhatsApp");
}
async function deleteOrder(id){
  var ok = await orderConfirm({
    title: "Hapus Order",
    message: "Order ini akan dihapus dari daftar pesanan. Lanjutkan?",
    okText: "Hapus",
    cancelText: "Batal"
  });
  if(!ok) return;
  await fetch("/api/orders/"+id, {method:"DELETE"});
  closeOrderEditModal();
  loadOrders(orderPaginationState.status, null, orderPaginationState.page); toast("Order berhasil dihapus", "success");
}
