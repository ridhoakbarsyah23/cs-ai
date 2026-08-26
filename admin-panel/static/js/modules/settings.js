// ================================================================
// SETTINGS
// ================================================================
var currentSettingsTab = "appearance";
try { currentSettingsTab = localStorage.getItem("settings_tab") || currentSettingsTab; } catch (_e) {}

function setSettingsTab(tab){
  currentSettingsTab = tab || "appearance";
  if (!document.getElementById("settings-tab-" + currentSettingsTab)) currentSettingsTab = "appearance";
  try { localStorage.setItem("settings_tab", currentSettingsTab); } catch (_e) {}
  document.querySelectorAll("#section-settings .settings-tab").forEach(function(btn){
    var active = btn.dataset.settingsTab === currentSettingsTab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll("#section-settings .settings-tab-panel").forEach(function(panel){
    var active = panel.id === "settings-tab-" + currentSettingsTab;
    panel.classList.toggle("active", active);
    panel.hidden = !active;
  });
}

function initSettingsTabs(){
  setSettingsTab(currentSettingsTab);
}

document.addEventListener("DOMContentLoaded", initSettingsTabs);

var LLM_PROVIDER_PRESETS = {
  openrouter: { apiUrl: "https://openrouter.ai/api/v1/chat/completions", model: "qwen/qwen3-32b:free", keyLabel: "OpenRouter" },
  gemini: { apiUrl: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", model: "gemini-3.6-flash", keyLabel: "Gemini" },
  groq: { apiUrl: "https://api.groq.com/openai/v1/chat/completions", model: "llama-3.1-8b-instant", keyLabel: "Groq" },
  openai: { apiUrl: "", model: "", keyLabel: "OpenAI-compatible" },
  local: { apiUrl: "", model: "", keyLabel: "Local LLM" }
};

function applyLlmProviderPreset(force){
  var providerEl = document.getElementById("s-provider");
  var apiUrlEl = document.getElementById("s-api-url");
  var modelEl = document.getElementById("s-model");
  var apiKeyEl = document.getElementById("s-apikey");
  if (!providerEl || !apiUrlEl || !modelEl) return;
  var preset = LLM_PROVIDER_PRESETS[providerEl.value] || {};
  if (force || !apiUrlEl.value.trim()) apiUrlEl.value = preset.apiUrl || apiUrlEl.value;
  if (force || !modelEl.value.trim()) modelEl.value = preset.model || modelEl.value;
  if (apiKeyEl && preset.keyLabel) apiKeyEl.placeholder = preset.keyLabel + " key";
}

function initLlmProviderPreset(){
  var providerEl = document.getElementById("s-provider");
  if (!providerEl) return;
  providerEl.addEventListener("change", function(){ applyLlmProviderPreset(true); });
}

document.addEventListener("DOMContentLoaded", initLlmProviderPreset);
async function loadSettings(){
  var s = await api.get("/api/settings");
  document.getElementById("s-name").value = s.company_name||"";
  document.getElementById("s-wa-gateway").value = s.wa_gateway_number||"";
  document.getElementById("s-location").value = s.company_location||"";
  document.getElementById("s-hours").value = s.company_hours||"";
  document.getElementById("s-contact").value = s.company_contact||"";
  document.getElementById("s-payment-info").value = s.payment_info||"";
  document.getElementById("s-provider").value = s.llm_provider||"openrouter";
  document.getElementById("s-api-url").value = s.llm_api_url||"";
  document.getElementById("s-model").value = s.ai_model||"";
  applyLlmProviderPreset(false);
  var apiKeyInput = document.getElementById("s-apikey");
  apiKeyInput.value = "";
  apiKeyInput.placeholder = (s.llm_api_key_configured || s.groq_api_key_configured)
    ? "API key sudah tersimpan. Isi hanya jika ingin mengganti."
    : apiKeyInput.placeholder;
  document.getElementById("s-temp").value = s.ai_temperature||"0.7";
  document.getElementById("s-tokens").value = s.ai_max_tokens||"500";
  var tgTokenInput = document.getElementById("s-tg-token");
  tgTokenInput.value = "";
  tgTokenInput.placeholder = s.telegram_bot_token_configured
    ? "Token sudah tersimpan. Isi hanya jika ingin mengganti."
    : "";
}
async function saveSettings(){
  await api.post("/api/settings", {
    company_name: document.getElementById("s-name").value,
    wa_gateway_number: document.getElementById("s-wa-gateway").value,
    company_location: document.getElementById("s-location").value,
    company_hours: document.getElementById("s-hours").value,
    company_contact: document.getElementById("s-contact").value,
    payment_info: document.getElementById("s-payment-info").value,
    llm_provider: document.getElementById("s-provider").value,
    llm_api_url: document.getElementById("s-api-url").value,
    llm_api_key: document.getElementById("s-apikey").value,
    ai_model: document.getElementById("s-model").value,
    groq_api_key: document.getElementById("s-apikey").value,
    ai_temperature: document.getElementById("s-temp").value,
    ai_max_tokens: document.getElementById("s-tokens").value
  });
  toast("Settings berhasil diperbarui", "success");
}


async function saveTgToken(){
  await api.post("/api/settings", {telegram_bot_token: document.getElementById("s-tg-token").value});
  toast("Token Telegram berhasil diperbarui", "success");
}
async function setTelegramWebhook(){
  var token = document.getElementById("s-tg-token").value.trim();
  if(!token){ toast("Isi token dulu!", "var(--red)"); return; }
  await saveTgToken();
  var res = await api.post("/api/telegram-set-webhook", {});
  if(res.success) toast("Webhook berhasil diset!"); else toast("Error: "+res.error, "var(--red)");
}
async function loadTgUsers(){
  try{
    var users = await api.get("/api/telegram-users");
    var el = document.getElementById("tg-users-list");
    if(!users.length){ el.innerHTML = '<div style="color:var(--text3);font-size:12px;padding:12px 0">Belum ada user terdaftar</div>'; return; }
    el.innerHTML = "";
    users.forEach(function(u){
      var div = document.createElement("div");
      div.style.cssText = "display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border)";
      div.innerHTML = '<div><div style="font-weight:600;font-size:13px">'+u.name+'</div><div style="font-family:\'DM Mono\',monospace;font-size:11px;color:var(--text2)">'+u.chat_id+'</div></div>';
      var btn = document.createElement("button");
      btn.className = "del-btn"; btn.textContent = "✕";
      btn.setAttribute("data-uid", u.id);
      btn.onclick = function(){ deleteTgUser(parseInt(this.dataset.uid)); };
      div.appendChild(btn); el.appendChild(div);
    });
  } catch(e){}
}
async function openAddTgUser(){
  var chatId = await appPrompt({
    title: "Tambah User Telegram",
    message: "Masukkan Chat ID Telegram penerima notifikasi.",
    placeholder: "Contoh: 123456789",
    okText: "Lanjut",
    cancelText: "Batal"
  });
  if(!chatId || !chatId.trim()) return;
  var name = await appPrompt({
    title: "Nama User Telegram",
    message: "Masukkan nama CS atau penerima notifikasi.",
    placeholder: "Contoh: CS Syifa",
    okText: "Tambah User",
    cancelText: "Batal"
  });
  if(!name || !name.trim()) return;
  var res = await api.post("/api/telegram-users", {chat_id:chatId.trim(), name:name.trim()});
  if(res.success){ toast("User Telegram berhasil ditambahkan", "success"); loadTgUsers(); } else toast("Error: "+res.error, "error");
}
async function deleteTgUser(id){
  var ok = await appConfirm({
    title: "Hapus User Telegram",
    message: "User ini akan dihapus dari daftar penerima notifikasi Telegram.",
    okText: "Hapus",
    cancelText: "Batal"
  });
  if(!ok) return;
  await api.delete("/api/telegram-users/"+id);
  loadTgUsers(); toast("User Telegram berhasil dihapus", "success");
}

function cleanWaNumberInput(){
  var num = (document.getElementById("reset-memory-number").value || "").replace(/\D/g, "");
  if(num.startsWith("0")) return "62" + num.slice(1);
  if(num.startsWith("8")) return "62" + num;
  return num;
}
async function checkCustomerMemory(){
  var num = cleanWaNumberInput();
  var out = document.getElementById("memory-reset-result");
  if(!num){ toast("Isi nomor WA dulu", "var(--red)"); return; }
  try{
    var data = await api.get("/api/customer-profile/"+num);
    var history = [];
    try{
      history = await api.get("/api/conversation/history/"+num+"?limit=5");
      if(!Array.isArray(history)) history = [];
    }catch(_e){}
    var keys = data.profile ? Object.keys(data.profile) : [];
    var summary = data.summary || "";
    var parts = [];
    if(keys.length) parts.push("Profile: " + keys.join(", "));
    if(summary) parts.push("Summary: " + summary);
    if(history.length) parts.push("History terakhir: " + history.length + " pesan");
    out.textContent = parts.length
      ? "Memory ditemukan. " + parts.join(" | ")
      : "Tidak ada profile/summary permanent atau history untuk nomor ini.";
  } catch(e){
    out.textContent = "Gagal cek memory.";
  }
}
async function resetCustomerMemory(){
  var num = cleanWaNumberInput();
  var out = document.getElementById("memory-reset-result");
  if(!num){ toast("Isi nomor WA dulu", "var(--red)"); return; }
  var ok = await appConfirm({
    title: "Reset Memory Customer",
    message: "Reset history chat dan memory permanent untuk " + num + "?",
    detail: "Data memory dan history nomor ini akan dihapus.",
    okText: "Reset",
    cancelText: "Batal"
  });
  if(!ok) return;
  try{
    var data = await api.delete("/api/customer-memory/"+num);
    if(!data.success) throw new Error(data.error || "Reset gagal");
    out.textContent = "Reset berhasil. History terhapus: "+data.history_deleted+", profile terhapus: "+data.profile_deleted+".";
    toast("Memory customer di-reset");
  } catch(e){
    out.textContent = "Gagal reset: " + e.message;
    toast("Gagal reset memory", "var(--red)");
  }
}

async function unlockAiSettings() {
  const pwd = document.getElementById("dev-password-input").value;
  if(!pwd) {
    toast("Masukkan kata sandi!", "var(--red)");
    return;
  }
  const res = await api.post("/api/verify-dev", { password: pwd });
  if(res.success) {
    document.getElementById("ai-engine-lock").style.display = "none";
    document.getElementById("ai-engine-form").style.display = "block";
    toast("Akses AI Engine dibuka!");
  } else {
    toast("Kata sandi salah!", "var(--red)");
  }
}
