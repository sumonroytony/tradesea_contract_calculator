/**
 * content.js — TradeSea Risk & Position Sizer (ISOLATED world, top frame)
 *
 * Responsibilities:
 *   1. Build and render the floating draggable HUD inside a Shadow DOM.
 *   2. Auto-detect instrument and side from TradeSea's order panel DOM.
 *   3. Scrape entry prices (Ask/Bid/Market Price) from TradeSea UI.
 *   4. Communicate with tv-hook.js (MAIN world) for SL line management.
 *   5. Run position sizing math every 500ms and optionally inject quantity.
 *   6. Persist all user settings via chrome.storage.local.
 */

(function () {
  'use strict';

  // ── Guard: only run once ──────────────────────────────────────────────────
  if (window.__TS_RISK_CONTENT_LOADED__) return;
  window.__TS_RISK_CONTENT_LOADED__ = true;

  // ════════════════════════════════════════════════════════════════════════════
  // §1  INSTRUMENT SPECS
  // ════════════════════════════════════════════════════════════════════════════

  const INSTRUMENTS = {
    MNQ: { pointValue: 2, tickSize: 0.25, tickValue: 0.5, isMicro: true },
    NQ: { pointValue: 20, tickSize: 0.25, tickValue: 5.0, isMicro: false },
    MES: { pointValue: 5, tickSize: 0.25, tickValue: 1.25, isMicro: true },
    ES: { pointValue: 50, tickSize: 0.25, tickValue: 12.5, isMicro: false },
    MYM: { pointValue: 0.5, tickSize: 1, tickValue: 0.5, isMicro: true },
    YM: { pointValue: 5, tickSize: 1, tickValue: 5.0, isMicro: false },
    M2K: { pointValue: 5, tickSize: 0.1, tickValue: 0.5, isMicro: true },
    RTY: { pointValue: 50, tickSize: 0.1, tickValue: 5.0, isMicro: false },
    MGC: { pointValue: 10, tickSize: 0.1, tickValue: 1.0, isMicro: true },
    GC: { pointValue: 100, tickSize: 0.1, tickValue: 10.0, isMicro: false },
    SIL: { pointValue: 1000, tickSize: 0.005, tickValue: 5.0, isMicro: true },
    SI: { pointValue: 5000, tickSize: 0.005, tickValue: 25.0, isMicro: false },
    MCL: { pointValue: 100, tickSize: 0.01, tickValue: 1.0, isMicro: true },
    CL: { pointValue: 1000, tickSize: 0.01, tickValue: 10.0, isMicro: false },
    NG: { pointValue: 10000, tickSize: 0.001, tickValue: 10.0, isMicro: false },
  };

  const INSTRUMENT_KEYS = Object.keys(INSTRUMENTS);
  // Sort so longer micro prefixes match first (MNQ before NQ, MES before ES, MGC before GC)
  const SORTED_KEYS = [...INSTRUMENT_KEYS].sort((a, b) => b.length - a.length);

  // ════════════════════════════════════════════════════════════════════════════
  // §2  SELECTORS OVERRIDE — Edit these if TradeSea changes its DOM layout
  // ════════════════════════════════════════════════════════════════════════════

  /**
   * DOM Finder Helpers — resilient to hashed class names.
   * These search by visible text labels, ARIA attributes, and semantic structure
   * rather than fragile CSS class selectors.
   */
  const SELECTORS = {
    // Fallback CSS selectors (try these first, they're faster)
    orderPanelHeader: null, // Will be found by text matching
    buyButton: null,
    sellButton: null,
    quantityInput: null,
    slPriceInput: null,
    marketPriceEl: null,
  };

  // ════════════════════════════════════════════════════════════════════════════
  // §3  DOM FINDER HELPERS
  // ════════════════════════════════════════════════════════════════════════════

  /**
   * Find an element by visible text content. Searches all matching tagNames,
   * returns the most specific (smallest) element containing the text.
   */
  function findByText(
    text,
    tagNames = ['button', 'span', 'div', 'label', 'p', 'h1', 'h2', 'h3', 'h4']
  ) {
    const lower = text.toLowerCase();
    let fallbackMatch = null;
    for (const tag of tagNames) {
      const els = document.querySelectorAll(tag);
      for (const el of els) {
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (t === lower) {
          return el;
        }
        if (t.includes(lower) && el.children.length === 0) {
          return el;
        }
        if (!fallbackMatch && t.includes(lower) && t.length < 80) {
          fallbackMatch = el;
        }
      }
    }
    return fallbackMatch;
  }

  /**
   * Find an input near a label text. Looks for an input that is a sibling or
   * close descendant of an element containing the label text.
   */
  function findInputNearLabel(labelText) {
    const label = findByText(labelText, ['label', 'span', 'div', 'p']);
    if (!label) return null;

    // Check siblings
    const parent = label.parentElement;
    if (!parent) return null;

    // Look in the parent and its descendants
    const input = parent.querySelector(
      'input[type="number"], input[type="text"], input:not([type])'
    );
    if (input) return input;

    // Try grandparent
    const gp = parent.parentElement;
    if (gp) {
      const inp2 = gp.querySelector(
        'input[type="number"], input[type="text"], input:not([type])'
      );
      if (inp2) return inp2;
    }

    return null;
  }

  /**
   * Find the Order-tab Buy/Sell side-selector buttons ONLY.
   * NEVER matches DOM/Scalp one-click execution buttons (e.g. "Buy Mkt", "Sell Mkt").
   */
  function findTradeButtons() {
    // Confirm we are on the two-step "Order" tab (not DOM or Scalp)
    const orderTabBtn = document.querySelector(
      'button[role="tab"][title="Orderpad mode Order"]'
    );
    const isOrderTabActive = orderTabBtn
      ? orderTabBtn.getAttribute('aria-selected') === 'true'
      : !!(
          findByText('order type', ['span', 'div', 'label', 'p']) &&
          findByText('confirm', ['button'])
        );

    const allButtons = document.querySelectorAll('button');
    let buyBtn = null;
    let sellBtn = null;

    for (const btn of allButtons) {
      const text = (btn.textContent || '')
        .replace(/\s+/g, '')
        .trim()
        .toLowerCase();
      if (!text || text.length >= 60) continue;

      // Reject any instant-execution or action button
      if (/(mkt|market|limit|stop|cancel|flatten|close|reverse)/.test(text)) {
        continue;
      }

      // Order-tab side selectors have concatenated span text like "buybid27144.00" / "sellask27144.50"
      if (text.startsWith('buy') && text.includes('bid') && /\d/.test(text) && !buyBtn) {
        buyBtn = btn;
      } else if (text.startsWith('sell') && text.includes('ask') && /\d/.test(text) && !sellBtn) {
        sellBtn = btn;
      }
    }

    const isSafeOrderToggle = !!(buyBtn && sellBtn && isOrderTabActive);

    return {
      buyBtn,
      sellBtn,
      isSafeOrderToggle,
    };
  }

  /**
   * Parse a price from an element's text content.
   * Handles formats like "BID 21,345.50", "21345.50", "$21,345.50", etc.
   */
  function parsePrice(el) {
    if (!el) return NaN;
    const text = (el.textContent || '').trim();
    // Remove everything except digits, dots, commas, and minus
    const cleaned = text.replace(/[^0-9.,\-]/g, '').replace(/,/g, '');
    const val = parseFloat(cleaned);
    return Number.isFinite(val) ? val : NaN;
  }

  /**
   * Extract BID/ASK prices from the buy/sell buttons by matching their BID/ASK labels.
   */
  function scrapePricesFromButtons(buyBtn, sellBtn) {
    let bid = NaN;
    let ask = NaN;

    for (const btn of [buyBtn, sellBtn]) {
      if (!btn) continue;
      const text = (btn.textContent || '').toLowerCase();
      const nums = extractNumbers(btn);
      if (nums.length === 0) continue;
      const price = findLikelyPrice(nums);
      if (!Number.isFinite(price)) continue;

      if (text.includes('ask')) {
        ask = price;
      } else if (text.includes('bid')) {
        bid = price;
      }
    }

    return { bid, ask };
  }

  /**
   * Extract all numbers from an element's text, returning them as floats.
   */
  function extractNumbers(el) {
    if (!el) return [];
    const text = el.textContent || '';
    const matches = text.match(/[\d,]+\.?\d*/g);
    if (!matches) return [];
    return matches
      .map((s) => parseFloat(s.replace(/,/g, '')))
      .filter((n) => Number.isFinite(n));
  }

  /**
   * From an array of numbers, find the one that looks most like a futures price.
   * (Typically > 100 for indices, > 1000 for gold, etc.)
   */
  function findLikelyPrice(nums) {
    // Filter to positive numbers and pick the last (typically the quoted price)
    const candidates = nums.filter((n) => n > 0);
    if (candidates.length === 0) return NaN;
    return candidates[candidates.length - 1];
  }

  /**
   * Scrape the market price from a "Market Price" or "Last Price" label.
   */
  function scrapeMarketPrice() {
    const labels = ['market price', 'last price'];
    for (const lbl of labels) {
      const el = findByText(lbl, ['span', 'div', 'label', 'p']);
      if (!el) continue;

      // Look for a sibling or nearby element with a numeric value
      const parent = el.parentElement;
      if (!parent) continue;

      const spans = parent.querySelectorAll('span, div');
      for (const s of spans) {
        if (s === el) continue;
        const p = parsePrice(s);
        if (Number.isFinite(p) && p > 0) return p;
      }

      // Try next sibling
      let next = el.nextElementSibling;
      while (next) {
        const p = parsePrice(next);
        if (Number.isFinite(p) && p > 0) return p;
        next = next.nextElementSibling;
      }
    }
    return NaN;
  }

  /**
   * Detect which side (BUY/SELL) is currently active based on button styling.
   */
  function detectActiveSide(buyBtn, sellBtn) {
    if (!buyBtn && !sellBtn) return 'BUY'; // default

    const parseRgb = (colorStr) => {
      const m = (colorStr || '').match(
        /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i
      );
      return m ? [+m[1], +m[2], +m[3]] : null;
    };

    const isActive = (btn, expectedColor) => {
      if (!btn) return false;
      const style = window.getComputedStyle(btn);
      const cls = btn.className || '';
      const ariaPressed = btn.getAttribute('aria-pressed');
      const ariaSelected = btn.getAttribute('aria-selected');
      const dataActive = btn.dataset.active || btn.dataset.state;

      // Check ARIA
      if (ariaPressed === 'true' || ariaSelected === 'true') return true;
      if (dataActive === 'true' || dataActive === 'active') return true;

      // Check for "active" in class name (common React pattern)
      if (/active|selected|current|pressed/i.test(cls)) return true;

      // Check border/background/shadow/text color hue (greenish for Buy, reddish for Sell)
      for (const c of [
        style.borderColor,
        style.backgroundColor,
        style.boxShadow,
        style.color,
      ]) {
        const rgb = parseRgb(c);
        if (!rgb) continue;
        const [r, g] = rgb;
        if (expectedColor === 'green' && g > r + 20) return true;
        if (expectedColor === 'red' && r > g + 20) return true;
      }

      return false;
    };

    const buyActive = isActive(buyBtn, 'green');
    const sellActive = isActive(sellBtn, 'red');

    if (buyActive && !sellActive) return 'BUY';
    if (sellActive && !buyActive) return 'SELL';

    // Fallback: check tab index or focus
    if (document.activeElement === buyBtn) return 'BUY';
    if (document.activeElement === sellBtn) return 'SELL';

    return null;
  }

  /**
   * Detect the active instrument symbol from the TradeSea order panel header.
   */
  function detectSymbolFromDOM() {
    // Look for elements that contain exchange:symbol patterns like CME:MES, CME:MNQ, COMEX:MGC
    const allText = document.body.innerText || '';
    // Check common header areas first
    const headers = document.querySelectorAll(
      'h1, h2, h3, h4, [class*="header"], [class*="symbol"], [class*="ticker"]'
    );

    for (const h of headers) {
      const sym = normalizeSymbol(h.textContent || '');
      if (sym) return sym;
    }

    // Broader search in page title area or top elements
    const topEls = document.querySelectorAll(
      '[class*="title"], [class*="instrument"], [class*="contract"]'
    );
    for (const el of topEls) {
      const sym = normalizeSymbol(el.textContent || '');
      if (sym) return sym;
    }

    return null;
  }

  // ════════════════════════════════════════════════════════════════════════════
  // §4  SYMBOL NORMALIZATION
  // ════════════════════════════════════════════════════════════════════════════

  /**
   * Normalize a raw ticker string to one of our supported instrument keys.
   * Strips exchange prefixes (CME:, COMEX:, etc.) and matches longer prefixes first.
   * Examples: "CME:MES" → "MES", "MESZ6" → "MES", "MNQH27" → "MNQ", "COMEX:MGC1!" → "MGC"
   */
  function normalizeSymbol(raw) {
    if (!raw || typeof raw !== 'string') return null;

    // Strip exchange prefixes
    let cleaned = raw
      .replace(/^(CME|COMEX|NYMEX|CBOT|GLOBEX|CME_MINI)\s*:\s*/i, '')
      .trim()
      .toUpperCase();

    // Remove continuation markers like "1!", "2!", etc.
    cleaned = cleaned.replace(/\d+!$/, '');

    // Match against sorted keys (longer first to prevent MES matching ES, etc.)
    for (const key of SORTED_KEYS) {
      if (cleaned.startsWith(key)) {
        return key;
      }
    }

    return null;
  }

  // ════════════════════════════════════════════════════════════════════════════
  // §5  POSITION SIZING MATH
  // ════════════════════════════════════════════════════════════════════════════

  function calculateContracts({
    entryPrice,
    slPrice,
    side,
    risk,
    buffer,
    pointValue,
    tickSize,
    maxContracts = 0,
  }) {
    if (
      !Number.isFinite(entryPrice) ||
      !Number.isFinite(slPrice) ||
      risk <= 0
    ) {
      return {
        qty: 0,
        actualRisk: 0,
        distancePts: 0,
        distanceTicks: 0,
        valid: false,
        reason: 'Waiting for prices',
      };
    }

    // Reject inverted stop loss
    if (side === 'BUY' && slPrice >= entryPrice) {
      return {
        qty: 0,
        actualRisk: 0,
        distancePts: 0,
        distanceTicks: 0,
        valid: false,
        reason: 'SL must be below entry for BUY',
      };
    }
    if (side === 'SELL' && slPrice <= entryPrice) {
      return {
        qty: 0,
        actualRisk: 0,
        distancePts: 0,
        distanceTicks: 0,
        valid: false,
        reason: 'SL must be above entry for SELL',
      };
    }

    const distancePts = Math.abs(entryPrice - slPrice);
    const distanceTicks = Math.round(distancePts / tickSize);
    const riskPerContract = distancePts * pointValue;
    if (riskPerContract <= 0) {
      return {
        qty: 0,
        actualRisk: 0,
        distancePts,
        distanceTicks,
        valid: false,
        reason: 'Zero distance',
      };
    }

    // Buffer rule: if (N contracts risk) <= (risk + buffer), allow N; otherwise floor down
    let qty = Math.floor((risk + buffer) / riskPerContract);
    let capped = false;
    if (
      Number.isFinite(maxContracts) &&
      maxContracts > 0 &&
      qty > maxContracts
    ) {
      qty = maxContracts;
      capped = true;
    }
    const actualRisk = +(qty * riskPerContract).toFixed(2);

    const decimals = tickSize < 0.01 ? 3 : 2;
    return {
      qty,
      actualRisk,
      distancePts: +distancePts.toFixed(decimals),
      distanceTicks,
      capped,
      maxContracts: maxContracts > 0 ? maxContracts : 0,
      valid: qty > 0,
      reason: qty > 0 ? 'OK' : 'Risk + buffer too small for 1 contract',
    };
  }

  // ════════════════════════════════════════════════════════════════════════════
  // §6  REACT INPUT VALUE SETTER
  // ════════════════════════════════════════════════════════════════════════════

  function setReactInputValue(inputEl, value) {
    if (!inputEl || inputEl.value === String(value)) return;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    ).set;
    setter.call(inputEl, String(value));
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ════════════════════════════════════════════════════════════════════════════
  // §7  TV-HOOK COMMUNICATION
  // ════════════════════════════════════════════════════════════════════════════

  function postToTvHook(command, payload = {}) {
    const msg = { source: 'TS_RISK_CONTENT', command, payload };
    window.postMessage(msg, '*');
    // Also forward to all iframes in case TradingView is mounted inside an iframe
    const iframes = document.querySelectorAll('iframe');
    for (const iframe of iframes) {
      try {
        if (iframe.contentWindow) {
          iframe.contentWindow.postMessage(msg, '*');
        }
      } catch (_) {}
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  // §8  STATE
  // ════════════════════════════════════════════════════════════════════════════

  const state = {
    // TV hook state
    tvConnected: false,
    tvSymbol: '',
    tvSlPrice: NaN,

    // HUD settings (persisted)
    instrumentMode: 'AUTO', // 'AUTO' | instrument key
    sideMode: 'AUTO', // 'AUTO' | 'BUY' | 'SELL'
    risk: 100,
    buffer: 10,
    maxMiniContracts: 0, // 0 = unlimited; micro instruments get maxMiniContracts * 10
    autoSync: false,
    updateInterval: 500, // ms — adjustable from HUD
    running: false, // Start/Stop master toggle
    hudVisible: true, // Floating HUD visibility
    hudX: 20,
    hudY: 100,

    // Derived / live
    detectedInstrument: null,
    detectedSide: 'BUY',
    entryPrice: NaN,
    bidPrice: NaN,
    askPrice: NaN,
    marketPrice: NaN,
    slPrice: NaN,
    lastCalc: {
      qty: 0,
      actualRisk: 0,
      distancePts: 0,
      distanceTicks: 0,
      valid: false,
      reason: 'Initializing...',
    },
    slLineSpawned: false,
    lastAutoClickedSide: null,
  };

  // ════════════════════════════════════════════════════════════════════════════
  // §9  SETTINGS PERSISTENCE
  // ════════════════════════════════════════════════════════════════════════════

  const STORAGE_KEY = 'ts_risk_sizer_settings';

  async function loadSettings() {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEY);
      const saved = result[STORAGE_KEY];
      if (saved) {
        if (saved.instrumentMode !== undefined)
          state.instrumentMode = saved.instrumentMode;
        if (saved.sideMode !== undefined) state.sideMode = saved.sideMode;
        if (Number.isFinite(saved.risk)) state.risk = saved.risk;
        if (Number.isFinite(saved.buffer)) state.buffer = saved.buffer;
        if (
          Number.isFinite(saved.maxMiniContracts) &&
          saved.maxMiniContracts >= 0
        )
          state.maxMiniContracts = saved.maxMiniContracts;
        if (saved.autoSync !== undefined) state.autoSync = !!saved.autoSync;
        if (
          Number.isFinite(saved.updateInterval) &&
          saved.updateInterval >= 100
        )
          state.updateInterval = saved.updateInterval;
        if (saved.running !== undefined) state.running = !!saved.running;
        if (saved.hudVisible !== undefined)
          state.hudVisible = !!saved.hudVisible;
        if (Number.isFinite(saved.hudX)) state.hudX = saved.hudX;
        if (Number.isFinite(saved.hudY)) state.hudY = saved.hudY;
      }
    } catch (e) {
      console.warn('[TS Risk] Failed to load settings:', e);
    }
  }

  function saveSettings() {
    try {
      chrome.storage.local.set({
        [STORAGE_KEY]: {
          instrumentMode: state.instrumentMode,
          sideMode: state.sideMode,
          risk: state.risk,
          buffer: state.buffer,
          maxMiniContracts: state.maxMiniContracts,
          autoSync: state.autoSync,
          updateInterval: state.updateInterval,
          running: state.running,
          hudVisible: state.hudVisible,
          hudX: state.hudX,
          hudY: state.hudY,
        },
      });
    } catch (e) {
      console.warn('[TS Risk] Failed to save settings:', e);
    }
  }

  // Debounced save
  let saveTimer = null;
  function debouncedSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveSettings, 500);
  }

  // ════════════════════════════════════════════════════════════════════════════
  // §10  HUD RENDERING (SHADOW DOM)
  // ════════════════════════════════════════════════════════════════════════════

  let shadowRoot = null;
  let hudEl = null;
  let hostEl = null;

  // HUD element references
  const refs = {};

  function createHUD() {
    // Create host element
    const host = document.createElement('div');
    hostEl = host;
    host.id = 'ts-risk-sizer-host';
    host.style.cssText =
      'all: initial; position: fixed; z-index: 999999; pointer-events: auto;';
    document.body.appendChild(host);

    // Attach shadow DOM
    shadowRoot = host.attachShadow({ mode: 'open' });

    // Inject CSS
    const style = document.createElement('style');
    style.textContent = HUD_CSS;
    shadowRoot.appendChild(style);

    // Build HUD HTML
    const hud = document.createElement('div');
    hud.className = 'ts-hud';
    hud.innerHTML = `
      <!-- Header -->
      <div class="ts-hud-header" data-ref="header">
        <div class="ts-hud-title">
          <span class="ts-hud-status-dot" data-ref="statusDot" title="TradingView connection status"></span>
          <span>Risk Sizer</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <button class="ts-hud-btn" data-ref="startStopBtn" style="padding:3px 10px;font-size:11px;font-weight:600;">▶ Start</button>
          <button class="ts-hud-minimize" data-ref="minimizeBtn" title="Minimize">─</button>
          <button class="ts-hud-minimize" data-ref="hideBtn" title="Hide floating panel">✕</button>
        </div>
      </div>

      <!-- Body -->
      <div class="ts-hud-body" data-ref="body">

        <!-- Row 1: Instrument & Side -->
        <div class="ts-hud-row">
          <span class="ts-hud-label">Inst</span>
          <select class="ts-hud-select" data-ref="instrumentSelect">
            <option value="AUTO">AUTO</option>
            <option value="MNQ">MNQ ($2/pt)</option>
            <option value="NQ">NQ ($20/pt)</option>
            <option value="MES">MES ($5/pt)</option>
            <option value="ES">ES ($50/pt)</option>
            <option value="MYM">MYM ($0.50/pt)</option>
            <option value="YM">YM ($5/pt)</option>
            <option value="M2K">M2K ($5/pt)</option>
            <option value="RTY">RTY ($50/pt)</option>
            <option value="MGC">MGC ($10/pt)</option>
            <option value="GC">GC ($100/pt)</option>
            <option value="SIL">SIL ($1k/pt)</option>
            <option value="SI">SI ($5k/pt)</option>
            <option value="MCL">MCL ($100/pt)</option>
            <option value="CL">CL ($1k/pt)</option>
            <option value="NG">NG ($10k/pt)</option>
          </select>
          <div class="ts-hud-side-group" data-ref="sideGroup">
            <button class="ts-hud-btn" data-side="AUTO" data-ref="sideAuto">AUTO</button>
            <button class="ts-hud-btn" data-side="BUY" data-ref="sideBuy">BUY</button>
            <button class="ts-hud-btn" data-side="SELL" data-ref="sideSell">SELL</button>
          </div>
        </div>

        <!-- Row 2: Risk & Buffer -->
        <div class="ts-hud-row">
          <span class="ts-hud-label">Risk $</span>
          <input class="ts-hud-input" type="number" min="0" step="10" data-ref="riskInput" placeholder="100">
          <span class="ts-hud-label">Buf $</span>
          <input class="ts-hud-input" type="number" min="0" step="5" data-ref="bufferInput" placeholder="10">
        </div>

        <!-- Row 2b: MAX Mini Contract -->
        <div class="ts-hud-row" style="justify-content:space-between;">
          <span class="ts-hud-label" style="min-width:auto;" title="0 = no limit. Micro contracts allow MAX Mini × 10.">MAX Mini Contract</span>
          <input class="ts-hud-input" type="number" min="0" step="1" data-ref="maxMiniInput" placeholder="0">
        </div>

        <!-- Row 3: SL Controls -->
        <div class="ts-hud-row">
          <button class="ts-hud-btn primary" style="width:100%;" data-ref="slActionBtn">Drop SL</button>
        </div>

        <!-- Row 4: Live Readout -->
        <div class="ts-hud-readout" data-ref="readout">
          <div class="ts-hud-readout-line">
            <span class="ts-hud-readout-label">Entry</span>
            <span class="ts-hud-readout-value" data-ref="readEntry">—</span>
          </div>
          <div class="ts-hud-readout-line">
            <span class="ts-hud-readout-label">SL</span>
            <span class="ts-hud-readout-value" data-ref="readSL">—</span>
          </div>
          <div class="ts-hud-readout-line">
            <span class="ts-hud-readout-label">Dist</span>
            <span class="ts-hud-readout-value" data-ref="readDist">—</span>
          </div>
          <hr class="ts-hud-readout-divider">
          <div class="ts-hud-readout-line">
            <span class="ts-hud-readout-label">Qty</span>
            <span class="ts-hud-readout-value qty zero" data-ref="readQty">0</span>
          </div>
          <div class="ts-hud-readout-line" data-ref="readReasonRow">
            <span class="ts-hud-readout-value warning" data-ref="readReason">Initializing...</span>
          </div>
        </div>

        <!-- Footer -->
        <div class="ts-hud-footer">
          <div class="ts-hud-toggle-row">
            <span class="ts-hud-toggle-label">Auto-Fill Qty</span>
            <label class="ts-hud-switch">
              <input type="checkbox" data-ref="autoSyncToggle">
              <span class="ts-hud-switch-track"></span>
            </label>
          </div>
          <div class="ts-hud-toggle-row">
            <span class="ts-hud-toggle-label">Update (ms)</span>
            <input class="ts-hud-input" type="number" min="100" max="5000" step="100" data-ref="intervalInput" style="width:64px;" placeholder="500">
          </div>
        </div>

      </div>
    `;

    shadowRoot.appendChild(hud);
    hudEl = hud;

    // Collect refs
    shadowRoot.querySelectorAll('[data-ref]').forEach((el) => {
      refs[el.dataset.ref] = el;
    });

    // Position
    host.style.left = state.hudX + 'px';
    host.style.top = state.hudY + 'px';

    // ── Wire up events ─────────────────────────────────────────────────────

    // Minimize
    refs.minimizeBtn.addEventListener('click', () => {
      hud.classList.toggle('minimized');
      refs.minimizeBtn.textContent = hud.classList.contains('minimized')
        ? '□'
        : '─';
    });

    // Hide floating panel
    refs.hideBtn.addEventListener('click', () => {
      state.hudVisible = false;
      updateHudVisibility();
      saveSettings();
    });

    // Start / Stop button
    refs.startStopBtn.addEventListener('click', () => {
      state.running = !state.running;
      updateStartStopButton();
      if (state.running) {
        restartUpdateLoop();
      } else {
        stopUpdateLoop();
      }
      debouncedSave();
    });

    // Dragging
    let isDragging = false;
    let dragOffsetX = 0;
    let dragOffsetY = 0;

    refs.header.addEventListener('mousedown', (e) => {
      if (
        e.target === refs.minimizeBtn ||
        e.target === refs.hideBtn ||
        e.target === refs.startStopBtn
      )
        return;
      isDragging = true;
      dragOffsetX = e.clientX - host.offsetLeft;
      dragOffsetY = e.clientY - host.offsetTop;
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const x = Math.max(
        0,
        Math.min(window.innerWidth - 320, e.clientX - dragOffsetX)
      );
      const y = Math.max(
        0,
        Math.min(window.innerHeight - 100, e.clientY - dragOffsetY)
      );
      host.style.left = x + 'px';
      host.style.top = y + 'px';
      state.hudX = x;
      state.hudY = y;
    });

    document.addEventListener('mouseup', () => {
      if (isDragging) {
        isDragging = false;
        debouncedSave();
      }
    });

    // Instrument select
    refs.instrumentSelect.addEventListener('change', () => {
      state.instrumentMode = refs.instrumentSelect.value;
      debouncedSave();
    });

    // Side toggle
    refs.sideGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-side]');
      if (!btn) return;
      state.sideMode = btn.dataset.side;
      updateSideButtons();
      debouncedSave();
    });

    // Risk input
    refs.riskInput.addEventListener('input', () => {
      const val = parseFloat(refs.riskInput.value);
      if (Number.isFinite(val) && val >= 0) {
        state.risk = val;
        debouncedSave();
      }
    });

    // Buffer input
    refs.bufferInput.addEventListener('input', () => {
      const val = parseFloat(refs.bufferInput.value);
      if (Number.isFinite(val) && val >= 0) {
        state.buffer = val;
        debouncedSave();
      }
    });

    // MAX Mini Contract input
    refs.maxMiniInput.addEventListener('input', () => {
      const raw = refs.maxMiniInput.value.trim();
      if (raw === '') {
        state.maxMiniContracts = 0;
        debouncedSave();
        return;
      }
      const val = parseInt(raw, 10);
      if (Number.isFinite(val) && val >= 0) {
        state.maxMiniContracts = val;
        debouncedSave();
      }
    });

    // SL action button (Drop / Clear)
    refs.slActionBtn.addEventListener('click', () => {
      if (state.slLineSpawned) {
        clearSlLine();
      } else {
        dropSlLine();
      }
    });

    // Auto-sync toggle
    refs.autoSyncToggle.addEventListener('change', () => {
      state.autoSync = refs.autoSyncToggle.checked;
      debouncedSave();
    });

    // Update interval input
    refs.intervalInput.addEventListener('change', () => {
      const val = parseInt(refs.intervalInput.value, 10);
      if (Number.isFinite(val) && val >= 100 && val <= 5000) {
        state.updateInterval = val;
        if (state.running) {
          restartUpdateLoop(); // restart with new interval
        }
        debouncedSave();
      }
    });

    // Apply saved settings to UI
    applySettingsToUI();
  }

  function updateHudVisibility() {
    if (hostEl) {
      hostEl.style.display = state.hudVisible ? '' : 'none';
    }
  }

  function dropSlLine() {
    let entry = state.entryPrice;
    // Scrape prices on-demand if updateLoop hasn't run yet (e.g. before ▶ Start)
    if (!Number.isFinite(entry)) {
      const { buyBtn, sellBtn } = findTradeButtons();
      const { bid, ask } = scrapePricesFromButtons(buyBtn, sellBtn);
      const mp = scrapeMarketPrice();
      if (Number.isFinite(bid)) state.bidPrice = bid;
      if (Number.isFinite(ask)) state.askPrice = ask;
      if (Number.isFinite(mp)) state.marketPrice = mp;
      entry = Number.isFinite(ask)
        ? ask
        : Number.isFinite(bid)
        ? bid
        : Number.isFinite(mp)
        ? mp
        : NaN;
      if (Number.isFinite(entry)) state.entryPrice = entry;
    }

    const activeSide = getActiveSide();
    const inst = getActiveInstrument();
    const offset = inst ? inst.tickSize * 20 : 2;
    const slPrice = Number.isFinite(entry)
      ? activeSide === 'BUY'
        ? entry - offset
        : entry + offset
      : null;

    postToTvHook('SPAWN_SL_LINE', { price: slPrice });
    state.slLineSpawned = true;
    if (refs.slActionBtn) {
      refs.slActionBtn.textContent = 'Clear SL';
      refs.slActionBtn.classList.remove('primary');
      refs.slActionBtn.classList.add('danger');
    }
    return true;
  }

  function clearSlLine() {
    postToTvHook('REMOVE_SL_LINE');
    state.slLineSpawned = false;
    state.tvSlPrice = NaN;
    state.slPrice = NaN;
    state.lastAutoClickedSide = null;
    if (refs.slActionBtn) {
      refs.slActionBtn.textContent = 'Drop SL';
      refs.slActionBtn.classList.remove('danger');
      refs.slActionBtn.classList.add('primary');
    }
    if (refs.readSL) refs.readSL.textContent = '—';
    if (refs.readDist) refs.readDist.textContent = '—';
    if (refs.readQty) {
      refs.readQty.textContent = '0';
      refs.readQty.classList.add('zero');
    }
  }

  function applySettingsToUI() {
    refs.instrumentSelect.value = state.instrumentMode;
    refs.riskInput.value = state.risk;
    refs.bufferInput.value = state.buffer;
    refs.maxMiniInput.value = state.maxMiniContracts;
    refs.autoSyncToggle.checked = state.autoSync;
    refs.intervalInput.value = state.updateInterval;
    updateSideButtons();
    updateStartStopButton();
    updateHudVisibility();
  }

  function updateSideButtons() {
    const { sideAuto, sideBuy, sideSell } = refs;
    [sideAuto, sideBuy, sideSell].forEach((b) => {
      b.classList.remove('active', 'buy-active', 'sell-active');
    });

    if (state.sideMode === 'AUTO') {
      sideAuto.classList.add('active');
    } else if (state.sideMode === 'BUY') {
      sideBuy.classList.add('buy-active');
    } else if (state.sideMode === 'SELL') {
      sideSell.classList.add('sell-active');
    }
  }

  function updateStartStopButton() {
    if (!refs.startStopBtn) return;
    if (state.running) {
      refs.startStopBtn.textContent = '⏹ Stop';
      refs.startStopBtn.classList.remove('primary');
      refs.startStopBtn.classList.add('danger');
    } else {
      refs.startStopBtn.textContent = '▶ Start';
      refs.startStopBtn.classList.remove('danger');
      refs.startStopBtn.classList.add('primary');
    }
  }

  // ── Update Loop Control ───────────────────────────────────────────────────

  let updateLoopTimer = null;

  function restartUpdateLoop() {
    stopUpdateLoop();
    if (!state.running) return;
    updateLoop(); // run once immediately
    updateLoopTimer = setInterval(updateLoop, state.updateInterval);
    console.log(`[TS Risk] Update loop started (${state.updateInterval}ms)`);
  }

  function stopUpdateLoop() {
    if (updateLoopTimer !== null) {
      clearInterval(updateLoopTimer);
      updateLoopTimer = null;
      console.log('[TS Risk] Update loop stopped');
    }
    if (refs.readReason) {
      refs.readReason.textContent = 'Stopped — click ▶ Start';
      refs.readReason.classList.add('warning');
      refs.readReason.style.color = '';
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  // §11  GETTERS FOR ACTIVE INSTRUMENT / SIDE
  // ════════════════════════════════════════════════════════════════════════════

  function getActiveInstrumentKey() {
    if (state.instrumentMode !== 'AUTO') return state.instrumentMode;
    return state.detectedInstrument || 'MNQ'; // fallback
  }

  function getActiveInstrument() {
    return INSTRUMENTS[getActiveInstrumentKey()] || INSTRUMENTS.MNQ;
  }

  function getActiveSide() {
    if (state.sideMode !== 'AUTO') return state.sideMode;

    // Auto-detect from SL position relative to entry price:
    // SL above entry → SELL, SL below entry → BUY
    if (Number.isFinite(state.slPrice) && Number.isFinite(state.entryPrice)) {
      if (state.slPrice > state.entryPrice) return 'SELL';
      if (state.slPrice < state.entryPrice) return 'BUY';
    }

    // Fallback to DOM-detected side from Buy/Sell button state
    return state.detectedSide || 'BUY';
  }

  // ════════════════════════════════════════════════════════════════════════════
  // §12  MAIN UPDATE LOOP (500ms)
  // ════════════════════════════════════════════════════════════════════════════

  function updateLoop() {
    if (!state.running) return;
    try {
      // 1. Detect instrument from DOM
      const domSymbol = detectSymbolFromDOM();
      if (domSymbol) state.detectedInstrument = domSymbol;

      // Also try from TV hook symbol
      if (state.tvSymbol) {
        const tvSym = normalizeSymbol(state.tvSymbol);
        if (tvSym) state.detectedInstrument = tvSym;
      }

      // 2. Find trade buttons and detect side from DOM (fallback)
      const { buyBtn, sellBtn, isSafeOrderToggle } = findTradeButtons();
      state.detectedSide = detectActiveSide(buyBtn, sellBtn);

      // 3. Scrape prices
      const { bid, ask } = scrapePricesFromButtons(buyBtn, sellBtn);
      if (Number.isFinite(bid)) state.bidPrice = bid;
      if (Number.isFinite(ask)) state.askPrice = ask;

      const mp = scrapeMarketPrice();
      if (Number.isFinite(mp)) state.marketPrice = mp;

      // 4. SL price from TV hook
      if (Number.isFinite(state.tvSlPrice)) {
        state.slPrice = state.tvSlPrice;
      }

      // 5. Determine side — when AUTO, compare SL against live bid/ask (fallback to marketPrice)
      const refPrice =
        Number.isFinite(state.askPrice) && Number.isFinite(state.bidPrice)
          ? (state.askPrice + state.bidPrice) / 2
          : Number.isFinite(state.askPrice)
          ? state.askPrice
          : Number.isFinite(state.bidPrice)
          ? state.bidPrice
          : Number.isFinite(state.marketPrice)
          ? state.marketPrice
          : NaN;

      // Temporarily set entryPrice to refPrice so getActiveSide() can compare SL vs entry
      state.entryPrice = refPrice;
      const side = getActiveSide();

      // Auto-select Buy / Sell side-selector ONLY when on the two-step Order ticket tab
      if (isSafeOrderToggle && Number.isFinite(state.slPrice) && Number.isFinite(refPrice)) {
        const targetBtn = side === 'BUY' ? buyBtn : sellBtn;
        const needsSwitch =
          state.lastAutoClickedSide !== side ||
          (state.detectedSide !== null && state.detectedSide !== side);
        if (targetBtn && needsSwitch) {
          targetBtn.click();
          state.lastAutoClickedSide = side;
          state.detectedSide = side;
        }
      }

      // Now set the proper entry price based on resolved side
      if (side === 'BUY') {
        state.entryPrice = Number.isFinite(state.askPrice)
          ? state.askPrice
          : Number.isFinite(state.marketPrice)
          ? state.marketPrice
          : NaN;
      } else {
        state.entryPrice = Number.isFinite(state.bidPrice)
          ? state.bidPrice
          : Number.isFinite(state.marketPrice)
          ? state.marketPrice
          : NaN;
      }

      // 6. Calculate
      const inst = getActiveInstrument();
      const maxContracts =
        state.maxMiniContracts > 0
          ? Math.floor(state.maxMiniContracts * (inst.isMicro ? 10 : 1))
          : 0;
      const calc = calculateContracts({
        entryPrice: state.entryPrice,
        slPrice: state.slPrice,
        side: side,
        risk: state.risk,
        buffer: state.buffer,
        pointValue: inst.pointValue,
        tickSize: inst.tickSize,
        maxContracts,
      });
      state.lastCalc = calc;

      // 7. Update HUD readout
      updateReadout(calc, side);

      // 8. Auto-fill quantity
      if (state.autoSync && calc.valid) {
        const qtyInput =
          findInputNearLabel('Quantity') ||
          findInputNearLabel('Qty') ||
          findInputNearLabel('Size');
        if (qtyInput && document.activeElement !== qtyInput) {
          setReactInputValue(qtyInput, calc.qty);
        }
      }

      // 9. Update instrument display
      updateInstrumentDisplay();
    } catch (err) {
      console.warn('[TS Risk] updateLoop error:', err);
    }
  }

  function updateReadout(calc, side) {
    if (!refs.readEntry) return;

    // Entry price
    refs.readEntry.textContent = Number.isFinite(state.entryPrice)
      ? state.entryPrice.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 4,
        })
      : '—';

    // SL price
    refs.readSL.textContent = Number.isFinite(state.slPrice)
      ? state.slPrice.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 4,
        })
      : '—';

    // Distance
    if (calc.valid || calc.distancePts > 0) {
      refs.readDist.textContent = `${calc.distancePts} pts (${calc.distanceTicks} ticks)`;
    } else {
      refs.readDist.textContent = '—';
    }

    // Quantity
    refs.readQty.textContent = calc.qty;
    refs.readQty.classList.toggle('zero', calc.qty === 0);

    // Reason / actual risk
    if (calc.valid) {
      const capText = calc.capped ? ` · max ${calc.maxContracts}` : '';
      refs.readReason.textContent = `$${calc.actualRisk} risk · ${side}${capText}`;
      refs.readReason.classList.remove('warning');
      refs.readReason.style.color = '#94a3b8';
    } else {
      refs.readReason.textContent = calc.reason;
      refs.readReason.classList.add('warning');
      refs.readReason.style.color = '';
    }
  }

  function updateInstrumentDisplay() {
    if (!refs.instrumentSelect) return;
    const key = getActiveInstrumentKey();
    // Update the AUTO option text to show detected instrument
    const autoOption = refs.instrumentSelect.querySelector(
      'option[value="AUTO"]'
    );
    if (autoOption) {
      autoOption.textContent = state.detectedInstrument
        ? `AUTO (${state.detectedInstrument})`
        : 'AUTO';
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  // §13  TV HOOK MESSAGE LISTENER
  // ════════════════════════════════════════════════════════════════════════════

  window.addEventListener('message', (event) => {
    if (!event.data || event.data.source !== 'TS_RISK_TV') return;

    const data = event.data;

    switch (data.type) {
      case 'TV_STATE':
        state.tvConnected = !!data.connected;
        if (data.symbol) state.tvSymbol = data.symbol;
        if (Number.isFinite(data.slPrice)) {
          state.tvSlPrice = data.slPrice;
          state.slPrice = data.slPrice;
        }

        // Update connection dot
        if (refs.statusDot) {
          refs.statusDot.classList.toggle('connected', state.tvConnected);
          refs.statusDot.title = state.tvConnected
            ? 'TradingView connected'
            : 'Waiting for TradingView...';
        }
        break;

      case 'SL_MOVED':
        if (Number.isFinite(data.slPrice)) {
          state.tvSlPrice = data.slPrice;
          state.slPrice = data.slPrice;
        }
        break;

      case 'SL_REMOVED':
        state.tvSlPrice = NaN;
        state.slPrice = NaN;
        state.slLineSpawned = false;
        if (refs.slActionBtn) {
          refs.slActionBtn.textContent = 'Drop SL';
          refs.slActionBtn.classList.remove('danger');
          refs.slActionBtn.classList.add('primary');
        }
        break;
    }
  });

  // ════════════════════════════════════════════════════════════════════════════
  // §14  DEBUG HELPER
  // ════════════════════════════════════════════════════════════════════════════

  Object.defineProperty(window, '__TS_RISK_DEBUG__', {
    get() {
      const { buyBtn, sellBtn } = findTradeButtons();
      return {
        state: { ...state },
        detectedDOM: {
          buyButton: buyBtn,
          sellButton: sellBtn,
          quantityInput:
            findInputNearLabel('Quantity') || findInputNearLabel('Qty'),
          slInput:
            findInputNearLabel('Stop Loss') || findInputNearLabel('Stop'),
          marketPriceEl: findByText('market price') || findByText('last price'),
        },
        parsedPrices: {
          bid: state.bidPrice,
          ask: state.askPrice,
          market: state.marketPrice,
          entry: state.entryPrice,
        },
        activeSymbol: getActiveInstrumentKey(),
        activeInstrument: getActiveInstrument(),
        activeSide: getActiveSide(),
        tvHookStatus: {
          connected: state.tvConnected,
          symbol: state.tvSymbol,
          slPrice: state.tvSlPrice,
        },
        lastCalc: state.lastCalc,
        version: '1.0.0',
      };
    },
  });

  // ════════════════════════════════════════════════════════════════════════════
  // §15  HUD CSS (INLINE — loaded into Shadow DOM)
  // ════════════════════════════════════════════════════════════════════════════

  // We fetch the CSS file content via chrome.runtime.getURL and load it,
  // but also include it inline as a fallback.
  let HUD_CSS = '';

  async function loadCSS() {
    try {
      const url = chrome.runtime.getURL('src/hud.css');
      const resp = await fetch(url);
      HUD_CSS = await resp.text();
    } catch (e) {
      console.warn(
        '[TS Risk] Failed to load hud.css, using inline fallback:',
        e
      );
      HUD_CSS = getInlineCSSFallback();
    }
  }

  function getInlineCSSFallback() {
    return `
      :host { all: initial; position: fixed; z-index: 999999; font-family: system-ui, sans-serif; font-size: 13px; color: #e2e8f0; }
      *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
      .ts-hud { width: 300px; background: #1a1d23; border: 1px solid #2d3140; border-radius: 10px; overflow: hidden; user-select: none; }
      .ts-hud.minimized .ts-hud-body { display: none; }
      .ts-hud-header { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; background: #22252d; border-bottom: 1px solid #2d3140; cursor: grab; }
      .ts-hud-header:active { cursor: grabbing; }
      .ts-hud-title { display: flex; align-items: center; gap: 8px; font-weight: 600; color: #f1f5f9; }
      .ts-hud-status-dot { width: 8px; height: 8px; border-radius: 50%; background: #ef4444; }
      .ts-hud-status-dot.connected { background: #22c55e; }
      .ts-hud-minimize { width: 24px; height: 24px; border: none; background: transparent; color: #94a3b8; font-size: 16px; cursor: pointer; border-radius: 4px; display: flex; align-items: center; justify-content: center; }
      .ts-hud-body { padding: 10px 12px; display: flex; flex-direction: column; gap: 10px; }
      .ts-hud-row { display: flex; align-items: center; gap: 8px; }
      .ts-hud-label { font-size: 11px; font-weight: 500; color: #94a3b8; text-transform: uppercase; min-width: 36px; }
      .ts-hud-select { flex: 1; padding: 5px 8px; background: #2a2d35; border: 1px solid #3d4150; border-radius: 6px; color: #e2e8f0; font-size: 12px; outline: none; }
      .ts-hud-input { width: 72px; padding: 5px 8px; background: #2a2d35; border: 1px solid #3d4150; border-radius: 6px; color: #e2e8f0; font-size: 12px; text-align: right; outline: none; }
      .ts-hud-btn { padding: 5px 10px; border: 1px solid #3d4150; border-radius: 6px; background: #2a2d35; color: #e2e8f0; font-size: 12px; cursor: pointer; white-space: nowrap; }
      .ts-hud-btn.active { background: #6366f1; border-color: #6366f1; color: #fff; }
      .ts-hud-btn.danger { border-color: #ef4444; color: #ef4444; }
      .ts-hud-btn.primary { background: #6366f1; border-color: #6366f1; color: #fff; }
      .ts-hud-sl-mode-group { display: flex; border-radius: 6px; overflow: hidden; border: 1px solid #3d4150; }
      .ts-hud-sl-mode-group .ts-hud-btn { border: none; border-radius: 0; flex: 1; text-align: center; font-size: 11px; }
      .ts-hud-sl-mode-group .ts-hud-btn + .ts-hud-btn { border-left: 1px solid #3d4150; }
      .ts-hud-readout { background: #15171c; border: 1px solid #2d3140; border-radius: 8px; padding: 8px 10px; font-size: 12px; font-variant-numeric: tabular-nums; }
      .ts-hud-readout-line { display: flex; justify-content: space-between; align-items: center; }
      .ts-hud-readout-label { color: #64748b; font-size: 11px; }
      .ts-hud-readout-value { color: #e2e8f0; font-weight: 500; }
      .ts-hud-readout-value.qty { font-size: 18px; font-weight: 700; color: #22c55e; }
      .ts-hud-readout-value.qty.zero { color: #ef4444; }
      .ts-hud-readout-value.warning { color: #f59e0b; font-size: 11px; }
      .ts-hud-readout-divider { border: none; border-top: 1px solid #2d3140; margin: 4px 0; }
      .ts-hud-footer { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; border-top: 1px solid #2d3140; }
      .ts-hud-toggle-row { display: flex; align-items: center; justify-content: space-between; }
      .ts-hud-toggle-label { font-size: 12px; color: #94a3b8; }
      .ts-hud-switch { position: relative; width: 36px; height: 20px; }
      .ts-hud-switch input { opacity: 0; width: 0; height: 0; position: absolute; }
      .ts-hud-switch-track { position: absolute; inset: 0; background: #3d4150; border-radius: 10px; cursor: pointer; transition: background 0.2s; }
      .ts-hud-switch input:checked + .ts-hud-switch-track { background: #6366f1; }
      .ts-hud-switch-track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform 0.2s; }
      .ts-hud-switch input:checked + .ts-hud-switch-track::after { transform: translateX(16px); }
      .ts-hud-checkbox-row { display: flex; align-items: center; gap: 6px; }
      .ts-hud-checkbox-row input[type="checkbox"] { width: 14px; height: 14px; accent-color: #6366f1; cursor: pointer; }
      .ts-hud-checkbox-row label { font-size: 12px; color: #94a3b8; cursor: pointer; }
      .ts-hud-side-group { display: flex; border-radius: 6px; overflow: hidden; border: 1px solid #3d4150; }
      .ts-hud-side-group .ts-hud-btn { border: none; border-radius: 0; flex: 1; font-size: 11px; padding: 5px 6px; text-align: center; }
      .ts-hud-side-group .ts-hud-btn + .ts-hud-btn { border-left: 1px solid #3d4150; }
      .ts-hud-side-group .ts-hud-btn.buy-active { background: #22c55e; color: #fff; }
      .ts-hud-side-group .ts-hud-btn.sell-active { background: #ef4444; color: #fff; }
    `;
  }

  // ════════════════════════════════════════════════════════════════════════════
  // §16  POPUP / STORAGE SYNC
  // ════════════════════════════════════════════════════════════════════════════

  function getSerializableState() {
    return {
      tvConnected: state.tvConnected,
      detectedInstrument: state.detectedInstrument,
      activeInstrumentKey: getActiveInstrumentKey(),
      activeSide: getActiveSide(),
      entryPrice: state.entryPrice,
      slPrice: state.slPrice,
      slLineSpawned: state.slLineSpawned,
      lastCalc: state.lastCalc,
      instrumentMode: state.instrumentMode,
      sideMode: state.sideMode,
      risk: state.risk,
      buffer: state.buffer,
      maxMiniContracts: state.maxMiniContracts,
      autoSync: state.autoSync,
      updateInterval: state.updateInterval,
      running: state.running,
      hudVisible: state.hudVisible,
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    switch (message.type) {
      case 'GET_STATE':
        sendResponse({ ok: true, state: getSerializableState() });
        break;
      case 'DROP_SL': {
        const ok = dropSlLine();
        sendResponse({ ok, state: getSerializableState() });
        break;
      }
      case 'CLEAR_SL':
        clearSlLine();
        sendResponse({ ok: true, state: getSerializableState() });
        break;
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEY]) return;
    const next = changes[STORAGE_KEY].newValue;
    if (!next) return;

    const prevRunning = state.running;
    const prevInterval = state.updateInterval;

    if (next.instrumentMode !== undefined)
      state.instrumentMode = next.instrumentMode;
    if (next.sideMode !== undefined) state.sideMode = next.sideMode;
    if (Number.isFinite(next.risk)) state.risk = next.risk;
    if (Number.isFinite(next.buffer)) state.buffer = next.buffer;
    if (Number.isFinite(next.maxMiniContracts) && next.maxMiniContracts >= 0) {
      state.maxMiniContracts = next.maxMiniContracts;
    }
    if (next.autoSync !== undefined) state.autoSync = !!next.autoSync;
    if (Number.isFinite(next.updateInterval) && next.updateInterval >= 100) {
      state.updateInterval = next.updateInterval;
    }
    if (next.running !== undefined) state.running = !!next.running;
    if (next.hudVisible !== undefined) state.hudVisible = !!next.hudVisible;

    if (refs.instrumentSelect) applySettingsToUI();

    if (state.running !== prevRunning) {
      if (state.running) restartUpdateLoop();
      else stopUpdateLoop();
    } else if (state.running && state.updateInterval !== prevInterval) {
      restartUpdateLoop();
    }
  });

  // ════════════════════════════════════════════════════════════════════════════
  // §17  INITIALIZATION
  // ════════════════════════════════════════════════════════════════════════════

  async function init() {
    console.log('[TS Risk] content.js initializing...');

    // Load persisted settings
    await loadSettings();

    // Load CSS and create HUD
    await loadCSS();
    createHUD();

    // Ping TV hook to get initial state
    postToTvHook('PING');

    // Start the update loop if running is enabled
    if (state.running) {
      restartUpdateLoop();
    } else {
      stopUpdateLoop();
    }

    console.log(
      '[TS Risk] content.js initialized. Use window.__TS_RISK_DEBUG__ to inspect state.'
    );
  }

  // Wait for DOM to be ready (should already be since run_at: document_idle)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
