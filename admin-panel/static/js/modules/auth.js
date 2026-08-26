(function () {
  function byId(id) {
    return document.getElementById(id);
  }

  function initPasswordToggle() {
    var passwordInput = byId("password");
    var togglePassword = byId("togglePassword");
    var eyeOpen = byId("eyeOpen");
    var eyeClosed = byId("eyeClosed");
    if (!passwordInput || !togglePassword || !eyeOpen || !eyeClosed) return;

    togglePassword.addEventListener("click", function () {
      var isPasswordHidden = passwordInput.type === "password";
      passwordInput.type = isPasswordHidden ? "text" : "password";
      eyeOpen.classList.toggle("hidden", isPasswordHidden);
      eyeClosed.classList.toggle("hidden", !isPasswordHidden);
      togglePassword.setAttribute(
        "aria-label",
        isPasswordHidden ? "Sembunyikan password" : "Tampilkan password"
      );
      passwordInput.focus();
    });
  }

  function initLoginSubmitState() {
    var loginForm = byId("loginForm");
    var loginButton = byId("loginButton");
    var loginCard = byId("loginCard");
    var loginButtonText = byId("loginButtonText");
    var loadingIcon = byId("loadingIcon");
    if (!loginForm || !loginButton || !loginCard || !loginButtonText || !loadingIcon) return;

    var isSubmitting = false;
    var loadingLabel = loginForm.dataset.loadingLabel || "Memverifikasi...";
    var successLabel = loginForm.dataset.successLabel || "Membuka dashboard...";

    loginForm.addEventListener("submit", function (event) {
      if (isSubmitting) {
        event.preventDefault();
        return;
      }

      event.preventDefault();
      isSubmitting = true;
      loginCard.classList.add("is-loading");
      loginButton.disabled = true;
      loadingIcon.classList.remove("hidden");
      loginButtonText.textContent = loadingLabel;

      window.setTimeout(function () {
        loginButtonText.textContent = successLabel;
        loginForm.submit();
      }, 650);
    });
  }

  function initCurrentYear() {
    var currentYear = byId("current-year");
    if (currentYear) currentYear.textContent = new Date().getFullYear();
  }

  document.addEventListener("DOMContentLoaded", function () {
    initPasswordToggle();
    initLoginSubmitState();
    initCurrentYear();
  });
})();
