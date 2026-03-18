import {
  RSI,
  MACD,
  BollingerBands,
  EMA,
  SMA,
  ATR,
  Stochastic,
  ADX,
  VWAP,
  OBV,
} from "technicalindicators";

// Run full technical analysis on candles
export function analyze(candles) {
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const volumes = candles.map((c) => c.volume);

  const rsi = RSI.calculate({ values: closes, period: 14 });
  const macd = MACD.calculate({
    values: closes,
    fastPeriod: 12,
    slowPeriod: 26,
    signalPeriod: 9,
    SimpleMAOscillator: false,
    SimpleMASignal: false,
  });
  const bb = BollingerBands.calculate({
    values: closes,
    period: 20,
    stdDev: 2,
  });
  const ema9 = EMA.calculate({ values: closes, period: 9 });
  const ema21 = EMA.calculate({ values: closes, period: 21 });
  const ema50 = EMA.calculate({ values: closes, period: 50 });
  const ema200 = EMA.calculate({ values: closes, period: 200 });
  const sma200 = SMA.calculate({ values: closes, period: 200 });
  const atr = ATR.calculate({ high: highs, low: lows, close: closes, period: 14 });
  const stoch = Stochastic.calculate({
    high: highs,
    low: lows,
    close: closes,
    period: 14,
    signalPeriod: 3,
  });
  const adx = ADX.calculate({ high: highs, low: lows, close: closes, period: 14 });
  const obv = OBV.calculate({ close: closes, volume: volumes });

  const last = (arr) => (arr.length ? arr[arr.length - 1] : null);
  const prev = (arr) => (arr.length > 1 ? arr[arr.length - 2] : null);

  const currentPrice = closes[closes.length - 1];
  const currentRSI = last(rsi);
  const currentMACD = last(macd);
  const prevMACD = prev(macd);
  const currentBB = last(bb);
  const currentATR = last(atr);
  const currentStoch = last(stoch);
  const currentADX = last(adx);

  return {
    price: currentPrice,
    rsi: currentRSI,
    macd: currentMACD,
    prevMACD,
    bb: currentBB,
    ema: {
      ema9: last(ema9),
      ema21: last(ema21),
      ema50: last(ema50),
      ema200: last(ema200),
    },
    sma200: last(sma200),
    atr: currentATR,
    stoch: currentStoch,
    adx: currentADX,
    obv: last(obv),
    prevOBV: prev(obv),
    volume: volumes[volumes.length - 1],
    avgVolume:
      volumes.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, volumes.length),
    candles: candles.slice(-5),
  };
}

// Generate trading signal from analysis
export function generateSignal(symbol, timeframe, ta) {
  let bullScore = 0;
  let bearScore = 0;
  const reasons = [];

  // RSI
  if (ta.rsi !== null) {
    if (ta.rsi < 30) {
      bullScore += 2;
      reasons.push(`RSI oversold (${ta.rsi.toFixed(1)})`);
    } else if (ta.rsi < 40) {
      bullScore += 1;
      reasons.push(`RSI low (${ta.rsi.toFixed(1)})`);
    } else if (ta.rsi > 70) {
      bearScore += 2;
      reasons.push(`RSI overbought (${ta.rsi.toFixed(1)})`);
    } else if (ta.rsi > 60) {
      bearScore += 1;
      reasons.push(`RSI high (${ta.rsi.toFixed(1)})`);
    }
  }

  // MACD crossover
  if (ta.macd && ta.prevMACD) {
    const hist = ta.macd.histogram;
    const prevHist = ta.prevMACD.histogram;
    if (hist > 0 && prevHist <= 0) {
      bullScore += 2;
      reasons.push("MACD bullish crossover");
    } else if (hist < 0 && prevHist >= 0) {
      bearScore += 2;
      reasons.push("MACD bearish crossover");
    } else if (hist > 0) {
      bullScore += 0.5;
    } else {
      bearScore += 0.5;
    }
  }

  // Bollinger Bands
  if (ta.bb) {
    const bbWidth = ((ta.bb.upper - ta.bb.lower) / ta.bb.middle) * 100;
    if (ta.price <= ta.bb.lower) {
      bullScore += 2;
      reasons.push("Price at lower Bollinger Band");
    } else if (ta.price >= ta.bb.upper) {
      bearScore += 2;
      reasons.push("Price at upper Bollinger Band");
    }
    if (bbWidth < 2) {
      reasons.push("BB squeeze - breakout incoming");
    }
  }

  // EMA trend
  if (ta.ema.ema9 && ta.ema.ema21) {
    if (ta.ema.ema9 > ta.ema.ema21) {
      bullScore += 1;
      if (ta.price > ta.ema.ema9) {
        bullScore += 0.5;
        reasons.push("Price above EMA9 > EMA21 (uptrend)");
      }
    } else {
      bearScore += 1;
      if (ta.price < ta.ema.ema9) {
        bearScore += 0.5;
        reasons.push("Price below EMA9 < EMA21 (downtrend)");
      }
    }
  }

  // EMA 200 trend
  if (ta.ema.ema200) {
    if (ta.price > ta.ema.ema200) {
      bullScore += 1;
      reasons.push("Above EMA200 (macro bullish)");
    } else {
      bearScore += 1;
      reasons.push("Below EMA200 (macro bearish)");
    }
  }

  // Stochastic
  if (ta.stoch) {
    if (ta.stoch.k < 20 && ta.stoch.d < 20) {
      bullScore += 1.5;
      reasons.push(`Stoch oversold (K:${ta.stoch.k.toFixed(0)} D:${ta.stoch.d.toFixed(0)})`);
    } else if (ta.stoch.k > 80 && ta.stoch.d > 80) {
      bearScore += 1.5;
      reasons.push(`Stoch overbought (K:${ta.stoch.k.toFixed(0)} D:${ta.stoch.d.toFixed(0)})`);
    }
  }

  // ADX (trend strength)
  if (ta.adx) {
    if (ta.adx.adx > 25) {
      reasons.push(`Strong trend (ADX: ${ta.adx.adx.toFixed(1)})`);
    } else {
      reasons.push(`Weak trend (ADX: ${ta.adx.adx.toFixed(1)})`);
    }
  }

  // Volume confirmation
  if (ta.volume > ta.avgVolume * 1.5) {
    const dominantSide = bullScore > bearScore ? "bull" : "bear";
    if (dominantSide === "bull") bullScore += 1;
    else bearScore += 1;
    reasons.push(`High volume (${(ta.volume / ta.avgVolume).toFixed(1)}x avg)`);
  }

  // OBV trend
  if (ta.obv && ta.prevOBV) {
    if (ta.obv > ta.prevOBV) {
      bullScore += 0.5;
    } else {
      bearScore += 0.5;
    }
  }

  // Calculate signal
  const totalScore = bullScore + bearScore;
  const bullPct = totalScore > 0 ? (bullScore / totalScore) * 100 : 50;
  const netScore = bullScore - bearScore;

  let signal = "NEUTRAL";
  let action = "WAIT";
  let confidence = 0;

  if (netScore >= 4) {
    signal = "STRONG_BUY";
    action = "LONG";
    confidence = Math.min(95, 60 + netScore * 5);
  } else if (netScore >= 2) {
    signal = "BUY";
    action = "LONG";
    confidence = Math.min(80, 50 + netScore * 5);
  } else if (netScore <= -4) {
    signal = "STRONG_SELL";
    action = "SHORT";
    confidence = Math.min(95, 60 + Math.abs(netScore) * 5);
  } else if (netScore <= -2) {
    signal = "SELL";
    action = "SHORT";
    confidence = Math.min(80, 50 + Math.abs(netScore) * 5);
  } else {
    confidence = 30;
  }

  // Risk management
  const atrValue = ta.atr || ta.price * 0.02;
  const stopLoss =
    action === "LONG"
      ? ta.price - atrValue * 1.5
      : action === "SHORT"
        ? ta.price + atrValue * 1.5
        : null;
  const takeProfit1 =
    action === "LONG"
      ? ta.price + atrValue * 2
      : action === "SHORT"
        ? ta.price - atrValue * 2
        : null;
  const takeProfit2 =
    action === "LONG"
      ? ta.price + atrValue * 3
      : action === "SHORT"
        ? ta.price - atrValue * 3
        : null;
  const riskReward = stopLoss
    ? Math.abs(takeProfit1 - ta.price) / Math.abs(ta.price - stopLoss)
    : 0;

  return {
    symbol,
    timeframe,
    signal,
    action,
    confidence,
    bullScore: bullScore.toFixed(1),
    bearScore: bearScore.toFixed(1),
    bullPct: bullPct.toFixed(0),
    reasons,
    price: ta.price,
    stopLoss,
    takeProfit1,
    takeProfit2,
    riskReward: riskReward.toFixed(2),
    atr: atrValue,
    rsi: ta.rsi,
    macd: ta.macd,
    bb: ta.bb,
    ema: ta.ema,
    stoch: ta.stoch,
    adx: ta.adx,
    volume: ta.volume,
    avgVolume: ta.avgVolume,
    timestamp: Date.now(),
  };
}

// Get overall recommendation across timeframes
export function getOverallSignal(signals) {
  const weights = { "1m": 0.5, "5m": 1, "15m": 1.5, "1h": 2, "4h": 2.5, "1d": 3 };
  let weightedBull = 0;
  let weightedBear = 0;
  let totalWeight = 0;

  for (const sig of signals) {
    const w = weights[sig.timeframe] || 1;
    weightedBull += parseFloat(sig.bullScore) * w;
    weightedBear += parseFloat(sig.bearScore) * w;
    totalWeight += w;
  }

  const avgBull = weightedBull / totalWeight;
  const avgBear = weightedBear / totalWeight;
  const net = avgBull - avgBear;

  let recommendation = "NEUTRAL";
  let riskLevel = "MEDIUM";

  if (net >= 3) {
    recommendation = "STRONG LONG";
    riskLevel = "LOW";
  } else if (net >= 1.5) {
    recommendation = "LONG";
    riskLevel = "MEDIUM";
  } else if (net <= -3) {
    recommendation = "STRONG SHORT";
    riskLevel = "LOW";
  } else if (net <= -1.5) {
    recommendation = "SHORT";
    riskLevel = "MEDIUM";
  } else {
    riskLevel = "HIGH";
  }

  // Check timeframe alignment
  const longSignals = signals.filter(
    (s) => s.action === "LONG"
  ).length;
  const shortSignals = signals.filter(
    (s) => s.action === "SHORT"
  ).length;
  const aligned = longSignals >= 4 || shortSignals >= 4;

  return {
    recommendation,
    riskLevel,
    aligned,
    bullAvg: avgBull.toFixed(1),
    bearAvg: avgBear.toFixed(1),
    longCount: longSignals,
    shortCount: shortSignals,
    neutralCount: signals.length - longSignals - shortSignals,
  };
}
