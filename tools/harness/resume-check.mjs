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
// Modo red completa: siembra las 36 raices de un caracter (0-9, A-Z) tras las del proyecto, sin tope de consultas.
{
  const asked = [];
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async () => {},
    search: async (p) => { asked.push(p); return []; },
    geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async () => {}
  });
  await core.start(["FZ0001"], { full: true });
  check("red completa consulta raices 0, 9, A, F y Z", ["0", "9", "A", "F", "Z"].every((r) => asked.includes(r)), true);
  check("red completa: 36 raices + semilla del proyecto", asked.length, 37);
}
// Un fallo de red se reintenta y no aborta la corrida; lo cerrado se conserva.
{
  let calls = 0; const savedPrefixes = [];
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async () => {},
    search: async () => { calls += 1; if (calls === 1) throw new Error("timeout"); return []; },
    geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async (a) => { savedPrefixes.push(...a); }
  });
  await core.start(["FZ0001"]).catch(() => {});
  check("reintenta tras un fallo", calls, 2);
  check("cierra el prefijo tras reintentar", savedPrefixes.includes("FZ00"), true);
}
// Alfabeto adaptativo: en la zona de letras (antes del primer digito) se abre con 0-9 y A-Z;
// tras un digito, con digitos mas los caracteres que ya aparecieron en los resultados.
{
  const E = w.__C_ENUMERATE_CORE;
  const full = (n) => Array.from({ length: n }, (_, i) => "F" + i);
  const kids = (seed, codes, learned) => {
    const st = E.newState({ seed, adaptive: true, learned });
    E.next(st);
    E.absorb(st, seed, codes);
    return st.queue;
  };
  const q1 = kids("F", full(40), new Set());
  check("zona de letras abre 36 hijos", q1.length, 36);
  check("zona de letras incluye FBC", q1.includes("FB"), true);
  const q2 = kids("FBC1", Array.from({ length: 40 }, (_, i) => "FBC1" + (i % 10) + "00"), new Set());
  check("tras un digito abre solo 10", q2.length, 10);
  const learned = new Set();
  const q3 = kids("FBC1", [...Array.from({ length: 39 }, (_, i) => "FBC1" + (i % 10)), "FBC1X9"], learned);
  check("aprende un caracter nuevo", q3.includes("FBC1X"), true);
  check("lo recuerda para otros prefijos", [...learned], ["X"]);
  const q4 = kids("FAH2", Array.from({ length: 40 }, (_, i) => "FAH2" + (i % 10)), learned);
  check("otro prefijo ya usa lo aprendido", q4.includes("FAH2X"), true);
  // filas que no empiezan con el prefijo: la busqueda no seria por prefijo
  const st = E.newState({ seed: "FB", adaptive: true });
  E.next(st); E.absorb(st, "FB", ["FB01", "XX99"]);
  check("cuenta filas que no empiezan con el prefijo", st.nonPrefix, 1);
}
// Descartes: sin geometria no se cierra el prefijo, y se cuentan sin geometria / repetidos / no postes.
{
  let closedSaved = [];
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async () => {},
    search: async (p) => (p === "FZ00" ? [
      { code: "FZ0001", display: "a", objectId: 1, surrogateId: 1, pole: true },
      { code: "FZ0001", display: "a", objectId: 2, surrogateId: 2, pole: true },
      { code: "FZ0002", display: "b", objectId: 3, surrogateId: 3, pole: false },
      { code: "FZ0003", display: "c", objectId: 4, surrogateId: 4, pole: true }
    ] : []),
    geo: async (ids) => ids.filter((i) => i !== 4).map((id) => ({ id, lonlat: [-100, -20] })),
    save: async () => {}, loadClosed: async () => [], saveClosed: async (a) => { closedSaved = a; }
  });
  let last = null; 
  await core.start(["FZ0001"]);
  const st = core.stats ? core.stats() : {};
  check("cuenta sin geometria", st.noGeo, 1);
  check("cuenta repetidos", st.dup, 1);
  check("cuenta no postes", st.notPole, 1);
  check("no cierra un prefijo con descartes", closedSaved.includes("FZ00"), false);
}
done();
