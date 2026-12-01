/**
 * tv-hook.js — TradingView Charting Library API Hook
 * Runs in MAIN world (all_frames: true) at document_start.
 *
 * Purpose:
 *   1. Intercept TradingView widget construction to capture the widget instance.
 *   2. Provide SL line management (order line or shape fallback).
 *   3. Track user-drawn horizontal rays/lines for "Chart Ray" mode.
 *   4. Broadcast TV_STATE messages to content.js via window.top.postMessage.
 *   5. Accept commands from content.js (SPAWN_SL_LINE, REMOVE_SL_LINE, SET_SL_MODE, etc.).
 */

(function () {
  'use strict';

  // ── Guard: only run once per frame ────────────────────────────────────────
  if (window.__TS_RISK_TV_HOOKED__) return;
  window.__TS_RISK_TV_HOOKED__ = true;

  // ── State ─────────────────────────────────────────────────────────────────
  let tvWidget = null;
  let chartReady = false;
  let slShapeId = null; // createShape() entityId
  let lastSymbol = '';
  let lastSlPrice = NaN;
  let initialCleanupCancelled = false;

  const SOURCE = 'TS_RISK_TV';

  // ── Helpers ───────────────────────────────────────────────────────────────

  /** Post a message to the top window so content.js (ISOLATED, top frame) receives it. */
  function post(payload) {
    try {
      window.top.postMessage({ source: SOURCE, ...payload }, '*');
    } catch (_) {
      /* cross-origin top — ignore */
    }
  }

  /** Safely get the active chart from the widget. */
  function getChart() {
    try {
      if (tvWidget && typeof tvWidget.activeChart === 'function') {
        return tvWidget.activeChart();
      }
    } catch (_) {}
    return null;
  }

  /** Read symbol from the active chart. */
  function readSymbol() {
    const chart = getChart();
    if (!chart) return '';
    try {
      return chart.symbol() || '';
    } catch (_) {
      return '';
    }
  }

  // ── SL Line (horizontal_line shape) ───────────────────────────────────────

  function spawnShapeLine(price) {
    const chart = getChart();
    if (!chart) return false;
    initialCleanupCancelled = true;
    try {
      removeSlLine();
      const result = chart.createShape(
        { price: price },
        {
          shape: 'horizontal_line',
          lock: false,
          overrides: {
            linecolor: '#ef4444',
            linestyle: 2,
            linewidth: 2,
            showLabel: true,
            text: 'EXT SL',
          },
        }
      );
      if (result) {
        lastSlPrice = price;
        // TradingView v20+ returns a Promise<EntityId>; older versions return EntityId directly
        Promise.resolve(result)
          .then((id) => {
            if (id) {
              slShapeId = id;
              lastSlPrice = price;
              post({ type: 'SL_MOVED', slPrice: price });
            }
          })
          .catch(() => {});
        return true;
      }
    } catch (e) {
      console.warn('[TS Risk] createShape fallback also failed:', e);
    }
    return false;
  }

  function spawnSlLine(price) {
    let targetPrice = price;
    if (!Number.isFinite(targetPrice)) {
      const chart = getChart();
      if (chart) {
        try {
          const panes = chart.getPanes && chart.getPanes();
          const mainPane = panes && panes[0];
          const scales =
            mainPane &&
            mainPane.getRightPriceScales &&
            mainPane.getRightPriceScales();
          const scale = scales && scales[0];
          const range =
            scale && scale.getVisiblePriceRange && scale.getVisiblePriceRange();
          if (
            range &&
            Number.isFinite(range.from) &&
            Number.isFinite(range.to)
          ) {
            targetPrice = (range.from + range.to) / 2;
          }
        } catch (_) {}
      }
    }
    if (!Number.isFinite(targetPrice)) {
      console.warn('[TS Risk] Cannot spawn SL line — no valid price');
      return;
    }
    spawnShapeLine(targetPrice);
  }

  // ── Remove SL Line ───────────────────────────────────────────────────────

  function removeSlLine() {
    const chart = getChart();
    if (slShapeId && chart) {
      Promise.resolve(slShapeId)
        .then((id) => {
          if (id) {
            try {
              chart.removeEntity(id);
            } catch (_) {}
          }
        })
        .catch(() => {});
      slShapeId = null;
    }
    // Safety net: remove any leftover 'EXT SL' horizontal_line shapes on the chart
    if (chart && typeof chart.getAllShapes === 'function') {
      try {
        const shapes = chart.getAllShapes();
        for (const s of shapes) {
          try {
            const shapeApi = chart.getShapeById(s.id);
            const props =
              shapeApi && typeof shapeApi.getProperties === 'function'
                ? shapeApi.getProperties()
                : null;
            if (props && props.text === 'EXT SL') {
              chart.removeEntity(s.id);
            }
          } catch (_) {}
        }
      } catch (_) {}
    }
    lastSlPrice = NaN;
  }

  // ── Read SL Price ─────────────────────────────────────────────────────────

  function readSlPriceFromLine() {
    const chart = getChart();
    if (!chart) return NaN;

    if (slShapeId) {
      try {
        const shapeApi = chart.getShapeById(slShapeId);
        const pts = shapeApi && shapeApi.getPoints();
        if (pts && pts.length > 0 && Number.isFinite(pts[0].price)) {
          return pts[0].price;
        }
      } catch (_) {}
    }

    // Fallback: recover 'EXT SL' shape if slShapeId became stale
    if (typeof chart.getAllShapes === 'function') {
      try {
        const shapes = chart.getAllShapes();
        for (let i = shapes.length - 1; i >= 0; i--) {
          const s = shapes[i];
          try {
            const shapeApi = chart.getShapeById(s.id);
            const props =
              shapeApi && typeof shapeApi.getProperties === 'function'
                ? shapeApi.getProperties()
                : null;
            if (props && props.text === 'EXT SL') {
              const pts = shapeApi.getPoints();
              if (pts && pts.length > 0 && Number.isFinite(pts[0].price)) {
                slShapeId = s.id;
                return pts[0].price;
              }
            }
          } catch (_) {}
        }
      } catch (_) {}
    }

    return NaN;
  }

  // ── State Broadcasting ────────────────────────────────────────────────────

  function broadcastState() {
    if (chartReady && !getChart()) {
      // Widget was unmounted/destroyed (e.g. React re-render); re-discover it
      chartReady = false;
      tvWidget = null;
      pollCount = 0;
      setTimeout(pollForWidget, 500);
    }

    const sym = readSymbol();
    if (sym) lastSymbol = sym;

    const currentSlPrice = readSlPriceFromLine();
    if (Number.isFinite(currentSlPrice)) {
      lastSlPrice = currentSlPrice;
    }

    post({
      type: 'TV_STATE',
      connected: chartReady,
      symbol: lastSymbol,
      slPrice: lastSlPrice,
    });
  }

  // ── Widget Capture ────────────────────────────────────────────────────────

  function onWidgetReady(widget) {
    tvWidget = widget;
    console.log('[TS Risk] TradingView widget captured');

    // Wait for the chart to be ready
    const waitForChart = () => {
      try {
        widget.onChartReady(() => {
          chartReady = true;
          lastSymbol = readSymbol();
          console.log('[TS Risk] Chart ready, symbol:', lastSymbol);

          // Remove any leftover EXT SL lines restored from saved chart layout on refresh
          if (!initialCleanupCancelled) {
            removeSlLine();
            setTimeout(() => {
              if (!initialCleanupCancelled) removeSlLine();
            }, 600);
            setTimeout(() => {
              if (!initialCleanupCancelled) removeSlLine();
            }, 1800);
          }

          broadcastState();
        });
      } catch (_) {
        // Widget may not be fully initialized yet; retry
        setTimeout(waitForChart, 500);
      }
    };
    waitForChart();
  }

  // ── Strategy 1: Constructor Interception ──────────────────────────────────

  function interceptConstructor(target) {
    if (!target || !target.TradingView) return false;

    const origTV = target.TradingView;
    const origWidget = origTV.widget;
    if (!origWidget) return false;

    // Already intercepted?
    if (origWidget.__TS_RISK_WRAPPED__) return true;

    // Wrap using Proxy
    const WrappedWidget = new Proxy(origWidget, {
      construct(Target, args) {
        console.log('[TS Risk] TradingView.widget constructor intercepted');
        const instance = new Target(...args);
        onWidgetReady(instance);
        return instance;
      },
      apply(Target, thisArg, args) {
        console.log('[TS Risk] TradingView.widget() call intercepted');
        const instance = Target.apply(thisArg, args);
        if (instance && typeof instance.onChartReady === 'function') {
          onWidgetReady(instance);
        }
        return instance;
      },
    });

    WrappedWidget.__TS_RISK_WRAPPED__ = true;
    origTV.widget = WrappedWidget;
    return true;
  }

  // Try to intercept on current window immediately
  function tryIntercept() {
    if (interceptConstructor(window)) return true;
    return false;
  }

  // Watch for TradingView to appear via defineProperty
  function watchForTradingView() {
    if (window.TradingView) {
      if (interceptConstructor(window)) return;
    }

    let _tv = window.TradingView;
    try {
      Object.defineProperty(window, 'TradingView', {
        configurable: true,
        get() {
          return _tv;
        },
        set(val) {
          _tv = val;
          if (val && val.widget) {
            interceptConstructor(window);
          }
        },
      });
    } catch (_) {
      // Some environments don't allow defineProperty on window; fall through to polling
    }
  }

  watchForTradingView();

  // ── Strategy 2: Fallback Polling ──────────────────────────────────────────

  let pollCount = 0;
  const MAX_POLLS = 60; // 30 seconds at 500ms

  function pollForWidget() {
    if (tvWidget && chartReady) return; // already captured
    if (pollCount >= MAX_POLLS) {
      console.log(
        '[TS Risk] Polling timed out, widget not found in this frame'
      );
      return;
    }
    pollCount++;

    // Check current window
    const candidates = [];

    // Look for widget on window
    for (const key of Object.keys(window)) {
      try {
        const obj = window[key];
        if (
          obj &&
          typeof obj === 'object' &&
          typeof obj.activeChart === 'function'
        ) {
          candidates.push(obj);
        }
      } catch (_) {}
    }

    // Also check common TradingView patterns
    try {
      if (
        window.tvWidget &&
        typeof window.tvWidget.activeChart === 'function'
      ) {
        candidates.push(window.tvWidget);
      }
    } catch (_) {}
    try {
      if (window.TradingView && window.TradingView._widget) {
        candidates.push(window.TradingView._widget);
      }
    } catch (_) {}

    // Check accessible iframes
    try {
      const iframes = document.querySelectorAll('iframe');
      for (const iframe of iframes) {
        try {
          const iw = iframe.contentWindow;
          if (!iw) continue;
          for (const key of Object.keys(iw)) {
            try {
              const obj = iw[key];
              if (
                obj &&
                typeof obj === 'object' &&
                typeof obj.activeChart === 'function'
              ) {
                candidates.push(obj);
              }
            } catch (_) {}
          }
          // Try TradingView namespace
          if (iw.TradingView) {
            interceptConstructor(iw);
          }
        } catch (_) {
          /* cross-origin iframe */
        }
      }
    } catch (_) {}

    // Use first valid candidate
    for (const c of candidates) {
      try {
        c.activeChart(); // test it works
        onWidgetReady(c);
        return;
      } catch (_) {}
    }

    setTimeout(pollForWidget, 500);
  }

  // Start polling after a short delay (give constructor interception a chance first)
  setTimeout(pollForWidget, 1000);

  // ── Message Handler (from content.js) ─────────────────────────────────────

  window.addEventListener('message', function (event) {
    if (!event.data || event.data.source !== 'TS_RISK_CONTENT') return;

    const { command, payload } = event.data;

    switch (command) {
      case 'SPAWN_SL_LINE': {
        const price = payload ? payload.price : null;
        spawnSlLine(price);
        break;
      }

      case 'REMOVE_SL_LINE': {
        removeSlLine();
        post({ type: 'SL_REMOVED' });
        break;
      }

      case 'PING': {
        broadcastState();
        break;
      }
    }
  });

  // ── Periodic State Broadcast (250ms) ──────────────────────────────────────

  setInterval(broadcastState, 250);

  console.log(
    '[TS Risk] tv-hook.js loaded in',
    window === window.top ? 'TOP' : 'IFRAME'
  );
})();
