// ================================================================
// INIT
// ================================================================
document.addEventListener("DOMContentLoaded", function () {
  if (typeof showSection === "function") {
    showSection("whatsapp");
  }

  if (typeof startWALiveClock === "function") {
    startWALiveClock();
  }

  if (typeof loadWAStatus === "function") {
    loadWAStatus();
    setInterval(loadWAStatus, 30000);
  }

  if (typeof startOrderNotifications === "function") {
    startOrderNotifications();
  }

  if (typeof startPaymentNotifications === "function") {
    startPaymentNotifications();
  }

  if (typeof startHandoffNotifications === "function") {
    startHandoffNotifications();
  }

  if (typeof startLeadsAutoRefresh === "function") {
    startLeadsAutoRefresh();
  }

  if (typeof loadCsTemplates === "function") {
    loadCsTemplates();
  }
});
