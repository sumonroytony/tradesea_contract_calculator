# TradeSea Risk & Position Sizer — Chrome Extension

A Manifest V3 Chrome extension that auto-calculates futures contract quantity from your risk tolerance, buffer, and stop loss distance while trading on [https://app.tradesea.ai/trade](https://app.tradesea.ai/trade).

## Features

- **Auto-detect instrument** — reads the active symbol from TradeSea's order panel and TradingView chart (MNQ, NQ, MES, ES, MGC, GC) with manual override
- **Draggable SL line** — spawns a red dashed stop loss line on the TradingView chart via the Charting Library API, or tracks your own horizontal ray/line
- **Live entry price** — scrapes Ask (for Buy) / Bid (for Sell) / Market Price from the TradeSea UI
- **Real-time position sizing** — calculates exact contract count every 500ms with risk + buffer math
- **Auto-fill quantity** — safely injects the calculated quantity into TradeSea's React-controlled input
- **Native SL sync** — optionally writes the SL price into TradeSea's Stop Loss field
- **Persistent settings** — instrument, side, risk, buffer, SL mode, toggles, and HUD position saved across reloads
- **Shadow DOM isolation** — HUD styles never clash with TradeSea's CSS

## Supported Instruments

| Symbol | Point Value | Tick Size | Tick Value |
|--------|------------|-----------|------------|
| MNQ    | $2         | 0.25      | $0.50      |
| NQ     | $20        | 0.25      | $5.00      |
| MES    | $5         | 0.25      | $1.25      |
| ES     | $50        | 0.25      | $12.50     |
| MGC    | $10        | 0.10      | $1.00      |
| GC     | $100       | 0.10      | $10.00     |

## Installation

1. Clone or download this `tradesea-risk-sizer/` folder
2. Open Chrome (or Thorium / Edge / Brave) and navigate to `chrome://extensions`
3. Enable **Developer mode** (toggle in the top-right corner)
4. Click **Load unpacked**
5. Select the `tradesea-risk-sizer/` folder
6. Navigate to [https://app.tradesea.ai/trade](https://app.tradesea.ai/trade) — the HUD will appear

## How It Works

### Architecture

```
┌─────────────────────────────────────────────────────────────┐
│  TradeSea Page (https://app.tradesea.ai/trade)              │
│                                                             │
│  ┌─────────────────────┐    window.postMessage()            │
│  │  tv-hook.js          │◄──────────────────────────────┐   │
│  │  (MAIN world,        │───────────────────────────────►│   │
│  │   all_frames: true)  │   TS_RISK_TV / TS_RISK_CONTENT│   │
│  │                      │                                │   │
│  │  • Intercepts TV     │    ┌────────────────────────┐  │   │
│  │    widget constructor│    │  content.js             │  │   │
│  │  • Manages SL lines  │    │  (ISOLATED world,      │  │   │
│  │  • Reads chart data   │    │   top frame only)      │  │   │
│  └─────────────────────┘    │                        │  │   │
│                              │  • Builds Shadow DOM   │  │   │
│                              │    HUD                 │  │   │
│                              │  • Scrapes DOM prices  │  │   │
│                              │  • Position sizing     │  │   │
│                              │  • Auto-fills quantity  │  │   │
│                              │  • Persists settings   │  │   │
│                              └────────────────────────┘  │   │
└─────────────────────────────────────────────────────────────┘
```

### Position Sizing Formula

```
distancePts   = |entryPrice - slPrice|
distanceTicks = round(distancePts / tickSize)
riskPerContract = distancePts × pointValue
qty           = floor((risk + buffer) / riskPerContract)
actualRisk    = qty × riskPerContract
```

The buffer allows rounding up: if N contracts costs slightly more than your base risk but within risk + buffer, it's allowed. Otherwise, it floors down to the safer count.

### Stop Loss Modes

| Mode | Behavior |
|------|----------|
| **SL Line** | Extension spawns a red dashed draggable order line on the chart. Price updates in real-time as you drag it. |
| **Chart Ray** | Reads the most recently created horizontal ray or horizontal line you drew on the chart yourself. |

## Usage

1. **Select instrument** — the HUD auto-detects from the chart symbol (e.g., `CME:MES` → MES). Override manually if needed.
2. **Set side** — AUTO reads the active Buy/Sell button. Override with BUY/SELL if detection is wrong.
3. **Enter risk & buffer** — e.g., Risk = $100, Buffer = $10 means up to $110 total risk is acceptable.
4. **Place stop loss** — click "Drop SL" to spawn a draggable line, or switch to "Chart Ray" mode and draw a horizontal ray on the chart.
5. **Enable auto-fill** — toggle "Auto-Fill Qty (500ms)" ON to have the calculated quantity injected into TradeSea's Quantity field every 500ms.
6. **Optional: Sync SL** — check "Sync TradeSea SL" to also write the SL price into TradeSea's native Stop Loss input.

## Debugging

### Console Debug Helper

Open DevTools (F12) and type:

```js
window.__TS_RISK_DEBUG__
```

This returns an object with:
- `state` — full internal state (prices, settings, TV hook status)
- `detectedDOM` — the DOM nodes found for Buy button, Sell button, Quantity input, etc.
- `parsedPrices` — current bid, ask, market, and entry prices
- `activeSymbol` — resolved instrument key (e.g., "MES")
- `activeInstrument` — specs for the active instrument
- `activeSide` — resolved trade side ("BUY" or "SELL")
- `tvHookStatus` — TradingView connection status, symbol, SL price
- `lastCalc` — last position sizing calculation result

### If TradeSea Updates Its DOM Layout

The extension uses **text-based DOM finders** (searching for labels like "Buy", "Sell", "Quantity", "Market Price") rather than fragile CSS class selectors. However, if TradeSea changes its UI significantly:

1. Open `src/content.js` and find the `§3 DOM FINDER HELPERS` section
2. Check `window.__TS_RISK_DEBUG__.detectedDOM` to see which elements were found (or null)
3. Inspect the page DOM to find the new structure
4. Update the `findByText()`, `findInputNearLabel()`, and `findTradeButtons()` functions as needed
5. The `SELECTORS` object at the top of `content.js` is reserved for future CSS selector overrides

### Common Issues

| Issue | Solution |
|-------|----------|
| HUD doesn't appear | Check `chrome://extensions` for errors. Reload the extension. Make sure you're on `app.tradesea.ai`. |
| TV status dot is red | TradingView widget hasn't loaded yet, or it's inside a cross-origin iframe. Wait 10-30s, then refresh. |
| Prices show "—" | TradeSea may have changed its button/label text. Use `__TS_RISK_DEBUG__` to check DOM detection. |
| Quantity not filling | Ensure "Auto-Fill Qty" is ON, the calculation is valid (Qty > 0), and you're not focused on the Qty input. |
| SL line doesn't appear | The TradingView Charting Library may have `createOrderLine` disabled. The extension tries a `createShape` fallback automatically. |

## File Structure

```
tradesea-risk-sizer/
├── manifest.json        # Manifest V3 configuration
├── src/
│   ├── tv-hook.js       # MAIN world script — TradingView API hook
│   ├── content.js       # ISOLATED world script — DOM sync, math, HUD
│   └── hud.css          # Shadow DOM styles for the floating HUD
└── README.md            # This file
```

## License

MIT
