"use strict";

/* =========================================================
   PokeDash - live Pokémon dashboard
   Data source: https://pokeapi.co/api/v2 (free, no API key)
   ========================================================= */

/* ---------- Configuration ---------- */
const API_BASE = "https://pokeapi.co/api/v2";
const CACHE_KEY = "pokedash_cache_v1";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // saved data gives a quick first paint for up to 24 hours
const BATCH_SIZE = 20;                    // requests sent in parallel
const REFRESH_MS = 60 * 1000;             // automatic refresh: every 1 minute
const RETRY_MS = 15 * 1000;               // wait before retrying after a failure
const SEARCH_DELAY_MS = 150;              // wait until the user stops typing

const STAT_KEYS = ["hp", "attack", "defense", "special-attack", "special-defense", "speed"];
const STAT_LABELS = ["HP", "Attack", "Defense", "Sp. Atk", "Sp. Def", "Speed"];
const STAT_NAMES = {
  total: "Total stats",
  hp: "HP",
  attack: "Attack",
  defense: "Defense",
  "special-attack": "Sp. Attack",
  "special-defense": "Sp. Defense",
  speed: "Speed"
};

const TYPE_COLORS = {
  normal: "#a8a77a", fire: "#ee8130", water: "#6390f0", electric: "#f7d02c",
  grass: "#7ac74c", ice: "#96d9d6", fighting: "#c22e28", poison: "#a33ea1",
  ground: "#e2bf65", flying: "#a98ff3", psychic: "#f95587", bug: "#a6b91a",
  rock: "#b6a136", ghost: "#735797", dragon: "#6f35fc", dark: "#705746",
  steel: "#b7b7ce", fairy: "#d685ad"
};

const RADAR_COLORS = ["#f43f5e", "#38bdf8", "#facc15", "#4ade80"];
const MAX_COMPARE = 3;

/* ---------- App state ---------- */
const state = {
  all: [],             // every loaded Pokémon (normalized)
  view: [],            // after filters + sorting
  selectedId: null,    // Pokémon shown in the popup
  compareIds: [],
  charts: {},
  loadToken: 0,        // changes on every new load, so outdated responses are ignored
  refreshTimer: null,
  refreshing: false,   // true while a background refresh is running (prevents overlap)
  refreshWaiting: false // true when a refresh was due while the tab was hidden
};

/* ---------- DOM references ---------- */
const $ = (id) => document.getElementById(id);
const el = {
  status: $("status"),
  progress: $("progress"),
  errorBox: $("errorBox"),
  errorText: $("errorText"),
  lastUpdated: $("lastUpdated"),
  loadCount: $("loadCount"),
  search: $("searchInput"),
  type: $("typeFilter"),
  sort: $("sortBy"),
  order: $("sortOrder"),
  minTotal: $("minTotal"),
  minTotalValue: $("minTotalValue"),
  resetBtn: $("resetBtn"),
  kpis: $("kpis"),
  chartStat: $("chartStat"),
  barChart: $("barChart"),
  typeChart: $("typeChart"),
  grid: $("grid"),
  emptyMsg: $("emptyMsg"),
  resultCount: $("resultCount"),
  modal: $("pokeModal"),
  modalClose: $("modalClose"),
  modalInfo: $("modalInfo"),
  compareList: $("compareList"),
  clearCompare: $("clearCompare"),
  radarChart: $("radarChart")
};

/* ---------- Small helpers ---------- */
const capWord = (w) => w.charAt(0).toUpperCase() + w.slice(1);
const prettyName = (name) => name.split("-").map(capWord).join(" ");
const pad = (n) => String(n).padStart(3, "0");
const round = (n) => Math.round(n);
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const byId = (id) => state.all.find((p) => p.id === id);
const currentCount = () => Number(el.loadCount.value);

function statValue(p, key) {
  return key === "total" ? p.total : p.stats[key];
}

/* =========================================================
   1) DATA LAYER - fetching, normalizing, caching
   ========================================================= */

// Keep only the fields the dashboard needs
function normalize(p) {
  const stats = {};
  p.stats.forEach((s) => { stats[s.stat.name] = s.base_stat; });
  const total = STAT_KEYS.reduce((sum, k) => sum + (stats[k] || 0), 0);
  const art = p.sprites && p.sprites.other && p.sprites.other["official-artwork"];
  return {
    id: p.id,
    name: p.name,
    types: p.types.map((t) => t.type.name),
    stats,
    total,
    height: p.height / 10,   // decimetres -> metres
    weight: p.weight / 10,   // hectograms -> kg
    baseExp: p.base_experience,
    abilities: p.abilities.map((a) => a.ability.name.replace(/-/g, " ")),
    sprite: (art && art.front_default) || (p.sprites && p.sprites.front_default) || ""
  };
}

// revalidate = true asks the server "has this changed?" instead of trusting the browser's HTTP cache.
// If nothing changed the server answers with a tiny 304 reply, so refreshing stays cheap.
async function fetchPokemon(id, revalidate = false) {
  const res = await fetch(`${API_BASE}/pokemon/${id}`, revalidate ? { cache: "no-cache" } : undefined);
  if (!res.ok) throw new Error(`PokéAPI responded with status ${res.status} for Pokémon #${id}`);
  return normalize(await res.json());
}

// Fetch many Pokémon, a batch at a time (requests inside a batch run in parallel).
// Returns false if a newer load started in the meantime (so the caller can drop this one).
async function fetchMany(ids, { revalidate = false, onBatch = null, isStale = () => false } = {}) {
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const batch = ids.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(batch.map((id) => fetchPokemon(id, revalidate)));
    if (isStale()) return false;
    if (onBatch) onBatch(results);
  }
  return true;
}

function freshCache() {
  return { time: Date.now(), data: {} };
}

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return freshCache();
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.time || Date.now() - parsed.time > CACHE_TTL_MS) return freshCache();
    return parsed;
  } catch (e) {
    return freshCache();
  }
}

function writeCache(cache) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (e) { /* storage full or blocked: ignore */ }
}

// Full load: first visit, or when the user changes "Pokémon to load".
// Saved data (if any) is shown straight away and only missing Pokémon are fetched.
async function loadPokemon(count) {
  const token = ++state.loadToken;
  const isStale = () => token !== state.loadToken;
  clearTimeout(state.refreshTimer);
  setLoading(true);
  hideError();

  let cache = null;
  let delay = REFRESH_MS;
  try {
    cache = readCache();
    const ids = Array.from({ length: count }, (_, i) => i + 1);
    const missing = ids.filter((id) => !cache.data[id]);
    const cachedCount = ids.length - missing.length;
    let fetchedCount = 0;
    updateProgress(cachedCount, count);

    const ok = await fetchMany(missing, {
      isStale,
      onBatch: (results) => {
        results.forEach((r) => { cache.data[r.id] = r; });
        fetchedCount += results.length;
        updateProgress(cachedCount + fetchedCount, count);
      }
    });
    if (!ok) return;

    if (missing.length) writeCache(cache);
    state.all = ids.map((id) => cache.data[id]);
    state.selectedId = null;
    state.compareIds = [];
    if (el.modal.open) el.modal.close();

    populateTypeFilter();
    applyFilters();

    if (missing.length) {
      setUpdated(new Date(), false);
      el.status.textContent = `Loaded ${count} Pokémon live from PokéAPI.`;
    } else {
      // everything came from saved data: show it now and check PokéAPI for updates right away
      setUpdated(new Date(cache.time), true);
      el.status.textContent = "Showing saved data, checking PokéAPI for updates...";
      delay = 500;
    }
  } catch (err) {
    if (isStale()) return;
    if (cache) writeCache(cache); // keep what was already fetched, so the retry only needs the rest
    delay = RETRY_MS;
    showError(
      "Could not load data from PokéAPI. Check your internet connection. " +
      `Retrying automatically in ${RETRY_MS / 1000} seconds. (${err.message})`
    );
    el.status.textContent = "";
  } finally {
    if (!isStale()) {
      setLoading(false);
      scheduleRefresh(delay);
    }
  }
}

// Silent refresh: runs in the background, no loading bar, filters/scroll/popup stay as they are.
// The screen is only redrawn if something actually changed.
async function backgroundRefresh() {
  if (state.refreshing) { scheduleRefresh(REFRESH_MS); return; }
  state.refreshing = true;
  const token = state.loadToken;
  const isStale = () => token !== state.loadToken;
  let delay = REFRESH_MS;

  try {
    const fresh = [];
    const ok = await fetchMany(state.all.map((p) => p.id), {
      revalidate: true,
      isStale,
      onBatch: (results) => fresh.push(...results)
    });
    if (!ok) return;

    const cache = readCache();
    fresh.forEach((r) => { cache.data[r.id] = r; });
    cache.time = Date.now();
    writeCache(cache);

    setUpdated(new Date(), false);
    el.status.textContent = "";
    hideError();

    if (JSON.stringify(fresh) !== JSON.stringify(state.all)) {
      state.all = fresh;
      populateTypeFilter();
      applyFilters();
      if (el.modal.open) renderModal();
    }
  } catch (err) {
    delay = RETRY_MS;
    if (!isStale()) el.status.textContent = "Auto-refresh failed. Showing the last loaded data, retrying shortly...";
  } finally {
    state.refreshing = false;
    if (!isStale()) scheduleRefresh(delay);
  }
}

function scheduleRefresh(delay) {
  clearTimeout(state.refreshTimer);
  state.refreshTimer = setTimeout(runAutoRefresh, delay);
}

function runAutoRefresh() {
  // Do nothing while the tab is in the background; it resumes as soon as the tab is visible again.
  if (document.hidden) { state.refreshWaiting = true; return; }
  state.refreshWaiting = false;
  if (state.all.length === 0) loadPokemon(currentCount()); // first load failed earlier: try again
  else backgroundRefresh();
}

/* =========================================================
   2) UI STATE - loading, errors, last update
   ========================================================= */
function setLoading(isLoading) {
  el.progress.hidden = !isLoading;
  el.loadCount.disabled = isLoading;
  if (isLoading) {
    el.status.textContent = "Loading data from PokéAPI...";
    el.progress.value = 0;
  }
}

function updateProgress(done, total) {
  el.progress.value = total ? Math.round((done / total) * 100) : 0;
  el.status.textContent = `Loading data from PokéAPI... ${done} / ${total}`;
}

function showError(msg) {
  el.errorText.textContent = msg;
  el.errorBox.hidden = false;
}

function hideError() {
  el.errorBox.hidden = true;
}

function setUpdated(date, fromCache) {
  el.lastUpdated.textContent = fromCache
    ? `showing saved data from ${date.toLocaleString()}`
    : `last updated ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
}

/* =========================================================
   3) FILTERING & SORTING
   ========================================================= */
function populateTypeFilter() {
  const types = new Set();
  state.all.forEach((p) => p.types.forEach((t) => types.add(t)));
  const current = el.type.value;
  el.type.innerHTML = '<option value="all">All types</option>' +
    [...types].sort().map((t) => `<option value="${esc(t)}">${esc(capWord(t))}</option>`).join("");
  el.type.value = types.has(current) ? current : "all";
}

function applyFilters() {
  const q = el.search.value.trim().toLowerCase();
  const type = el.type.value;
  const minTotal = Number(el.minTotal.value);
  const sortKey = el.sort.value;
  const dir = el.order.value === "asc" ? 1 : -1;

  const list = state.all.filter((p) => {
    const matchesText = !q || p.name.includes(q) || String(p.id) === q;
    const matchesType = type === "all" || p.types.includes(type);
    return matchesText && matchesType && p.total >= minTotal;
  });

  list.sort((a, b) => {
    if (sortKey === "name") return a.name.localeCompare(b.name) * dir;
    const va = sortKey === "id" ? a.id : statValue(a, sortKey);
    const vb = sortKey === "id" ? b.id : statValue(b, sortKey);
    return (va - vb) * dir;
  });

  state.view = list;
  renderAll();
}

function resetFilters() {
  el.search.value = "";
  el.type.value = "all";
  el.sort.value = "id";
  el.order.value = "asc";
  el.minTotal.value = 0;
  el.minTotalValue.textContent = "0";
  applyFilters();
}

/* =========================================================
   4) RENDERING
   ========================================================= */
function renderAll() {
  renderKpis();
  renderGrid();
  renderBarChart();
  renderTypeChart();
}

function renderKpis() {
  const list = state.view;
  if (!list.length) {
    el.kpis.innerHTML = kpiHTML("Pokémon shown", "0", "No matches") +
      kpiHTML("Average total stats", "-", "") +
      kpiHTML("Strongest", "-", "") +
      kpiHTML("Fastest", "-", "");
    return;
  }
  const avg = list.reduce((s, p) => s + p.total, 0) / list.length;
  const strongest = list.reduce((a, b) => (b.total > a.total ? b : a));
  const fastest = list.reduce((a, b) => (b.stats.speed > a.stats.speed ? b : a));

  el.kpis.innerHTML =
    kpiHTML("Pokémon shown", list.length, `of ${state.all.length} loaded`) +
    kpiHTML("Average total stats", round(avg), "sum of 6 base stats") +
    kpiHTML("Strongest", prettyName(strongest.name), `${strongest.total} total`) +
    kpiHTML("Fastest", prettyName(fastest.name), `${fastest.stats.speed} speed`);
}

function kpiHTML(label, value, sub) {
  return `<div class="kpi"><p class="kpi-label">${esc(label)}</p><p class="kpi-value">${esc(value)}</p><p class="kpi-sub">${esc(sub)}</p></div>`;
}

function typeBadges(types) {
  return types
    .map((t) => `<span class="badge" style="background:${TYPE_COLORS[t] || "#999"}">${esc(t)}</span>`)
    .join("");
}

function miniRow(label, value) {
  const pct = Math.min(100, (value / 200) * 100);
  return `<span class="mini-row"><span>${label}</span><span class="bar"><i style="width:${pct}%"></i></span><b>${value}</b></span>`;
}

function cardHTML(p) {
  const name = prettyName(p.name);
  const selected = p.id === state.selectedId ? " is-selected" : "";
  return `<li>
    <button type="button" class="card${selected}" data-id="${p.id}" aria-label="View details for ${esc(name)}" aria-haspopup="dialog">
      <span class="card-id">#${pad(p.id)}</span>
      <img src="${esc(p.sprite)}" alt="" loading="lazy" decoding="async" width="88" height="88">
      <span class="card-name">${esc(name)}</span>
      <span class="badges">${typeBadges(p.types)}</span>
      <span class="mini-stats">
        ${miniRow("ATK", p.stats.attack)}
        ${miniRow("DEF", p.stats.defense)}
        ${miniRow("SPD", p.stats.speed)}
      </span>
    </button>
  </li>`;
}

function renderGrid() {
  el.grid.innerHTML = state.view.map(cardHTML).join("");
  el.emptyMsg.hidden = state.view.length > 0 || state.all.length === 0;
  el.resultCount.textContent = state.all.length
    ? `Showing ${state.view.length} of ${state.all.length}`
    : "";
}

/* ---------- Charts ---------- */
function setupChartDefaults() {
  if (typeof Chart === "undefined") return;
  Chart.defaults.color = "#cbd5e1";
  Chart.defaults.borderColor = "rgba(148, 163, 184, 0.2)";
  Chart.defaults.font.family = '"Segoe UI", system-ui, sans-serif';
  Chart.defaults.font.size = 12;
}

// Create the chart once, then only swap its data afterwards (much cheaper than rebuilding it)
function drawChart(key, canvas, config) {
  if (typeof Chart === "undefined") {
    showError("The chart library (Chart.js) could not be loaded. Check your internet connection and reload the page.");
    return;
  }
  const existing = state.charts[key];
  if (existing) {
    existing.data = config.data;
    existing.options = config.options;
    existing.update("none");
    return;
  }
  state.charts[key] = new Chart(canvas, config);
}

function destroyChart(key) {
  if (state.charts[key]) {
    state.charts[key].destroy();
    delete state.charts[key];
  }
}

function renderBarChart() {
  const key = el.chartStat.value;
  const top = [...state.view].sort((a, b) => statValue(b, key) - statValue(a, key)).slice(0, 10);

  drawChart("bar", el.barChart, {
    type: "bar",
    data: {
      labels: top.map((p) => prettyName(p.name)),
      datasets: [{
        label: STAT_NAMES[key],
        data: top.map((p) => statValue(p, key)),
        backgroundColor: top.map((p) => TYPE_COLORS[p.types[0]] || "#888"),
        borderRadius: 6
      }]
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { x: { beginAtZero: true } }
    }
  });
}

function renderTypeChart() {
  const counts = {};
  state.view.forEach((p) => p.types.forEach((t) => { counts[t] = (counts[t] || 0) + 1; }));
  const labels = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);

  drawChart("type", el.typeChart, {
    type: "doughnut",
    data: {
      labels: labels.map(capWord),
      datasets: [{
        data: labels.map((t) => counts[t]),
        backgroundColor: labels.map((t) => TYPE_COLORS[t] || "#888"),
        borderColor: "#1e293b",
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { boxWidth: 10, padding: 8, font: { size: 11 } } } }
    }
  });
}

/* =========================================================
   5) POPUP (opens when a Pokémon card is clicked)
   ========================================================= */
function statRow(label, value) {
  const pct = Math.min(100, (value / 200) * 100);
  return `<div class="stat-row"><span>${label}</span><span class="bar"><i style="width:${pct}%"></i></span><b>${value}</b></div>`;
}

function renderModalInfo(p) {
  const name = prettyName(p.name);
  const inCompare = state.compareIds.includes(p.id);
  const full = state.compareIds.length >= MAX_COMPARE && !inCompare;
  const rows = STAT_KEYS.map((k, i) => statRow(STAT_LABELS[i], p.stats[k])).join("");

  el.modalInfo.innerHTML = `
    <div class="modal-top">
      <img src="${esc(p.sprite)}" alt="${esc(name)} artwork" width="120" height="120">
      <div>
        <h2 id="modalTitle">${esc(name)} <span class="muted">#${pad(p.id)}</span></h2>
        <div class="badges">${typeBadges(p.types)}</div>
      </div>
    </div>
    <dl class="facts">
      <dt>Height</dt><dd>${p.height} m</dd>
      <dt>Weight</dt><dd>${p.weight} kg</dd>
      <dt>Base experience</dt><dd>${p.baseExp ?? "n/a"}</dd>
      <dt>Abilities</dt><dd class="cap">${esc(p.abilities.join(", "))}</dd>
    </dl>
    <div class="stat-list">
      ${rows}
      <div class="stat-row total"><span>Total</span><b>${p.total}</b></div>
    </div>
    <div>
      <button type="button" class="btn" id="compareToggle" ${full ? "disabled" : ""}>
        ${inCompare ? "Remove from comparison" : full ? `Comparison full (max ${MAX_COMPARE})` : "Add to comparison"}
      </button>
    </div>`;
}

function radarIds() {
  const ids = [];
  if (state.selectedId !== null) ids.push(state.selectedId);
  state.compareIds.forEach((id) => { if (!ids.includes(id)) ids.push(id); });
  return ids;
}

function renderChips() {
  el.compareList.innerHTML = state.compareIds
    .map((id) => {
      const p = byId(id);
      return p
        ? `<li class="chip">${esc(prettyName(p.name))}<button type="button" data-remove="${p.id}" aria-label="Remove ${esc(prettyName(p.name))} from comparison">&times;</button></li>`
        : "";
    })
    .join("");
  el.clearCompare.hidden = state.compareIds.length === 0;
}

function renderRadar() {
  const picked = radarIds().map(byId).filter(Boolean);
  drawChart("radar", el.radarChart, {
    type: "radar",
    data: {
      labels: STAT_LABELS,
      datasets: picked.map((p, i) => {
        const color = RADAR_COLORS[i % RADAR_COLORS.length];
        return {
          label: prettyName(p.name),
          data: STAT_KEYS.map((k) => p.stats[k]),
          borderColor: color,
          backgroundColor: color + "33",
          pointBackgroundColor: color,
          borderWidth: 2
        };
      })
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { r: { beginAtZero: true, suggestedMax: 160, ticks: { backdropColor: "transparent" } } },
      plugins: { legend: { display: picked.length > 1 } }
    }
  });
}

function renderModal() {
  const p = byId(state.selectedId);
  if (!p) return;
  renderModalInfo(p);
  renderChips();
  renderRadar();
}

function markSelectedCard() {
  const old = el.grid.querySelector(".card.is-selected");
  if (old) old.classList.remove("is-selected");
  const now = el.grid.querySelector(`.card[data-id="${state.selectedId}"]`);
  if (now) now.classList.add("is-selected");
}

function openModal(id) {
  if (!byId(id)) return;
  state.selectedId = id;
  markSelectedCard();
  if (!el.modal.open) {
    document.body.classList.add("modal-open");
    el.modal.showModal();
  }
  renderModal(); // draw after the popup is visible, so the radar chart gets the right size
}

function onModalClose() {
  document.body.classList.remove("modal-open");
  destroyChart("radar"); // the radar chart is only needed while the popup is open
}

function toggleCompare(id) {
  const i = state.compareIds.indexOf(id);
  if (i >= 0) state.compareIds.splice(i, 1);
  else if (state.compareIds.length < MAX_COMPARE) state.compareIds.push(id);
  renderModal();
  const btn = el.modalInfo.querySelector("#compareToggle");
  if (btn) btn.focus();
}

/* =========================================================
   6) EVENTS
   ========================================================= */
function initEvents() {
  // filters: update live. Typing is debounced and the slider is limited to one update per frame.
  let searchTimer = 0;
  el.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyFilters, SEARCH_DELAY_MS);
  });
  [el.type, el.sort, el.order].forEach((node) => node.addEventListener("change", applyFilters));

  let rafId = 0;
  el.minTotal.addEventListener("input", () => {
    el.minTotalValue.textContent = el.minTotal.value;
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(applyFilters);
  });

  el.chartStat.addEventListener("change", renderBarChart);
  el.resetBtn.addEventListener("click", resetFilters);

  // changing how many Pokémon to load
  el.loadCount.addEventListener("change", () => loadPokemon(currentCount()));

  // card click -> popup (event delegation: one listener for the whole grid)
  el.grid.addEventListener("click", (e) => {
    const card = e.target.closest(".card");
    if (card) openModal(Number(card.dataset.id));
  });

  // popup: compare button, chips, clear, close
  el.modalInfo.addEventListener("click", (e) => {
    if (e.target.closest("#compareToggle") && state.selectedId !== null) toggleCompare(state.selectedId);
  });
  el.compareList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove]");
    if (btn) toggleCompare(Number(btn.dataset.remove));
  });
  el.clearCompare.addEventListener("click", () => {
    state.compareIds = [];
    renderModal();
  });
  el.modalClose.addEventListener("click", () => el.modal.close());
  el.modal.addEventListener("click", (e) => {
    if (e.target === el.modal) el.modal.close(); // click on the dark backdrop closes the popup
  });
  el.modal.addEventListener("close", onModalClose); // also runs when Esc is pressed

  // resume auto-refresh when the user comes back to the tab
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.refreshWaiting) runAutoRefresh();
  });
}

/* =========================================================
   7) START
   ========================================================= */
function init() {
  setupChartDefaults();
  initEvents();
  loadPokemon(currentCount());
}

document.addEventListener("DOMContentLoaded", init);
