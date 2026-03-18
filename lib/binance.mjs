import https from "https";

const SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d"];

// MEXC interval mapping (same as Binance format but 60m instead of 1h etc)
const INTERVAL_MAP = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "1h": "60m",
  "4h": "4h",
  "1d": "1d",
};

export { SYMBOLS, TIMEFRAMES };

function httpsGet(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 10000 }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error("Invalid JSON: " + data.slice(0, 200)));
        }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Request timeout"));
    });
  });
}

export async function fetchKlines(symbol, interval, limit = 200) {
  const mexcInterval = INTERVAL_MAP[interval] || interval;
  const url = `https://api.mexc.com/api/v3/klines?symbol=${symbol}&interval=${mexcInterval}&limit=${limit}`;

  const raw = await httpsGet(url);
  if (!Array.isArray(raw)) throw new Error("Invalid klines response");

  return raw.map((k) => ({
    time: k[0],
    open: parseFloat(k[1]),
    high: parseFloat(k[2]),
    low: parseFloat(k[3]),
    close: parseFloat(k[4]),
    volume: parseFloat(k[5]),
    closeTime: k[6],
  }));
}

export async function fetchTicker(symbol) {
  const url = `https://api.mexc.com/api/v3/ticker/24hr?symbol=${symbol}`;
  const data = await httpsGet(url);
  if (!data || !data.lastPrice) throw new Error("Invalid ticker response");
  return data;
}

export function fetchAllTickers() {
  return Promise.all(SYMBOLS.map((s) => fetchTicker(s)));
}

export async function fetchOrderBook(symbol, limit = 20) {
  const url = `https://api.mexc.com/api/v3/depth?symbol=${symbol}&limit=${limit}`;
  return httpsGet(url);
}
