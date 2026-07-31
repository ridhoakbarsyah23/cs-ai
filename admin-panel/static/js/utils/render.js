// ================================================================
// RENDER HELPERS
// ================================================================
var mediaPreviewZoom = 1;
function escHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderMedia(url, options) {
  if (!url) return "";
  options = options || {};
  var safeUrl = escHtml(url);
  if (url.match(/\.(mp4|mov|webm)$/i)) return '<video src="' + safeUrl + '" controls style="max-height:180px;border-radius:8px;margin-top:12px;max-width:100%"></video>';
  if (url.match(/\.pdf$/i)) return '<a href="' + safeUrl + '" target="_blank" rel="noopener" class="media-thumb media-file-link">Lihat PDF</a>';
  var title = escHtml(options.title || "Preview media");
  if (options.previewModal) {
    return '<img src="' + safeUrl + '" alt="' + title + '" data-preview-title="' + title + '" data-preview-modal="true" class="media-thumb">';
  }
  return '<img src="' + safeUrl + '" alt="' + title + '" data-preview-title="' + title + '" class="media-thumb" onclick="window.open(this.src)">';
}

function openMediaPreview(eventOrImg, imgMaybe) {
  if (eventOrImg && eventOrImg.preventDefault) {
    eventOrImg.preventDefault();
    eventOrImg.stopPropagation();
  }
  var img = imgMaybe || eventOrImg;
  var modal = document.getElementById("modal-media-preview");
  var preview = document.getElementById("media-preview-content");
  var title = document.getElementById("media-preview-title");
  if (!modal || !preview || !img) return;
  ensureMediaPreviewControls(modal);

  var source = img.getAttribute("src") || "";
  var label = img.getAttribute("data-preview-title") || "Preview testimoni";
  if (title) title.textContent = label;
  mediaPreviewZoom = 1;
  preview.innerHTML = '<img src="' + escHtml(source) + '" alt="' + escHtml(label) + '" class="media-preview-image">';
  modal.classList.add("active", "open");
  applyMediaPreviewZoom();
}

function ensureMediaPreviewControls(modal) {
  if (!modal) return;
  var overlay = document.getElementById("modal-media-preview");
  if (!overlay || overlay.querySelector(".media-preview-floating-actions")) return;
  var actions = document.createElement("div");
  actions.className = "media-preview-floating-actions";
  actions.innerHTML = ''
    + '<button class="media-preview-control-btn" type="button" onclick="zoomMediaPreview(-0.1)" aria-label="Zoom out">Zoom -</button>'
    + '<button class="media-preview-control-btn media-preview-control-reset" type="button" onclick="resetMediaPreviewZoom()" id="media-preview-zoom-label">100%</button>'
    + '<button class="media-preview-control-btn" type="button" onclick="zoomMediaPreview(0.1)" aria-label="Zoom in">Zoom +</button>';
  overlay.appendChild(actions);
}

function clampMediaPreviewZoom(value) {
  return Math.max(0.35, Math.min(3, value));
}

function applyMediaPreviewZoom() {
  var preview = document.getElementById("media-preview-content");
  var img = preview ? preview.querySelector(".media-preview-image") : null;
  var label = document.getElementById("media-preview-zoom-label");
  if (img) {
    var width = Math.round(mediaPreviewZoom * 100);
    img.style.width = width + "%";
    img.style.maxWidth = "none";
    img.style.maxHeight = "none";
  }
  if (label) label.textContent = Math.round(mediaPreviewZoom * 100) + "%";
}

function setMediaPreviewZoom(value) {
  mediaPreviewZoom = clampMediaPreviewZoom(value);
  applyMediaPreviewZoom();
}

function zoomMediaPreview(delta) {
  setMediaPreviewZoom(mediaPreviewZoom + delta);
}

function resetMediaPreviewZoom() {
  setMediaPreviewZoom(1);
}

function closeMediaPreview() {
  var modal = document.getElementById("modal-media-preview");
  var preview = document.getElementById("media-preview-content");
  var controls = modal ? modal.querySelector(".media-preview-floating-actions") : null;
  mediaPreviewZoom = 1;
  applyMediaPreviewZoom();
  if (controls) controls.remove();
  if (preview) preview.innerHTML = "";
  if (modal) modal.classList.remove("active", "open");
}

document.addEventListener("wheel", function (event) {
  var preview = event.target && event.target.closest ? event.target.closest("#media-preview-content") : null;
  if (!preview || !event.ctrlKey) return;
  event.preventDefault();
  zoomMediaPreview(event.deltaY < 0 ? 0.1 : -0.1);
}, { passive: false });

document.addEventListener("click", function (event) {
  var target = event.target && event.target.closest ? event.target.closest(".media-thumb[data-preview-modal='true']") : null;
  if (!target || target.getAttribute("data-preview-modal") !== "true") return;
  openMediaPreview(event, target);
});

function renderAnswerText(text) {
  var lines = String(text || "").split(/\n+/).map(function (line) { return line.trim(); }).filter(Boolean);
  if (!lines.length) return "<p>-</p>";
  var html = "";
  var inList = false;
  lines.forEach(function (line) {
    var bullet = line.match(/^[-*]\s+(.+)$/);
    if (bullet) {
      if (!inList) { html += "<ul>"; inList = true; }
      html += "<li>" + escHtml(bullet[1]) + "</li>";
    } else {
      if (inList) { html += "</ul>"; inList = false; }
      html += "<p>" + escHtml(line) + "</p>";
    }
  });
  if (inList) html += "</ul>";
  return html;
}

async function previewFile(inputId, previewId, hiddenId) {
  var file = document.getElementById(inputId).files[0];
  if (!file) return;
  var preview = document.getElementById(previewId);
  var hidden = document.getElementById(hiddenId);
  if (hidden) hidden.value = "";
  preview.innerHTML = '<span style="color:var(--text2);font-size:12px">Uploading...</span>';
  var fd = new FormData(); fd.append("file", file);
  try {
    var res = await fetch("/api/upload", { method: "POST", body: fd });
    var data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || "Upload gagal");
    if (data.success) {
      if (hidden) hidden.value = data.url;
      preview.innerHTML = renderMedia(data.url);
    }
  } catch (e) { preview.innerHTML = '<span style="color:var(--red)">' + escHtml(e.message || "Upload gagal") + '</span>'; }
}
