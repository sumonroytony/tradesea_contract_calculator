/**
 * popup.js — Extension Action Popup Controller
 * Mirrors all floating HUD controls & live readout, and adds a Show/Hide
 * Floating Panel button. Syncs settings via chrome.storage.local and
 * communicates with the active TradeSea tab's content script.
 */

(function () {
  'use strict';

  const STORAGE_KEY = 'ts_risk_sizer_settings';

  const els = {
    statusDot: document.getElementById('statusDot'),
    startStopBtn: document.getElementById('startStopBtn'),
    toggleHudBtn: document.getElementById('toggleHudBtn'),
    instrumentSelect: document.getElementById('instrumentSelect'),
    sideGroup: document.getElementById('sideGroup'),
    sideAuto: document.getElementById('sideAuto'),
    sideBuy: document.getElementById('sideBuy'),
    sideSell: document.getElementById('sideSell'),
    riskInput: document.getElementById('riskInput'),
    bufferInput: document.getElementById('bufferInput'),
    maxMiniInput: document.getElementById('maxMiniInput'),
    slActionBtn: document.getElementById('slActionBtn'),
    readEntry: document.getElementById('readEntry'),
    readSL: document.getElementById('readSL'),
    readDist: document.getElementById('readDist'),
    readQty: document.getElementById('readQty'),
    readReason: document.getElementById('readReason'),
    autoSyncToggle: document.getElementById('autoSyncToggle'),
    intervalInput: document.getElementById('intervalInput'),
  };

  let settings = {
    instrumentMode: 'AUTO',
    sideMode: 'AUTO',
    risk: 100,
    buffer: 10,
    maxMiniContracts: 0,
    autoSync: false,
    updateInterval: 500,
    running: false,
    hudVisible: true,
    hudX: 20,
    hudY: 100,
  };

  // ── Storage Helpers ──────────────────────────────────────────────────────

  async function loadSettings() {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEY);
      if (result[STORAGE_KEY]) {
        settings = { ...settings, ...result[STORAGE_KEY] };
      }
    } catch (e) {
      console.warn('[TS Risk Popup] Failed to load settings:', e);
    }
  }

  async function saveSettings(patch) {
    settings = { ...settings, ...patch };
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: settings });
    } catch (e) {
      console.warn('[TS Risk Popup] Failed to save settings:', e);
    }
  }

  // ── Tab Messaging ────────────────────────────────────────────────────────

  async function sendToActiveTab(message) {
    try {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (!tab || !tab.id) return null;
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch (_) {
      return null;
    }
  }

  // ── UI Rendering ─────────────────────────────────────────────────────────

  function renderSettings() {
    els.instrumentSelect.value = settings.instrumentMode;
    els.riskInput.value = settings.risk;
    els.bufferInput.value = settings.buffer;
    els.maxMiniInput.value = settings.maxMiniContracts;
    els.autoSyncToggle.checked = !!settings.autoSync;
    els.intervalInput.value = settings.updateInterval;

    // Side buttons
    [els.sideAuto, els.sideBuy, els.sideSell].forEach((b) => {
      b.classList.remove('active', 'buy-active', 'sell-active');
    });
    if (settings.sideMode === 'AUTO') els.sideAuto.classList.add('active');
    else if (settings.sideMode === 'BUY')
      els.sideBuy.classList.add('buy-active');
    else if (settings.sideMode === 'SELL')
      els.sideSell.classList.add('sell-active');

    // Start/Stop button
    if (settings.running) {
      els.startStopBtn.textContent = '⏹ Stop';
      els.startStopBtn.classList.remove('primary');
      els.startStopBtn.classList.add('danger');
    } else {
      els.startStopBtn.textContent = '▶ Start';
      els.startStopBtn.classList.remove('danger');
      els.startStopBtn.classList.add('primary');
    }

    // Floating panel visibility button
    if (settings.hudVisible) {
      els.toggleHudBtn.textContent = 'Hide Floating Panel';
      els.toggleHudBtn.classList.remove('primary');
    } else {
      els.toggleHudBtn.textContent = 'Show Floating Panel';
      els.toggleHudBtn.classList.add('primary');
    }
  }

  function renderLiveState(live) {
    if (!live) {
      els.statusDot.classList.remove('connected');
      els.readReason.textContent = 'Open app.tradesea.ai/trade';
      els.readReason.classList.add('warning');
      els.readReason.style.color = '';
      return;
    }

    els.statusDot.classList.toggle('connected', !!live.tvConnected);

    const autoOpt = els.instrumentSelect.querySelector('option[value="AUTO"]');
    if (autoOpt) {
      autoOpt.textContent = live.detectedInstrument
        ? `AUTO (${live.detectedInstrument})`
        : 'AUTO';
    }

    if (live.slLineSpawned) {
      els.slActionBtn.textContent = 'Clear SL';
      els.slActionBtn.classList.remove('primary');
      els.slActionBtn.classList.add('danger');
    } else {
      els.slActionBtn.textContent = 'Drop SL';
      els.slActionBtn.classList.remove('danger');
      els.slActionBtn.classList.add('primary');
    }

    els.readEntry.textContent = Number.isFinite(live.entryPrice)
      ? live.entryPrice.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 4,
        })
      : '—';

    els.readSL.textContent = Number.isFinite(live.slPrice)
      ? live.slPrice.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 4,
        })
      : '—';

    const calc = live.lastCalc || {};
    if (calc.valid || calc.distancePts > 0) {
      els.readDist.textContent = `${calc.distancePts} pts (${calc.distanceTicks} ticks)`;
    } else {
      els.readDist.textContent = '—';
    }

    const qty = Number.isFinite(calc.qty) ? calc.qty : 0;
    els.readQty.textContent = qty;
    els.readQty.classList.toggle('zero', qty === 0);

    if (!live.running) {
      els.readReason.textContent = 'Stopped — click ▶ Start';
      els.readReason.classList.add('warning');
      els.readReason.style.color = '';
    } else if (calc.valid) {
      const capText = calc.capped ? ` · max ${calc.maxContracts}` : '';
      els.readReason.textContent = `$${calc.actualRisk} risk · ${live.activeSide}${capText}`;
      els.readReason.classList.remove('warning');
      els.readReason.style.color = '#94a3b8';
    } else {
      els.readReason.textContent = calc.reason || 'Waiting for prices';
      els.readReason.classList.add('warning');
      els.readReason.style.color = '';
    }
  }

  async function refreshLiveState() {
    const resp = await sendToActiveTab({ type: 'GET_STATE' });
    renderLiveState(resp && resp.ok ? resp.state : null);
  }

  // ── Event Listeners ──────────────────────────────────────────────────────

  els.startStopBtn.addEventListener('click', async () => {
    await saveSettings({ running: !settings.running });
    renderSettings();
    await refreshLiveState();
  });

  els.toggleHudBtn.addEventListener('click', async () => {
    await saveSettings({ hudVisible: !settings.hudVisible });
    renderSettings();
  });

  els.instrumentSelect.addEventListener('change', async () => {
    await saveSettings({ instrumentMode: els.instrumentSelect.value });
  });

  els.sideGroup.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-side]');
    if (!btn) return;
    await saveSettings({ sideMode: btn.dataset.side });
    renderSettings();
  });

  els.riskInput.addEventListener('input', async () => {
    const val = parseFloat(els.riskInput.value);
    if (Number.isFinite(val) && val >= 0) {
      await saveSettings({ risk: val });
    }
  });

  els.bufferInput.addEventListener('input', async () => {
    const val = parseFloat(els.bufferInput.value);
    if (Number.isFinite(val) && val >= 0) {
      await saveSettings({ buffer: val });
    }
  });

  els.maxMiniInput.addEventListener('input', async () => {
    const raw = els.maxMiniInput.value.trim();
    if (raw === '') {
      await saveSettings({ maxMiniContracts: 0 });
      return;
    }
    const val = parseInt(raw, 10);
    if (Number.isFinite(val) && val >= 0) {
      await saveSettings({ maxMiniContracts: val });
    }
  });

  els.slActionBtn.addEventListener('click', async () => {
    const isClear = els.slActionBtn.textContent === 'Clear SL';
    const resp = await sendToActiveTab({
      type: isClear ? 'CLEAR_SL' : 'DROP_SL',
    });
    if (resp && resp.ok) {
      renderLiveState(resp.state);
    }
  });

  els.autoSyncToggle.addEventListener('change', async () => {
    await saveSettings({ autoSync: els.autoSyncToggle.checked });
  });

  els.intervalInput.addEventListener('change', async () => {
    const val = parseInt(els.intervalInput.value, 10);
    if (Number.isFinite(val) && val >= 100 && val <= 5000) {
      await saveSettings({ updateInterval: val });
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEY]) return;
    if (changes[STORAGE_KEY].newValue) {
      settings = { ...settings, ...changes[STORAGE_KEY].newValue };
      renderSettings();
    }
  });

  // ── Init ─────────────────────────────────────────────────────────────────

  async function init() {
    await loadSettings();
    renderSettings();
    await refreshLiveState();
    setInterval(refreshLiveState, 500);
  }

  init();
})();
