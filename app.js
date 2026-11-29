/**
 * ============================================================================
 * DASHBOARD MONITORING KEGIATAN HARIAN PRIBADI — FRONTEND (Tahap 2 v2.0.1)
 * ============================================================================
 */

// WAJIB GANTI dengan URL Deployment Web App Google Apps Script Anda (.../exec)
const API_URL = "https://script.google.com/macros/s/AKfycbyrTFgKjjgSRlC3sEWxI20ysJhY-PLrVStncKdoo38Bd7sl-Sp7oVkF25n6_fvnnQ7QAQ/exec";

const STORAGE_KEYS = {
  TOKEN: "dm2027_token",
  THEME: "dm2027_theme",
  MASK_SEDEKAH: "dm2027_mask_sedekah",
  CACHE: "dm2027_bootstrap_cache",
  SYNC_QUEUE: "dm2027_sync_queue"
};

const TIME_BLOCKS = [
  { id: "Dini Hari & Shubuh", short: "Shubuh", range: "02.00–06.00" },
  { id: "Pagi & Kedinasan", short: "Pagi", range: "06.00–11.30" },
  { id: "Siang", short: "Siang", range: "11.30–14.45" },
  { id: "Sore", short: "Sore", range: "14.45–17.30" },
  { id: "Petang & Malam", short: "Malam", range: "17.30–02.00" },
  { id: "Pengembangan Diri", short: "Amal & Ilmu", range: "Fleksibel" },
  { id: "ALL", short: "Semua", range: "24 Indikator" }
];

const HARI_INDO = ["Ahad", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

const state = {
  token: localStorage.getItem(STORAGE_KEYS.TOKEN) || "",
  maskSedekah: localStorage.getItem(STORAGE_KEYS.MASK_SEDEKAH) === "1",
  activeTab: "beranda",
  viewingDateKey: "today", // "today" | "yesterday"
  activeBlock: null,
  bootstrap: null,
  logsByDate: {},
  metaByDate: {},
  pendingQueue: loadJson_(STORAGE_KEYS.SYNC_QUEUE, {}),
  inFlightQueue: {},
  syncTimer: null,
  isSyncing: false
};

/* ============================================================================
 * 1. INISIALISASI & EVENT LISTENERS
 * ============================================================================ */

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  bindEvents();

  if (state.token) {
    showAppShell();
    loadCachedFirst();
    fetchBootstrap();
  } else {
    showLockScreen();
  }

  window.addEventListener("online", () => {
    toast("Koneksi kembali. Menyinkronkan data...");
    flushSyncQueue(false);
  });
});

function bindEvents() {
  document.getElementById("pin-form").addEventListener("submit", handlePinSubmit);

  document.getElementById("btn-theme").addEventListener("click", toggleTheme);
  document.getElementById("btn-setting-theme").addEventListener("click", toggleTheme);
  document.getElementById("btn-mask-sedekah").addEventListener("click", toggleMaskSedekah);
  document.getElementById("btn-setting-mask").addEventListener("click", toggleMaskSedekah);
  document.getElementById("btn-toggle-yesterday").addEventListener("click", toggleYesterdayView);
  document.getElementById("mode-select").addEventListener("change", handleModeChange);
  document.getElementById("sync-indicator").addEventListener("click", () => flushSyncQueue(true));

  document.getElementById("daily-note").addEventListener("input", (e) => {
    const tgl = getActiveDateStr();
    if (!tgl) return;
    if (!state.metaByDate[tgl]) state.metaByDate[tgl] = {};
    state.metaByDate[tgl].catatan_harian = e.target.value;
    queueDailyChange(tgl, null, { catatan_harian: e.target.value });
  });

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll("[data-close-modal]").forEach((el) => {
    el.addEventListener("click", () => closeModal(el.dataset.closeModal));
  });

  document.getElementById("dinas-form").addEventListener("submit", handleDinasSubmit);
  document.getElementById("btn-clear-dinas").addEventListener("click", handleClearDinas);

  document.getElementById("btn-open-agenda").addEventListener("click", openAgendaModal);
  document.getElementById("agenda-tipe").addEventListener("change", (e) => {
    document.getElementById("agenda-tenggat-wrap").classList.toggle("hidden", e.target.value !== "berjangka");
  });
  document.getElementById("agenda-form").addEventListener("submit", handleAgendaSubmit);

  document.getElementById("read-form").addEventListener("submit", handleReadSubmit);
  document.getElementById("btn-jump-add-book").addEventListener("click", () => {
    closeModal("modal-read");
    openModal("modal-book");
  });
  document.getElementById("btn-open-add-book").addEventListener("click", () => openModal("modal-book"));
  document.getElementById("book-form").addEventListener("submit", handleBookSubmit);
  document.getElementById("btn-open-add-faedah").addEventListener("click", openFaedahModal);
  document.getElementById("faedah-form").addEventListener("submit", handleFaedahSubmit);

  document.getElementById("btn-force-refresh").addEventListener("click", () => fetchBootstrap(true));
  document.getElementById("change-pin-form").addEventListener("submit", handleChangePin);
  document.getElementById("btn-logout").addEventListener("click", handleLogout);
}

/* ============================================================================
 * 2. KOMUNIKASI API (ANTI-CORS text/plain)
 * ============================================================================ */

async function apiCall(action, payload = {}, requireToken = true) {
  if (!API_URL || API_URL.includes("TEMPEL_URL")) {
    throw new Error("URL Web App Apps Script belum diisi pada file app.js.");
  }

  const bodyObj = { action, payload };
  if (requireToken) bodyObj.token = state.token;

  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    redirect: "follow",
    body: JSON.stringify(bodyObj)
  });

  if (!res.ok) throw new Error("Server merespons dengan status " + res.status);
  const json = await res.json();

  if (!json.ok) {
    if (json.error === "UNAUTHORIZED") {
      localStorage.removeItem(STORAGE_KEYS.TOKEN);
      state.token = "";
      showLockScreen(json.message || "Sesi berakhir. Masukkan PIN kembali.");
    }
    throw new Error(json.message || "Terjadi kesalahan server.");
  }

  return json.data;
}

/* ============================================================================
 * 3. AUTENTIKASI PIN & TEMA
 * ============================================================================ */

async function handlePinSubmit(e) {
  e.preventDefault();
  const pinInput = document.getElementById("pin-input");
  const errEl = document.getElementById("pin-error");
  const btn = document.getElementById("pin-submit-btn");

  errEl.classList.add("hidden");
  btn.disabled = true;
  btn.textContent = "Memverifikasi...";

  try {
    const remember = document.getElementById("remember-check").checked;
    const rememberDays = remember ? Number(document.getElementById("remember-days").value) : 1;
    const deviceLabel = navigator.userAgent.slice(0, 50);

    const data = await apiCall("verifyPin", {
      pin: pinInput.value.trim(),
      rememberDays,
      deviceLabel
    }, false);

    state.token = data.token;
    localStorage.setItem(STORAGE_KEYS.TOKEN, data.token);
    pinInput.value = "";
    showAppShell();
    loadCachedFirst();
    await fetchBootstrap();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Buka Dashboard";
  }
}

function showLockScreen(msg = "") {
  document.getElementById("app-shell").classList.add("hidden");
  document.getElementById("lock-screen").classList.remove("hidden");
  const errEl = document.getElementById("pin-error");
  if (msg) {
    errEl.textContent = msg;
    errEl.classList.remove("hidden");
  } else {
    errEl.classList.add("hidden");
  }
}

function showAppShell() {
  document.getElementById("lock-screen").classList.add("hidden");
  document.getElementById("app-shell").classList.remove("hidden");
}

function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.THEME) || "dark";
  applyTheme(saved);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "dark";
  applyTheme(current === "dark" ? "light" : "dark");
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(STORAGE_KEYS.THEME, theme);
  document.getElementById("btn-theme").textContent = theme === "dark" ? "☀️" : "🌙";
  const settingBtn = document.getElementById("btn-setting-theme");
  if (settingBtn) settingBtn.textContent = theme === "dark" ? "Gelap (Ganti)" : "Terang (Ganti)";
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute("content", theme === "dark" ? "#0f172a" : "#f1f5f9");
}

function toggleMaskSedekah() {
  state.maskSedekah = !state.maskSedekah;
  localStorage.setItem(STORAGE_KEYS.MASK_SEDEKAH, state.maskSedekah ? "1" : "0");
  renderAll();
  toast(state.maskSedekah ? "Nominal sedekah disensor" : "Nominal sedekah ditampilkan");
}

/* ============================================================================
 * 4. BOOTSTRAP DATA & MERGE ANTREAN OFFLINE
 * ============================================================================ */

function loadCachedFirst() {
  const cached = loadJson_(STORAGE_KEYS.CACHE, null);
  if (cached) {
    applyBootstrapData(cached);
    renderAll();
  }
}

async function fetchBootstrap(showToastMsg = false) {
  setSyncStatus("busy", "Memuat...");
  try {
    if (Object.keys(state.pendingQueue).length > 0) {
      await flushSyncQueue(false);
    }
    const data = await apiCall("getBootstrap", {});
    localStorage.setItem(STORAGE_KEYS.CACHE, JSON.stringify(data));
    applyBootstrapData(data);
    renderAll();
    setSyncStatus("ok", "Tersimpan");
    if (showToastMsg) toast("Data berhasil disinkronkan");
  } catch (err) {
    setSyncStatus("err", "Offline");
    if (showToastMsg) toast("Gagal memuat: " + err.message);
  }
}

function applyBootstrapData(data) {
  state.bootstrap = data;

  state.logsByDate[data.today] = indexLogsByHabit(data.logsToday || []);
  state.logsByDate[data.yesterday] = indexLogsByHabit(data.logsYesterday || []);

  state.metaByDate[data.today] = {
    mode_jadwal: (data.jurnalToday && data.jurnalToday.mode_jadwal) || data.config.mode_aktif || "Normal",
    catatan_harian: (data.jurnalToday && data.jurnalToday.catatan_harian) || ""
  };
  state.metaByDate[data.yesterday] = {
    mode_jadwal: (data.jurnalYesterday && data.jurnalYesterday.mode_jadwal) || data.config.mode_aktif || "Normal",
    catatan_harian: (data.jurnalYesterday && data.jurnalYesterday.catatan_harian) || ""
  };

  // Terapkan ulang perubahan lokal yang masih antre / sedang dikirim
  const combinedQueue = mergeQueues_(state.inFlightQueue, state.pendingQueue);
  Object.keys(combinedQueue).forEach((tgl) => {
    const q = combinedQueue[tgl];
    if (!state.logsByDate[tgl]) state.logsByDate[tgl] = {};
    if (q.items) {
      Object.values(q.items).forEach((it) => {
        state.logsByDate[tgl][it.habit_id] = it;
      });
    }
    if (!state.metaByDate[tgl]) state.metaByDate[tgl] = {};
    if (q.catatan_harian !== undefined) state.metaByDate[tgl].catatan_harian = q.catatan_harian;
    if (q.mode_jadwal !== undefined) state.metaByDate[tgl].mode_jadwal = q.mode_jadwal;
  });

  if (!state.activeBlock) {
    state.activeBlock = detectCurrentWibBlock();
  }
}

function indexLogsByHabit(arr) {
  const map = {};
  arr.forEach((l) => {
    map[l.habit_id] = {
      habit_id: l.habit_id,
      status: l.status,
      nilai_angka: Number(l.nilai_angka || 0),
      alasan_izin: l.alasan_izin || "",
      bobot_snapshot: l.bobot_snapshot !== "" ? Number(l.bobot_snapshot) : ""
    };
  });
  return map;
}

/* ============================================================================
 * 5. OPTIMISTIC UI & ANTREAN SINKRONISASI ANTI RACE-CONDITION
 * ============================================================================ */

function mergeQueues_(older, newer) {
  const out = {};
  const allDates = new Set([...Object.keys(older || {}), ...Object.keys(newer || {})]);
  allDates.forEach((d) => {
    const a = (older && older[d]) || {};
    const b = (newer && newer[d]) || {};
    out[d] = {
      items: Object.assign({}, a.items || {}, b.items || {})
    };
    if (a.catatan_harian !== undefined) out[d].catatan_harian = a.catatan_harian;
    if (b.catatan_harian !== undefined) out[d].catatan_harian = b.catatan_harian;
    if (a.mode_jadwal !== undefined) out[d].mode_jadwal = a.mode_jadwal;
    if (b.mode_jadwal !== undefined) out[d].mode_jadwal = b.mode_jadwal;
  });
  return out;
}

function persistQueue_() {
  const combined = mergeQueues_(state.inFlightQueue, state.pendingQueue);
  localStorage.setItem(STORAGE_KEYS.SYNC_QUEUE, JSON.stringify(combined));
}

function queueDailyChange(tanggalLogis, habitItem, extraMeta = {}) {
  if (!state.pendingQueue[tanggalLogis]) {
    state.pendingQueue[tanggalLogis] = { items: {} };
  }
  if (habitItem) {
    state.pendingQueue[tanggalLogis].items[habitItem.habit_id] = Object.assign({}, habitItem);
  }
  if (extraMeta.catatan_harian !== undefined) {
    state.pendingQueue[tanggalLogis].catatan_harian = extraMeta.catatan_harian;
  }
  if (extraMeta.mode_jadwal !== undefined) {
    state.pendingQueue[tanggalLogis].mode_jadwal = extraMeta.mode_jadwal;
  }

  persistQueue_();
  setSyncStatus("busy", "Menyimpan...");

  renderKpiAndSummary();
  renderBlockTabs();
  renderMissedBanner();

  clearTimeout(state.syncTimer);
  state.syncTimer = setTimeout(() => flushSyncQueue(false), 1200);
}

async function flushSyncQueue(manualClick = false) {
  if (state.isSyncing) return;

  const dates = Object.keys(state.pendingQueue);
  if (dates.length === 0) {
    if (manualClick) fetchBootstrap(true);
    else setSyncStatus("ok", "Tersimpan");
    return;
  }

  state.isSyncing = true;
  // Pindahkan antrean saat ini ke inFlightQueue agar ketukan baru tidak hilang
  state.inFlightQueue = state.pendingQueue;
  state.pendingQueue = {};
  setSyncStatus("busy", "Sinkron...");

  let hadError = false;

  try {
    for (const tgl of Object.keys(state.inFlightQueue)) {
      const batch = state.inFlightQueue[tgl];
      const payload = {
        tanggal_logis: tgl,
        items: Object.values(batch.items || {})
      };
      if (batch.catatan_harian !== undefined) payload.catatan_harian = batch.catatan_harian;
      if (batch.mode_jadwal !== undefined) payload.mode_jadwal = batch.mode_jadwal;

      const res = await apiCall("syncDailyBatch", payload);

      delete state.inFlightQueue[tgl];
      persistQueue_();

      if (state.bootstrap) {
        if (res.streak) state.bootstrap.streak = res.streak;
        syncServerJurnalAndCache(res.jurnal);
      }
    }

    renderKpiAndSummary();
    renderHeatmap();

    if (Object.keys(state.pendingQueue).length === 0) {
      setSyncStatus("ok", "Tersimpan");
      if (manualClick) toast("Semua perubahan tersimpan ke Google Sheets");
    }
  } catch (err) {
    hadError = true;
    // Kembalikan sisa inFlightQueue ke bawah pendingQueue tanpa menimpa ketukan terbaru
    state.pendingQueue = mergeQueues_(state.inFlightQueue, state.pendingQueue);
    state.inFlightQueue = {};
    persistQueue_();
    setSyncStatus("err", "Antre Offline");
    if (manualClick) toast("Tersimpan di HP, menunggu koneksi: " + err.message);
  } finally {
    state.isSyncing = false;
    // Jika ada ketukan baru masuk saat proses sync tadi, langsung kirim batch berikutnya
    if (!hadError && Object.keys(state.pendingQueue).length > 0) {
      flushSyncQueue(false);
    }
  }
}

function setSyncStatus(mode, text) {
  const el = document.getElementById("sync-indicator");
  const txt = document.getElementById("sync-text");
  el.className = "sync-pill " + (mode === "ok" ? "sync-ok" : mode === "busy" ? "sync-busy" : "sync-err");
  txt.textContent = text;
}

function syncServerJurnalAndCache(jurnal) {
  if (!state.bootstrap) return;
  if (jurnal) {
    if (jurnal.tanggal_logis === state.bootstrap.today) state.bootstrap.jurnalToday = jurnal;
    if (jurnal.tanggal_logis === state.bootstrap.yesterday) state.bootstrap.jurnalYesterday = jurnal;
    updateHeatmapItem(jurnal);
  }
  localStorage.setItem(STORAGE_KEYS.CACHE, JSON.stringify(state.bootstrap));
}

/* ============================================================================
 * 6. PERHITUNGAN SKOR LOKAL (MIRROR PERSIS Code.gs)
 * ============================================================================ */

function computeLocalScore(tanggalLogis) {
  const b = state.bootstrap;
  if (!b) return null;

  const hari = getDayOfWeekIndo(tanggalLogis);
  const modeJadwal = (state.metaByDate[tanggalLogis] && state.metaByDate[tanggalLogis].mode_jadwal) || b.config.mode_aktif || "Normal";
  const logs = state.logsByDate[tanggalLogis] || {};
  const habits = (b.habits || []).filter((h) => isHabitApplicableOnDate(h, tanggalLogis));

  const readLogs = tanggalLogis === b.today ? (b.readLogsToday || []) : (b.readLogsYesterday || []);
  const totalHalBaca = readLogs.reduce((acc, r) => acc + Number(r.jumlah_halaman || 0), 0);

  const faedahList = tanggalLogis === b.today ? (b.faedahToday || []) : (b.faedahYesterday || []);
  const jumlahFaedah = faedahList.length;

  let bobotTercapai = 0;
  let bobotMaksimal = 0;
  let totalSedekah = 0;
  let devRatioSum = 0;
  let devCount = 0;

  habits.forEach((h) => {
    const log = logs[h.habit_id];

    if (h.sifat === "wajib") {
      if (isHabitScheduledOff(h, hari, modeJadwal) || (log && log.status === "Libur")) return;
      if (log && log.status === "Tugas Dinas") return;

      const bobotEff = (log && log.bobot_snapshot !== "" && Number(log.bobot_snapshot) > 0)
        ? Number(log.bobot_snapshot)
        : Number(h.bobot || 1);

      bobotMaksimal += bobotEff;
      let ratio = 0;

      if (log) {
        if (h.tipe_input === "sholat") {
          if (log.status === "Berjama'ah") ratio = 1;
          else if (log.status === "Sendiri") ratio = 0.8;
        } else if (h.tipe_input === "checkbox") {
          ratio = (log.status === "Selesai" || log.status === true) ? 1 : 0;
        } else if (h.tipe_input === "angka") {
          const val = Math.max(0, Number(log.nilai_angka || 0));
          const target = Math.max(0.01, Number(h.target_angka || 1));
          ratio = Math.min(1, val / target);
        }
      }
      bobotTercapai += bobotEff * ratio;
    } else if (h.sifat === "pengembangan") {
      devCount++;
      let ratio = 0;
      if (h.tipe_input === "buku_log") {
        ratio = Math.min(1, totalHalBaca / Math.max(1, Number(h.target_angka || 5)));
      } else if (h.tipe_input === "faedah_log") {
        ratio = Math.min(1, jumlahFaedah / Math.max(1, Number(h.target_angka || 1)));
      } else if (h.tipe_input === "nominal") {
        const nom = log ? Math.max(0, Number(log.nilai_angka || 0)) : 0;
        totalSedekah += nom;
        ratio = nom > 0 ? 1 : 0;
      } else if (h.tipe_input === "checkbox") {
        ratio = (log && (log.status === "Selesai" || log.status === true)) ? 1 : 0;
      } else if (h.tipe_input === "angka") {
        const val = log ? Math.max(0, Number(log.nilai_angka || 0)) : 0;
        const target = Math.max(0.01, Number(h.target_angka || 1));
        ratio = Math.min(1, val / target);
      }
      devRatioSum += ratio;
    }
  });

  let skorDisiplin = null;
  let predikat = "Libur/Dinas Penuh";
  if (bobotMaksimal > 0) {
    skorDisiplin = Math.round((bobotTercapai / bobotMaksimal) * 10000) / 100;
    if (skorDisiplin >= 85) predikat = "Mumtaz";
    else if (skorDisiplin >= 70) predikat = "Jayyid Jiddan";
    else if (skorDisiplin >= 50) predikat = "Maqbul";
    else predikat = "Perlu Perbaikan";
  }

  const indeksDev = devCount > 0 ? Math.round((devRatioSum / devCount) * 10000) / 100 : 0;

  return { skorDisiplin, predikat, indeksDev, totalHalBaca, totalSedekah, jumlahFaedah };
}

/* ============================================================================
 * 7. RENDER ANTARMUKA BERANDA & TAB LAIN
 * ============================================================================ */

function renderAll() {
  if (!state.bootstrap) return;
  renderHeader();
  renderKpiAndSummary();
  renderMissedBanner();
  renderBlockTabs();
  renderHabitList();
  renderDailyNote();
  renderAgendas();
  renderHeatmap();
  renderWeakestHabits();
  renderPustakaBasic();
  renderQuickLinks();
  renderSettingsLabels();
}

function renderSettingsLabels() {
  const maskBtn = document.getElementById("btn-setting-mask");
  if (maskBtn) maskBtn.textContent = state.maskSedekah ? "Aktif (Disensor)" : "Nonaktif (Tampil)";
}

function renderHeader() {
  const tgl = getActiveDateStr();
  const hari = getDayOfWeekIndo(tgl);
  const isYesterday = state.viewingDateKey === "yesterday";

  document.getElementById("active-date-label").textContent = `${hari}, ${formatIndoDate(tgl)}`;
  document.getElementById("yesterday-pill").classList.toggle("hidden", !isYesterday);

  const btnYest = document.getElementById("btn-toggle-yesterday");
  btnYest.textContent = isYesterday ? "Kembali Hari Ini" : "Isi Kemarin";
  btnYest.classList.toggle("active", isYesterday);

  const select = document.getElementById("mode-select");
  const modes = (state.bootstrap.config && state.bootstrap.config.daftar_mode) || ["Normal"];
  const activeMode = (state.metaByDate[tgl] && state.metaByDate[tgl].mode_jadwal) || "Normal";

  select.innerHTML = modes
    .map((m) => `<option value="${esc(m)}" ${m === activeMode ? "selected" : ""}>Mode: ${esc(m)}</option>`)
    .join("");
}

function renderKpiAndSummary() {
  const tgl = getActiveDateStr();
  const s = computeLocalScore(tgl);
  if (!s) return;

  const dispEl = document.getElementById("kpi-disiplin");
  const predEl = document.getElementById("kpi-predikat");
  const barEl = document.getElementById("kpi-disiplin-bar");

  if (s.skorDisiplin === null) {
    dispEl.textContent = "—";
    barEl.style.width = "100%";
  } else {
    dispEl.textContent = Math.round(s.skorDisiplin) + "%";
    barEl.style.width = Math.min(100, s.skorDisiplin) + "%";
  }

  predEl.textContent = s.predikat;
  predEl.className = "predikat-badge " + getPredikatClass(s.predikat);

  document.getElementById("kpi-dev").textContent = Math.round(s.indeksDev) + "%";
  const streak = state.bootstrap.streak || { current: 0, best: 0 };
  document.getElementById("kpi-streak").textContent = `🔥 ${streak.current} hr`;
  document.getElementById("kpi-streak").title = `Rekor terbaik: ${streak.best} hari`;

  const sedekahText = state.maskSedekah ? "Rp •••••" : formatRupiah(s.totalSedekah);
  document.getElementById("kpi-dev-sub").textContent = `Baca ${s.totalHalBaca} hal • ${sedekahText}`;
  document.getElementById("btn-mask-sedekah").textContent = state.maskSedekah ? "🙈" : "👁️";
}

function renderMissedBanner() {
  const banner = document.getElementById("missed-banner");
  if (state.viewingDateKey !== "today") {
    banner.classList.add("hidden");
    return;
  }

  const currentBlockId = detectCurrentWibBlock();
  const currentIdx = TIME_BLOCKS.findIndex((b) => b.id === currentBlockId);
  if (currentIdx <= 0) {
    banner.classList.add("hidden");
    return;
  }

  const incompleteBlocks = [];
  for (let i = 0; i < currentIdx; i++) {
    const blk = TIME_BLOCKS[i];
    if (countIncompleteInBlock(state.bootstrap.today, blk.id) > 0) {
      incompleteBlocks.push(blk);
    }
  }

  if (incompleteBlocks.length === 0) {
    banner.classList.add("hidden");
    return;
  }

  document.getElementById("missed-banner-text").textContent =
    `${incompleteBlocks.length} blok sebelumnya belum lengkap (${incompleteBlocks.map((b) => b.short).join(", ")})`;
  banner.classList.remove("hidden");
  banner.onclick = () => {
    state.activeBlock = incompleteBlocks[0].id;
    renderBlockTabs();
    renderHabitList();
  };
}

function renderBlockTabs() {
  const tgl = getActiveDateStr();
  const wrap = document.getElementById("block-tabs");
  const currentWib = detectCurrentWibBlock();

  wrap.innerHTML = TIME_BLOCKS.map((blk) => {
    const isActive = state.activeBlock === blk.id;
    const isNow = state.viewingDateKey === "today" && blk.id === currentWib;
    const incomplete = blk.id !== "ALL" && blk.id !== "Pengembangan Diri"
      ? countIncompleteInBlock(tgl, blk.id)
      : 0;

    return `
      <button type="button" class="block-tab ${isActive ? "active" : ""}" data-block="${esc(blk.id)}">
        ${esc(blk.short)}${isNow ? " •" : ""}${incomplete > 0 && !isActive ? '<span class="tab-dot"></span>' : ""}
      </button>
    `;
  }).join("");

  wrap.querySelectorAll(".block-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeBlock = btn.dataset.block;
      renderBlockTabs();
      renderHabitList();
    });
  });
}

function renderHabitList() {
  const tgl = getActiveDateStr();
  const hari = getDayOfWeekIndo(tgl);
  const modeJadwal = (state.metaByDate[tgl] && state.metaByDate[tgl].mode_jadwal) || "Normal";
  const logs = state.logsByDate[tgl] || {};
  const blkInfo = TIME_BLOCKS.find((b) => b.id === state.activeBlock) || TIME_BLOCKS[0];

  document.getElementById("current-block-title").textContent = blkInfo.id === "ALL" ? "Semua Kebiasaan" : blkInfo.id;
  document.getElementById("current-block-meta").textContent = blkInfo.range;

  const list = (state.bootstrap.habits || []).filter((h) => {
    if (!isHabitApplicableOnDate(h, tgl)) return false;
    if (state.activeBlock === "ALL") return true;
    return h.blok_waktu === state.activeBlock;
  });

  const container = document.getElementById("habit-list");
  if (list.length === 0) {
    container.innerHTML = `<div class="card muted">Tidak ada kebiasaan aktif pada blok ini.</div>`;
    return;
  }

  container.innerHTML = list.map((h) => buildHabitCardHtml(h, logs[h.habit_id], hari, modeJadwal, tgl)).join("");
  bindHabitCardEvents(container, tgl);
}

function buildHabitCardHtml(h, log, hari, modeJadwal, tgl) {
  const scheduledOff = isHabitScheduledOff(h, hari, modeJadwal);
  const status = log ? log.status : "";
  const valNum = log ? Number(log.nilai_angka || 0) : 0;
  const alasan = log ? log.alasan_izin : "";

  const isDinas = status === "Tugas Dinas";
  const isLibur = scheduledOff || status === "Libur";

  let isDone = false;
  if (h.tipe_input === "checkbox" && status === "Selesai") isDone = true;
  if (h.tipe_input === "sholat" && (status === "Berjama'ah" || status === "Sendiri")) isDone = true;
  if (h.tipe_input === "angka" && valNum >= Number(h.target_angka || 1)) isDone = true;
  if (h.tipe_input === "nominal" && valNum > 0) isDone = true;

  const tierLabel = h.sifat === "pengembangan"
    ? "Pengembangan Diri"
    : h.sifat === "opsional_non_penalti"
      ? "Opsional (Non-Penalti)"
      : `Tier ${h.tier} • Bobot ${h.bobot}`;

  let controlsHtml = "";

  if (isLibur) {
    controlsHtml = `<span class="muted-sm">Jadwal libur (${scheduledOff ? "otomatis" : "manual"})</span>`;
  } else if (h.tipe_input === "sholat") {
    controlsHtml = `
      <button type="button" class="chip-btn ${status === "Berjama'ah" ? "active-done" : ""}" data-act="sholat" data-hid="${h.habit_id}" data-val="Berjama'ah">Berjama'ah</button>
      <button type="button" class="chip-btn ${status === "Sendiri" ? "active-sendiri" : ""}" data-act="sholat" data-hid="${h.habit_id}" data-val="Sendiri">Sendiri (80%)</button>
      <button type="button" class="chip-btn ${status === "Terlewat" ? "active-miss" : ""}" data-act="sholat" data-hid="${h.habit_id}" data-val="Terlewat">Terlewat</button>
      <button type="button" class="chip-btn ${isDinas ? "active-dinas" : ""}" data-act="dinas" data-hid="${h.habit_id}">Dinas</button>
    `;
  } else if (h.tipe_input === "checkbox") {
    controlsHtml = `
      <button type="button" class="chip-btn ${status === "Selesai" ? "active-done" : ""}" data-act="check" data-hid="${h.habit_id}">
        ${status === "Selesai" ? "✓ Selesai" : "Tandai Selesai"}
      </button>
      <button type="button" class="chip-btn ${isDinas ? "active-dinas" : ""}" data-act="dinas" data-hid="${h.habit_id}">
        ${isDinas ? "Tugas Dinas ✓" : "Tugas Dinas"}
      </button>
    `;
  } else if (h.tipe_input === "angka") {
    const pct = Math.min(100, Math.round((valNum / Math.max(0.01, Number(h.target_angka || 1))) * 100));
    controlsHtml = `
      <div class="num-row">
        <input type="number" step="0.25" min="0" class="num-input" data-act="angka-input" data-hid="${h.habit_id}" value="${valNum || ""}" placeholder="0" />
        <span class="muted-sm">/ ${h.target_angka} ${esc(h.satuan)} (${pct}%)</span>
        <button type="button" class="chip-btn" data-act="angka-add" data-hid="${h.habit_id}" data-delta="0.5">+0.5</button>
        <button type="button" class="chip-btn" data-act="angka-add" data-hid="${h.habit_id}" data-delta="1">+1</button>
        <button type="button" class="chip-btn ${isDinas ? "active-dinas" : ""}" data-act="dinas" data-hid="${h.habit_id}">Dinas</button>
      </div>
    `;
  } else if (h.tipe_input === "nominal") {
    const displayVal = state.maskSedekah ? "" : (valNum || "");
    const placeholder = state.maskSedekah ? "Disensor" : "Nominal Rp";
    const keuUrl = state.bootstrap && state.bootstrap.config && state.bootstrap.config.app_keuangan_url;
    const keuLinkHtml = keuUrl
      ? `<a href="${esc(keuUrl)}" target="_blank" rel="noopener" class="btn-ghost-sm" style="text-decoration:none">Catat di Aplikasi Keuangan →</a>`
      : "";
    controlsHtml = `
      <div class="num-row">
        <input type="number" step="1000" min="0" class="num-input" style="width:128px" data-act="nominal-input" data-hid="${h.habit_id}" value="${displayVal}" placeholder="${placeholder}" />
        <button type="button" class="chip-btn" data-act="nominal-add" data-hid="${h.habit_id}" data-delta="5000">+5rb</button>
        <button type="button" class="chip-btn" data-act="nominal-add" data-hid="${h.habit_id}" data-delta="10000">+10rb</button>
      </div>
      <div class="muted-xs" style="width:100%;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span>Total hari ini: <strong>${state.maskSedekah ? "Rp •••••" : formatRupiah(valNum)}</strong></span>
        ${keuLinkHtml}
      </div>
    `;
  } else if (h.tipe_input === "buku_log") {
    const readLogs = tgl === state.bootstrap.today ? (state.bootstrap.readLogsToday || []) : (state.bootstrap.readLogsYesterday || []);
    const totalHal = readLogs.reduce((a, r) => a + Number(r.jumlah_halaman || 0), 0);
    isDone = totalHal >= Number(h.target_angka || 5);
    const booksById = {};
    (state.bootstrap.books || []).forEach((b) => { booksById[b.buku_id] = b; });

    const listHtml = readLogs.map((r) => `
      <div class="sub-entry">
        <span>📖 ${esc(booksById[r.buku_id] ? booksById[r.buku_id].judul : r.buku_id)} — <strong>${r.jumlah_halaman} hal</strong></span>
        <button type="button" class="btn-del" data-act="del-read" data-id="${r.baca_id}" title="Hapus">✕</button>
      </div>
    `).join("");

    controlsHtml = `
      <button type="button" class="chip-btn active-done" data-act="open-read">+ Catat Halaman</button>
      <span class="muted-sm">Tercapai: <strong>${totalHal}</strong> / ${h.target_angka} hal</span>
      ${listHtml ? `<div class="sub-entries" style="width:100%">${listHtml}</div>` : ""}
    `;
  } else if (h.tipe_input === "faedah_log") {
    const fLogs = tgl === state.bootstrap.today ? (state.bootstrap.faedahToday || []) : (state.bootstrap.faedahYesterday || []);
    isDone = fLogs.length >= 1;
    const listHtml = fLogs.map((f) => `
      <div class="sub-entry">
        <span>💡 <strong>[${esc(f.kategori)}]</strong> ${esc(f.isi_faedah)}</span>
        <button type="button" class="btn-del" data-act="del-faedah" data-id="${f.faedah_id}" title="Hapus">✕</button>
      </div>
    `).join("");

    controlsHtml = `
      <button type="button" class="chip-btn active-done" data-act="open-faedah">+ Tulis Faedah</button>
      <span class="muted-sm">${fLogs.length} faedah dicatat</span>
      ${listHtml ? `<div class="sub-entries" style="width:100%">${listHtml}</div>` : ""}
    `;
  }

  return `
    <div class="habit-card ${isDone ? "is-done" : ""} ${isDinas ? "is-dinas" : ""} ${isLibur ? "is-off" : ""}">
      <div class="habit-top">
        <div>
          <div class="habit-name">${esc(h.nama)}</div>
          <div class="habit-meta">
            <span class="tier-tag">${tierLabel}</span>
            <span>${esc(h.kategori_bidang)}</span>
          </div>
        </div>
      </div>
      <div class="habit-controls">${controlsHtml}</div>
      ${isDinas && alasan ? `<div class="dinas-note"><strong>Alasan Dinas:</strong> ${esc(alasan)}</div>` : ""}
    </div>
  `;
}

function bindHabitCardEvents(container, tgl) {
  container.querySelectorAll('[data-act="check"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      const hid = btn.dataset.hid;
      const cur = (state.logsByDate[tgl] && state.logsByDate[tgl][hid]) || {};
      const nextStatus = cur.status === "Selesai" ? "" : "Selesai";
      updateHabitLocal(tgl, hid, { status: nextStatus, nilai_angka: nextStatus ? 1 : 0, alasan_izin: "" });
    });
  });

  container.querySelectorAll('[data-act="sholat"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      const hid = btn.dataset.hid;
      const val = btn.dataset.val;
      const cur = (state.logsByDate[tgl] && state.logsByDate[tgl][hid]) || {};
      const nextStatus = cur.status === val ? "" : val;
      updateHabitLocal(tgl, hid, { status: nextStatus, nilai_angka: 0, alasan_izin: "" });
    });
  });

  container.querySelectorAll('[data-act="dinas"]').forEach((btn) => {
    btn.addEventListener("click", () => openDinasModal(btn.dataset.hid));
  });

  container.querySelectorAll('[data-act="angka-input"]').forEach((inp) => {
    inp.addEventListener("change", () => {
      const hid = inp.dataset.hid;
      const val = Math.max(0, Number(inp.value || 0));
      updateHabitLocal(tgl, hid, { status: val > 0 ? "Selesai" : "", nilai_angka: val, alasan_izin: "" });
    });
  });

  container.querySelectorAll('[data-act="angka-add"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      const hid = btn.dataset.hid;
      const delta = Number(btn.dataset.delta);
      const cur = (state.logsByDate[tgl] && state.logsByDate[tgl][hid]) || {};
      const nextVal = Math.round((Math.max(0, Number(cur.nilai_angka || 0)) + delta) * 100) / 100;
      updateHabitLocal(tgl, hid, { status: "Selesai", nilai_angka: nextVal, alasan_izin: "" });
    });
  });

  container.querySelectorAll('[data-act="nominal-input"]').forEach((inp) => {
    inp.addEventListener("change", () => {
      const hid = inp.dataset.hid;
      const val = Math.max(0, Number(inp.value || 0));
      updateHabitLocal(tgl, hid, { status: val > 0 ? "Selesai" : "", nilai_angka: val, alasan_izin: "" });
    });
  });

  container.querySelectorAll('[data-act="nominal-add"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      const hid = btn.dataset.hid;
      const delta = Number(btn.dataset.delta);
      const cur = (state.logsByDate[tgl] && state.logsByDate[tgl][hid]) || {};
      const nextVal = Math.max(0, Number(cur.nilai_angka || 0)) + delta;
      updateHabitLocal(tgl, hid, { status: "Selesai", nilai_angka: nextVal, alasan_izin: "" });
    });
  });

  container.querySelectorAll('[data-act="open-read"]').forEach((btn) => {
    btn.addEventListener("click", openReadModal);
  });
  container.querySelectorAll('[data-act="open-faedah"]').forEach((btn) => {
    btn.addEventListener("click", openFaedahModal);
  });
  container.querySelectorAll('[data-act="del-read"]').forEach((btn) => {
    btn.addEventListener("click", () => deleteReadLog(btn.dataset.id));
  });
  container.querySelectorAll('[data-act="del-faedah"]').forEach((btn) => {
    btn.addEventListener("click", () => deleteFaedah(btn.dataset.id));
  });
}

function updateHabitLocal(tgl, habitId, patch) {
  if (!state.logsByDate[tgl]) state.logsByDate[tgl] = {};
  const existing = state.logsByDate[tgl][habitId] || { habit_id: habitId, status: "", nilai_angka: 0, alasan_izin: "" };
  const merged = Object.assign({}, existing, patch, { habit_id: habitId });
  state.logsByDate[tgl][habitId] = merged;

  renderHabitList();
  queueDailyChange(tgl, merged);
}

function renderDailyNote() {
  const tgl = getActiveDateStr();
  const note = (state.metaByDate[tgl] && state.metaByDate[tgl].catatan_harian) || "";
  document.getElementById("daily-note").value = note;
}

/* ============================================================================
 * 8. MODAL TUGAS DINAS, AGENDA KHUSUS, BUKU & FAEDAH
 * ============================================================================ */

function openDinasModal(habitId) {
  const tgl = getActiveDateStr();
  const h = (state.bootstrap.habits || []).find((x) => x.habit_id === habitId);
  const cur = (state.logsByDate[tgl] && state.logsByDate[tgl][habitId]) || {};

  document.getElementById("dinas-habit-id").value = habitId;
  document.getElementById("dinas-modal-title").textContent = `Tugas Dinas: ${h ? h.nama : habitId}`;
  document.getElementById("dinas-reason-input").value = cur.alasan_izin || "";
  document.getElementById("btn-clear-dinas").classList.toggle("hidden", cur.status !== "Tugas Dinas");
  openModal("modal-dinas");
}

function handleDinasSubmit(e) {
  e.preventDefault();
  const hid = document.getElementById("dinas-habit-id").value;
  const reason = document.getElementById("dinas-reason-input").value.trim();
  if (!reason) {
    toast("Alasan Tugas Dinas wajib diisi!");
    return;
  }
  updateHabitLocal(getActiveDateStr(), hid, { status: "Tugas Dinas", nilai_angka: 0, alasan_izin: reason });
  closeModal("modal-dinas");
}

function handleClearDinas() {
  const hid = document.getElementById("dinas-habit-id").value;
  updateHabitLocal(getActiveDateStr(), hid, { status: "", nilai_angka: 0, alasan_izin: "" });
  closeModal("modal-dinas");
}

function renderAgendas() {
  const list = (state.bootstrap && state.bootstrap.agendas) || [];
  const wrap = document.getElementById("agenda-list");

  if (list.length === 0) {
    wrap.innerHTML = `<div class="muted-sm">Belum ada agenda khusus aktif hari ini.</div>`;
    return;
  }

  wrap.innerHTML = list.map((a) => `
    <div class="agenda-item">
      <div class="agenda-left">
        <input type="checkbox" class="agenda-check" data-aid="${a.agenda_id}" ${a.selesai ? "checked" : ""} />
        <div>
          <div class="agenda-title ${a.selesai ? "done" : ""}">${esc(a.judul)}</div>
          <div class="agenda-badges">
            <span class="${a.tipe === "berjangka" ? "badge-berjangka" : "badge-harian"}">
              ${a.tipe === "berjangka" ? "Berjangka • Tenggat " + formatShortDate(a.tenggat) : "Hari Ini"}
            </span>
            ${a.terlambat_hari > 0 ? `<span class="badge-late">Terlambat ${a.terlambat_hari} hari</span>` : ""}
          </div>
        </div>
      </div>
      <button type="button" class="btn-del" data-del-agenda="${a.agenda_id}" title="Hapus">✕</button>
    </div>
  `).join("");

  wrap.querySelectorAll(".agenda-check").forEach((chk) => {
    chk.addEventListener("change", () => toggleAgenda(chk.dataset.aid, chk.checked));
  });
  wrap.querySelectorAll("[data-del-agenda]").forEach((btn) => {
    btn.addEventListener("click", () => deleteAgenda(btn.dataset.delAgenda));
  });
}

function openAgendaModal() {
  document.getElementById("agenda-judul").value = "";
  document.getElementById("agenda-tipe").value = "harian";
  document.getElementById("agenda-tenggat-wrap").classList.add("hidden");
  document.getElementById("agenda-tenggat").value = state.bootstrap.today;
  openModal("modal-agenda");
}

async function handleAgendaSubmit(e) {
  e.preventDefault();
  const judul = document.getElementById("agenda-judul").value.trim();
  const tipe = document.getElementById("agenda-tipe").value;
  const tenggat = document.getElementById("agenda-tenggat").value;
  if (!judul) return;

  closeModal("modal-agenda");
  setSyncStatus("busy", "Menyimpan...");
  try {
    const res = await apiCall("manageAgenda", {
      op: "add",
      judul,
      tipe,
      tanggal_dibuat: state.bootstrap.today,
      tenggat: tipe === "berjangka" ? (tenggat || state.bootstrap.today) : ""
    });
    state.bootstrap.agendas = res.agendas;
    syncServerJurnalAndCache(null);
    renderAgendas();
    setSyncStatus("ok", "Tersimpan");
    toast("Agenda ditambahkan");
  } catch (err) {
    setSyncStatus("err", "Gagal");
    toast(err.message);
  }
}

async function toggleAgenda(agendaId, selesai) {
  const item = (state.bootstrap.agendas || []).find((a) => a.agenda_id === agendaId);
  if (item) item.selesai = selesai;
  renderAgendas();
  setSyncStatus("busy", "Menyimpan...");
  try {
    const res = await apiCall("manageAgenda", { op: "toggle", agenda_id: agendaId, selesai });
    state.bootstrap.agendas = res.agendas;
    syncServerJurnalAndCache(null);
    renderAgendas();
    setSyncStatus("ok", "Tersimpan");
  } catch (err) {
    setSyncStatus("err", "Gagal");
    toast(err.message);
  }
}

async function deleteAgenda(agendaId) {
  state.bootstrap.agendas = (state.bootstrap.agendas || []).filter((a) => a.agenda_id !== agendaId);
  renderAgendas();
  try {
    const res = await apiCall("manageAgenda", { op: "delete", agenda_id: agendaId });
    state.bootstrap.agendas = res.agendas;
    syncServerJurnalAndCache(null);
    renderAgendas();
  } catch (err) {
    toast(err.message);
  }
}

function openReadModal() {
  const books = state.bootstrap.books || [];
  if (books.length === 0) {
    toast("Tambahkan buku pertama Anda ke Rak Buku terlebih dahulu");
    openModal("modal-book");
    return;
  }
  const sel = document.getElementById("read-book-select");
  sel.innerHTML = books.map((b) =>
    `<option value="${esc(b.buku_id)}">${esc(b.judul)} (${b.halaman_dibaca}/${b.total_halaman} hal)</option>`
  ).join("");
  document.getElementById("read-pages-input").value = "";
  openModal("modal-read");
}

async function handleReadSubmit(e) {
  e.preventDefault();
  const bukuId = document.getElementById("read-book-select").value;
  const jumlah = Number(document.getElementById("read-pages-input").value);
  const tgl = getActiveDateStr();
  closeModal("modal-read");
  setSyncStatus("busy", "Menyimpan...");

  try {
    const res = await apiCall("manageLibrary", {
      op: "upsertReadLog",
      tanggal_logis: tgl,
      buku_id: bukuId,
      jumlah_halaman: jumlah
    });
    state.bootstrap.books = res.books;
    if (tgl === state.bootstrap.today) state.bootstrap.readLogsToday = res.readLogs || [];
    else state.bootstrap.readLogsYesterday = res.readLogs || [];
    syncServerJurnalAndCache(res.jurnal);
    renderAll();
    setSyncStatus("ok", "Tersimpan");
    toast("Progres baca tercatat");
  } catch (err) {
    setSyncStatus("err", "Gagal");
    toast(err.message);
  }
}

async function deleteReadLog(bacaId) {
  const tgl = getActiveDateStr();
  setSyncStatus("busy", "Menghapus...");
  try {
    const res = await apiCall("manageLibrary", { op: "deleteReadLog", baca_id: bacaId });
    state.bootstrap.books = res.books;
    if (tgl === state.bootstrap.today) state.bootstrap.readLogsToday = res.readLogs || [];
    else state.bootstrap.readLogsYesterday = res.readLogs || [];
    syncServerJurnalAndCache(res.jurnal);
    renderAll();
    setSyncStatus("ok", "Tersimpan");
  } catch (err) {
    setSyncStatus("err", "Gagal");
    toast(err.message);
  }
}

async function handleBookSubmit(e) {
  e.preventDefault();
  const payload = {
    op: "addBook",
    judul: document.getElementById("book-judul").value.trim(),
    penulis: document.getElementById("book-penulis").value.trim(),
    total_halaman: Number(document.getElementById("book-total").value),
    halaman_awal: Number(document.getElementById("book-awal").value || 0),
    ringkasan_kutipan: document.getElementById("book-ringkasan").value.trim()
  };
  closeModal("modal-book");
  setSyncStatus("busy", "Menyimpan...");
  try {
    const res = await apiCall("manageLibrary", payload);
    state.bootstrap.books = res.books;
    syncServerJurnalAndCache(null);
    document.getElementById("book-form").reset();
    renderPustakaBasic();
    setSyncStatus("ok", "Tersimpan");
    toast("Buku ditambahkan ke Rak");
  } catch (err) {
    setSyncStatus("err", "Gagal");
    toast(err.message);
  }
}

function openFaedahModal() {
  const cats = (state.bootstrap.config && state.bootstrap.config.kategori_faedah) || ["Refleksi Pribadi"];
  document.getElementById("faedah-kategori").innerHTML = cats
    .map((c) => `<option value="${esc(c)}">${esc(c)}</option>`)
    .join("");
  document.getElementById("faedah-isi").value = "";
  document.getElementById("faedah-sumber").value = "";
  openModal("modal-faedah");
}

async function handleFaedahSubmit(e) {
  e.preventDefault();
  const tgl = getActiveDateStr();
  const payload = {
    op: "addFaedah",
    tanggal_logis: tgl,
    kategori: document.getElementById("faedah-kategori").value,
    isi_faedah: document.getElementById("faedah-isi").value.trim(),
    sumber: document.getElementById("faedah-sumber").value.trim()
  };
  closeModal("modal-faedah");
  setSyncStatus("busy", "Menyimpan...");
  try {
    const res = await apiCall("manageLibrary", payload);
    state.bootstrap.faedahAll = res.faedahAll || [];
    state.bootstrap.faedahToday = state.bootstrap.faedahAll.filter((f) => f.tanggal_logis === state.bootstrap.today);
    state.bootstrap.faedahYesterday = state.bootstrap.faedahAll.filter((f) => f.tanggal_logis === state.bootstrap.yesterday);
    syncServerJurnalAndCache(res.jurnal);
    renderAll();
    setSyncStatus("ok", "Tersimpan");
    toast("Faedah ilmu tersimpan");
  } catch (err) {
    setSyncStatus("err", "Gagal");
    toast(err.message);
  }
}

async function deleteFaedah(faedahId) {
  setSyncStatus("busy", "Menghapus...");
  try {
    const res = await apiCall("manageLibrary", { op: "deleteFaedah", faedah_id: faedahId });
    state.bootstrap.faedahAll = res.faedahAll || [];
    state.bootstrap.faedahToday = state.bootstrap.faedahAll.filter((f) => f.tanggal_logis === state.bootstrap.today);
    state.bootstrap.faedahYesterday = state.bootstrap.faedahAll.filter((f) => f.tanggal_logis === state.bootstrap.yesterday);
    syncServerJurnalAndCache(res.jurnal);
    renderAll();
    setSyncStatus("ok", "Tersimpan");
  } catch (err) {
    setSyncStatus("err", "Gagal");
    toast(err.message);
  }
}

/* ============================================================================
 * 9. HEATMAP, 3 KEBIASAAN TERENDAH, PUSTAKA RINGKAS & PENGATURAN
 * ============================================================================ */

function renderHeatmap() {
  const list = (state.bootstrap && state.bootstrap.heatmapMonth) || [];
  const grid = document.getElementById("heatmap-grid");
  const detail = document.getElementById("heatmap-detail");

  grid.innerHTML = list.map((d) => {
    const dayNum = Number(d.tanggal_logis.slice(-2));
    const isToday = d.tanggal_logis === state.bootstrap.today;
    let cls = "hm-cell";
    if (d.isFuture) cls += " hm-future";
    else if (d.predikat === "Mumtaz") cls += " hm-mumtaz";
    else if (d.predikat === "Jayyid Jiddan") cls += " hm-jayyid";
    else if (d.predikat === "Maqbul") cls += " hm-maqbul";
    else if (d.predikat === "Perlu Perbaikan") cls += " hm-kurang";
    else if (d.predikat === "Libur/Dinas Penuh") cls += " hm-netral";
    if (isToday) cls += " hm-today";

    return `<button type="button" class="${cls}" data-hm="${d.tanggal_logis}">${dayNum}</button>`;
  }).join("");

  grid.querySelectorAll(".hm-cell").forEach((btn) => {
    btn.addEventListener("click", () => {
      const info = list.find((x) => x.tanggal_logis === btn.dataset.hm);
      if (!info || info.isFuture) return;
      const skorTxt = info.skor_disiplin !== null ? `${Math.round(info.skor_disiplin)}%` : "—";
      detail.innerHTML = `<strong>${info.hari}, ${formatIndoDate(info.tanggal_logis)}</strong> • Disiplin: <strong>${skorTxt}</strong> (${esc(info.predikat)}) • Pengembangan Diri: <strong>${info.indeks_pengembangan !== null ? Math.round(info.indeks_pengembangan) + "%" : "—"}</strong>`;
      detail.classList.remove("hidden");
    });
  });
}

function updateHeatmapItem(jurnal) {
  if (!jurnal || !state.bootstrap || !state.bootstrap.heatmapMonth) return;
  const target = state.bootstrap.heatmapMonth.find((x) => x.tanggal_logis === jurnal.tanggal_logis);
  if (target) {
    target.skor_disiplin = jurnal.skor_disiplin !== "" ? Number(jurnal.skor_disiplin) : null;
    target.indeks_pengembangan = Number(jurnal.indeks_pengembangan || 0);
    target.predikat = jurnal.predikat;
  }
}

function renderWeakestHabits() {
  const list = (state.bootstrap && state.bootstrap.weakestHabits) || [];
  const wrap = document.getElementById("weakest-list");
  if (list.length === 0) {
    wrap.innerHTML = `<div class="muted-sm">Belum cukup riwayat 7 hari selesai untuk evaluasi mingguan.</div>`;
    return;
  }
  wrap.innerHTML = list.map((w) => `
    <div class="weak-row">
      <div>
        <div style="font-weight:600;font-size:0.86rem">${esc(w.nama)}</div>
        <div class="muted-xs">Terlaksana ${w.terlaksana}/${w.slotAktif} • Dinas ${w.dinas}x • Terlewat ${w.terlewat}x</div>
      </div>
      <div class="weak-pct">${Math.round(w.persenCapaian)}%</div>
    </div>
  `).join("");
}

function renderPustakaBasic() {
  const books = (state.bootstrap && state.bootstrap.books) || [];
  const bWrap = document.getElementById("pustaka-books");
  if (books.length === 0) {
    bWrap.innerHTML = `<div class="muted-sm">Belum ada buku di rak.</div>`;
  } else {
    bWrap.innerHTML = books.map((b) => {
      const pct = b.total_halaman > 0 ? Math.min(100, Math.round((b.halaman_dibaca / b.total_halaman) * 100)) : 0;
      return `
        <div class="sub-entry" style="flex-direction:column;align-items:stretch;gap:6px">
          <div style="display:flex;justify-content:space-between;gap:8px">
            <strong>${esc(b.judul)}</strong>
            <span class="muted-xs">${esc(b.status)} • ${pct}%</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          <div class="muted-xs">${b.halaman_dibaca} / ${b.total_halaman} halaman${b.penulis ? " • " + esc(b.penulis) : ""}</div>
        </div>
      `;
    }).join("");
  }

  const faedah = ((state.bootstrap && state.bootstrap.faedahAll) || []).slice(0, 10);
  const fWrap = document.getElementById("pustaka-faedah");
  if (faedah.length === 0) {
    fWrap.innerHTML = `<div class="muted-sm">Belum ada catatan faedah.</div>`;
  } else {
    fWrap.innerHTML = faedah.map((f) => `
      <div class="sub-entry" style="flex-direction:column;align-items:flex-start;gap:4px">
        <div class="muted-xs"><strong>${esc(f.kategori)}</strong> • ${formatShortDate(f.tanggal_logis)}</div>
        <div>${esc(f.isi_faedah)}</div>
        ${f.sumber ? `<div class="muted-xs">Sumber: ${esc(f.sumber)}</div>` : ""}
      </div>
    `).join("");
  }
}

function renderQuickLinks() {
  const cfg = (state.bootstrap && state.bootstrap.config) || {};
  const wrap = document.getElementById("quick-links-wrap");
  const links = [];
  if (cfg.app_keuangan_url) links.push({ label: "💰 Buka Aplikasi Keuangan", url: cfg.app_keuangan_url });
  if (cfg.app_kamar_url) links.push({ label: "🏠 Buka Database Kamar", url: cfg.app_kamar_url });

  if (links.length === 0) {
    wrap.innerHTML = `<div class="muted-sm">Belum ada tautan diatur.</div>`;
  } else {
    wrap.innerHTML = links.map((l) =>
      `<a href="${esc(l.url)}" target="_blank" rel="noopener" class="btn btn-secondary btn-full" style="text-align:center;text-decoration:none">${l.label}</a>`
    ).join("");
  }
}

async function handleModeChange(e) {
  const mode = e.target.value;
  const tgl = getActiveDateStr();
  if (!state.metaByDate[tgl]) state.metaByDate[tgl] = {};
  state.metaByDate[tgl].mode_jadwal = mode;
  renderAll();

  // REVISI: Jika sedang di tampilan Kemarin, ubah mode tanggal kemarin saja tanpa mengubah mode aktif global
  if (state.viewingDateKey === "yesterday") {
    queueDailyChange(tgl, null, { mode_jadwal: mode });
    toast("Mode jadwal kemarin diubah ke " + mode);
    return;
  }

  setSyncStatus("busy", "Mengubah mode...");
  try {
    const res = await apiCall("updateSettings", {
      op: "setModeAktif",
      mode_aktif: mode,
      tanggal_logis: tgl
    });
    if (res.config) state.bootstrap.config = res.config;
    syncServerJurnalAndCache(res.jurnal);
    renderAll();
    setSyncStatus("ok", "Tersimpan");
    toast("Mode jadwal diubah ke " + mode);
  } catch (err) {
    setSyncStatus("err", "Gagal");
    toast(err.message);
  }
}

async function handleChangePin(e) {
  e.preventDefault();
  const oldPin = document.getElementById("old-pin").value.trim();
  const newPin = document.getElementById("new-pin").value.trim();
  try {
    const res = await apiCall("updateSettings", { op: "changePin", oldPin, newPin });
    document.getElementById("change-pin-form").reset();
    toast(res.message || "PIN berhasil diubah");
  } catch (err) {
    toast(err.message);
  }
}

function handleLogout() {
  localStorage.removeItem(STORAGE_KEYS.TOKEN);
  state.token = "";
  showLockScreen("Anda telah keluar dari sesi.");
}

/* ============================================================================
 * 10. HELPER NAVIGASI, WAKTU WIB & FORMAT
 * ============================================================================ */

function toggleYesterdayView() {
  state.viewingDateKey = state.viewingDateKey === "today" ? "yesterday" : "today";
  if (state.viewingDateKey === "yesterday") {
    state.activeBlock = "ALL";
  } else {
    state.activeBlock = detectCurrentWibBlock();
  }
  renderAll();
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".view-section").forEach((s) => s.classList.add("hidden"));
  document.getElementById("view-" + tab).classList.remove("hidden");
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.tab === tab));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function getActiveDateStr() {
  if (!state.bootstrap) return "";
  return state.viewingDateKey === "yesterday" ? state.bootstrap.yesterday : state.bootstrap.today;
}

function detectCurrentWibBlock() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(new Date());

  const hh = Number(parts.find((p) => p.type === "hour").value) % 24;
  const mm = Number(parts.find((p) => p.type === "minute").value);
  const mins = hh * 60 + mm;

  const rolloverStr = (state.bootstrap && state.bootstrap.config && state.bootstrap.config.jam_ganti_hari) || "02:00";
  const [rh, rm] = rolloverStr.split(":").map(Number);
  const rolloverMin = (rh || 2) * 60 + (rm || 0);

  if (mins >= rolloverMin && mins < 360) return "Dini Hari & Shubuh"; // 02:00 - 05:59
  if (mins >= 360 && mins < 690) return "Pagi & Kedinasan";           // 06:00 - 11:29
  if (mins >= 690 && mins < 885) return "Siang";                      // 11:30 - 14:44
  if (mins >= 885 && mins < 1050) return "Sore";                      // 14:45 - 17:29
  return "Petang & Malam";                                            // 17:30 - 01:59
}

function countIncompleteInBlock(tgl, blockId) {
  const hari = getDayOfWeekIndo(tgl);
  const modeJadwal = (state.metaByDate[tgl] && state.metaByDate[tgl].mode_jadwal) || "Normal";
  const logs = state.logsByDate[tgl] || {};
  let count = 0;

  (state.bootstrap.habits || []).forEach((h) => {
    if (h.blok_waktu !== blockId || h.sifat !== "wajib") return;
    if (!isHabitApplicableOnDate(h, tgl)) return;
    const log = logs[h.habit_id];
    if (isHabitScheduledOff(h, hari, modeJadwal) || (log && (log.status === "Libur" || log.status === "Tugas Dinas"))) return;

    let done = false;
    if (log) {
      if (h.tipe_input === "checkbox" && log.status === "Selesai") done = true;
      else if (h.tipe_input === "sholat" && (log.status === "Berjama'ah" || log.status === "Sendiri" || log.status === "Terlewat")) done = true;
      else if (h.tipe_input === "angka" && Number(log.nilai_angka || 0) > 0) done = true;
    }
    if (!done) count++;
  });
  return count;
}

function isHabitApplicableOnDate(h, tgl) {
  if (h.tanggal_mulai && tgl < h.tanggal_mulai) return false;
  if (h.tanggal_arsip && tgl >= h.tanggal_arsip) return false;
  if (!h.aktif && !h.tanggal_arsip) return false;
  return true;
}

function isHabitScheduledOff(h, hariIndo, modeJadwal) {
  const hariAktif = String(h.hari_aktif || "Semua").trim();
  if (hariAktif && hariAktif !== "Semua") {
    if (!hariAktif.split(",").map((s) => s.trim()).includes(hariIndo)) return true;
  }
  const liburMode = String(h.libur_di_mode || "").trim();
  if (liburMode && modeJadwal) {
    if (liburMode.split(",").map((s) => s.trim()).includes(modeJadwal)) return true;
  }
  return false;
}

function getDayOfWeekIndo(dateStr) {
  const d = new Date(dateStr + "T12:00:00Z");
  return HARI_INDO[d.getUTCDay()];
}

function formatIndoDate(dateStr) {
  const bulan = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const [y, m, d] = dateStr.split("-");
  return `${Number(d)} ${bulan[Number(m) - 1]} ${y}`;
}

function formatShortDate(dateStr) {
  if (!dateStr) return "-";
  const bulan = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const [, m, d] = dateStr.split("-");
  return `${Number(d)} ${bulan[Number(m) - 1]}`;
}

function formatRupiah(num) {
  return "Rp" + Number(num || 0).toLocaleString("id-ID");
}

function getPredikatClass(pred) {
  if (pred === "Mumtaz") return "predikat-mumtaz";
  if (pred === "Jayyid Jiddan") return "predikat-jayyid";
  if (pred === "Maqbul") return "predikat-maqbul";
  if (pred === "Perlu Perbaikan") return "predikat-kurang";
  return "predikat-netral";
}

function openModal(id) { document.getElementById(id).classList.remove("hidden"); }
function closeModal(id) { document.getElementById(id).classList.add("hidden"); }

let toastTimer = null;
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}

function loadJson_(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
