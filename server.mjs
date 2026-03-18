import express from "express";
import { WebSocketServer } from "ws";
import { createServer } from "http";
import cron from "node-cron";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { Telegraf } from "telegraf";
import "dotenv/config";

import { scanAll, getCache, getAlerts, subscribe } from "./lib/scanner.mjs";
import { fetchAllTickers, fetchKlines, fetchOrderBook, SYMBOLS } from "./lib/binance.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server });

// Signal history (last 100 entries)
const signalHistory = [];
const MAX_HISTORY = 100;

function addHistory(data) {
  for (const sym of SYMBOLS) {
    const d = data[sym];
    if (!d) continue;
    signalHistory.unshift({
      time: Date.now(),
      symbol: sym,
      recommendation: d.overall.recommendation,
      riskLevel: d.overall.riskLevel,
      aligned: d.overall.aligned,
      price: d.signals[0]?.price,
      bestSignal: d.signals
        .filter((s) => s.action !== "WAIT")
        .sort((a, b) => b.confidence - a.confidence)[0] || null,
    });
  }
  if (signalHistory.length > MAX_HISTORY) signalHistory.length = MAX_HISTORY;
}

// Serve static dashboard
app.use(express.static(join(__dirname, "public")));

// API endpoints
app.get("/api/signals", (req, res) => res.json(getCache()));

app.get("/api/signals/:symbol", (req, res) => {
  const data = getCache()[req.params.symbol.toUpperCase()];
  if (!data) return res.status(404).json({ error: "Symbol not found" });
  res.json(data);
});

app.get("/api/alerts", (req, res) => res.json(getAlerts()));

app.get("/api/history", (req, res) => res.json(signalHistory));

app.get("/api/tickers", async (req, res) => {
  try {
    res.json(await fetchAllTickers());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/klines/:symbol/:interval", async (req, res) => {
  try {
    const candles = await fetchKlines(
      req.params.symbol.toUpperCase(),
      req.params.interval,
      60
    );
    res.json(candles.map((c) => ({ t: c.time, o: c.open, h: c.high, l: c.low, c: c.close, v: c.volume })));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/orderbook/:symbol", async (req, res) => {
  try {
    res.json(await fetchOrderBook(req.params.symbol.toUpperCase()));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// WebSocket
wss.on("connection", (ws) => {
  ws.send(
    JSON.stringify({
      type: "init",
      data: getCache(),
      history: signalHistory.slice(0, 30),
      scanInterval: 120,
    })
  );

  const unsub = subscribe((msg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  });
  ws.on("close", unsub);
});

function broadcast(data) {
  const msg = JSON.stringify(data);
  wss.clients.forEach((c) => {
    if (c.readyState === c.OPEN) c.send(msg);
  });
}

// Price polling (3s)
function startPriceStream() {
  async function poll() {
    try {
      const tickers = await fetchAllTickers();
      for (const t of tickers) {
        broadcast({
          type: "price",
          data: {
            symbol: t.symbol,
            price: parseFloat(t.lastPrice),
            change: parseFloat(t.priceChange),
            changePct: parseFloat(t.priceChangePercent),
            high: parseFloat(t.highPrice),
            low: parseFloat(t.lowPrice),
            volume: parseFloat(t.volume),
            quoteVolume: parseFloat(t.quoteVolume),
          },
        });
      }
    } catch (e) {
      console.error("Price poll error:", e.message);
    }
  }
  poll();
  setInterval(poll, 3000);
  console.log("📡 Price stream active (3s polling)");
}

// Init + schedule
let lastScanTime = Date.now();

async function init() {
  console.log("🔍 Running initial scan...");
  await scanAll();
  lastScanTime = Date.now();
  addHistory(getCache());
  console.log("✅ Initial scan complete");

  cron.schedule("*/2 * * * *", async () => {
    broadcast({ type: "scan_start" });
    console.log("🔄 Scanning...", new Date().toLocaleTimeString());
    const results = await scanAll();
    lastScanTime = Date.now();
    addHistory(results);
    broadcast({ type: "scan_complete", data: results, scanTime: lastScanTime });

    const alerts = getAlerts();
    if (alerts.length > 0) {
      broadcast({ type: "alerts", data: alerts });
    }
  });
}

// ─── Telegram Bot ───────────────────────────────────────
const BOT_TOKEN = process.env.BOT_TOKEN;
const NAMES = { BTCUSDT: "Bitcoin", ETHUSDT: "Ethereum", SOLUSDT: "Solana" };
const ICONS = { BTCUSDT: "₿", ETHUSDT: "Ξ", SOLUSDT: "◎" };
const alertSubscribers = new Set();
let lastAlertSignals = new Set();

function formatPrice(price, symbol) {
  if (!price) return "--";
  if (symbol === "SOLUSDT" || symbol === "ETHUSDT") return "$" + price.toFixed(2);
  return "$" + price.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

function startBot() {
  if (!BOT_TOKEN) {
    console.log("⚠️ No BOT_TOKEN - Telegram bot disabled");
    return;
  }

  const bot = new Telegraf(BOT_TOKEN);

  bot.start((ctx) => {
    alertSubscribers.add(ctx.chat.id);
    ctx.reply(
      "📊 *Crypto Signal Bot*\n\n" +
        "Real\\-time analysis for BTC, ETH, SOL futures trading\\.\n\n" +
        "📌 *Commands:*\n" +
        "🔹 /scan \\- Full market scan\n" +
        "🔹 /btc \\- Bitcoin analysis\n" +
        "🔹 /eth \\- Ethereum analysis\n" +
        "🔹 /sol \\- Solana analysis\n" +
        "🔹 /prices \\- Current prices\n" +
        "🔹 /alerts \\- Active signals\n" +
        "🔹 /subscribe \\- Auto alerts ON\n" +
        "🔹 /unsubscribe \\- Auto alerts OFF\n\n" +
        "🔔 You are now subscribed to auto alerts\\!",
      { parse_mode: "MarkdownV2" }
    );
  });

  bot.command("scan", async (ctx) => {
    ctx.reply("🔍 Scanning all markets...");
    await scanAll();
    const cache = getCache();
    let msg = "📊 *Market Scan Complete*\n━━━━━━━━━━━━━━━━━\n\n";
    for (const sym of SYMBOLS) {
      const d = cache[sym];
      if (!d) continue;
      const o = d.overall;
      const icon = o.recommendation.includes("LONG") ? "🟢" : o.recommendation.includes("SHORT") ? "🔴" : "🟡";
      msg += `${ICONS[sym]} *${NAMES[sym]}*\n`;
      msg += `${icon} ${o.recommendation} | Risk: ${o.riskLevel}\n`;
      msg += `📊 Long: ${o.longCount} | Short: ${o.shortCount} | Neutral: ${o.neutralCount}\n`;
      msg += `${o.aligned ? "✅ Timeframes aligned" : "⚠️ Mixed signals"}\n\n`;
    }
    msg += `🕐 ${new Date().toLocaleTimeString()}`;
    ctx.reply(msg, { parse_mode: "Markdown" });
  });

  async function sendAnalysis(ctx, symbol) {
    ctx.reply(`🔍 Analyzing ${NAMES[symbol]}...`);
    await scanAll();
    const d = getCache()[symbol];
    if (!d) return ctx.reply("❌ No data available");
    const o = d.overall;
    let msg =
      `${ICONS[symbol]} *${NAMES[symbol]} Analysis*\n━━━━━━━━━━━━━━━━━\n\n` +
      `📡 *Overall: ${o.recommendation}*\nRisk: ${o.riskLevel} | ${o.aligned ? "✅ Aligned" : "⚠️ Mixed"}\n\n📈 *Timeframe Signals:*\n`;
    for (const sig of d.signals) {
      const icon = sig.action === "LONG" ? "🟢" : sig.action === "SHORT" ? "🔴" : "⚪";
      msg += `${icon} \`${sig.timeframe.padEnd(3)}\` ${sig.signal.replace("_", " ")} (${sig.confidence}%)\n`;
    }
    const best = d.signals.filter((s) => s.action !== "WAIT").sort((a, b) => b.confidence - a.confidence)[0];
    if (best) {
      msg += `\n🎯 *Best Setup (${best.timeframe}):*\n`;
      msg += `Action: *${best.action}*\nEntry: \`${formatPrice(best.price, symbol)}\`\n`;
      if (best.stopLoss) msg += `Stop Loss: \`${formatPrice(best.stopLoss, symbol)}\`\n`;
      if (best.takeProfit1) msg += `TP1: \`${formatPrice(best.takeProfit1, symbol)}\`\n`;
      if (best.takeProfit2) msg += `TP2: \`${formatPrice(best.takeProfit2, symbol)}\`\n`;
      msg += `R:R: \`${best.riskReward}:1\`\n`;
      if (best.reasons.length) {
        msg += `\n📋 *Reasons:*\n`;
        best.reasons.forEach((r) => (msg += `• ${r}\n`));
      }
    }
    msg += `\n🕐 ${new Date().toLocaleTimeString()}`;
    ctx.reply(msg, { parse_mode: "Markdown" });
  }

  bot.command("btc", (ctx) => sendAnalysis(ctx, "BTCUSDT"));
  bot.command("eth", (ctx) => sendAnalysis(ctx, "ETHUSDT"));
  bot.command("sol", (ctx) => sendAnalysis(ctx, "SOLUSDT"));

  bot.command("prices", async (ctx) => {
    try {
      const tickers = await fetchAllTickers();
      let msg = "💰 *Current Prices*\n━━━━━━━━━━━━━━━\n\n";
      for (const t of tickers) {
        const sym = t.symbol;
        const change = parseFloat(t.priceChangePercent);
        const arrow = change >= 0 ? "▲" : "▼";
        const changeIcon = change >= 0 ? "🟢" : "🔴";
        msg += `${ICONS[sym] || "•"} *${NAMES[sym]}*\n`;
        msg += `   \`${formatPrice(parseFloat(t.lastPrice), sym)}\`\n`;
        msg += `   ${changeIcon} ${arrow} ${change >= 0 ? "+" : ""}${change.toFixed(2)}%\n`;
        msg += `   Vol: ${(parseFloat(t.quoteVolume) / 1e6).toFixed(0)}M USDT\n\n`;
      }
      ctx.reply(msg, { parse_mode: "Markdown" });
    } catch (e) {
      ctx.reply("❌ Error fetching prices: " + e.message);
    }
  });

  bot.command("alerts", async (ctx) => {
    await scanAll();
    const alerts = getAlerts();
    if (!alerts.length) return ctx.reply("📭 No active alerts right now");
    let msg = "🚨 *Active Alerts*\n━━━━━━━━━━━━━━━\n\n";
    for (const a of alerts) {
      const icon = a.action === "LONG" ? "🟢" : "🔴";
      msg += `${icon} *${a.symbol}* ${a.timeframe}\n   ${a.signal.replace("_", " ")} (${a.confidence}%)\n   Entry: \`${formatPrice(a.price, a.symbol)}\`\n`;
      if (a.reasons.length) msg += `   ${a.reasons[0]}\n`;
      msg += "\n";
    }
    ctx.reply(msg, { parse_mode: "Markdown" });
  });

  bot.command("subscribe", (ctx) => {
    alertSubscribers.add(ctx.chat.id);
    ctx.reply("🔔 Auto alerts ON - you'll receive signals when strong opportunities appear");
  });

  bot.command("unsubscribe", (ctx) => {
    alertSubscribers.delete(ctx.chat.id);
    ctx.reply("🔕 Auto alerts OFF");
  });

  bot.on("text", (ctx) => {
    const t = ctx.message.text.toLowerCase().trim();
    if (t.startsWith("/")) return;
    if (t.includes("btc") || t.includes("bitcoin")) return sendAnalysis(ctx, "BTCUSDT");
    if (t.includes("eth") || t.includes("ethereum")) return sendAnalysis(ctx, "ETHUSDT");
    if (t.includes("sol") || t.includes("solana")) return sendAnalysis(ctx, "SOLUSDT");
    ctx.reply("Type /btc, /eth, or /sol for analysis, or /scan for all markets");
  });

  // Auto alerts every 5 min
  cron.schedule("*/5 * * * *", async () => {
    try {
      const alerts = getAlerts();
      for (const alert of alerts) {
        const key = `${alert.symbol}-${alert.timeframe}-${alert.signal}`;
        if (lastAlertSignals.has(key)) continue;
        const icon = alert.action === "LONG" ? "🟢" : "🔴";
        const msg =
          `🚨 *SIGNAL ALERT*\n━━━━━━━━━━━━━━━\n\n` +
          `${icon} *${ICONS[alert.symbol]} ${NAMES[alert.symbol]}*\n${alert.signal.replace("_", " ")} on ${alert.timeframe}\n\n` +
          `📍 Entry: \`${formatPrice(alert.price, alert.symbol)}\`\n` +
          (alert.stopLoss ? `🛑 SL: \`${formatPrice(alert.stopLoss, alert.symbol)}\`\n` : "") +
          (alert.takeProfit1 ? `🎯 TP: \`${formatPrice(alert.takeProfit1, alert.symbol)}\`\n` : "") +
          `📊 Confidence: ${alert.confidence}%\n\n` +
          `📋 ${alert.reasons.slice(0, 3).join("\n📋 ")}\n\n⚠️ Not financial advice`;
        for (const chatId of alertSubscribers) {
          try {
            await bot.telegram.sendMessage(chatId, msg, { parse_mode: "Markdown" });
          } catch (e) {
            if (e.code === 403) alertSubscribers.delete(chatId);
          }
        }
      }
      lastAlertSignals = new Set(alerts.map((a) => `${a.symbol}-${a.timeframe}-${a.signal}`));
    } catch (e) {
      console.error("Auto alert error:", e.message);
    }
  });

  bot.launch();
  console.log("🤖 Telegram bot running...");

  process.once("SIGINT", () => bot.stop("SIGINT"));
  process.once("SIGTERM", () => bot.stop("SIGTERM"));
}

// ─── Start Everything ───────────────────────────────────
server.listen(PORT, () => {
  console.log(`🚀 Dashboard: http://localhost:${PORT}`);
  startPriceStream();
  init();
  startBot();
});
