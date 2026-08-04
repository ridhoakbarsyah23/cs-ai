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

function leadValue(id){
  var el = document.getElementById(id);
  return el ? String(el.value || '').trim() : '';
}

function leadChecked(id){
  var el = document.getElementById(id);
  return !!(el && el.checked);
}

function leadSafe(value){
  if (typeof escHtml === 'function') return escHtml(value || '');
  return String(value || '').replace(/[&<>"']/g, function(ch){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]; });
}

function debounceLeadsSearch(){
  clearTimeout(leadsSearchTimer);
  leadsSearchTimer = setTimeout(function(){ setLeadPage(1); loadLeads(); }, 350);
}

function setLeadPage(page){
  leadPaginationState.page = Math.max(parseInt(page || 1, 10), 1);
}

function changeLeadPeriod(){
  var period = leadValue('lead-filter-period');
  var custom = period === 'custom';
  ['lead-filter-start','lead-filter-end'].forEach(function(id){
    var el = document.getElementById(id);
    if (el) el.hidden = !custom;
  });
  setLeadPage(1);
  loadLeads();
}

function resetLeadFilters(){
  var defaults = {
    "lead-filter-q": "",
    "lead-filter-status": "",
    "lead-filter-customer": "",
    "lead-filter-activity": "",
    "lead-filter-period": "month",
    "lead-filter-start": "",
    "lead-filter-end": "",
    "lead-filter-limit": "10"
  };
  Object.keys(defaults).forEach(function(id){
    var el = document.getElementById(id);
    if (el) el.value = defaults[id];
  });
  var archived = document.getElementById("lead-filter-archived");
  if (archived) archived.checked = false;
  ["lead-filter-start","lead-filter-end"].forEach(function(id){
    var el = document.getElementById(id);
    if (el) el.hidden = true;
  });
  updateLeadTabs("");
  setLeadPage(1);
  loadLeads();
}

function setLeadStatusFilter(status){
  var statusInput = document.getElementById('lead-filter-status');
  if (statusInput) statusInput.value = status || '';
  updateLeadTabs(status || '');
  setLeadPage(1);
  loadLeads();
}

function setLeadCustomerFilter(type){
  var customerInput = document.getElementById("lead-filter-customer");
  if (customerInput) customerInput.value = type || "";
  setLeadPage(1);
  loadLeads();
}

function setLeadActivityFilter(activity){
  var activityInput = document.getElementById("lead-filter-activity");
  if (activityInput) activityInput.value = activity || "";
  setLeadPage(1);
  loadLeads();
}

function syncLeadStatusTab(){
  updateLeadTabs(leadValue('lead-filter-status'));
}

function updateLeadTabs(active){
  document.querySelectorAll('#section-leads .filter-tab').forEach(function(tab){
    var value = tab.getAttribute('data-lead-status') || '';
    tab.classList.toggle('active', value === active);
  });
}

function leadStatusBadge(status){
  var cls = 'badge-blue';
  if (status === 'Closing') cls = 'badge-amber';
  if (status === 'Repeat Order') cls = 'badge-green';
  if (status === 'Follow Up') cls = 'badge-teal';
  return '<span class="badge ' + cls + '">' + leadSafe(status || '-') + '</span>';
}

function leadSelectHtml(id, name, value, options){
  return '<select class="input lead-inline-input" id="lead-' + name + '-' + leadSafe(id) + '">' + options.map(function(opt){
    return '<option value="' + leadSafe(opt) + '"' + (opt === value ? ' selected' : '') + '>' + leadSafe(opt) + '</option>';
  }).join('') + '</select>';
}

function leadWaLink(number){
  var clean = String(number || '').replace(/\D/g, '');
  return clean ? 'https://wa.me/' + clean : '#';
}

function isLeadsSectionActive(){
  var section = document.getElementById('section-leads');
  return !!(section && section.classList.contains('active'));
}

function isLeadFormFocused(){
  var section = document.getElementById('section-leads');
  return !!(section && document.activeElement && section.contains(document.activeElement) && ['INPUT','TEXTAREA','SELECT'].indexOf(document.activeElement.tagName) >= 0);
}

function startLeadsAutoRefresh(){
  if (leadsAutoRefreshTimer) return;
  leadsAutoRefreshTimer = setInterval(function(){
    if (!isLeadsSectionActive() || isLeadFormFocused() || leadsLoading) return;
    loadLeads({silent: true});
  }, 15000);
}

async function loadLeads(options){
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
  var status = leadValue('lead-filter-status');
  var q = leadValue('lead-filter-q');
  var customerType = leadValue('lead-filter-customer');
  var activityStatus = leadValue('lead-filter-activity');
  var period = leadValue('lead-filter-period') || 'month';
  var startDate = leadValue('lead-filter-start');
  var endDate = leadValue('lead-filter-end');
  var limit = parseInt(leadValue('lead-filter-limit') || '10', 10);
  if (status) params.set('status', status);
  if (q) params.set('q', q);
  if (customerType) params.set('customer_type', customerType);
  if (activityStatus) params.set('activity_status', activityStatus);
  params.set('period', period);
  if (period === 'custom') {
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
  }
  params.set('page', leadPaginationState.page);
  params.set('limit', limit);
  if (leadChecked('lead-filter-archived')) params.set('archived', '1');

  try {
    var res = await fetch('/api/leads' + (params.toString() ? '?' + params.toString() : ''), {cache: 'no-store'});
    var data = await res.json().catch(function(){ return {}; });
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

function leadSelectedText(id){
  var el = document.getElementById(id);
  if (!el || el.selectedIndex < 0) return "";
  return el.options[el.selectedIndex].text || "";
}

function renderLeadActiveFilters(){
  var host = document.getElementById("lead-active-filters");
  if (!host) return;
  var chips = [];
  var q = leadValue("lead-filter-q");
  var status = leadSelectedText("lead-filter-status");
  var customer = leadSelectedText("lead-filter-customer");
  var activity = leadSelectedText("lead-filter-activity");
  var period = leadSelectedText("lead-filter-period");
  var startDate = leadValue("lead-filter-start");
  var endDate = leadValue("lead-filter-end");
  if (q) chips.push("Cari: " + q);
  if (leadValue("lead-filter-status")) chips.push(status);
  if (leadValue("lead-filter-customer")) chips.push(customer);
  if (leadValue("lead-filter-activity")) chips.push(activity);
  if (leadValue("lead-filter-period") !== "month") chips.push(period || "Periode");
  if (leadValue("lead-filter-period") === "custom" && (startDate || endDate)) chips.push((startDate || "...") + " sampai " + (endDate || "..."));
  if (leadChecked("lead-filter-archived")) chips.push("Tampilkan Arsip");
  host.innerHTML = chips.length ? chips.map(function(label){
    return "<span>" + leadSafe(label) + "</span>";
  }).join("") : "";
}

function renderLeadPagination(data){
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
  if (prev) prev.onclick = function(){ setLeadPage(page - 1); loadLeads(); };
  if (next) next.onclick = function(){ setLeadPage(page + 1); loadLeads(); };
}

function leadSlug(value){
  return String(value || '').toLowerCase().replace(/\s+/g, '-');
}

function renderLeadSummary(host, data){
  var s = data.summary || {};
  var c = data.customer_summary || {};
  var activeDays = data.active_days || 30;
  var lossDays = data.loss_days || 60;
  var customerCards = [
    ["Customer Baru", c.new || 0, "Belum pernah order", "new"],
    ["Sudah Order", c.ordered || 0, "Pernah order selesai", "ordered"],
    ["Active", c.active || 0, "Aktif <= " + activeDays + " hari", "active"],
    ["Warm", c.warm || 0, "Aktif 31-" + lossDays + " hari", "warm"],
    ["Loss", c.loss || 0, "Tidak aktif > " + lossDays + " hari", "loss"]
  ];
  var statusCards = [
    ["Leads", s.Leads || 0, "Customer baru"],
    ["Repeat Order", s["Repeat Order"] || 0, "Pernah beli"],
    ["Closing", s.Closing || 0, "Siap ditutup"],
    ["Follow Up", s["Follow Up"] || 0, "Perlu dihubungi"]
  ];
  var customerHtml = customerCards.map(function(item){
    var click = item[3] === "new" || item[3] === "ordered" ? "setLeadCustomerFilter(&quot;" + item[3] + "&quot;)" : "setLeadActivityFilter(&quot;" + item[3] + "&quot;)";
    return "<button type=\"button\" class=\"lead-summary-card lead-summary-" + leadSafe(leadSlug(item[3])) + "\" onclick=\"" + click + "\">"
      + "<span>" + leadSafe(item[0]) + "</span>"
      + "<strong>" + leadSafe(item[1]) + "</strong>"
      + "<small>" + leadSafe(item[2]) + "</small>"
      + "</button>";
  }).join("");
  var statusHtml = statusCards.map(function(item){
    return "<button type=\"button\" class=\"lead-summary-card lead-summary-" + leadSafe(leadSlug(item[0])) + "\" onclick=\"setLeadStatusFilter(&quot;" + leadSafe(item[0]) + "&quot;)\">"
      + "<span>" + leadSafe(item[0]) + "</span>"
      + "<strong>" + leadSafe(item[1]) + "</strong>"
      + "<small>" + leadSafe(item[2]) + "</small>"
      + "</button>";
  }).join("");
  host.innerHTML = customerHtml + statusHtml;
}

function renderLeadCard(item){
  var number = item.user_number || '';
  var statusOptions = ['Leads','Repeat Order','Closing','Follow Up'];
  return '<article class="lead-card lead-card-' + leadSafe(leadSlug(item.status)) + '">'
    + '<div class="lead-card-head">'
    + '<div class="lead-identity"><strong>' + leadSafe(number) + '</strong><span>' + leadSafe(item.last_activity || '-') + ' - ' + leadSafe(item.message_count || 0) + ' chat</span></div>'
    + '<div class="lead-badges">' + leadStatusBadge(item.status) + '</div>'
    + '</div>'
    + '<div class="lead-context"><span>Ringkasan</span><p>' + leadSafe(item.summary || '-') + '</p></div>'
    + '<div class="lead-message-grid">'
    + '<div><span>Customer terakhir</span><p>' + leadSafe(item.last_user_message || '-') + '</p></div>'
    + '<div><span>AI terakhir</span><p>' + leadSafe(item.last_ai_response || '-') + '</p></div>'
    + '</div>'
    + '<div class="lead-actions-row">'
    + '<label class="lead-action-field"><span>Tahap</span>' + leadSelectHtml(number, 'status', item.status, statusOptions) + '</label>'
    + '<label class="lead-action-field lead-note-field"><span>Catatan CS</span><textarea class="input lead-note" id="lead-note-' + leadSafe(number) + '" rows="2" placeholder="Contoh: follow up sore ini">' + leadSafe(item.cs_note || '') + '</textarea></label>'
    + '<a class="btn btn-ghost btn-sm lead-wa-btn" href="' + leadSafe(leadWaLink(number)) + '" target="_blank" rel="noopener">Hubungi</a>'
    + '<button class="btn btn-primary btn-sm" type="button" onclick="saveLead(&quot;' + leadSafe(number) + '&quot;, 0)">Simpan</button>'
    + '<button class="btn btn-ghost btn-sm" type="button" onclick="saveLead(&quot;' + leadSafe(number) + '&quot;, 1)">Arsip</button>'
    + '</div>'
    + '</article>';
}

async function saveLead(number, archived){
  var payload = {
    status: leadValue('lead-status-' + number),
    cs_note: leadValue('lead-note-' + number),
    archived: archived ? 1 : 0
  };
  try {
    var res = await fetch('/api/leads/' + encodeURIComponent(number), {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload)
    });
    var data = await res.json().catch(function(){ return {}; });
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal menyimpan lead');
    toast(archived ? 'Lead diarsipkan' : 'Lead disimpan');
    loadLeads();
  } catch (err) {
    toast(err.message || 'Gagal menyimpan lead', 'var(--red)');
  }
}
