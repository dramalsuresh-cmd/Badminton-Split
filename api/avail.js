import { isAdmin, sameOriginJson, clientIp, safeEqual } from "../lib/auth.js";
import { getState, getAvail, setPlayerAvail, getMeta, setMeta, hit } from "../lib/store.js";

const KEY = /^(\d{4}-\d{2}-\d{2})\|(\d{1,2})$/;
const iso = (d) => d.toISOString().slice(0, 10);
const num = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

function window_(meta) {
  const a = new Date(); a.setUTCHours(0, 0, 0, 0); a.setUTCDate(a.getUTCDate() - 1);
  const b = new Date(a); b.setUTCDate(b.getUTCDate() + meta.days + 2);
  return [iso(a), iso(b)];
}
const keyOk = (k, [lo, hi]) => { const m = typeof k === "string" && KEY.exec(k); return m && m[1] >= lo && m[1] <= hi && +m[2] <= 23; };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const [meta, av, st] = await Promise.all([getMeta(), getAvail(), getState()]);
      const ids = new Set(st.data.players.map((p) => p.id));
      const clean = {};
      for (const [pid, v] of Object.entries(av)) if (ids.has(pid) && Array.isArray(v)) clean[pid] = v;
      return res.status(200).json({
        meta, av: clean, admin: isAdmin(req), needCode: Boolean(process.env.GROUP_CODE),
        players: st.data.players.map((p) => ({ id: p.id, name: p.name })),
      });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    if (!sameOriginJson(req)) return res.status(400).json({ error: "Bad request" });
    const b = req.body || {};
    const admin = isAdmin(req);

    if (b.action === "set") {
      if (!admin) {
        const n = await hit(`badminton:rl:av:${clientIp(req)}`, 60);
        if (n > 40) return res.status(429).json({ error: "Slow down a little and try again." });
        if (process.env.GROUP_CODE && !safeEqual(String(b.code || "").trim().toLowerCase(), process.env.GROUP_CODE.trim().toLowerCase()))
          return res.status(403).json({ error: "Wrong group code.", code: true });
      }
      const [meta, st] = await Promise.all([getMeta(), getState()]);
      if (!st.data.players.some((p) => p.id === b.pid)) return res.status(400).json({ error: "Unknown player" });
      if (!Array.isArray(b.slots) || b.slots.length > 400) return res.status(400).json({ error: "Bad slots" });
      const w = window_(meta);
      const slots = [...new Set(b.slots.filter((k) => keyOk(k, w)))];
      await setPlayerAvail(b.pid, slots);
      return res.status(200).json({ ok: true });
    }

    if (b.action === "meta") {
      if (!admin) return res.status(401).json({ error: "Please log in again." });
      const cur = await getMeta();
      const m = b.meta || {};
      const next = { ...cur };
      if (m.threshold != null) { if (!num(m.threshold, 1, 30)) return res.status(400).json({ error: "Bad threshold" }); next.threshold = m.threshold; }
      if (m.days != null) { if (!num(m.days, 7, 60)) return res.status(400).json({ error: "Bad days" }); next.days = m.days; }
      for (const k of ["wk", "we"]) if (m[k] != null) {
        if (!Array.isArray(m[k]) || m[k].length !== 2 || !num(m[k][0], 0, 23) || !num(m[k][1], 1, 24) || m[k][1] <= m[k][0]) return res.status(400).json({ error: "Bad hours" });
        next[k] = m[k];
      }
      if (m.booked != null) {
        if (typeof m.booked !== "object" || Array.isArray(m.booked)) return res.status(400).json({ error: "Bad booked" });
        const w = window_(next), bk = {};
        for (const [k, v] of Object.entries(m.booked)) if (keyOk(k, w) && v && typeof v === "object") bk[k] = { venue: String(v.venue || "").slice(0, 60), note: String(v.note || "").slice(0, 80) };
        next.booked = bk;
      }
      await setMeta(next);
      return res.status(200).json({ ok: true, meta: next });
    }
    return res.status(400).json({ error: "Bad request" });
  } catch (e) {
    console.error(e);
    const m = String((e && e.message) || "");
    return res.status(500).json({ error: m.startsWith("Storage") ? m : "Server error" });
  }
}
