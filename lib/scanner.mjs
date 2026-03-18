import { fetchKlines, SYMBOLS, TIMEFRAMES } from "./binance.mjs";
import { analyze, generateSignal, getOverallSignal } from "./analysis.mjs";

// Store latest signals and analysis
const signalCache = {};
const listeners = new Set();

export function getCache() {
  return signalCache;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(data) {
  for (const fn of listeners) {
    try {
      fn(data);
    } catch (e) {
      console.error("Listener error:", e);
    }
  }
}

// Scan a single symbol across all timeframes
async function scanSymbol(symbol) {
  const signals = [];

  for (const tf of TIMEFRAMES) {
    try {
      const candles = await fetchKlines(symbol, tf, 200);
      if (!candles || candles.length < 50) continue;
      const ta = analyze(candles);
      const signal = generateSignal(symbol, tf, ta);
      signals.push(signal);
    } catch (e) {
      console.error(`Error scanning ${symbol} ${tf}:`, e.message);
    }
    // Small delay to respect rate limits
    await sleep(100);
  }

  const overall = getOverallSignal(signals);

  signalCache[symbol] = {
    symbol,
    signals,
    overall,
    updatedAt: Date.now(),
  };

  return signalCache[symbol];
}

// Full scan of all symbols
export async function scanAll() {
  const results = {};
  for (const symbol of SYMBOLS) {
    try {
      results[symbol] = await scanSymbol(symbol);
    } catch (e) {
      console.error(`Error scanning ${symbol}:`, e.message);
    }
  }
  notify({ type: "scan_complete", data: results });
  return results;
}

// Check for significant signals to alert
export function getAlerts() {
  const alerts = [];

  for (const [symbol, data] of Object.entries(signalCache)) {
    if (!data.signals) continue;

    // Check for strong signals on higher timeframes
    for (const sig of data.signals) {
      if (
        (sig.signal === "STRONG_BUY" || sig.signal === "STRONG_SELL") &&
        ["1h", "4h", "1d"].includes(sig.timeframe)
      ) {
        alerts.push({
          symbol,
          timeframe: sig.timeframe,
          signal: sig.signal,
          action: sig.action,
          confidence: sig.confidence,
          price: sig.price,
          stopLoss: sig.stopLoss,
          takeProfit1: sig.takeProfit1,
          takeProfit2: sig.takeProfit2,
          riskReward: sig.riskReward,
          reasons: sig.reasons,
          timestamp: sig.timestamp,
        });
      }
    }

    // Multi-timeframe alignment alert
    if (data.overall && data.overall.aligned) {
      alerts.push({
        symbol,
        timeframe: "MTF",
        signal: data.overall.recommendation,
        action: data.overall.recommendation.includes("LONG") ? "LONG" : "SHORT",
        confidence: 85,
        price: data.signals[0]?.price,
        reasons: [
          `${data.overall.longCount} timeframes LONG, ${data.overall.shortCount} SHORT`,
          `Risk: ${data.overall.riskLevel}`,
        ],
        timestamp: Date.now(),
      });
    }
  }

  return alerts;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
