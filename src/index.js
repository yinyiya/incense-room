// 插一支香的連線中心：只轉送「名字、人物樣式、插了哪支香」，不存檔、沒有對話功能
const ORIGINS = ["https://yinyiya.github.io"];
const PER_ROOM = 7, MAX_ALL = 350, BURN_MS = 180000, STALE_MS = 100000;
const BAD = /幹你|幹妳|幹您|操你|操妳|肏|[雞機][巴掰]|靠[北杯]|他媽|你媽的|去死|白痴|白癡|智障|王八|婊|妓女|屌|陰莖|陰道|做愛|強姦|fuck|shit|bitch|nazi/i;

export function cleanName(s) {
  s = String(s ?? "").normalize("NFKC").replace(/[^\p{L}\p{N} ]/gu, "").replace(/\d{4,}/g, "").replace(/\s+/g, " ").trim();
  s = [...s].slice(0, 6).join("").trim();
  return !s || BAD.test(s.replace(/ /g, "")) ? "有緣人" : s;
}
const num = (v, lo, hi) => typeof v === "number" && v >= lo && v <= hi;

export default {
  async fetch(req, env) {
    if (new URL(req.url).pathname !== "/room") return new Response("ok");
    if (req.headers.get("Upgrade") !== "websocket") return new Response("websocket only", { status: 426 });
    if (!ORIGINS.includes(req.headers.get("Origin"))) return new Response("forbidden", { status: 403 });
    return env.ROOM.get(env.ROOM.idFromName("main"), { locationHint: "apac" }).fetch(req);
  }
};

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    if (typeof WebSocketRequestResponsePair !== "undefined") ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));   // 報平安不用叫醒程式
  }
  async fetch() {
    if (this.ctx.getWebSockets().length >= MAX_ALL) return new Response("full", { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }
  // 目前在場的人；資料掛在各自的連線上，程式休眠後醒來也還在
  all(except) {
    return this.ctx.getWebSockets().filter(w => w !== except).map(w => ({ w, a: w.deserializeAttachment() })).filter(o => o.a && !o.a.gone);
  }
  tell(room, msg, except) {
    const s = JSON.stringify(msg);
    for (const { w, a } of this.all(except)) if (a.room === room) try { w.send(s); } catch {}
  }
  out(ws) {
    const a = ws.deserializeAttachment(); if (!a || a.gone) return;
    try { ws.serializeAttachment({ gone: true }); } catch {}
    this.tell(a.room, { t: "leave", id: a.id }, ws);
  }
  prune(now) {   // 手機直接沒訊號的人，太久沒報平安就請他離開
    for (const { w, a } of this.all()) {
      const seen = this.ctx.getWebSocketAutoResponseTimestamp(w);
      if (now - Math.max(a.at, seen ? +seen : 0) > STALE_MS) { this.out(w); try { w.close(1001, "stale"); } catch {} }
    }
  }
  webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > 300) return ws.close(1009, "too big");
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== "object") return;
    const now = Date.now(), a = ws.deserializeAttachment();
    if (m.t === "hello" && !a) {
      this.prune(now);
      const cnt = {}; for (const o of this.all(ws)) cnt[o.a.room] = (cnt[o.a.room] || 0) + 1;
      let room = 1; while ((cnt[room] || 0) >= PER_ROOM) room++;
      const me = { id: crypto.randomUUID().slice(0, 8), name: cleanName(m.name), look: Number.isInteger(m.look) && num(m.look, 0, 17) ? m.look : 0, room, sticks: [], at: now, last: 0 };
      const pub = o => ({ id: o.id, name: o.name, look: o.look, sticks: o.sticks.filter(s => now - s.t < BURN_MS).map(({ t, ...s }) => ({ ...s, age: now - t })) });
      ws.serializeAttachment(me);
      ws.send(JSON.stringify({ t: "welcome", id: me.id, name: me.name, people: this.all(ws).filter(o => o.a.room === room).map(o => pub(o.a)) }));
      this.tell(room, { t: "join", p: pub(me) }, ws);
    } else if (m.t === "stick" && a && !a.gone) {
      if (now - a.last < 800 || typeof m.n !== "string" || !/^[\p{L}\p{N} ]{1,14}$/u.test(m.n) || !num(m.x, 100, 260) || !num(m.y, 335, 370) || !num(m.r, -8, 8)) return;
      const s = { n: m.n, x: Math.round(m.x), y: Math.round(m.y), r: Math.round(m.r * 10) / 10 };
      a.last = a.at = now; a.sticks = [...a.sticks.filter(o => now - o.t < BURN_MS), { ...s, t: now }].slice(-4);
      ws.serializeAttachment(a);
      this.tell(a.room, { t: "stick", id: a.id, s }, ws);
    }
  }
  webSocketClose(ws) { this.out(ws); try { ws.close(); } catch {} }
  webSocketError(ws) { this.out(ws); }
}
