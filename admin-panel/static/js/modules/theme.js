// ================================================================
// THEME SELECTOR
// ================================================================
(function () {
  var STORAGE_KEY = "sukumba-dashboard-theme";
  var THEMES = ["light", "dark", "brand-light", "brand-dark", "brand"];
  // "brand" is a legacy alias for brand-dark
  var THEME_META = {
    light: { label: "Terang", icon: "&#x2600;" },
    dark: { label: "Gelap", icon: "&#x263E;" },
    "brand-light": { label: "CI Terang", icon: "CI" },
    "brand-dark": { label: "CI Gelap", icon: "CI" },
    brand: { label: "CI Gelap", icon: "CI" }
  };

  function normalizeTheme(theme) {
    if (theme === "brand") return "brand-dark";
    return THEMES.indexOf(theme) >= 0 ? theme : "dark";
  }

  function preferredTheme() {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (THEMES.indexOf(saved) >= 0) return saved;
    } catch (error) {}

    if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
      return "light";
    }
    return "dark";
  }

  function updateLegacyToggle(theme) {
    var button = document.getElementById("theme-toggle");
    var icon = document.getElementById("theme-toggle-icon");
    var text = document.getElementById("theme-toggle-text");
    var meta = THEME_META[theme] || THEME_META.dark;

    if (button) {
      button.setAttribute("aria-label", "Tema aktif: " + meta.label);
      button.setAttribute("aria-pressed", theme !== "dark" ? "true" : "false");
      button.title = "Tema aktif: " + meta.label;
    }
    if (icon) icon.innerHTML = meta.icon;
    if (text) text.textContent = meta.label;
  }

  function updateThemeOptions(theme) {
    document.querySelectorAll("[data-theme-option]").forEach(function (button) {
      var isActive = button.getAttribute("data-theme-option") === theme;
      button.classList.toggle("active", isActive);
      button.setAttribute("aria-checked", isActive ? "true" : "false");
    });
  }

  function updateThemeUi(theme) {
    updateLegacyToggle(theme);
    updateThemeOptions(theme);
  }

  function applyTheme(theme) {
    var safeTheme = normalizeTheme(theme);
    document.documentElement.setAttribute("data-theme", safeTheme);
    updateThemeUi(safeTheme);
  }

  window.setDashboardTheme = function (theme) {
    var safeTheme = normalizeTheme(theme);
    applyTheme(safeTheme);
    try {
      localStorage.setItem(STORAGE_KEY, safeTheme);
    } catch (error) {}
  };

  window.toggleDashboardTheme = function () {
    var current = normalizeTheme(document.documentElement.getAttribute("data-theme") || preferredTheme());
    var next = current === "light" ? "dark" : current === "dark" ? "brand-light" : current === "brand-light" ? "brand-dark" : "light";
    window.setDashboardTheme(next);
  };

  applyTheme(preferredTheme());

  document.addEventListener("DOMContentLoaded", function () {
    var current = normalizeTheme(document.documentElement.getAttribute("data-theme") || preferredTheme());
    updateThemeUi(current);

    var button = document.getElementById("theme-toggle");
    if (button) button.addEventListener("click", window.toggleDashboardTheme);

    document.querySelectorAll("[data-theme-option]").forEach(function (option) {
      option.addEventListener("click", function () {
        window.setDashboardTheme(option.getAttribute("data-theme-option"));
      });
    });
  });
})();
