// ================================================================
// DEVELOPER SUPPORT
// ================================================================

var developerTicketSearchTimer = null;

function developerTicketValue(id){
  var el = document.getElementById(id);
  return el ? String(el.value || '').trim() : '';
}

function developerTicketBadge(value, type){
  var safe = escHtml(value || '-');
  var cls = 'badge-blue';
  if (type === 'priority' && value === 'Urgent') cls = 'badge-red';
  else if (type === 'priority' && value === 'High') cls = 'badge-amber';
  else if (type === 'priority' && value === 'Low') cls = 'badge-green';
  else if (type === 'status' && value === 'Resolved') cls = 'badge-green';
  else if (type === 'status' && value === 'Closed') cls = 'badge-red';
  else if (type === 'status' && value === 'In Progress') cls = 'badge-amber';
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

  list.innerHTML = '<div class="cs-template-state">Memuat laporan...</div>';
  if (count) count.textContent = 'Memuat...';

  var params = new URLSearchParams();
  var status = developerTicketValue('dev-filter-status');
  var priority = developerTicketValue('dev-filter-priority');
  var q = developerTicketValue('dev-filter-q');
  if (status) params.set('status', status);
  if (priority) params.set('priority', priority);
  if (q) params.set('q', q);

  try {
    var res = await fetch('/api/developer-tickets' + (params.toString() ? '?' + params.toString() : ''), {cache: 'no-store'});
    var data = await res.json();
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal memuat laporan');
    var items = Array.isArray(data.items) ? data.items : [];
    if (count) count.textContent = items.length + ' laporan';
    if (summary) {
      var s = data.summary || {};
      summary.innerHTML = ['Open', 'In Progress', 'Need Info', 'Resolved', 'Closed'].map(function(key){
        return '<div><span>' + escHtml(key) + '</span><strong>' + escHtml(s[key] || 0) + '</strong></div>';
      }).join('');
    }
    if (!items.length) {
      list.innerHTML = '<div class="cs-template-state">Belum ada laporan pengembang.</div>';
      return;
    }
    list.innerHTML = items.map(renderDeveloperTicketCard).join('');
  } catch (err) {
    console.error('loadDeveloperTickets error:', err);
    if (count) count.textContent = 'Gagal';
    list.innerHTML = '<div class="cs-template-state cs-template-state-error">' + escHtml(err.message || 'Gagal memuat laporan') + '</div>';
  }
}

function renderDeveloperTicketCard(item){
  return '<article class="developer-ticket-card">'
    + '<div class="developer-ticket-card-head">'
    + '<div><div class="developer-ticket-title">#' + escHtml(item.id) + ' ' + escHtml(item.title || '-') + '</div>'
    + '<div class="developer-ticket-meta">' + escHtml(item.created_at || '-') + ' - ' + escHtml(item.reporter || 'Tanpa pelapor') + '</div></div>'
    + '<div class="developer-ticket-badges">' + developerTicketBadge(item.status, 'status') + developerTicketBadge(item.priority, 'priority') + '<span class="badge badge-blue">' + escHtml(item.category || '-') + '</span></div>'
    + '</div>'
    + '<div class="developer-ticket-desc">' + escHtml(item.description || '-') + '</div>'
    + (item.page_context ? '<div class="developer-ticket-context"><span>Konteks</span><strong>' + escHtml(item.page_context) + '</strong></div>' : '')
    + (item.attachment_url ? '<div class="developer-ticket-context"><span>Lampiran</span><strong><a class="developer-ticket-attachment" href="' + escHtml(item.attachment_url) + '" target="_blank" rel="noopener">Lihat lampiran</a></strong></div>' : '')
    + '<div class="developer-ticket-update">'
    + '<select class="input" id="dev-ticket-status-' + escHtml(item.id) + '">' + ['Open','In Progress','Need Info','Resolved','Closed'].map(function(status){ return '<option' + (status === item.status ? ' selected' : '') + '>' + status + '</option>'; }).join('') + '</select>'
    + '<textarea class="input" id="dev-ticket-note-' + escHtml(item.id) + '" rows="2" placeholder="Catatan developer">' + escHtml(item.developer_note || '') + '</textarea>'
    + '<button class="btn btn-primary btn-sm" type="button" onclick="updateDeveloperTicket(' + escHtml(item.id) + ')">Simpan</button>'
    + '</div>'
    + '</article>';
}

async function submitDeveloperTicket(event){
  event.preventDefault();
  var button = document.getElementById('dev-ticket-submit');
  var payload = {
    title: developerTicketValue('dev-ticket-title'),
    category: developerTicketValue('dev-ticket-category'),
    priority: developerTicketValue('dev-ticket-priority'),
    description: developerTicketValue('dev-ticket-description'),
    reporter: developerTicketValue('dev-ticket-reporter'),
    page_context: developerTicketValue('dev-ticket-context')
  };
  if (!payload.title || !payload.description) return toast('Judul dan deskripsi wajib diisi', 'var(--red)');
  if (button) button.disabled = true;
  try {
    payload.attachment_url = await uploadDeveloperTicketAttachment();
    var res = await fetch('/api/developer-tickets', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload)
    });
    var data = await res.json().catch(function(){ return {}; });
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal mengirim laporan');
    ['dev-ticket-title','dev-ticket-description','dev-ticket-reporter','dev-ticket-context','dev-ticket-attachment'].forEach(function(id){ var el = document.getElementById(id); if (el) el.value = ''; });
    toast('Laporan terkirim');
    loadDeveloperTickets();
  } catch (err) {
    toast(err.message || 'Gagal mengirim laporan', 'var(--red)');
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
    if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal menyimpan laporan');
    toast('Laporan diperbarui');
    loadDeveloperTickets();
  } catch (err) {
    toast(err.message || 'Gagal menyimpan laporan', 'var(--red)');
  }
}
