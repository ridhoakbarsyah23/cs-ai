// ================================================================
// ANALYTICS & LOGS
// ================================================================
var analyticsRefreshTimer = null;
var analyticsLogsPage = 1;
var analyticsPeriodDays = 7;
var analyticsDailyChartInstance = null;
var analyticsFunnelChartInstance = null;

async function loadAnalytics(){
  try{
    var data = await (await fetch("/api/analytics?days=" + analyticsPeriodDays)).json();
    document.getElementById("stat-total").textContent = data.total;
    document.getElementById("stat-today").textContent = data.today;
    document.getElementById("stat-users").textContent = data.unique_users;

    // Metrik Bisnis
    if (document.getElementById("stat-closings")) {
      document.getElementById("stat-closings").textContent = data.total_closings;
      var conversionRate = data.total_leads > 0 ? ((data.total_closings / data.total_leads) * 100).toFixed(1) : "0.0";
      document.getElementById("stat-conversion-rate").textContent = conversionRate + "% Konversi";
    }
    if (document.getElementById("stat-handoffs")) {
      document.getElementById("stat-handoffs").textContent = data.total_handoffs;
    }
    var labels = {1: "Hari ini", 7: "7 hari terakhir", 30: "30 hari terakhir", 90: "90 hari terakhir"};
    document.getElementById("analytics-period-label").textContent = labels[data.days] || labels[7];
    renderAnalyticsChart(data.daily || [], data.period_start, data.period_end);
    renderAnalyticsFunnel(data.funnel || []);

    var medals = ["🥇","🥈","🥉","4️⃣","5️⃣"];
    var el = document.getElementById("top-users");
    if(!data.top_users.length){ el.innerHTML = '<div style="color:var(--text3);font-size:13px;text-align:center;padding:20px">Belum ada data</div>'; return; }
    el.innerHTML = "";
    data.top_users.forEach(function(u,i){
      var div = document.createElement("div");
      div.style.cssText = "display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border)";
      div.innerHTML = '<div style="display:flex;align-items:center;gap:10px"><span>'+medals[i]+'</span><span style="font-family:\'DM Mono\',monospace;font-size:12px">'+u.number+'</span></div><span class="badge badge-teal">'+u.count+' pesan</span>';
      el.appendChild(div);
    });
  } catch(e){}
}

function changeAnalyticsPeriod(value){
  analyticsPeriodDays = parseInt(value, 10) || 7;
  analyticsLogsPage = 1;
  refreshAnalyticsPage();
}

function renderAnalyticsChart(daily, periodStart, periodEnd){
  var el = document.getElementById("analytics-daily-chart");
  if(!el) return;
  var counts = {};
  (daily || []).forEach(function(item){ counts[item.day] = Number(item.count) || 0; });
  function localDate(value){
    var parts = String(value || "").split("-").map(Number);
    return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
  }
  function dateKey(value){
    return value.getFullYear() + "-" + String(value.getMonth() + 1).padStart(2, "0") + "-" + String(value.getDate()).padStart(2, "0");
  }
  
  var cursor = localDate(periodStart);
  var end = localDate(periodEnd);
  var categories = [];
  var seriesData = [];
  
  var isDark = document.documentElement.getAttribute('data-theme') === 'dark' || document.documentElement.getAttribute('data-theme') === 'brand-dark';

  while(cursor <= end){
    var day = dateKey(cursor);
    var label = cursor.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
    categories.push(label);
    seriesData.push(counts[day] || 0);
    cursor.setDate(cursor.getDate() + 1);
  }

  var options = {
    series: [{
      name: 'Pesan',
      data: seriesData
    }],
    chart: {
      type: 'area',
      height: 250,
      fontFamily: '"Plus Jakarta Sans", sans-serif',
      toolbar: { show: false },
      background: 'transparent',
      animations: { enabled: true, easing: 'easeinout', speed: 800 }
    },
    colors: ['#0ea5e9'],
    fill: {
      type: 'gradient',
      gradient: {
        shadeIntensity: 1,
        opacityFrom: 0.4,
        opacityTo: 0.05,
        stops: [0, 90, 100]
      }
    },
    dataLabels: { enabled: false },
    stroke: { curve: 'smooth', width: 2 },
    xaxis: {
      categories: categories,
      axisBorder: { show: false },
      axisTicks: { show: false },
      tooltip: { enabled: false }
    },
    theme: { mode: isDark ? 'dark' : 'light' },
    grid: {
      strokeDashArray: 4,
      xaxis: { lines: { show: true } }
    },
    tooltip: {
      y: {
        title: {
          formatter: function(){ return 'Pesan'; }
        },
        formatter: function(value){ return String(value || 0); }
      }
    }
  };

  if(analyticsDailyChartInstance) {
    analyticsDailyChartInstance.updateOptions({
      xaxis: { categories: categories },
      theme: { mode: isDark ? 'dark' : 'light' }
    }, false, false);
    analyticsDailyChartInstance.updateSeries([{ name: 'Pesan', data: seriesData }]);
  } else {
    el.innerHTML = '';
    analyticsDailyChartInstance = new ApexCharts(el, options);
    analyticsDailyChartInstance.render();
  }
}

function renderAnalyticsFunnel(items){
  var el = document.getElementById("analytics-funnel");
  if(!el) return;
  
  var categories = [];
  var seriesData = [];
  
  var isDark = document.documentElement.getAttribute('data-theme') === 'dark' || document.documentElement.getAttribute('data-theme') === 'brand-dark';

  (items || []).forEach(function(item){
    categories.push(item.label);
    seriesData.push(Number(item.value) || 0);
  });

  var options = {
    series: [{
      name: 'Jumlah',
      data: seriesData
    }],
    chart: {
      type: 'bar',
      height: 250,
      fontFamily: '"Plus Jakarta Sans", sans-serif',
      toolbar: { show: false },
      background: 'transparent'
    },
    plotOptions: {
      bar: {
        borderRadius: 4,
        horizontal: true,
        barHeight: '50%',
        colors: {
          ranges: [{
            from: 0,
            to: 99999999,
            color: '#10b981'
          }]
        }
      }
    },
    dataLabels: {
      enabled: true,
      textAnchor: 'start',
      style: {
        colors: ['#fff']
      },
      offsetX: 0,
      dropShadow: { enabled: true }
    },
    xaxis: {
      categories: categories,
      axisBorder: { show: false }
    },
    grid: {
      strokeDashArray: 4,
      xaxis: { lines: { show: true } },
      yaxis: { lines: { show: false } }
    },
    theme: {
      mode: isDark ? 'dark' : 'light'
    },
    tooltip: {
      y: {
        title: {
          formatter: function(){ return 'Jumlah'; }
        },
        formatter: function(value){ return String(value || 0); }
      }
    }
  };

  if(analyticsFunnelChartInstance) {
    analyticsFunnelChartInstance.updateOptions({
      xaxis: { categories: categories },
      theme: { mode: isDark ? 'dark' : 'light' }
    }, false, false);
    analyticsFunnelChartInstance.updateSeries([{ name: 'Jumlah', data: seriesData }]);
  } else {
    el.innerHTML = '';
    analyticsFunnelChartInstance = new ApexCharts(el, options);
    analyticsFunnelChartInstance.render();
  }
}

function refreshAnalyticsPage(){
  loadAnalytics();
  loadLogs(analyticsLogsPage);
}

function startAnalyticsRealtime(){
  refreshAnalyticsPage();
  if(analyticsRefreshTimer) clearInterval(analyticsRefreshTimer);
  analyticsRefreshTimer = setInterval(function(){
    var section = document.getElementById("section-logs");
    if(section && section.classList.contains("active")){
      refreshAnalyticsPage();
    }
  }, 5000);
}

function escapeLogText(value){
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function loadLogs(page){
  page = page||1;
  analyticsLogsPage = page;
  try{
    var data = await (await fetch("/api/logs?page="+page)).json();
    var el = document.getElementById("logs-list");
    if(!data.logs.length){ el.innerHTML = '<div style="text-align:center;color:var(--text3);padding:32px">Belum ada percakapan</div>'; return; }
    el.innerHTML = "";
    data.logs.forEach(function(log){
      var div = document.createElement("div"); div.className = "log-card";
      var aiResponse = String(log.ai_response || "").trim();
      div.innerHTML = '<div class="log-header"><span class="log-number">'+escapeLogText(log.user_number)+'</span><span class="log-time">'+escapeLogText(log.timestamp)+'</span></div>'
        +'<div class="log-message log-user">'+escapeLogText(log.user_message)+'</div>'
        +(aiResponse ? '<div class="log-message log-ai">'+escapeLogText(aiResponse)+'</div>' : '');
      el.appendChild(div);
    });
    renderLogsPagination(page, Math.ceil(data.total/20));
  } catch(e){}
}

function getLogsPaginationItems(current, total){
  var siblingCount = window.matchMedia("(max-width: 640px)").matches ? 1 : 2;
  var pages = [];

  function add(value){
    if(pages[pages.length - 1] !== value) pages.push(value);
  }

  add(1);

  var start = Math.max(2, current - siblingCount);
  var end = Math.min(total - 1, current + siblingCount);

  if(start > 2) add("ellipsis-left");
  for(var i=start;i<=end;i++) add(i);
  if(end < total - 1) add("ellipsis-right");

  if(total > 1) add(total);
  return pages;
}

function renderLogsPagination(page, total){
  var pg = document.getElementById("pagination");
  if(!pg) return;

  pg.innerHTML = "";
  pg.setAttribute("aria-label", "Navigasi halaman riwayat percakapan");

  if(total <= 1) return;

  var info = document.createElement("div");
  info.className = "pagination-info";
  info.textContent = "Halaman " + page + " dari " + total;
  pg.appendChild(info);

  var controls = document.createElement("div");
  controls.className = "pagination-controls";
  pg.appendChild(controls);

  function createButton(label, targetPage, className, disabled){
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "page-btn" + (className ? " " + className : "");
    btn.textContent = label;
    btn.disabled = !!disabled;
    btn.setAttribute("data-pg", targetPage);
    btn.onclick = function(){
      if(!this.disabled) loadLogs(parseInt(this.dataset.pg, 10));
    };
    return btn;
  }

  controls.appendChild(createButton("‹ Sebelumnya", Math.max(1, page - 1), "page-btn-nav", page === 1));

  getLogsPaginationItems(page, total).forEach(function(item){
    if(typeof item === "string"){
      var dots = document.createElement("span");
      dots.className = "page-ellipsis";
      dots.textContent = "...";
      controls.appendChild(dots);
      return;
    }

    var btn = createButton(item, item, item === page ? "active" : "", false);
    btn.setAttribute("aria-label", "Halaman " + item);
    if(item === page) btn.setAttribute("aria-current", "page");
    controls.appendChild(btn);
  });

  controls.appendChild(createButton("Berikutnya ›", Math.min(total, page + 1), "page-btn-nav", page === total));
}
