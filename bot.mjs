import { Telegraf, Markup } from "telegraf";
import cron from "node-cron";
import "dotenv/config";

import { scanAll, getCache, getAlerts } from "./lib/scanner.mjs";
import { fetchAllTickers, SYMBOLS } from "./lib/binance.mjs";

const BOT_TOKEN = process.env.BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error("Missing BOT_TOKEN");
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);
const NAMES = { BTCUSDT: "Bitcoin", ETHUSDT: "Ethereum", SOLUSDT: "Solana" };
const ICONS = { BTCUSDT: "₿", ETHUSDT: "Ξ", SOLUSDT: "◎" };

// Store chat IDs for alerts
const alertSubscribers = new Set();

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

bot.help((ctx) => {
  ctx.reply(
    "📖 *How to use:*\n\n" +
      "This bot analyzes BTC, ETH, SOL across 6 timeframes (1m to 1D) using:\n" +
      "• RSI, MACD, Bollinger Bands\n" +
      "• EMA crossovers (9/21/50/200)\n" +
      "• Stochastic, ADX, Volume\n" +
      "• Multi-timeframe alignment\n\n" +
      "Each signal includes:\n" +
      "📍 Entry price\n" +
      "🛑 Stop Loss (1.5x ATR)\n" +
      "🎯 Take Profit (2-3x ATR)\n" +
      "📊 Risk:Reward ratio\n\n" +
      "⚠️ Not financial advice. Always manage risk!",
    { parse_mode: "Markdown" }
  );
});

// Full scan
bot.command("scan", async (ctx) => {
  ctx.reply("🔍 Scanning all markets...");
  await scanAll();
  const cache = getCache();

  let msg = "📊 *Market Scan Complete*\n━━━━━━━━━━━━━━━━━\n\n";

  for (const sym of SYMBOLS) {
    const d = cache[sym];
    if (!d) continue;
    const o = d.overall;
    const icon = o.recommendation.includes("LONG")
      ? "🟢"
      : o.recommendation.includes("SHORT")
        ? "🔴"
        : "🟡";

    msg += `${ICONS[sym]} *${NAMES[sym]}*\n`;
    msg += `${icon} ${o.recommendation} | Risk: ${o.riskLevel}\n`;
    msg += `📊 Long: ${o.longCount} | Short: ${o.shortCount} | Neutral: ${o.neutralCount}\n`;
    msg += `${o.aligned ? "✅ Timeframes aligned" : "⚠️ Mixed signals"}\n\n`;
  }

  msg += `🕐 ${new Date().toLocaleTimeString()}`;
  ctx.reply(msg, { parse_mode: "Markdown" });
});

// Individual coin analysis
async function sendAnalysis(ctx, symbol) {
  ctx.reply(`🔍 Analyzing ${NAMES[symbol]}...`);
  await scanAll();
  const d = getCache()[symbol];
  if (!d) return ctx.reply("❌ No data available");

  const o = d.overall;
  let msg =
    `${ICONS[symbol]} *${NAMES[symbol]} Analysis*\n` +
    `━━━━━━━━━━━━━━━━━\n\n` +
    `📡 *Overall: ${o.recommendation}*\n` +
    `Risk: ${o.riskLevel} | ${o.aligned ? "✅ Aligned" : "⚠️ Mixed"}\n\n`;

  msg += `📈 *Timeframe Signals:*\n`;
  for (const sig of d.signals) {
    const icon =
      sig.action === "LONG" ? "🟢" : sig.action === "SHORT" ? "🔴" : "⚪";
    msg += `${icon} \`${sig.timeframe.padEnd(3)}\` ${sig.signal.replace("_", " ")} (${sig.confidence}%)\n`;
  }

  // Best setup
  const best = d.signals
    .filter((s) => s.action !== "WAIT")
    .sort((a, b) => b.confidence - a.confidence)[0];

  if (best) {
    msg += `\n🎯 *Best Setup (${best.timeframe}):*\n`;
    msg += `Action: *${best.action}*\n`;
    msg += `Entry: \`${formatPrice(best.price, symbol)}\`\n`;
    if (best.stopLoss)
      msg += `Stop Loss: \`${formatPrice(best.stopLoss, symbol)}\`\n`;
    if (best.takeProfit1)
      msg += `TP1: \`${formatPrice(best.takeProfit1, symbol)}\`\n`;
    if (best.takeProfit2)
      msg += `TP2: \`${formatPrice(best.takeProfit2, symbol)}\`\n`;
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

// Prices
bot.command("prices", async (ctx) => {
  try {
    const tickers = await fetchAllTickers();
    let msg = "💰 *Current Prices*\n━━━━━━━━━━━━━━━\n\n";
    for (const t of tickers) {
      const sym = t.symbol;
      const icon = ICONS[sym] || "•";
      const change = parseFloat(t.priceChangePercent);
      const arrow = change >= 0 ? "▲" : "▼";
      const changeIcon = change >= 0 ? "🟢" : "🔴";
      msg += `${icon} *${NAMES[sym]}*\n`;
      msg += `   \`${formatPrice(parseFloat(t.lastPrice), sym)}\`\n`;
      msg += `   ${changeIcon} ${arrow} ${change >= 0 ? "+" : ""}${change.toFixed(2)}%\n`;
      msg += `   Vol: ${(parseFloat(t.quoteVolume) / 1e6).toFixed(0)}M USDT\n\n`;
    }
    ctx.reply(msg, { parse_mode: "Markdown" });
  } catch (e) {
    ctx.reply("❌ Error fetching prices: " + e.message);
  }
});

// Alerts
bot.command("alerts", async (ctx) => {
  await scanAll();
  const alerts = getAlerts();
  if (!alerts.length) return ctx.reply("📭 No active alerts right now");

  let msg = "🚨 *Active Alerts*\n━━━━━━━━━━━━━━━\n\n";
  for (const a of alerts) {
    const icon = a.action === "LONG" ? "🟢" : "🔴";
    msg += `${icon} *${a.symbol}* ${a.timeframe}\n`;
    msg += `   ${a.signal.replace("_", " ")} (${a.confidence}%)\n`;
    msg += `   Entry: \`${formatPrice(a.price, a.symbol)}\`\n`;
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

// Direct text search
bot.on("text", (ctx) => {
  const t = ctx.message.text.toLowerCase().trim();
  if (t.startsWith("/")) return;
  if (t.includes("btc") || t.includes("bitcoin")) return sendAnalysis(ctx, "BTCUSDT");
  if (t.includes("eth") || t.includes("ethereum")) return sendAnalysis(ctx, "ETHUSDT");
  if (t.includes("sol") || t.includes("solana")) return sendAnalysis(ctx, "SOLUSDT");
  ctx.reply("Type /btc, /eth, or /sol for analysis, or /scan for all markets");
});

function formatPrice(price, symbol) {
  if (!price) return "--";
  if (symbol === "SOLUSDT") return "$" + price.toFixed(2);
  if (symbol === "ETHUSDT") return "$" + price.toFixed(2);
  return "$" + price.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

// Auto alert: scan every 5 minutes, send alerts for strong signals
let lastAlertSignals = new Set();

cron.schedule("*/5 * * * *", async () => {
  try {
    await scanAll();
    const alerts = getAlerts();

    for (const alert of alerts) {
      const key = `${alert.symbol}-${alert.timeframe}-${alert.signal}`;
      if (lastAlertSignals.has(key)) continue; // Don't repeat same alert

      const icon = alert.action === "LONG" ? "🟢" : "🔴";
      const msg =
        `🚨 *SIGNAL ALERT*\n━━━━━━━━━━━━━━━\n\n` +
        `${icon} *${ICONS[alert.symbol]} ${NAMES[alert.symbol]}*\n` +
        `${alert.signal.replace("_", " ")} on ${alert.timeframe}\n\n` +
        `📍 Entry: \`${formatPrice(alert.price, alert.symbol)}\`\n` +
        (alert.stopLoss
          ? `🛑 SL: \`${formatPrice(alert.stopLoss, alert.symbol)}\`\n`
          : "") +
        (alert.takeProfit1
          ? `🎯 TP: \`${formatPrice(alert.takeProfit1, alert.symbol)}\`\n`
          : "") +
        `📊 Confidence: ${alert.confidence}%\n\n` +
        `📋 ${alert.reasons.slice(0, 3).join("\n📋 ")}\n\n` +
        `⚠️ Not financial advice`;

      for (const chatId of alertSubscribers) {
        try {
          await bot.telegram.sendMessage(chatId, msg, {
            parse_mode: "Markdown",
          });
        } catch (e) {
          if (e.code === 403) alertSubscribers.delete(chatId);
        }
      }
    }

    // Reset alert cache every hour
    lastAlertSignals = new Set(alerts.map((a) => `${a.symbol}-${a.timeframe}-${a.signal}`));
  } catch (e) {
    console.error("Auto alert error:", e.message);
  }
});

// Initial scan
scanAll().then(() => console.log("✅ Initial scan complete"));

bot.launch();
console.log("🤖 Crypto Signal Bot running...");

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
