// ================================================================
// LEADS
// ================================================================

var leadsSearchTimer = null;
var leadsAutoRefreshTimer = null;
var leadsLoading = false;
var leadPaginationState = {
  page: 1,
  limit: 10,
  total: 0,
  totalPages: 1
};

function leadValue(id) {
  var el = document.getElementById(id);
  return el ? String(el.value || '').trim() : '';
}

function leadChecked(id) {
  var el = document.getElementById(id);
  return !!(el && el.checked);
}

function leadSafe(value) {
  if (typeof escHtml === 'function') return escHtml(value || '');
  return String(value || '').replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; });
}

function debounceLeadsSearch() {
  clearTimeout(leadsSearchTimer);
  leadsSearchTimer = setTimeout(function () { setLeadPage(1); loadLeads(); }, 350);
}

function setLeadPage(page) {
  leadPaginationState.page = Math.max(parseInt(page || 1, 10), 1);
}

function changeLeadPeriod() {
  var period = leadValue('lead-filter-period');
  var custom = period === 'custom';
  ['lead-filter-start', 'lead-filter-end'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.hidden = !custom;
  });
  setLeadPage(1);
  loadLeads();
}

function resetLeadFilters() {
  var defaults = {
    "lead-filter-q": "",
    "lead-filter-category": "",
    "lead-filter-period": "month",
    "lead-filter-start": "",
    "lead-filter-end": "",
    "lead-filter-limit": "10"
  };
  Object.keys(defaults).forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.value = defaults[id];
  });
  ["lead-filter-start", "lead-filter-end"].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.hidden = true;
  });
  setLeadPage(1);
  loadLeads();
}

function setLeadCategoryFilter(category) {
  var input = document.getElementById("lead-filter-category");
  if (input) input.value = category || "";
  setLeadPage(1);
  loadLeads();
}

function setLeadCustomerFilter(type) {
  setLeadCategoryFilter(type === "ordered" ? "repeat_order" : type);
}

function applyLeadCategoryParams(params, category) {
  if (category === "new") params.set("customer_type", "new");
  else if (category === "repeat_order") params.set("customer_type", "ordered");
  else if (category === "active") params.set("activity_status", "active");
  else if (category === "loss") params.set("status", "Loss");
  else if (category === "closing") params.set("status", "Closing");
  else if (category === "not_closing") params.set("status", "Tidak Closing");
}

function leadWaLink(number) {
  var clean = String(number || '').replace(/\D/g, '');
  return clean ? 'https://wa.me/' + clean : '#';
}

function isLeadsSectionActive() {
  var section = document.getElementById('section-leads');
  return !!(section && section.classList.contains('active'));
}

function isLeadFormFocused() {
  var section = document.getElementById('section-leads');
  return !!(section && document.activeElement && section.contains(document.activeElement) && ['INPUT', 'TEXTAREA', 'SELECT'].indexOf(document.activeElement.tagName) >= 0);
}

function startLeadsAutoRefresh() {
  if (leadsAutoRefreshTimer) return;
  leadsAutoRefreshTimer = setInterval(function () {
    if (!isLeadsSectionActive() || isLeadFormFocused() || leadsLoading) return;
    loadLeads({ silent: true });
  }, 15000);
}

async function loadLeads(options) {
  options = options || {};
  var silent = !!options.silent;
  var list = document.getElementById('leads-list');
  var empty = document.getElementById('leads-empty');
  var count = document.getElementById('leads-count');
  var summary = document.getElementById('leads-summary');
  var pagination = document.getElementById('leads-pagination');
  if (!list) return;

  if (leadsLoading) return;
  leadsLoading = true;
  if (!silent) {
    list.innerHTML = '<div class="cs-template-state">Memuat leads...</div>';
    if (empty) empty.style.display = 'none';
    if (count) count.textContent = 'Memuat...';
    if (pagination) pagination.innerHTML = '';
  }

  var params = new URLSearchParams();
  var q = leadValue('lead-filter-q');
  var category = leadValue('lead-filter-category');
  var period = leadValue('lead-filter-period') || 'month';
  var startDate = leadValue('lead-filter-start');
  var endDate = leadValue('lead-filter-end');
  var limit = parseInt(leadValue('lead-filter-limit') || '10', 10);
  if (q) params.set('q', q);
  applyLeadCategoryParams(params, category);
  params.set('period', period);
  if (period === 'custom') {
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
  }
  params.set('page', leadPaginationState.page);
  params.set('limit', limit);

  try {
    var res = await fetch('/api/leads' + (params.toString() ? '?' + params.toString() : ''), { cache: 'no-store' });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal memuat leads');
    var items = Array.isArray(data.items) ? data.items : [];
    leadPaginationState.page = data.page || leadPaginationState.page;
    leadPaginationState.limit = data.limit || limit;
    leadPaginationState.total = data.total || 0;
    leadPaginationState.totalPages = data.total_pages || 1;
    if (count) count.textContent = leadPaginationState.total + ' lead';
    renderLeadActiveFilters();
    if (summary) renderLeadSummary(summary, data);
    if (!items.length) {
      list.innerHTML = '';
      if (empty) empty.style.display = 'block';
      renderLeadPagination(data);
      return;
    }
    list.innerHTML = items.map(renderLeadCard).join('');
    renderLeadPagination(data);
  } catch (err) {
    console.error('loadLeads error:', err);
    if (!silent) {
      if (count) count.textContent = 'Gagal';
      list.innerHTML = '<div class="cs-template-state cs-template-state-error">' + leadSafe(err.message || 'Gagal memuat leads') + '</div>';
    }
  } finally {
    leadsLoading = false;
  }
}

function leadSelectedText(id) {
  var el = document.getElementById(id);
  if (!el || el.selectedIndex < 0) return "";
  return el.options[el.selectedIndex].text || "";
}

function renderLeadActiveFilters() {
  var host = document.getElementById("lead-active-filters");
  if (!host) return;
  var chips = [];
  var q = leadValue("lead-filter-q");
  var category = leadSelectedText("lead-filter-category");
  var period = leadSelectedText("lead-filter-period");
  var startDate = leadValue("lead-filter-start");
  var endDate = leadValue("lead-filter-end");
  if (q) chips.push("Cari: " + q);
  if (leadValue("lead-filter-category")) chips.push(category);
  if (leadValue("lead-filter-period") !== "month") chips.push(period || "Periode");
  if (leadValue("lead-filter-period") === "custom" && (startDate || endDate)) chips.push((startDate || "...") + " sampai " + (endDate || "..."));
  host.innerHTML = chips.length ? chips.map(function (label) {
    return "<span>" + leadSafe(label) + "</span>";
  }).join("") : "";
}

function renderLeadPagination(data) {
  var host = document.getElementById("leads-pagination");
  if (!host) return;
  data = data || {};
  var total = data.total || 0;
  var page = data.page || leadPaginationState.page || 1;
  var totalPages = data.total_pages || 1;
  var limit = data.limit || leadPaginationState.limit || 10;
  if (!total) {
    host.innerHTML = "";
    return;
  }

  var start = ((page - 1) * limit) + 1;
  var end = Math.min(page * limit, total);
  var hasPrev = page > 1;
  var hasNext = page < totalPages;
  host.innerHTML = '<div class="orders-page-info">Menampilkan <strong>' + leadSafe(start) + '-' + leadSafe(end) + '</strong> dari <strong>' + leadSafe(total) + '</strong> lead</div>'
    + '<div class="orders-page-actions">'
    + '<button class="btn btn-ghost btn-xs" type="button" data-lead-page="prev"' + (hasPrev ? '' : ' disabled') + '>Sebelumnya</button>'
    + '<span class="orders-page-current">Halaman ' + leadSafe(page) + ' / ' + leadSafe(totalPages) + '</span>'
    + '<button class="btn btn-ghost btn-xs" type="button" data-lead-page="next"' + (hasNext ? '' : ' disabled') + '>Berikutnya</button>'
    + '</div>';

  var prev = host.querySelector("[data-lead-page=\"prev\"]");
  var next = host.querySelector("[data-lead-page=\"next\"]");
  if (prev) prev.onclick = function () { setLeadPage(page - 1); loadLeads(); };
  if (next) next.onclick = function () { setLeadPage(page + 1); loadLeads(); };
}

function leadSlug(value) {
  return String(value || '').toLowerCase().replace(/[\s_]+/g, '-');
}

function renderLeadSummary(host, data) {
  var s = data.summary || {};
  var c = data.customer_summary || {};
  var o = data.order_summary || {};
  var activeDays = data.active_days || 30;
  var customerCards = [
    ["Customer Baru", c.new || 0, "Belum pernah order", "new"],
    ["Repeat Order", c.ordered || 0, "Pernah order selesai", "repeat_order"],
    ["Active", c.active || 0, "Aktif <= " + activeDays + " hari", "active"],
    ["Loss", s.Loss || 0, "Tidak repeat order > 3 bulan", "loss"],
    ["Closing", o.active_orders || s.Closing || 0, "Pesanan aktif", "closing"],
    ["Tidak Closing", s["Tidak Closing"] || 0, "Belum lanjut order", "not_closing"]
  ];
  var customerHtml = customerCards.map(function (item) {
    var click = "setLeadCategoryFilter(&quot;" + item[3] + "&quot;)";
    return "<button type=\"button\" class=\"lead-summary-card lead-summary-" + leadSafe(leadSlug(item[3])) + "\" onclick=\"" + click + "\">"
      + "<span>" + leadSafe(item[0]) + "</span>"
      + "<strong>" + leadSafe(item[1]) + "</strong>"
      + "<small>" + leadSafe(item[2]) + "</small>"
      + "</button>";
  }).join("");
  host.innerHTML = customerHtml;
}

function formatLeadDateTime(str) {
  if (!str || str === "-") return "-";
  var isoStr = str.replace(" ", "T");
  if (isoStr.length === 19 && !isoStr.endsWith("Z")) {
    isoStr += "Z";
  }
  var d = new Date(isoStr);
  if (isNaN(d.getTime())) return str;

  var formatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  
  var parts = formatter.formatToParts(d);
  var p = {};
  parts.forEach(part => { p[part.type] = part.value; });
  
  if (p.day && p.month && p.year && p.hour && p.minute) {
    return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute} WIB`;
  }
  
  return formatter.format(d).replace(/\//g, '-').replace(/\./g, ':').replace(',', '') + " WIB";
}

function renderLeadCard(item) {
  var number = item.user_number || '';
  return '<article class="lead-card lead-card-history">'
    + '<div class="lead-card-head">'
    + '<div class="lead-identity"><strong>' + leadSafe(number) + '</strong><span>' + leadSafe(formatLeadDateTime(item.sort_at || item.last_activity)) + ' - ' + leadSafe(item.message_count || 0) + ' chat</span></div>'
    + '<div class="lead-badges"><a class="btn btn-ghost btn-sm lead-wa-btn" href="' + leadSafe(leadWaLink(number)) + '" target="_blank" rel="noopener" style="margin:0;padding:2px 8px;font-size:12px;">Hubungi</a></div>'
    + '</div>'
    + '<div class="lead-context"><span>Ringkasan</span><p>' + leadSafe(item.summary || '-') + '</p></div>'
    + '<div class="lead-message-grid">'
    + '<div><span>Customer terakhir</span><p>' + leadSafe(item.last_user_message || '-') + '</p></div>'
    + '<div><span>AI terakhir</span><p>' + leadSafe(item.last_ai_response || '-') + '</p></div>'
    + '</div>'
    + '</article>';
}
