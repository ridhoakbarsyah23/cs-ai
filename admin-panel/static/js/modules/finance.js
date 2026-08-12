// ================================================================
// FINANCE / PAYMENT PROOFS
// ================================================================
var currentPaymentProofStatus = "";
var paymentPaginationState = {
  status: "",
  q: "",
  matchStatus: "",
  startDate: "",
  endDate: "",
  page: 1,
  limit: 5,
  total: 0,
  totalPages: 1
};
var paymentFilterDebounceTimer = null;

var paymentNotificationState = {
  initialized: false,
  seenIds: new Set(),
  expandedIds: new Set(),
  timer: null,
  pollMs: 10000
};



function paymentSafeText(value) {
  if (typeof escHtml === "function") return escHtml(value || "");
  return String(value || "").replace(/[&<>"']/g, function(ch){
    return {"&":"&amp;","<":"&lt;",">":"&gt;", "\"":"&quot;", "'":"&#39;"}[ch];
  });
}

function paymentReviewerNoteModal() {
  return new Promise(function(resolve) {
    var existing = document.getElementById("payment-note-overlay");
    if (existing) existing.remove();
    var overlay = document.createElement("div");
    overlay.id = "payment-note-overlay";
    overlay.className = "ai-confirm-overlay";
    overlay.innerHTML = '<div class="ai-confirm-dialog payment-note-dialog" role="dialog" aria-modal="true">'
      + '<div class="finance-confirm-head">'
      + '<div class="modal-title finance-confirm-title">Tandai Tidak Valid</div>'
      + '<button class="finance-confirm-close" type="button" data-payment-note="cancel" aria-label="Tutup">&times;</button>'
      + '</div>'
      + '<p class="finance-confirm-message">Tambahkan catatan singkat agar CS tahu alasan bukti pembayaran ditolak.</p>'
      + '<textarea class="input payment-note-input" rows="4" placeholder="Contoh: nominal tidak sesuai, rekening tujuan salah, atau gambar kurang jelas"></textarea>'
      + '<div class="finance-confirm-actions">'
      + '<button class="btn btn-ghost" type="button" data-payment-note="cancel">Batal</button>'
      + '<button class="btn btn-danger" type="button" data-payment-note="save">Tandai Tidak Valid</button>'
      + '</div>'
      + '</div>';
    function close(value) {
      overlay.remove();
      resolve(value);
    }
    document.body.appendChild(overlay);
    overlay.querySelectorAll('[data-payment-note="cancel"]').forEach(function(btn){
      btn.onclick = function(){ close(null); };
    });
    overlay.querySelector('[data-payment-note="save"]').onclick = function(){
      var input = overlay.querySelector(".payment-note-input");
      close(input ? input.value : "");
    };
    overlay.addEventListener("click", function(event){
      if (event.target === overlay) close(null);
    });
    document.addEventListener("keydown", function onKey(event){
      if (!document.getElementById("payment-note-overlay")) return document.removeEventListener("keydown", onKey);
      if (event.key === "Escape") close(null);
    });
    window.setTimeout(function(){
      var input = overlay.querySelector(".payment-note-input");
      if (input) input.focus();
    }, 0);
  });
}

function paymentStatusLabel(status) {
  return {pending: "Menunggu", valid: "Valid", invalid: "Tidak valid"}[status] || status || "-";
}

function paymentStatusConfirmMessage(status) {
  if (status === "valid") return "Bukti pembayaran akan ditandai valid dan sistem dapat mengirim notifikasi ke customer.";
  if (status === "invalid") return "Bukti pembayaran akan ditandai tidak valid. Setelah ini CS bisa menambahkan catatan alasan penolakan.";
  return "Bukti pembayaran akan dikembalikan ke status menunggu pengecekan.";
}

function paymentConfirmStatusChange(status) {
  return new Promise(function(resolve) {
    var existing = document.getElementById("payment-confirm-overlay");
    if (existing) existing.remove();

    var label = paymentStatusLabel(status);
    var isDanger = status === "invalid";
    var overlay = document.createElement("div");
    overlay.id = "payment-confirm-overlay";
    overlay.className = "ai-confirm-overlay";
    overlay.innerHTML = '<div class="ai-confirm-dialog payment-note-dialog" role="dialog" aria-modal="true">'
      + '<div class="finance-confirm-head">'
      + '<div class="modal-title finance-confirm-title">Konfirmasi Validasi</div>'
      + '<button class="finance-confirm-close" type="button" data-payment-confirm="no" aria-label="Tutup">&times;</button>'
      + '</div>'
      + '<p class="finance-confirm-message">Ubah status pembayaran menjadi <strong>' + paymentSafeText(label) + '</strong>?</p>'
      + '<p class="finance-confirm-message">' + paymentSafeText(paymentStatusConfirmMessage(status)) + '</p>'
      + '<div class="finance-confirm-actions">'
      + '<button class="btn btn-ghost" type="button" data-payment-confirm="no">Batal</button>'
      + '<button class="btn ' + (isDanger ? 'btn-danger' : 'btn-primary') + '" type="button" data-payment-confirm="yes">Ya, lanjutkan</button>'
      + '</div>'
      + '</div>';

    function close(value) {
      overlay.remove();
      resolve(value);
    }

    document.body.appendChild(overlay);
    overlay.querySelectorAll('[data-payment-confirm="no"]').forEach(function(btn){
      btn.onclick = function(){ close(false); };
    });
    overlay.querySelector('[data-payment-confirm="yes"]').onclick = function(){ close(true); };
    overlay.addEventListener("click", function(event){
      if (event.target === overlay) close(false);
    });
    document.addEventListener("keydown", function onKey(event){
      if (!document.getElementById("payment-confirm-overlay")) return document.removeEventListener("keydown", onKey);
      if (event.key === "Escape") close(false);
      if (event.key === "Enter") close(true);
    });
    window.setTimeout(function(){
      var btn = overlay.querySelector('[data-payment-confirm="yes"]');
      if (btn) btn.focus();
    }, 0);
  });
}

function paymentProofBadge(status) {
  var badges = {
    pending: '<span class="badge badge-amber">Menunggu cek</span>',
    valid: '<span class="badge badge-green">Valid</span>',
    invalid: '<span class="badge badge-red">Tidak valid</span>'
  };
  return badges[status] || '<span class="badge badge-blue">' + escHtml(status || "-") + "</span>";
}

function paymentProofOrderLabel(proof) {
  if (!proof.order_id) return '<span class="badge badge-red">Belum cocok order</span>';
  return '<span class="badge badge-blue">Order #' + escHtml(proof.public_order_id || proof.order_id) + "</span>";
}

function togglePaymentProofCard(id) {
  var key = String(id);
  var card = document.querySelector('[data-payment-proof-id="' + key + '"]');
  if (!card) return;
  var expanded = !card.classList.contains('finance-card-expanded');
  card.classList.toggle('finance-card-expanded', expanded);
  if (expanded) paymentNotificationState.expandedIds.add(key);
  else paymentNotificationState.expandedIds.delete(key);
  var button = card.querySelector('[data-payment-proof-toggle]');
  if (button) button.textContent = expanded ? 'Sembunyikan' : 'Lihat Detail';
}

function paymentFilterValue(id) {
  var el = document.getElementById(id);
  return el ? el.value.trim() : "";
}

function syncPaymentFilterState() {
  paymentPaginationState.q = paymentFilterValue("payment-proof-search");
  paymentPaginationState.matchStatus = paymentFilterValue("payment-proof-match");
  paymentPaginationState.startDate = paymentFilterValue("payment-proof-start");
  paymentPaginationState.endDate = paymentFilterValue("payment-proof-end");
}

function setPaymentMatchFilter(value) {
  var match = document.getElementById("payment-proof-match");
  if (match) match.value = value || "";
  applyPaymentFilters();
}

function updatePaymentSummary(summary) {
  summary = summary || {};
  var map = {
    "payment-summary-total": summary.total,
    "payment-summary-pending": summary.pending,
    "payment-summary-valid": summary.valid,
    "payment-summary-invalid": summary.invalid,
    "payment-summary-unmatched": summary.unmatched
  };
  Object.keys(map).forEach(function(id){
    var el = document.getElementById(id);
    if (el) el.textContent = String(map[id] || 0);
  });
}

function applyPaymentFilters() {
  syncPaymentFilterState();
  if (paymentPaginationState.startDate && paymentPaginationState.endDate && paymentPaginationState.startDate > paymentPaginationState.endDate) {
    toast("Tanggal mulai tidak boleh lebih besar dari tanggal akhir", "var(--red)");
    return;
  }
  loadPaymentProofs(paymentPaginationState.status, null, 1);
}

function debouncePaymentFilters() {
  window.clearTimeout(paymentFilterDebounceTimer);
  paymentFilterDebounceTimer = window.setTimeout(applyPaymentFilters, 300);
}

function resetPaymentFilters() {
  ["payment-proof-search", "payment-proof-match", "payment-proof-start", "payment-proof-end"].forEach(function(id){
    var el = document.getElementById(id);
    if (el) el.value = "";
  });
  applyPaymentFilters();
}

function bindPaymentFilters() {
  var search = document.getElementById("payment-proof-search");
  var match = document.getElementById("payment-proof-match");
  var start = document.getElementById("payment-proof-start");
  var end = document.getElementById("payment-proof-end");
  if (search && !search.dataset.paymentFilterBound) {
    search.dataset.paymentFilterBound = "1";
    search.addEventListener("input", debouncePaymentFilters);
  }
  [match, start, end].forEach(function(el){
    if (!el || el.dataset.paymentFilterBound) return;
    el.dataset.paymentFilterBound = "1";
    el.addEventListener("change", applyPaymentFilters);
  });
}

function appendPaymentFilters(params) {
  syncPaymentFilterState();
  if (paymentPaginationState.q) params.set("q", paymentPaginationState.q);
  if (paymentPaginationState.matchStatus) params.set("match_status", paymentPaginationState.matchStatus);
  if (paymentPaginationState.startDate) params.set("start_date", paymentPaginationState.startDate);
  if (paymentPaginationState.endDate) params.set("end_date", paymentPaginationState.endDate);
}

function exportPaymentProofs(format) {
  bindPaymentFilters();
  syncPaymentFilterState();
  if (paymentPaginationState.startDate && paymentPaginationState.endDate && paymentPaginationState.startDate > paymentPaginationState.endDate) {
    toast("Tanggal mulai tidak boleh lebih besar dari tanggal akhir", "var(--red)");
    return;
  }
  format = format || "xlsx";
  var params = new URLSearchParams();
  params.set("format", format);
  if (currentPaymentProofStatus) params.set("status", currentPaymentProofStatus);
  appendPaymentFilters(params);
  window.location.href = "/api/payment-proofs/export?" + params.toString();
  toast(format === "csv" ? "Export CSV pembayaran sedang disiapkan" : "Export Excel pembayaran sedang disiapkan");
}

function setPaymentStatusTabActive(status) {
  document.querySelectorAll("#section-finance .finance-status-tabs .filter-tab").forEach(function(tab){
    var call = tab.getAttribute("onclick") || "";
    var isAll = !status && call.indexOf("loadPaymentProofs('',") !== -1;
    var isMatch = status && call.indexOf("loadPaymentProofs('" + status + "',") !== -1;
    tab.classList.toggle("active", !!(isAll || isMatch));
  });
}

function renderPaymentPagination(meta) {
  var host = document.getElementById("payment-proofs-pagination");
  if (!host) return;
  meta = meta || {};
  paymentPaginationState.page = meta.page || paymentPaginationState.page || 1;
  paymentPaginationState.limit = meta.limit || paymentPaginationState.limit || 5;
  paymentPaginationState.total = meta.total || 0;
  paymentPaginationState.totalPages = meta.total_pages || 1;

  if (!paymentPaginationState.total) {
    host.innerHTML = "";
    host.style.display = "none";
    return;
  }
  host.style.display = "flex";
  var start = ((paymentPaginationState.page - 1) * paymentPaginationState.limit) + 1;
  var end = Math.min(paymentPaginationState.page * paymentPaginationState.limit, paymentPaginationState.total);
  host.innerHTML = '<div class="orders-page-info">Menampilkan <strong>' + start + '-' + end + '</strong> dari <strong>' + paymentPaginationState.total + '</strong> bukti pembayaran</div>'
    + '<div class="orders-page-actions">'
    + '<button class="btn btn-ghost btn-xs" type="button" data-payment-page="prev"' + (meta.has_prev ? '' : ' disabled') + '>Sebelumnya</button>'
    + '<span class="orders-page-current">Halaman ' + paymentPaginationState.page + ' / ' + paymentPaginationState.totalPages + '</span>'
    + '<button class="btn btn-ghost btn-xs" type="button" data-payment-page="next"' + (meta.has_next ? '' : ' disabled') + '>Berikutnya</button>'
    + '</div>';

  var prev = host.querySelector('[data-payment-page="prev"]');
  var next = host.querySelector('[data-payment-page="next"]');
  if (prev) prev.onclick = function(){ loadPaymentProofs(paymentPaginationState.status, null, paymentPaginationState.page - 1); };
  if (next) next.onclick = function(){ loadPaymentProofs(paymentPaginationState.status, null, paymentPaginationState.page + 1); };
}

async function loadPaymentProofs(status, tabEl, page) {
  bindPaymentFilters();
  syncPaymentFilterState();
  if (typeof status === "string") currentPaymentProofStatus = status;
  status = typeof status === "string" ? status : currentPaymentProofStatus;
  paymentPaginationState.status = status || "";
  paymentPaginationState.page = Math.max(page || paymentPaginationState.page || 1, 1);

  if (tabEl) {
    paymentPaginationState.page = 1;
  }
  setPaymentStatusTabActive(status || "");

  var params = new URLSearchParams({
    paginated: "1",
    page: String(paymentPaginationState.page),
    limit: String(paymentPaginationState.limit)
  });
  if (status) params.set("status", status);
  appendPaymentFilters(params);
  var payload = await (await fetch("/api/payment-proofs?" + params.toString())).json();
  var proofs = Array.isArray(payload) ? payload : (payload.items || []);
  window.currentPaymentProofs = proofs;
  if (!Array.isArray(payload) && !proofs.length && payload.total > 0 && paymentPaginationState.page > 1) {
    return loadPaymentProofs(status, null, paymentPaginationState.page - 1);
  }

  if (!Array.isArray(payload)) {
    renderPaymentPagination(payload);
    updatePaymentSummary(payload.summary || {});
    updatePendingProofBadge(payload.pending_count || 0);
  } else if (!status) {
    var pendingCount = proofs.filter(function (p) { return p.status === "pending"; }).length;
    updatePendingProofBadge(pendingCount);
  }

  var empty = document.getElementById("payment-proofs-empty");
  var list = document.getElementById("payment-proofs-list");
  if (empty) empty.style.display = proofs.length ? "none" : "block";
  if (!list) return;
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

  proofs.forEach(function (p) {
    var div = document.createElement("div");
    var expanded = p.status === "pending" || paymentNotificationState.expandedIds.has(String(p.id));
    div.className = "finance-card" + (expanded ? " finance-card-expanded" : "");
    div.setAttribute("data-payment-proof-id", p.id);
    div.innerHTML = '<div class="payment-proof-head">'
      + '<div class="payment-proof-title">'
      + paymentProofOrderLabel(p)
      + '<span class="payment-proof-date">' + paymentSafeText(formatDateTime(p.created_at)) + '</span>'
      + '</div>'
      + '<div class="payment-proof-status">' + paymentProofBadge(p.status) + '<button class="btn btn-ghost btn-xs payment-proof-toggle" type="button" data-payment-proof-toggle="' + paymentSafeText(p.id) + '">' + (expanded ? 'Sembunyikan' : 'Lihat Detail') + '</button></div>'
      + '</div>'
      + '<div class="payment-proof-summary">'
      + '<div><span>Customer</span><strong>' + paymentSafeText(p.user_name || "Unknown") + '</strong></div>'
      + '<div><span>Produk</span><strong>' + paymentSafeText(p.product || "-") + '</strong></div>'
      + '<div><span>Total</span><strong>' + paymentSafeText(p.total || "-") + '</strong></div>'
      + '<div><span>Order</span><strong>' + (p.order_id ? "#" + paymentSafeText(p.public_order_id || p.order_id) : "Belum cocok") + '</strong></div>'
      + '</div>'
      + '<div class="payment-proof-body">'
      + '<div class="payment-proof-layout">'
      + '<div class="payment-proof-preview">'
      + '<div class="payment-preview-label">Preview Bukti Transfer</div>'
      + '<div class="payment-proof-media">' + renderMedia(p.media_url, { previewModal: true, title: "Bukti transfer #" + p.id }) + '</div>'
      + '</div>'
      + '<div class="payment-proof-detail">'
      + '<div class="payment-detail-grid">'
      + '<div class="payment-info-tile"><div class="finance-field-label">Customer</div><div class="payment-main-text">' + paymentSafeText(p.user_name || "Unknown") + '</div><div class="payment-sub-text">' + paymentSafeText(p.user_number || "-") + '</div></div>'
      + '<div class="payment-info-tile"><div class="finance-field-label">HP</div><div class="payment-main-text">' + paymentSafeText(p.phone || "-") + '</div></div>'
      + '<div class="payment-info-tile"><div class="finance-field-label">Produk</div><div class="payment-main-text">' + paymentSafeText(p.product || "-") + '</div><div class="payment-total">' + paymentSafeText(p.total || "-") + '</div></div>'
      + '<div class="payment-info-tile"><div class="finance-field-label">Order</div><div class="payment-main-text">' + (p.order_id ? "#" + paymentSafeText(p.public_order_id || p.order_id) : "Belum otomatis cocok") + '</div><div class="payment-sub-text">Status: ' + paymentSafeText(p.order_status || "-") + '</div></div>'
      + '</div>'
      + (p.caption ? '<div class="payment-caption"><span>Sumber</span><strong>' + paymentSafeText(p.caption) + '</strong></div>' : "")
      + (p.reviewer_note ? '<div class="payment-review-note"><span>Catatan Review</span><strong>' + paymentSafeText(p.reviewer_note) + '</strong></div>' : "")
      + '<div class="payment-action-panel">'
      + '<div><strong>Validasi Pembayaran</strong><span>Pilih hasil pengecekan bukti transfer</span></div>'
      + '<div class="payment-actions" id="proof-actions-' + paymentSafeText(p.id) + '"></div>'
      + '</div>'
      + '</div>'
      + '</div>'
      + '</div>';
    list.appendChild(div);

    var toggle = div.querySelector('[data-payment-proof-toggle]');
    if (toggle) toggle.onclick = function(){ togglePaymentProofCard(this.dataset.paymentProofToggle); };

    var actions = document.getElementById("proof-actions-" + p.id);
    var isPaymentLocked = p.status === "valid" || p.status === "invalid";
    if (!p.order_id && !isPaymentLocked) {
      var matchBtn = document.createElement("button");
      matchBtn.className = "btn btn-ghost btn-xs";
      matchBtn.textContent = "Cocokkan Order";
      matchBtn.setAttribute("data-id", p.id);
      matchBtn.onclick = function () { matchPaymentProofOrder(parseInt(this.dataset.id)); };
      actions.appendChild(matchBtn);
    }
    [["pending", "btn-ghost", "Menunggu"], ["valid", "btn-primary", "Valid"], ["invalid", "btn-danger", "Tidak valid"]].forEach(function (s) {
      var btn = document.createElement("button");
      btn.className = "btn " + s[1] + " btn-xs" + (p.status === s[0] ? " active" : "");
      btn.textContent = s[2];
      btn.setAttribute("data-id", p.id);
      btn.setAttribute("data-status", s[0]);
      if (isPaymentLocked) {
        btn.disabled = true;
        btn.title = "Pembayaran sudah divalidasi";
      } else {
        btn.onclick = function () { updatePaymentProof(parseInt(this.dataset.id), this.dataset.status); };
      }
      actions.appendChild(btn);
    });
  });
}

function playPaymentNotificationSound(){
  if (typeof playDashboardNotificationSound !== "function") return;
  playDashboardNotificationSound().catch(function(err){
    console.warn("Gagal memutar suara bukti pembayaran:", err);
  });
}

function handleIncomingPaymentProofs(proofs) {
  if (!Array.isArray(proofs)) return;
  var pendingProofs = proofs.filter(function(p){ return p.status === "pending"; });
  updatePendingProofBadge(pendingProofs.length);

  if (!paymentNotificationState.initialized) {
    pendingProofs.forEach(function(proof){ paymentNotificationState.seenIds.add(String(proof.id)); });
    paymentNotificationState.initialized = true;
    return;
  }

  var incoming = pendingProofs.filter(function(proof){
    return !paymentNotificationState.seenIds.has(String(proof.id));
  });

  incoming.forEach(function(proof){ paymentNotificationState.seenIds.add(String(proof.id)); });
  if (incoming.length) {
    playPaymentNotificationSound();
    if (typeof showDashboardBrowserNotification === "function") {
      showDashboardBrowserNotification({
        title: incoming.length === 1 ? "Bukti pembayaran baru masuk" : incoming.length + " bukti pembayaran baru masuk",
        body: incoming.length === 1 ? (incoming[0].user_name || "Customer") + " mengirim bukti transfer" : "Buka dashboard untuk validasi pembayaran.",
        tag: "sukumba-payment-" + incoming.map(function(proof){ return proof.id; }).join("-"),
        section: "finance"
      });
    }
    toast(incoming.length === 1 ? "Bukti pembayaran baru masuk" : incoming.length + " bukti pembayaran baru masuk");
    var activeFinance = document.getElementById("section-finance");
    if (activeFinance && activeFinance.classList.contains("active")) {
      loadPaymentProofs(currentPaymentProofStatus, null);
    }
  }
}

async function checkNewPaymentProofsForNotification() {
  try {
    var proofs = await (await fetch("/api/payment-proofs?status=pending")).json();
    handleIncomingPaymentProofs(proofs);
  } catch (err) {
    console.warn("Gagal memeriksa bukti pembayaran baru:", err);
  }
}

function startPaymentNotifications() {
  if (typeof bindOrderAudioAutoUnlock === "function") bindOrderAudioAutoUnlock();
  checkNewPaymentProofsForNotification();
  if (paymentNotificationState.timer) return;
  paymentNotificationState.timer = window.setInterval(checkNewPaymentProofsForNotification, paymentNotificationState.pollMs);
}

function updatePendingProofBadge(count) {
  var badge = document.getElementById("pending-proof-count");
  if (!badge) return;
  badge.textContent = count;
  badge.style.display = count ? "inline" : "none";
}


async function matchPaymentProofOrder(id) {
  var orderRef = window.prompt("Masukkan nomor order / OID untuk bukti ini:", "");
  if (!orderRef) return;
  var res = await fetch("/api/payment-proofs/" + id + "/match-order", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({order_ref: orderRef})
  });
  var data = await res.json().catch(function(){ return {}; });
  if (!res.ok || data.success === false) return toast(data.error || "Gagal mencocokkan order", "error");
  toast("Bukti pembayaran dicocokkan ke order #" + (data.public_order_id || data.order_id));
  loadPaymentProofs(currentPaymentProofStatus, null, paymentPaginationState.page);
}

async function updatePaymentProof(id, status, options) {
  options = options || {};
  var confirmed = await paymentConfirmStatusChange(status);
  if (!confirmed) return;

  var note = "";
  if (status === "invalid") {
    note = await paymentReviewerNoteModal();
    if (note === null) return;
  }
  var res = await fetch("/api/payment-proofs/" + id, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: status, reviewer_note: note })
  });
  var data = await res.json();
  if (!options.skipReload) loadPaymentProofs(currentPaymentProofStatus, null);
  if (status === "valid" || status === "invalid") {
    toast(data.wa_sent ? "Status diperbarui, customer sudah dinotifikasi" : "Status diperbarui, tapi WA belum terkirim", data.wa_sent ? "" : "error");
  } else {
    toast("Status bukti transfer diperbarui");
  }
}
