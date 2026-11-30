# TradeSea Risk & Position Sizer

A simple Chrome extension for [TradeSea](https://app.tradesea.ai/trade) that automatically calculates **how many futures contracts to trade** based on your dollar risk and where you place your Stop Loss on the chart.

No math required — just drop your Stop Loss line on the chart, drag it to your level, and the extension calculates the exact contract size and can even fill it into TradeSea's Quantity box for you.

![TradeSea Risk Sizer Panel](assets/hud-screenshot.png)

---

## How to Install & Run on Your PC (100% Free — No Store Needed)

You do **not** need the Chrome Web Store to use this extension. Anyone can install it in under 1 minute on **Google Chrome, Brave, Microsoft Edge, Opera, or Thorium** (Windows, Mac, or Linux).

### Step 1: Download the Extension
1. Go to the GitHub page: [https://github.com/sumonroytony/tradesea_contract_calculator](https://github.com/sumonroytony/tradesea_contract_calculator)
2. Click the green **`<> Code`** button, then click **`Download ZIP`**.
3. **Unzip / Extract** the downloaded file (`tradesea_contract_calculator-main.zip`) to a permanent folder on your computer (for example, `Documents/tradesea_contract_calculator-main`).
   > **Important:** Do **not** delete this folder after installing — Chrome loads the extension directly from it.

### Step 2: Load It Into Your Browser
1. Open Chrome (or Brave / Edge) and type **`chrome://extensions`** in the address bar, then press **Enter**.
   *(For Microsoft Edge, you can also use `edge://extensions`.)*
2. Turn **ON** **Developer mode** (the toggle switch in the top-right corner).
3. Click the **`Load unpacked`** button (top-left).
4. Open the extracted folder and select the **`tradesea-risk-sizer`** subfolder (the folder that contains `manifest.json`).
5. Click **Select Folder**. You will now see **TradeSea Risk & Position Sizer** enabled in your extensions list!

### Step 3: Pin the Icon & Open TradeSea
1. Click the **puzzle piece icon** (Extensions) at the top-right of Chrome and click the **pin icon** next to **TradeSea Risk & Position Sizer** so it stays visible in your toolbar.
2. Go to [https://app.tradesea.ai/trade](https://app.tradesea.ai/trade) (or refresh the tab if it's already open).
3. The floating **Risk Sizer** panel will appear on your screen!

### How to Update Later
If a new version is released on GitHub:
1. Download and extract the new ZIP (or run `git pull` if you cloned the repo), replacing the old files.
2. Go to `chrome://extensions` and click the **Reload (↻)** button on **TradeSea Risk & Position Sizer**.
3. Refresh your TradeSea tab.

---

## Quick Start (Step-by-Step)

1. **Click `▶ Start`** at the top of the panel to turn on live calculation.
2. **Check your Risk `$` and Buf `$`** (for example: Risk `$100`, Buffer `$10`).
3. *(Optional)* Set **`MAX Mini Contract`** if you want a hard limit on your position size.
4. **Click `Drop SL`** — a red dashed Stop Loss line (`EXT SL`) appears on the chart.
5. **Drag the red Stop Loss line** on the chart:
   - Drag it **below** the current price for a **BUY** trade.
   - Drag it **above** the current price for a **SELL** trade.
6. Look at **Qty** in the panel — it updates automatically.
7. Turn ON **Auto-Fill Qty** if you want the extension to type that contract number into TradeSea's Quantity box for you automatically.

---

## Every Feature Explained

### 1. Header Controls (Top Bar)
- **Green / Red Dot**:
  - **Green** = Connected to the TradingView chart (ready to drop and read your Stop Loss line).
  - **Red** = Still loading or waiting for the chart.
- **`▶ Start` / `⏹ Stop`**:
  - **Start** turns on live price reading, contract calculation, and auto-filling.
  - **Stop** pauses everything.
- **`─` (Minimize)** *(floating panel only)*: Collapses the floating panel into a tiny bar so it takes up almost no space. Click `□` to expand it again.
- **`✕` (Hide)** *(floating panel only)*: Hides the floating panel completely. The extension still works in the background! Click the extension icon in your browser toolbar and press **Show Floating Panel** to bring it back.

---

### 2. Extension Toolbar Popup (Hide / Show Panel)
Click the **TradeSea Risk & Position Sizer** icon in your Chrome toolbar (top-right of your browser) to open the popup menu.
- It has **all the same controls and live numbers** as the floating panel.
- At the top of the popup, there is a **`Hide Floating Panel` / `Show Floating Panel`** button so you can hide or show the on-screen panel anytime.

---

### 3. Instrument (`INST`)
- **`AUTO`** *(default)*: Automatically detects which contract you are viewing on TradeSea (for example, `AUTO (MES)` or `AUTO (CL)`).
- **Manual choice**: If you ever want to pick a contract yourself, open the dropdown and choose from Equity Index (`MNQ`, `NQ`, `MES`, `ES`, `MYM`, `YM`, `M2K`, `RTY`), Metals (`MGC`, `GC`, `SIL`, `SI`), or Energy (`MCL`, `CL`, `NG`).

---

### 4. Trade Direction (`AUTO` / `BUY` / `SELL`)
- **`AUTO`** *(default)*: Automatically decides Buy or Sell based on where your Stop Loss line is:
  - **Stop Loss below current price** → **BUY**
  - **Stop Loss above current price** → **SELL**
- **`BUY` / `SELL`**: Force Buy or Sell manually if you prefer.

---

### 5. Risk `$` and Buffer (`Buf $`)
- **Risk `$`**: The maximum dollar amount you want to risk on the trade (default: `$100`).
- **Buf `$` (Buffer)**: Extra wiggle room in dollars (default: `$10`).
  - *Example*: Suppose your Risk is `$100` and Buffer is `$10` (`$110` total allowed). If 1 contract risks `$54`, 2 contracts risk `$108` — because `$108` is within `$110`, the calculator allows **2 contracts** instead of dropping down to 1.
  - If you don't want any buffer, set `Buf $` to `0`.

---

### 6. MAX Mini Contract (Position Size Cap)
Sets a hard safety limit on the maximum number of contracts the calculator can output, no matter how close your Stop Loss is.

- **How it works for Mini contracts (`NQ`, `ES`, `GC`)**:
  - If you set `MAX Mini Contract` to **`2`** and the Stop Loss math calculates `3` contracts, the extension automatically caps it to **`2`** contracts.
- **How it works for Micro contracts (`MNQ`, `MES`, `MGC`)**:
  - Micro contracts are 1/10th the size of Mini contracts, so the limit is automatically **`MAX Mini × 10`**.
  - *Example*: If `MAX Mini Contract` is **`2`**, then on `MNQ`, `MES`, or `MGC` your maximum allowed contracts will be **`20`** (`2 × 10`).
- **To turn off the limit**: Set it to **`0`** (or leave it empty).
- When your position is capped by this limit, the bottom status line will show `· max N` (for example: `$60 risk · BUY · max 2`).

---

### 7. Stop Loss Line (`Drop SL` / `Clear SL`)
- **`Drop SL`**: Places a red dashed Stop Loss line (`EXT SL`) on your chart. Drag it up or down to adjust your stop distance.
- **`Clear SL`**: Removes the Stop Loss line from the chart and resets the readout.

---

### 8. Live Readout Box
Shows your live trade numbers at a glance:
- **Entry**: Current Ask price (for Buy) or Bid price (for Sell).
- **SL**: Current price of your red Stop Loss line on the chart.
- **Dist**: Distance between Entry and SL in points and ticks.
- **Qty**: The calculated number of contracts (green when ready, red `0` if stopped or invalid).
- **Status line** (bottom of box): Shows your actual dollar risk and direction (e.g. `$96 risk · BUY`), or a helpful message if something is missing.

---

### 9. Auto-Fill Qty & Update Speed (`Update (ms)`)
- **Auto-Fill Qty** (toggle switch):
  - **ON**: Automatically types the calculated **Qty** into TradeSea's Quantity box. (It will pause typing while your cursor is clicked inside TradeSea's Quantity box so you can still edit it manually.)
  - **OFF**: Calculates and displays **Qty** in the panel only, without touching TradeSea's input box.
- **Update (ms)**: Controls how fast the extension checks prices and updates the calculation (default: **`500`** milliseconds = twice per second). You can set any value from `100` ms (very fast) to `5000` ms (every 5 seconds).

---

## Supported Futures Contracts

| Symbol | Name | Type | Dollar Value per Point | Tick Size | Dollar Value per Tick |
|--------|------|------|------------------------|-----------|-----------------------|
| **MNQ** | Micro Nasdaq-100 | Micro | $2 / pt | 0.25 | $0.50 |
| **NQ** | E-mini Nasdaq-100 | Mini | $20 / pt | 0.25 | $5.00 |
| **MES** | Micro S&P 500 | Micro | $5 / pt | 0.25 | $1.25 |
| **ES** | E-mini S&P 500 | Mini | $50 / pt | 0.25 | $12.50 |
| **MYM** | Micro Dow | Micro | $0.50 / pt | 1.00 | $0.50 |
| **YM** | E-mini Dow | Mini | $5 / pt | 1.00 | $5.00 |
| **M2K** | Micro Russell 2000 | Micro | $5 / pt | 0.10 | $0.50 |
| **RTY** | E-mini Russell 2000 | Mini | $50 / pt | 0.10 | $5.00 |
| **MGC** | Micro Gold | Micro | $10 / pt | 0.10 | $1.00 |
| **GC** | Gold | Mini | $100 / pt | 0.10 | $10.00 |
| **SIL** | Micro Silver | Micro | $1,000 / pt | 0.005 | $5.00 |
| **SI** | Silver | Mini | $5,000 / pt | 0.005 | $25.00 |
| **MCL** | Micro Crude Oil | Micro | $100 / pt | 0.01 | $1.00 |
| **CL** | WTI Crude Oil | Mini | $1,000 / pt | 0.01 | $10.00 |
| **NG** | Natural Gas | Mini | $10,000 / pt | 0.001 | $10.00 |

---

## Troubleshooting

- **The panel doesn't show up**: Make sure you are on `https://app.tradesea.ai/trade`, then refresh the page. If you hid it earlier, click the extension icon in your browser toolbar and press **Show Floating Panel**.
- **The dot stays red**: Refresh the TradeSea page and wait a few seconds for the chart to finish loading.
- **Qty says `0` with a warning**:
  - Make sure you clicked **`▶ Start`**.
  - Make sure you clicked **`Drop SL`** and placed the red line on the chart.
  - Check that your Risk `$` + Buf `$` is large enough for at least 1 contract at that Stop Loss distance.
- **Quantity isn't filling into TradeSea**: Make sure **Auto-Fill Qty** is switched **ON**, **`▶ Start`** is active, and your cursor isn't clicked inside TradeSea's Quantity box.
