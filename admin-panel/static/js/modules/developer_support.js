// ================================================================
// DEVELOPER SUPPORT
// ================================================================

var developerTicketSearchTimer = null;
var developerSupportActiveTab = 'report';
var DEVELOPER_COMMUNITY_STORAGE_KEY = 'closingin-community-links';
var currentDeveloperTickets = [];
var developerReportType = 'issue';

var DEVELOPER_REPORT_STATUSES = ['Open', 'In Progress', 'Need Info', 'Resolved', 'Closed'];
var DEVELOPER_FEATURE_STATUSES = ['Submitted', 'Under Review', 'Roadmap', 'Planned', 'Building', 'Need Info', 'Resolved', 'Rejected'];
var DEVELOPER_ALL_STATUSES = ['Open', 'In Progress', 'Need Info', 'Resolved', 'Closed', 'Submitted', 'Under Review', 'Roadmap', 'Planned', 'Building', 'Rejected'];

var DEVELOPER_SUPPORT_TABS = {
  feature: {
    title: 'Request Fitur',
    sub: 'Kirim usulan fitur agar tim pengembang bisa menilai kebutuhan, prioritas, dan progresnya.',
    titleLabel: 'Judul Fitur',
    titlePlaceholder: 'Contoh: Tambahkan export laporan follow up',
    descriptionLabel: 'Detail Request',
    descriptionPlaceholder: 'Ceritakan fitur yang dibutuhkan, masalah yang ingin diselesaikan, dan alur yang diharapkan.',
    contextLabel: 'Info Terkait',
    contextPlaceholder: 'Contoh: halaman Leads, role CS, atau laporan yang dibutuhkan',
    category: 'Feature Request',
    submitText: 'Kirim Request'
  },
  report: {
    title: 'Laporkan Kendala',
    sub: 'Gunakan ini jika ada error, data tidak sesuai, fitur tidak berjalan, atau proses kerja CS terganggu.',
    titleLabel: 'Judul Kendala',
    titlePlaceholder: 'Contoh: CS tidak bisa update status pesanan',
    descriptionLabel: 'Detail Kendala',
    descriptionPlaceholder: 'Ceritakan kendalanya: apa yang dilakukan, hasil yang muncul, dan bantuan yang dibutuhkan.',
    contextLabel: 'Menu / Data Terkait',
    contextPlaceholder: 'Contoh: menu Pesanan, Order ID, nomor WhatsApp customer, atau nama CS',
    category: 'Bug',
    submitText: 'Kirim Kendala'
  }
};

var DEVELOPER_REPORT_TYPE_CONFIG = {
  issue: {
    shortcut: 'issue',
    title: 'Laporkan Kendala',
    sub: 'Gunakan ini jika ada error, data tidak sesuai, fitur tidak berjalan, atau proses kerja CS terganggu.',
    titleLabel: 'Judul Kendala',
    titlePlaceholder: 'Contoh: CS tidak bisa update status pesanan',
    descriptionLabel: 'Detail Kendala',
    descriptionPlaceholder: 'Ceritakan kendalanya: apa yang dilakukan, hasil yang muncul, dan bantuan yang dibutuhkan.',
    contextLabel: 'Menu / Data Terkait',
    contextPlaceholder: 'Contoh: menu Pesanan, Order ID, nomor WhatsApp customer, atau nama CS',
    category: 'Bug',
    submitText: 'Kirim Kendala'
  },
  feedback: {
    shortcut: 'feedback',
    title: 'Kirim Feedback',
    sub: 'Gunakan ini untuk masukan alur kerja, tampilan, bahasa sistem, atau hal yang membuat pekerjaan CS kurang nyaman.',
    titleLabel: 'Judul Feedback',
    titlePlaceholder: 'Contoh: Tampilan filter Leads kurang mudah dipahami',
    descriptionLabel: 'Detail Feedback',
    descriptionPlaceholder: 'Ceritakan bagian yang kurang nyaman dan saran perbaikannya agar Developer mudah memahami kebutuhan CS.',
    contextLabel: 'Menu / Bagian Terkait',
    contextPlaceholder: 'Contoh: menu Leads, tombol filter, tampilan mobile, atau alur follow up',
    category: 'Other',
    submitText: 'Kirim Feedback'
  }
};

function developerTicketValue(id){
  var el = document.getElementById(id);
  return el ? String(el.value || '').trim() : '';
}

function setText(id, value){
  var el = document.getElementById(id);
  if (el) el.textContent = value;
}

function setPlaceholder(id, value){
  var el = document.getElementById(id);
  if (el) el.setAttribute('placeholder', value);
}


function developerSupportListMode(){
  return developerSupportActiveTab === 'report' ? 'report' : 'feature';
}

function developerSupportModeCategory(){
  return developerSupportListMode() === 'feature' ? 'Feature Request' : '__reports__';
}

function developerSupportTicketType(){
  return developerSupportListMode() === 'feature' ? 'feature_request' : 'developer_report';
}

function developerSupportVisibleStatuses(){
  return developerSupportListMode() === 'feature' ? DEVELOPER_FEATURE_STATUSES : DEVELOPER_REPORT_STATUSES;
}

function updateDeveloperShortcutState(active) {
  document.querySelectorAll('[data-support-shortcut]').forEach(function(button){
    button.classList.toggle('active', button.getAttribute('data-support-shortcut') === active);
  });
}

function applyDeveloperReportTypeUi() {
  var config = DEVELOPER_REPORT_TYPE_CONFIG[developerReportType] || DEVELOPER_REPORT_TYPE_CONFIG.issue;
  setText('dev-ticket-form-title', config.title);
  setText('dev-ticket-form-sub', config.sub);
  setText('dev-ticket-title-label', config.titleLabel);
  setText('dev-ticket-description-label', config.descriptionLabel);
  setText('dev-ticket-context-label', config.contextLabel);
  setPlaceholder('dev-ticket-title', config.titlePlaceholder);
  setPlaceholder('dev-ticket-description', config.descriptionPlaceholder);
  setPlaceholder('dev-ticket-context', config.contextPlaceholder);
  setText('dev-ticket-submit', config.submitText);
  document.querySelectorAll('[data-report-type]').forEach(function(button){
    button.classList.toggle('active', button.getAttribute('data-report-type') === developerReportType);
  });
  var category = document.getElementById('dev-ticket-category');
  if (category) category.value = config.category;
  updateDeveloperShortcutState(config.shortcut);
}

function setDeveloperReportType(type) {
  developerReportType = type === 'feedback' ? 'feedback' : 'issue';
  if (developerSupportActiveTab !== 'report') return;
  applyDeveloperReportTypeUi();
}

function openDeveloperSupportIssue() {
  developerReportType = 'issue';
  setDeveloperSupportTab('report');
}

function openDeveloperSupportFeedback() {
  developerReportType = 'feedback';
  setDeveloperSupportTab('report');
}

function renderDeveloperStatusFilterOptions(){
  var statusFilter = document.getElementById('dev-filter-status');
  if (!statusFilter) return;
  var current = statusFilter.value;
  var allowed = developerSupportVisibleStatuses();
  var options = ['<option value="">Semua status</option>'];
  allowed.forEach(function(status){
    options.push('<option value="' + escHtml(status) + '">' + escHtml(developerTicketDisplay(status, 'status')) + '</option>');
  });
  statusFilter.innerHTML = options.join('');
  statusFilter.value = allowed.indexOf(current) >= 0 ? current : '';
}

function updateDeveloperTicketPanelUi(){
  var isFeature = developerSupportListMode() === 'feature';
  setText('developer-ticket-panel-title', isFeature ? 'Riwayat Request Fitur' : 'Riwayat Bantuan');
  var count = document.getElementById('developer-ticket-count');
  if (count) count.textContent = isFeature ? 'Memuat request fitur...' : 'Memuat tiket bantuan...';

  var categoryFilter = document.getElementById('dev-filter-category');
  if (categoryFilter) {
    categoryFilter.value = '';
    categoryFilter.hidden = true;
  }

  var categoryRow = document.getElementById('dev-ticket-category-row');
  if (categoryRow) {
    categoryRow.hidden = isFeature;
    if (categoryRow.parentElement) categoryRow.parentElement.classList.toggle('is-feature-mode', isFeature);
  }

  var reportChoice = document.getElementById('dev-report-type-choice');
  if (reportChoice) reportChoice.hidden = isFeature;

  var featureFields = document.getElementById('dev-feature-fields');
  if (featureFields) featureFields.hidden = !isFeature;
  var reportFields = document.getElementById('dev-report-fields');
  if (reportFields) reportFields.hidden = isFeature;

  renderDeveloperStatusFilterOptions();
}

function setDeveloperSupportTab(tab){
  developerSupportActiveTab = tab === 'community' ? 'community' : (tab === 'feature' ? 'feature' : 'report');
  document.querySelectorAll('[data-support-tab]').forEach(function(button){
    var active = button.getAttribute('data-support-tab') === developerSupportActiveTab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  var ticketWorkspace = document.getElementById('developer-ticket-workspace');
  var communityWorkspace = document.getElementById('developer-community-workspace');
  if (ticketWorkspace) {
    var hideTicketWorkspace = developerSupportActiveTab === 'community';
    ticketWorkspace.hidden = hideTicketWorkspace;
    ticketWorkspace.classList.toggle('is-hidden', hideTicketWorkspace);
  }
  if (communityWorkspace) {
    var hideCommunityWorkspace = developerSupportActiveTab !== 'community';
    communityWorkspace.hidden = hideCommunityWorkspace;
    communityWorkspace.classList.toggle('is-hidden', hideCommunityWorkspace);
  }

  if (developerSupportActiveTab === 'community') {
    updateDeveloperShortcutState('community');
    loadDeveloperCommunityLinks();
    return;
  }
  updateDeveloperTicketPanelUi();
  var config = DEVELOPER_SUPPORT_TABS[developerSupportActiveTab] || DEVELOPER_SUPPORT_TABS.feature;
  if (developerSupportActiveTab === 'report') {
    applyDeveloperReportTypeUi();
  } else {
    setText('dev-ticket-form-title', config.title);
    setText('dev-ticket-form-sub', config.sub);
    setText('dev-ticket-title-label', config.titleLabel);
    setText('dev-ticket-description-label', config.descriptionLabel);
    setText('dev-ticket-context-label', config.contextLabel);
    setPlaceholder('dev-ticket-title', config.titlePlaceholder);
    setPlaceholder('dev-ticket-description', config.descriptionPlaceholder);
    setPlaceholder('dev-ticket-context', config.contextPlaceholder);
    setText('dev-ticket-submit', config.submitText);
    updateDeveloperShortcutState('feature');
  }

  var category = document.getElementById('dev-ticket-category');
  if (category) {
    if (developerSupportActiveTab === 'feature') category.value = config.category;
    category.disabled = developerSupportActiveTab === 'feature';
  }
  loadDeveloperTickets();
}

function normalizeDeveloperCommunityUrl(value){
  var url = String(value || '').trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  return url;
}

function getFallbackDeveloperCommunityLinks(){
  var links = {};
  try {
    links = JSON.parse(localStorage.getItem(DEVELOPER_COMMUNITY_STORAGE_KEY) || '{}') || {};
  } catch (error) {
    links = {};
  }
  var defaults = window.DEVELOPER_COMMUNITY_LINKS || {};
  return {
    group: normalizeDeveloperCommunityUrl(links.group || defaults.group || ''),
    guide: normalizeDeveloperCommunityUrl(links.guide || defaults.guide || ''),
    developer: normalizeDeveloperCommunityUrl(links.developer || defaults.developer || '')
  };
}

function setDeveloperCommunityInput(id, value){
  var input = document.getElementById(id);
  if (input) input.value = value || '';
}

function renderDeveloperCommunityLinks(links){
  links = links || getFallbackDeveloperCommunityLinks();
  setDeveloperCommunityInput('developer-community-group', links.group);
  setDeveloperCommunityInput('developer-community-guide', links.guide);
  setDeveloperCommunityInput('developer-community-developer', links.developer);
}

async function loadDeveloperCommunityLinks(){
  try {
    var res = await fetch('/api/developer-community-links', {cache: 'no-store'});
    var data = await res.json().catch(function(){ return {}; });
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal memuat link bantuan');
    var links = data.links || {};
    try { localStorage.setItem(DEVELOPER_COMMUNITY_STORAGE_KEY, JSON.stringify(links)); } catch (error) {}
    renderDeveloperCommunityLinks(links);
    return links;
  } catch (error) {
    var fallback = getFallbackDeveloperCommunityLinks();
    renderDeveloperCommunityLinks(fallback);
    return fallback;
  }
}

function developerCommunityPayloadFromForm(){
  return {
    group: normalizeDeveloperCommunityUrl(developerTicketValue('developer-community-group')),
    guide: normalizeDeveloperCommunityUrl(developerTicketValue('developer-community-guide')),
    developer: normalizeDeveloperCommunityUrl(developerTicketValue('developer-community-developer'))
  };
}

async function saveDeveloperCommunityLinks(event){
  if (event) event.preventDefault();
  var links = developerCommunityPayloadFromForm();
  try {
    var res = await fetch('/api/developer-community-links', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(links)
    });
    var data = await res.json().catch(function(){ return {}; });
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal menyimpan link bantuan');
    links = data.links || links;
    localStorage.setItem(DEVELOPER_COMMUNITY_STORAGE_KEY, JSON.stringify(links));
    renderDeveloperCommunityLinks(links);
    toast('Link bantuan tersimpan');
  } catch (error) {
    try {
      localStorage.setItem(DEVELOPER_COMMUNITY_STORAGE_KEY, JSON.stringify(links));
      renderDeveloperCommunityLinks(links);
      toast('Link tersimpan di browser. Server belum bisa menyimpan.', 'var(--amber)');
    } catch (storageError) {
      toast(error.message || 'Gagal menyimpan link bantuan', 'var(--red)');
    }
  }
}

async function resetDeveloperCommunityLinks(){
  var links = {group: '', guide: '', developer: ''};
  try {
    var res = await fetch('/api/developer-community-links', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(links)
    });
    var data = await res.json().catch(function(){ return {}; });
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal reset link bantuan');
  } catch (error) {}
  try { localStorage.removeItem(DEVELOPER_COMMUNITY_STORAGE_KEY); } catch (error) {}
  renderDeveloperCommunityLinks(links);
  toast('Link bantuan direset');
}

async function openDeveloperCommunityLink(type){
  var links = await loadDeveloperCommunityLinks();
  var url = links[type];
  if (url) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  toast('Link bantuan belum dikonfigurasi', 'var(--amber)');
}

function developerTicketDisplay(value, type){
  var labels = {
    status: {'Open':'Belum Dicek', 'In Progress':'Sedang Dicek', 'Need Info':'Butuh Info Tambahan', 'Resolved':'Selesai', 'Closed':'Ditutup', 'Submitted':'Diajukan', 'Under Review':'Dipertimbangkan', 'Roadmap':'Roadmap', 'Planned':'Direncanakan', 'Building':'Dikerjakan', 'Rejected':'Ditolak'},
    priority: {'Urgent':'Mendesak', 'High':'Penting', 'Normal':'Normal', 'Low':'Rendah'},
    severity: {'Critical':'Kritis', 'High':'Tinggi', 'Medium':'Sedang', 'Low':'Rendah'},
    category: {'Bug':'Kendala sistem', 'AI Response':'Jawaban AI', 'Order':'Pesanan', 'Payment':'Pembayaran', 'Shipping':'Ongkir/Pengiriman', 'UI':'Tampilan aplikasi', 'Feature Request':'Request Fitur', 'Other':'Feedback lainnya'}
  };
  return (labels[type] && labels[type][value]) || value || '-';
}

function developerTicketBadge(value, type){
  var safe = escHtml(developerTicketDisplay(value, type));
  var cls = 'badge-blue';
  if (type === 'category' && value === 'Feature Request') cls = 'badge-purple';
  else if (type === 'priority' && value === 'Urgent') cls = 'badge-red';
  else if (type === 'priority' && value === 'High') cls = 'badge-amber';
  else if (type === 'priority' && value === 'Low') cls = 'badge-green';
  else if (type === 'status' && value === 'Resolved') cls = 'badge-green';
  else if (type === 'status' && (value === 'Closed' || value === 'Rejected')) cls = 'badge-red';
  else if (type === 'status' && (value === 'In Progress' || value === 'Under Review' || value === 'Planned')) cls = 'badge-amber';
  else if (type === 'status' && (value === 'Roadmap' || value === 'Building' || value === 'Submitted')) cls = 'badge-purple';
  return '<span class="badge ' + cls + '">' + safe + '</span>';
}

function debounceDeveloperTicketSearch(){
  clearTimeout(developerTicketSearchTimer);
  developerTicketSearchTimer = setTimeout(loadDeveloperTickets, 350);
}

async function uploadDeveloperTicketAttachment(){
  var input = document.getElementById('dev-ticket-attachment');
  if (!input || !input.files || !input.files[0]) return '';
  var form = new FormData();
  form.append('file', input.files[0]);
  var res = await fetch('/api/upload', { method: 'POST', body: form });
  var data = await res.json().catch(function(){ return {}; });
  if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal upload lampiran');
  return data.url || '';
}

async function loadDeveloperTickets(){
  var list = document.getElementById('developer-ticket-list');
  var count = document.getElementById('developer-ticket-count');
  var summary = document.getElementById('developer-ticket-summary');
  if (!list) return;

  list.innerHTML = '<div class="cs-template-state">Memuat ticket...</div>';
  if (count) count.textContent = 'Memuat...';

  var params = new URLSearchParams();
  var status = developerTicketValue('dev-filter-status');
  var category = developerSupportModeCategory();
  var priority = developerTicketValue('dev-filter-priority');
  var q = developerTicketValue('dev-filter-q');
  if (status) params.set('status', status);
  params.set('ticket_type', developerSupportTicketType());
  if (category === 'Feature Request') params.set('category', category);
  else if (category === '__reports__') params.set('exclude_category', 'Feature Request');
  else if (category) params.set('category', category);
  if (priority) params.set('priority', priority);
  if (q) params.set('q', q);

  try {
    var res = await fetch('/api/developer-tickets' + (params.toString() ? '?' + params.toString() : ''), {cache: 'no-store'});
    var data = await res.json();
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal memuat ticket');
    var items = Array.isArray(data.items) ? data.items : [];
    currentDeveloperTickets = items;
    if (count) count.textContent = items.length + (developerSupportListMode() === 'feature' ? ' request fitur' : ' feedback/kendala');
    if (summary) {
      var s = data.summary || {};
      summary.innerHTML = developerSupportVisibleStatuses().map(function(key){
        return '<div><span>' + escHtml(developerTicketDisplay(key, 'status')) + '</span><strong>' + escHtml(s[key] || 0) + '</strong></div>';
      }).join('');
    }
    if (!items.length) {
      list.innerHTML = '<div class="cs-template-state">' + (developerSupportListMode() === 'feature' ? 'Belum ada request fitur.' : 'Belum ada tiket bantuan.') + '</div>';
      return;
    }
    list.innerHTML = renderDeveloperKanbanBoard(items);
  } catch (err) {
    console.error('loadDeveloperTickets error:', err);
    if (count) count.textContent = 'Gagal';
    list.innerHTML = '<div class="cs-template-state cs-template-state-error">' + escHtml(err.message || 'Gagal memuat ticket') + '</div>';
  }
}

function developerTicketThreadCount(item){
  var total = Number(item && (item.thread_count || item.messages_count || item.reply_count) || 0);
  return Number.isFinite(total) && total > 0 ? total : 0;
}

function developerTicketKind(item){
  if (item && item.ticket_type) return item.ticket_type;
  return item && item.category === 'Feature Request' ? 'feature_request' : 'developer_report';
}

function developerTicketStatusesFor(item){
  return developerTicketKind(item) === 'feature_request' ? DEVELOPER_FEATURE_STATUSES : DEVELOPER_REPORT_STATUSES;
}

function developerTicketDetailRows(item){
  var rows = [];
  if (developerTicketKind(item) === 'feature_request') {
    if (item.impact) rows.push(['Dampak', item.impact]);
    if (item.expected_flow) rows.push(['Alur', item.expected_flow]);
  } else {
    if (item.severity) rows.push(['Severity', developerTicketDisplay(item.severity, 'severity')]);
    if (item.steps_to_reproduce) rows.push(['Langkah', item.steps_to_reproduce]);
    if (item.actual_result) rows.push(['Muncul', item.actual_result]);
    if (item.expected_result) rows.push(['Seharusnya', item.expected_result]);
  }
  return rows.map(function(row){
    return '<div class="developer-ticket-context"><span>' + escHtml(row[0]) + '</span><strong>' + escHtml(row[1]) + '</strong></div>';
  }).join('');
}

function renderDeveloperTicketCard(item){
  var statusOptions = developerTicketStatusesFor(item);
  var isFeature = developerTicketKind(item) === 'feature_request';
  return '<article class="developer-ticket-card developer-ticket-category-' + (isFeature ? 'feature' : 'default') + '">'
    + '<div class="developer-ticket-card-head">'
    + '<div><div class="developer-ticket-title">#' + escHtml(item.id) + ' ' + escHtml(item.title || '-') + '</div>'
    + '<div class="developer-ticket-meta">' + escHtml(item.created_at || '-') + ' - ' + escHtml(item.reporter || 'Tanpa pelapor') + '</div></div>'
    + '<div class="developer-ticket-badges">' + developerTicketBadge(item.status, 'status') + developerTicketBadge(item.priority, 'priority') + developerTicketBadge(item.category, 'category') + '</div>'
    + '</div>'
    + '<div class="developer-ticket-desc">' + escHtml(item.description || '-') + '</div>'
    + developerTicketDetailRows(item)
    + (item.page_context ? '<div class="developer-ticket-context"><span>Info</span><strong>' + escHtml(item.page_context) + '</strong></div>' : '')
    + (item.attachment_url ? '<div class="developer-ticket-context"><span>Lampiran</span><strong><a class="developer-ticket-attachment" href="' + escHtml(item.attachment_url) + '" target="_blank" rel="noopener">Lihat lampiran</a></strong></div>' : '')
    + '<div class="developer-ticket-update">'
    + '<select class="input" id="dev-ticket-status-' + escHtml(item.id) + '">' + statusOptions.map(function(status){ return '<option value="' + escHtml(status) + '"' + (status === item.status ? ' selected' : '') + '>' + escHtml(developerTicketDisplay(status, 'status')) + '</option>'; }).join('') + '</select>'
    + '<textarea class="input" id="dev-ticket-note-' + escHtml(item.id) + '" rows="2" placeholder="Catatan untuk tindak lanjut">' + escHtml(item.developer_note || '') + '</textarea>'
    + '<button class="btn btn-primary btn-sm" type="button" onclick="updateDeveloperTicket(' + escHtml(item.id) + ')">Simpan</button>'
    + '</div>'
    + '</article>';
}

function renderDeveloperModalDetails(ticket) {
  if (!ticket) return '<div class="dev-modal-detail-empty">Detail tiket tidak ditemukan.</div>';
  var isFeature = developerTicketKind(ticket) === 'feature_request';
  var quickRows = [
    ['Status', developerTicketDisplay(ticket.status, 'status')],
    ['Prioritas', developerTicketDisplay(ticket.priority, 'priority')],
    ['Kategori', developerTicketDisplay(ticket.category, 'category')],
    ['Update', ticket.updated_at || '-']
  ];
  var detailRows = [['Dibuat', ticket.created_at || '-']];
  if (ticket.page_context) detailRows.push(['Info Terkait', ticket.page_context]);
  if (isFeature) {
    if (ticket.impact) detailRows.push(['Dampak', ticket.impact]);
    if (ticket.expected_flow) detailRows.push(['Alur Harapan', ticket.expected_flow]);
  } else {
    if (ticket.severity) detailRows.push(['Severity', developerTicketDisplay(ticket.severity, 'severity')]);
    if (ticket.steps_to_reproduce) detailRows.push(['Langkah', ticket.steps_to_reproduce]);
    if (ticket.actual_result) detailRows.push(['Hasil Muncul', ticket.actual_result]);
    if (ticket.expected_result) detailRows.push(['Hasil Seharusnya', ticket.expected_result]);
  }
  var quickHtml = quickRows.map(function(row) {
    return '<div><span>' + escHtml(row[0]) + '</span><strong>' + escHtml(row[1]) + '</strong></div>';
  }).join('');
  var detailHtml = detailRows.map(function(row) {
    return '<div><span>' + escHtml(row[0]) + '</span><strong>' + escHtml(row[1]) + '</strong></div>';
  }).join('');
  var attachment = ticket.attachment_url
    ? '<a class="dev-modal-attachment" href="' + escHtml(ticket.attachment_url) + '" target="_blank" rel="noopener">Buka lampiran</a>'
    : '';
  var note = ticket.developer_note
    ? '<div class="dev-modal-note"><span>Catatan Developer</span><p>' + escHtml(ticket.developer_note) + '</p></div>'
    : '';
  return '<div class="dev-modal-quick-grid">' + quickHtml + '</div>'
    + '<div class="dev-modal-ticket-copy"><div><span>Ringkasan Tiket</span><p>' + escHtml(ticket.description || 'Belum ada detail tiket.') + '</p></div>' + attachment + '</div>'
    + '<details class="dev-modal-more"><summary>Detail teknis</summary><div class="dev-modal-detail-grid">' + detailHtml + '</div></details>'
    + note;
}

function renderDeveloperKanbanBoard(items) {
  var cols = [
    { id: 'todo', title: 'Menunggu Review', statuses: ['Open', 'Submitted', 'Under Review'] },
    { id: 'doing', title: 'Dikerjakan', statuses: ['In Progress', 'Building', 'Planned', 'Roadmap'] },
    { id: 'info', title: 'Butuh Info', statuses: ['Need Info'] },
    { id: 'done', title: 'Selesai', statuses: ['Resolved', 'Closed', 'Rejected'] }
  ];

  var html = '<div class="dev-kanban-board">';
  cols.forEach(function(col) {
    var colItems = items.filter(function(i) { return col.statuses.includes(i.status); });
    html += '<div class="dev-kanban-column">';
    html += '<h3>' + escHtml(col.title) + ' <span class="dev-kanban-badge">' + colItems.length + '</span></h3>';
    
    if (colItems.length === 0) {
      html += '<div class="dev-kanban-empty">Tidak ada tiket</div>';
    } else {
      colItems.forEach(function(item) {
        var priorityClass = item.priority === 'Urgent' ? 'priority-urgent' : (item.priority === 'High' ? 'priority-high' : '');
        var threadCount = developerTicketThreadCount(item);
        html += '<div class="dev-ticket-card ' + priorityClass + '" onclick="openDeveloperTicketModal(' + escHtml(item.id) + ')">';
        html += '<div class="dev-ticket-title">#' + escHtml(item.id) + ' ' + escHtml(item.title || '-') + '</div>';
        html += '<div class="dev-ticket-preview">' + escHtml(item.description || 'Belum ada detail.') + '</div>';
        html += '<div class="dev-ticket-meta">';
        html += '<span>' + escHtml(item.reporter || 'CS / Admin') + '</span>';
        html += '<span class="dev-ticket-chat-pill">' + escHtml(threadCount) + ' pesan</span>';
        html += '</div>';
        html += '<div class="dev-ticket-footer">';
        html += '<span>' + escHtml(developerTicketDisplay(item.status, 'status')) + '</span>';
        html += '<button class="btn btn-ghost btn-sm" type="button" onclick="event.stopPropagation(); openDeveloperTicketModal(' + escHtml(item.id) + ')">Buka Chat</button>';
        html += '</div></div>';
      });
    }
    html += '</div>';
  });
  html += '</div>';
  return html;
}

async function openDeveloperTicketModal(id) {
  var overlay = document.getElementById('dev-ticket-modal');
  if (overlay) {
    document.getElementById('dev-modal-title').textContent = 'Tiket #' + id;
    document.getElementById('dev-thread-ticket-id').value = id;
    
    var ticket = currentDeveloperTickets.find(function(t) { return t.id == id; });
    var detail = document.getElementById('dev-modal-detail');
    if (detail) detail.innerHTML = renderDeveloperModalDetails(ticket);
    var messageInput = document.getElementById('dev-thread-input-msg');
    if (messageInput) messageInput.value = '';
    var senderSelect = document.getElementById('dev-thread-sender');
    if (senderSelect) senderSelect.value = 'admin';
    if (ticket) {
      var isFeature = developerTicketKind(ticket) === 'feature_request';
      var subtitle = document.getElementById('dev-modal-subtitle');
      if (subtitle) subtitle.textContent = (ticket.reporter || 'CS / Admin') + ' - ' + developerTicketDisplay(ticket.priority, 'priority') + ' - ' + developerTicketDisplay(ticket.category, 'category');
      var senderName = document.getElementById('dev-thread-sender-name');
      if (senderName && (!senderName.value || senderName.value === 'CS / Admin')) senderName.value = ticket.reporter || 'CS / Admin';
      var select = document.getElementById('dev-modal-status');
      if (select) {
        var options = [
          { title: 'Menunggu Review', val: isFeature ? 'Submitted' : 'Open' },
          { title: 'Dikerjakan', val: isFeature ? 'Building' : 'In Progress' },
          { title: 'Butuh Info', val: 'Need Info' },
          { title: 'Selesai', val: 'Resolved' }
        ];
        if (!options.find(function(o) { return o.val === ticket.status; })) {
           options.push({ title: developerTicketDisplay(ticket.status, 'status'), val: ticket.status });
        }
        select.innerHTML = options.map(function(o) {
          return '<option value="' + o.val + '"' + (o.val === ticket.status ? ' selected' : '') + '>' + escHtml(o.title) + '</option>';
        }).join('');
      }
    }
    
    overlay.classList.add('open');
    
    var container = document.getElementById('dev-thread-messages');
    container.innerHTML = '<div class="cs-template-state">Memuat obrolan...</div>';
    
    try {
      var res = await fetch('/api/developer-tickets/' + id + '/thread', {cache: 'no-store'});
      var data = await res.json();
      if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal memuat obrolan');
      
      var threads = Array.isArray(data.threads) ? data.threads : [];
      if (!threads.length) {
        container.innerHTML = '<div class="cs-template-state">Belum ada obrolan. Ketik pesan di bawah untuk memulai.</div>';
        return;
      }
      
      container.innerHTML = threads.map(function(t) {
        if (t.type === 'log') {
          return '<div class="dev-chat-log">'
               + '<span>' + escHtml(t.details) + ' <small>' + escHtml(t.created_at || '') + '</small></span></div>';
        } else {
          var isDev = t.sender === 'developer';
          return '<div class="dev-chat-bubble ' + (isDev ? 'dev' : 'admin') + '">'
               + '<div class="dev-chat-meta"><strong>' + escHtml(t.sender_name || (isDev ? 'Developer' : 'CS / Admin')) + '</strong><span>' + escHtml(isDev ? 'Developer' : 'CS') + ' - ' + escHtml(t.created_at || '') + '</span></div>'
               + '<div class="dev-chat-text">' + escHtml(t.message) + '</div>'
               + '</div>';
        }
      }).join('');
      
      container.scrollTop = container.scrollHeight;
    } catch (err) {
      container.innerHTML = '<div class="cs-template-state cs-template-state-error">' + escHtml(err.message) + '</div>';
    }
  }
}

function closeDeveloperTicketModal() {
  var overlay = document.getElementById('dev-ticket-modal');
  if (overlay) overlay.classList.remove('open');
}

function updateDeveloperThreadSenderName() {
  var senderEl = document.getElementById('dev-thread-sender');
  var senderNameEl = document.getElementById('dev-thread-sender-name');
  if (!senderEl || !senderNameEl) return;
  if (senderEl.value === 'developer') {
    senderNameEl.value = 'Developer';
    return;
  }
  var id = document.getElementById('dev-thread-ticket-id') ? document.getElementById('dev-thread-ticket-id').value : '';
  var ticket = currentDeveloperTickets.find(function(t) { return t.id == id; });
  senderNameEl.value = (ticket && ticket.reporter) || 'CS / Admin';
}

async function submitDeveloperTicketThread() {
  var id = document.getElementById('dev-thread-ticket-id').value;
  var input = document.getElementById('dev-thread-input-msg');
  var msg = input.value.trim();
  var senderEl = document.getElementById('dev-thread-sender');
  var senderNameEl = document.getElementById('dev-thread-sender-name');
  var sender = senderEl ? senderEl.value : 'admin';
  var senderName = senderNameEl ? senderNameEl.value.trim() : '';
  if (sender !== 'developer') sender = 'admin';
  if (!senderName) senderName = sender === 'developer' ? 'Developer' : 'CS / Admin';
  
  if (!id || !msg) return;
  
  input.disabled = true;
  try {
    var res = await fetch('/api/developer-tickets/' + id + '/thread', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        message: msg,
        sender: sender,
        sender_name: senderName
      })
    });
    var data = await res.json();
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal mengirim pesan');
    
    input.value = '';
    await loadDeveloperTickets();
    openDeveloperTicketModal(id); // Reload messages
  } catch (err) {
    toast('Gagal mengirim pesan: ' + (err.message || ''), 'error');
  } finally {
    input.disabled = false;
    input.focus();
  }
}

async function submitDeveloperTicket(event){
  event.preventDefault();
  var button = document.getElementById('dev-ticket-submit');
  var mode = DEVELOPER_SUPPORT_TABS[developerSupportActiveTab] || DEVELOPER_SUPPORT_TABS.feature;
  var payload = {
    title: developerTicketValue('dev-ticket-title'),
    ticket_type: developerSupportActiveTab === 'feature' ? 'feature_request' : 'developer_report',
    category: developerSupportActiveTab === 'feature' ? 'Feature Request' : (DEVELOPER_REPORT_TYPE_CONFIG[developerReportType] || DEVELOPER_REPORT_TYPE_CONFIG.issue).category,
    priority: developerTicketValue('dev-ticket-priority'),
    severity: developerSupportActiveTab === 'report' ? developerTicketValue('dev-ticket-severity') : '',
    description: developerTicketValue('dev-ticket-description'),
    impact: developerSupportActiveTab === 'feature' ? developerTicketValue('dev-ticket-impact') : '',
    expected_flow: developerSupportActiveTab === 'feature' ? developerTicketValue('dev-ticket-expected-flow') : '',
    steps_to_reproduce: developerSupportActiveTab === 'report' ? developerTicketValue('dev-ticket-steps') : '',
    actual_result: developerSupportActiveTab === 'report' ? developerTicketValue('dev-ticket-actual-result') : '',
    expected_result: developerSupportActiveTab === 'report' ? developerTicketValue('dev-ticket-expected-result') : '',
    reporter: developerTicketValue('dev-ticket-reporter'),
    page_context: developerTicketValue('dev-ticket-context')
  };
  if (!payload.title || !payload.description) return toast('Judul dan deskripsi wajib diisi', 'var(--red)');
  if (!payload.category) payload.category = mode.category;
  if (button) button.disabled = true;
  try {
    payload.attachment_url = await uploadDeveloperTicketAttachment();
    var res = await fetch('/api/developer-tickets', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload)
    });
    var data = await res.json().catch(function(){ return {}; });
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal submit ticket');
    ['dev-ticket-title','dev-ticket-description','dev-ticket-impact','dev-ticket-expected-flow','dev-ticket-steps','dev-ticket-actual-result','dev-ticket-expected-result','dev-ticket-reporter','dev-ticket-context','dev-ticket-attachment'].forEach(function(id){ var el = document.getElementById(id); if (el) el.value = ''; });
    toast(developerSupportActiveTab === 'feature' ? 'Request fitur terkirim' : ((developerReportType === 'feedback' ? 'Feedback' : 'Kendala') + ' terkirim ke Developer'));
    loadDeveloperTickets();
  } catch (err) {
    toast(err.message || 'Gagal submit ticket', 'var(--red)');
  } finally {
    if (button) button.disabled = false;
  }
}

async function updateDeveloperTicket(id){
  var status = developerTicketValue('dev-ticket-status-' + id);
  var note = developerTicketValue('dev-ticket-note-' + id);
  try {
    var res = await fetch('/api/developer-tickets/' + id, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({status: status, developer_note: note})
    });
    var data = await res.json().catch(function(){ return {}; });
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal menyimpan ticket');
    toast('Ticket diperbarui');
    loadDeveloperTickets();
  } catch (err) {
    toast(err.message || 'Gagal menyimpan ticket', 'var(--red)');
  }
}

document.addEventListener('DOMContentLoaded', function(){
  setDeveloperSupportTab('report');
  loadDeveloperCommunityLinks();
});

async function updateTicketStatusFromModal() {
  var id = document.getElementById('dev-thread-ticket-id').value;
  var status = document.getElementById('dev-modal-status').value;
  if (!id) return;
  try {
    var res = await fetch('/api/developer-tickets/' + id, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({status: status})
    });
    var data = await res.json().catch(function(){ return {}; });
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal menyimpan status ticket');
    toast('Status diperbarui');
    await loadDeveloperTickets();
    openDeveloperTicketModal(id);
  } catch (err) {
    toast(err.message || 'Gagal menyimpan status ticket', 'var(--red)');
  }
}
