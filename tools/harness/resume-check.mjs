#!/usr/bin/env node
// R14 — la precarga es reanudable: los prefijos cerrados se persisten y no se repiten,
// y un código ya en caché no pide geometría. Fixtures SINTÉTICOS, sin red.
//   node tools/harness/resume-check.mjs .
import fs from "node:fs";
import path from "node:path";
const dir = process.argv[2] || ".";
const fail = []; const pass = [];
const check = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); (ok ? pass : fail).push(`${n} → esperado ${JSON.stringify(want)}, obtenido ${JSON.stringify(got)}`); };
const w = {};
for (const f of ["enumerate-core.js", "prefetch-core.js"]) {
  try { new Function("window", "globalThis", fs.readFileSync(path.join(dir, "src", f), "utf8"))(w, w); }
  catch (e) { fail.push(`no se pudo cargar ${f}: ${e.message}`); }
}
const done = () => { console.log(JSON.stringify({ ok: fail.length === 0, check: "resume", pass: pass.length, fail }, null, 2)); process.exit(fail.length ? 1 : 0); };
if (!w.__C_PREFETCH_CORE) done();

// Mundo falso: FZ00 -> 3 códigos (cerrado, <40 filas)
const world = { FZ00: ["FZ0001", "FZ0002", "FZ0003"] };
const mk = (extra = {}) => {
  const asked = []; const geoAsked = []; const saved = []; let closedStore = extra.closed || [];
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false,
    sleep: async () => {},
    search: async (p) => { asked.push(p); return (world[p] || []).map((c, i) => ({ code: c, display: c, objectId: i + 1, surrogateId: i + 1, pole: true })); },
    geo: async (ids) => { geoAsked.push(...ids); return ids.map((id) => ({ id, lonlat: [-100 - id / 1000, -20] })); },
    save: async (r) => { saved.push(r.code); },
    has: async (c) => (extra.cached || []).includes(c),
    loadClosed: async () => closedStore,
    saveClosed: async (a) => { closedStore = a; }
  });
  return { core, asked, geoAsked, saved, closed: () => closedStore };
};
const a = mk();
await a.core.start(["FZ0001"]);
check("primera corrida consulta el prefijo", a.asked, ["FZ00"]);
check("primera corrida guarda 3", a.saved.length, 3);
check("se persisten los cerrados", a.closed(), ["FZ00"]);
const b = mk({ closed: a.closed() });
await b.core.start(["FZ0001"]);
check("segunda corrida no repite consultas", b.asked, []);
const c = mk({ cached: ["FZ0001", "FZ0002"] });
await c.core.start(["FZ0001"]);
check("código en caché no pide geometría", c.geoAsked.length, 1);
check("solo guarda el que faltaba", c.saved, ["FZ0003"]);
// Detenida con geometr�as pendientes: no se marca cerrado lo que no se guard�.
{
  let n = 0;
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async () => {},
    search: async () => [{ code: "FZ0001", display: "FZ0001", objectId: 1, surrogateId: 1, pole: true }],
    geo: async () => { throw new Error("red caida"); }, save: async () => {},
    loadClosed: async () => [], saveClosed: async (a) => { n += a.length; }
  });
  await core.start(["FZ0001"]).catch(() => {});
  check("con geometria pendiente no persiste cerrados", n, 0);
}
done();
