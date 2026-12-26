// The Right Bloc - server (no dependencies, Node 18+)
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || ""; // set this on the host!
const ROOT = __dirname;
const INDEX = path.join(ROOT, "public", "index.html");
const DATA = path.join(ROOT, "data", "updates.json");

function send(res, code, body, type) {
  res.writeHead(code, {
    "Content-Type": type || "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, x-admin-token",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  });
  res.end(body);
}
function readUpdates() {
  try { return JSON.parse(fs.readFileSync(DATA, "utf8")); }
  catch { return { updatedAt: null, items: [] }; }
}

let visitors = { total: 0, today: 0, day: "", lastAt: null };
function countVisit() {
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
  if (visitors.day !== day) { visitors.day = day; visitors.today = 0; }
  visitors.total++; visitors.today++; visitors.lastAt = new Date().toISOString();
}
let groupClicks = { total: 0, today: 0, day: "", lastAt: null };
function countGroup() {
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
  if (groupClicks.day !== day) { groupClicks.day = day; groupClicks.today = 0; }
  groupClicks.total++; groupClicks.today++; groupClicks.lastAt = new Date().toISOString();
}
let chatMessages = [];
let alertsCache = { at: 0, data: null };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") return send(res, 204, "");

  if (url.pathname === "/api/health")
    return send(res, 200, JSON.stringify({ ok: true, name: "The Right Bloc", time: new Date().toISOString() }));

  if (url.pathname === "/api/version" && req.method === "GET") {
    try { const st = fs.statSync(INDEX); return send(res, 200, JSON.stringify({ v: st.mtimeMs + "-" + st.size })); }
    catch { return send(res, 200, JSON.stringify({ v: "" })); }
  }
  if (url.pathname === "/api/visitors" && req.method === "GET")
    return send(res, 200, JSON.stringify(visitors));


  if (url.pathname === "/api/alerts" && req.method === "GET") {
    const now = Date.now();
    if (alertsCache.at && now - alertsCache.at < 3000)
      return send(res, 200, JSON.stringify(alertsCache.data));
    fetch("https://api.tzevaadom.co.il/notifications", { headers: { "User-Agent": "Mozilla/5.0" } })
      .then(async r => {
        const j = await r.json().catch(() => null);
        let data = { ok: r.ok && Array.isArray(j), active: false, areas: [], title: "", time: new Date().toISOString() };
        if (Array.isArray(j) && j.length) {
          const areas = [...new Set(j.flatMap(x => x.cities || []))];
          const early = j.some(x => x.threat === 5 || x.threat === 6);
          data = { ok: true, active: areas.length > 0, areas, title: early ? "התרעה מוקדמת" : "אזעקה — ירי רקטות וטילים", time: new Date().toISOString() };
        }
        alertsCache = { at: now, data };
        send(res, 200, JSON.stringify(data));
      })
      .catch(() => send(res, 200, JSON.stringify({ ok: false, active: false, areas: [], time: new Date().toISOString() })));
    return;
  }

  if (url.pathname === "/api/group" && req.method === "GET")
    return send(res, 200, JSON.stringify(groupClicks));
  if (url.pathname === "/api/chat" && req.method === "GET")
    return send(res, 200, JSON.stringify({ messages: chatMessages.slice(-100) }));
  if (url.pathname === "/api/chat" && req.method === "POST") {
    let body = "";
    req.on("data", c => { body += c; if (body.length > 10000) req.destroy(); });
    req.on("end", () => {
      try {
        const data = JSON.parse(body);
        const text = String(data.text || data.message || "").slice(0, 500).trim();
        if (!text) return send(res, 400, JSON.stringify({ error: "empty" }));
        if (text.includes("\u{1F1F5}\u{1F1F8}")) return send(res, 403, JSON.stringify({ error: "blocked" }));
        const msg = { text, time: new Date().toISOString() };
        chatMessages.push(msg); chatMessages = chatMessages.slice(-200);
        send(res, 200, JSON.stringify({ ok: true, message: msg }));
      } catch { send(res, 400, JSON.stringify({ error: "bad json" })); }
    });
    return;
  }
  if (url.pathname === "/group") {
    countGroup();
    res.writeHead(302, { Location: "https://chat.whatsapp.com/J5h9wCpgNrEIRQXb1agZev?s=cl&p=i&iam=2" });
    return res.end();
  }

  // Site checks this every 10 seconds
  if (url.pathname === "/api/updates" && req.method === "GET")
    return send(res, 200, JSON.stringify(readUpdates()));

  // Push a new update: POST /api/updates  header: x-admin-token: YOUR_TOKEN
  // Body: {"items":[{"title":"...","place":"קפלן, תל אביב","time":"21:30"}]}
  if (url.pathname === "/api/updates" && req.method === "POST") {
    if (!ADMIN_TOKEN || req.headers["x-admin-token"] !== ADMIN_TOKEN)
      return send(res, 401, JSON.stringify({ error: "bad token" }));
    let body = "";
    req.on("data", c => { body += c; if (body.length > 200000) req.destroy(); });
    req.on("end", () => {
      try {
        const data = JSON.parse(body);
        const items = Array.isArray(data.items) ? data.items.slice(0, 50) : [];
        const out = { updatedAt: new Date().toISOString(), items };
        fs.mkdirSync(path.dirname(DATA), { recursive: true });
        fs.writeFileSync(DATA, JSON.stringify(out, null, 2));
        send(res, 200, JSON.stringify({ ok: true, count: items.length }));
      } catch { send(res, 400, JSON.stringify({ error: "bad json" })); }
    });
    return;
  }

  const STATIC_FILES = {
    "/manifest.json": ["public/manifest.json", "application/manifest+json; charset=utf-8"],
    "/sw.js": ["public/sw.js", "text/javascript; charset=utf-8"],
    "/assets/icon-192.png": ["public/assets/icon-192.png", "image/png"],
    "/assets/icon-512.png": ["public/assets/icon-512.png", "image/png"],
    "/assets/icon-maskable-512.png": ["public/assets/icon-maskable-512.png", "image/png"]
  };
  if (STATIC_FILES[url.pathname]) {
    const [file, type] = STATIC_FILES[url.pathname];
    fs.readFile(path.join(ROOT, file), (err, buf) => {
      if (err) return send(res, 404, JSON.stringify({ error: "not found" }));
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Length": buf.length,
        "Cache-Control": url.pathname === "/sw.js" ? "no-cache" : "public, max-age=86400",
        "Access-Control-Allow-Origin": "*"
      });
      res.end(buf);
    });
    return;
  }

  if (url.pathname === "/assets/flag.jpg") {
    fs.readFile(path.join(ROOT, "public", "assets", "flag.jpg"), (err, buf) => {
      if (err) return send(res, 404, JSON.stringify({ error: "not found" }));
      res.writeHead(200, {
        "Content-Type": "image/jpeg",
        "Content-Length": buf.length,
        "Cache-Control": "public, max-age=86400",
        "Access-Control-Allow-Origin": "*"
      });
      res.end(buf);
    });
    return;
  }

  if (url.pathname === "/" || url.pathname === "/index.html") {
    countVisit();
    fs.readFile(INDEX, (err, buf) => {
      if (err) return send(res, 500, "index.html missing", "text/plain; charset=utf-8");
      send(res, 200, buf, "text/html; charset=utf-8");
    });
    return;
  }
  send(res, 404, JSON.stringify({ error: "not found" }));
});
server.listen(PORT, () => console.log("The Right Bloc server running on port " + PORT));
