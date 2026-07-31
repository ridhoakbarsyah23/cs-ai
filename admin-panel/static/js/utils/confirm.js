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
