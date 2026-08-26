// ================================================================
// GLOBAL CONFIRM MODAL
// ================================================================
function appConfirm(options) {
  options = options || {};
  return new Promise(function(resolve) {
    var existing = document.getElementById("app-confirm-overlay");
    if (existing) existing.remove();

    var danger = options.danger !== false;
    var overlay = document.createElement("div");
    overlay.id = "app-confirm-overlay";
    overlay.className = "ai-confirm-overlay";
    overlay.innerHTML = '<div class="ai-confirm-dialog" role="dialog" aria-modal="true">'
      + '<div class="ai-confirm-icon">!</div>'
      + '<div class="ai-confirm-copy"><h3>' + escHtml(options.title || "Konfirmasi") + '</h3>'
      + '<p>' + escHtml(options.message || "Lanjutkan aksi ini?") + '</p>'
      + (options.detail ? '<small>' + escHtml(options.detail) + '</small>' : '')
      + '</div>'
      + '<div class="ai-confirm-actions">'
      + '<button class="btn btn-ghost" type="button" data-app-confirm="no">' + escHtml(options.cancelText || "Batal") + '</button>'
      + '<button class="btn ' + (danger ? 'btn-danger' : 'btn-primary') + '" type="button" data-app-confirm="yes">' + escHtml(options.okText || "Ya, lanjutkan") + '</button>'
      + '</div>'
      + '</div>';

    function close(value) {
      overlay.remove();
      resolve(value);
    }

    document.body.appendChild(overlay);
    overlay.querySelector('[data-app-confirm="no"]').onclick = function(){ close(false); };
    overlay.querySelector('[data-app-confirm="yes"]').onclick = function(){ close(true); };
    overlay.addEventListener("click", function(event){
      if (event.target === overlay) close(false);
    });
    document.addEventListener("keydown", function onKey(event){
      if (!document.getElementById("app-confirm-overlay")) return document.removeEventListener("keydown", onKey);
      if (event.key === "Escape") close(false);
      if (event.key === "Enter") close(true);
    });
    window.setTimeout(function(){
      var button = overlay.querySelector('[data-app-confirm="yes"]');
      if (button) button.focus();
    }, 0);
  });
}


// ================================================================
// GLOBAL PROMPT MODAL
// ================================================================
function appPrompt(options) {
  options = options || {};
  return new Promise(function(resolve) {
    var existing = document.getElementById("app-prompt-overlay");
    if (existing) existing.remove();

    var multiline = options.multiline === true;
    var overlay = document.createElement("div");
    overlay.id = "app-prompt-overlay";
    overlay.className = "ai-confirm-overlay";
    overlay.innerHTML = '<div class="ai-confirm-dialog app-prompt-dialog" role="dialog" aria-modal="true">'
      + '<div class="ai-confirm-icon">?</div>'
      + '<div class="ai-confirm-copy"><h3>' + escHtml(options.title || "Input Data") + '</h3>'
      + '<p>' + escHtml(options.message || "Isi data berikut.") + '</p>'
      + (options.detail ? '<small>' + escHtml(options.detail) + '</small>' : '')
      + '</div>'
      + (multiline
        ? '<textarea class="input app-prompt-field" rows="' + escHtml(String(options.rows || 4)) + '" placeholder="' + escHtml(options.placeholder || "") + '">' + escHtml(options.value || "") + '</textarea>'
        : '<input class="input app-prompt-field" type="' + escHtml(options.inputType || "text") + '" value="' + escHtml(options.value || "") + '" placeholder="' + escHtml(options.placeholder || "") + '">')
      + '<div class="ai-confirm-actions">'
      + '<button class="btn btn-ghost" type="button" data-app-prompt="cancel">' + escHtml(options.cancelText || "Batal") + '</button>'
      + '<button class="btn btn-primary" type="button" data-app-prompt="ok">' + escHtml(options.okText || "Simpan") + '</button>'
      + '</div>'
      + '</div>';

    function close(value) {
      overlay.remove();
      resolve(value);
    }

    document.body.appendChild(overlay);
    var field = overlay.querySelector(".app-prompt-field");
    overlay.querySelector('[data-app-prompt="cancel"]').onclick = function(){ close(null); };
    overlay.querySelector('[data-app-prompt="ok"]').onclick = function(){ close(field ? field.value : ""); };
    overlay.addEventListener("click", function(event){
      if (event.target === overlay) close(null);
    });
    document.addEventListener("keydown", function onKey(event){
      if (!document.getElementById("app-prompt-overlay")) return document.removeEventListener("keydown", onKey);
      if (event.key === "Escape") close(null);
      if (event.key === "Enter" && !multiline) close(field ? field.value : "");
    });
    window.setTimeout(function(){
      if (field) {
        field.focus();
        if (field.select) field.select();
      }
    }, 0);
  });
}
