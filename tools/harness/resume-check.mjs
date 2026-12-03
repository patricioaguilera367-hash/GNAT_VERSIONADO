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
// Detenida con geometrías pendientes: no se marca cerrado lo que no se guardó.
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
// Modo red completa (R16 S1, corrige el chequeo de R14/S5): las raices ya NO son de un caracter
// (0,9,A,F,Z): una consulta de un caracter bloquea al servidor (no termina en 6 s y deja una consulta
// de usuario en timeout). Ahora son F0..FZ (36 de dos caracteres) y luego el resto de iniciales por 0-9A-Z.
{
  const asked = [];
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async () => {},
    search: async (p) => { asked.push(p); return []; },
    geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async () => {}
  });
  await core.start(["FZ0001"], { full: true });
  const F = [..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c) => "F" + c);
  check("red completa: ninguna consulta de un caracter", asked.filter((p) => p.length < 2), []);
  check("red completa: F0..FZ (36 de dos caracteres) consultadas, en orden", asked.filter((p) => p.length === 2 && p[0] === "F"), F);
  check("red completa: F0..FZ van antes que las otras iniciales", asked.indexOf("A0") > asked.indexOf("FZ"), true);
  check("red completa: otras iniciales A-Z sin F (25 x 36)", asked.filter((p) => p.length === 2 && p[0] !== "F").length, 25 * 36);
  check("red completa: total = proyecto + 36 + 900", asked.length, 1 + 36 + 900);
}
// R16 S2: un search que lanza (timeout) NO detiene la corrida; su prefijo queda diferido y se reintenta al final.
{
  const asked = []; let closedStore = []; let failFz01 = 1; const sleeps = [];
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async (ms) => { sleeps.push(ms); },
    search: async (p) => { asked.push(p); if (p === "FZ01" && failFz01-- > 0) throw new Error("timeout"); return []; },
    geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async (a) => { closedStore = a; }
  });
  await core.start(["FZ0001", "FZ0102", "FZ0203"]).catch(() => {});
  check("un timeout no detiene: se siguen consultando los demas", asked.slice(0, 3), ["FZ00", "FZ01", "FZ02"]);
  check("el diferido se reintenta al final", asked.slice(3), ["FZ01"]);
  check("el diferido reintentado con exito se cierra", closedStore.includes("FZ01"), true);
  check("espera antes de reintentar los diferidos", sleeps.length > 0, true);
  check("sin diferidos al terminar", core.stats().deferred, 0);
}
// Un diferido que sigue fallando: 2 pasadas con espera creciente y NO se marca cerrado (reanudable).
{
  const asked = []; let closedStore = []; const sleeps = [];
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async (ms) => { sleeps.push(ms); },
    search: async (p) => { asked.push(p); if (p === "FZ01") throw new Error("timeout"); return []; },
    geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async (a) => { closedStore = a; }
  });
  await core.start(["FZ0001", "FZ0102"]).catch(() => {});
  check("diferido: 1 intento + 2 pasadas", asked.filter((p) => p === "FZ01").length, 3);
  check("diferido que sigue fallando no se cierra", closedStore.includes("FZ01"), false);
  check("lo otro si se cierra", closedStore.includes("FZ00"), true);
  check("queda contado como diferido", core.stats().deferred, 1);
  check("espera creciente entre pasadas", sleeps.reduce((x, y) => x + y, 0) > 0 && sleeps.length > 1, true);
}
const uniqSeeds = (n) => Array.from({ length: n }, (_, i) => "F" + String.fromCharCode(65 + Math.floor(i / 5)) + (i % 5) + "0");
// R20: 10 fallos consecutivos NO detienen: pausa larga y reintento; solo se detiene al agotar las 8 pausas sin ningun exito.
{
  let closedStore = []; let n = 0; let err = null; const sleeps = [];
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async (ms) => { sleeps.push(ms); },
    search: async (p) => { n += 1; if (p === "FA00") return []; throw new Error("sesion vencida"); },
    geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async (a) => { closedStore = a; }
  });
  await core.start(uniqSeeds(130)).catch((e) => { err = e; });
  check("agotadas las pausas, se detiene con error claro", /fallos consecutivos/.test(String(err && err.message)), true);
  check("1 ok + 9 tandas de 10 fallos (8 pausas entre tandas)", n, 91);
  check("hubo pausas largas de al menos 60 s", sleeps.reduce((x, y) => x + y, 0) >= 60000 * 8, true);
  check("conserva lo cerrado", closedStore, ["FA00"]);
  check("no queda corriendo", core.isRunning(), false);
}
// R20: una caida transitoria (25 fallos seguidos y luego vuelve) NO detiene y termina todo.
{
  let n = 0; let err = null; let closedStore = [];
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async () => {},
    search: async () => { n += 1; if (n >= 2 && n <= 26) throw new Error("timeout"); return []; },
    geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async (a) => { closedStore = a; }
  });
  await core.start(uniqSeeds(40)).catch((e) => { err = e; });
  check("caida transitoria no detiene", err, null);
  check("al volver el servidor cierra los 40 prefijos", closedStore.length, 40);
  check("stats.cooldown vuelve a 0", core.stats().cooldown, 0);
}
// R20: stop() corta una pausa larga de inmediato.
{
  let err = null; let core; let longSleeps = 0;
  core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false,
    sleep: async (ms) => { if (ms >= 500) { longSleeps += 1; if (longSleeps === 3) core.stop(); } },
    search: async () => { throw new Error("caido"); },
    geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async () => {}
  });
  await core.start(uniqSeeds(30)).catch((e) => { err = e; });
  check("hubo pausa larga antes del stop", longSleeps >= 3, true);
  check("stop() durante la pausa larga termina sin error", err, null);
  check("no queda corriendo tras stop()", core.isRunning(), false);
}
// Fallos intercalados con exitos NO acumulan: solo cuentan los consecutivos.
{
  let n = 0; let err = null;
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async () => {},
    search: async () => { n += 1; if (n % 2) throw new Error("timeout"); return []; },
    geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async () => {}
  });
  const seeds = Array.from({ length: 30 }, (_, i) => "FZ" + String(i).padStart(2, "0") + "01");
  await core.start(seeds).catch((e) => { err = e; });
  check("fallos alternados con exitos no detienen", err, null);
}
// R16 S3: wakeLock inyectado: se pide al arrancar, se libera al pausar, se vuelve a pedir al reanudar y se libera al terminar.
{
  const log = [];
  let core; let pausedOnce = false;
  const deps = {
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: () => new Promise((r) => setTimeout(r, 1)),
    wakeLock: { acquire: async () => { log.push("acquire"); return () => log.push("release"); } },
    search: async (p) => { if (!pausedOnce) { pausedOnce = true; core.pause(); setTimeout(() => core.resume(), 5); } return []; },
    geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async () => {}
  };
  core = w.__C_PREFETCH_CORE.createPrefetchCore(deps);
  await core.start(["FZ0001"]).catch(() => {});
  check("wakeLock: pedir, liberar al pausar, pedir al reanudar, liberar al terminar", log, ["acquire", "release", "acquire", "release"]);
  // sin soporte (sin deps.wakeLock) o con acquire que falla: no hace nada ni falla
  const c2 = w.__C_PREFETCH_CORE.createPrefetchCore({ ...deps, wakeLock: { acquire: async () => { throw new Error("NotAllowed"); } }, search: async () => [] });
  let e2 = null; await c2.start(["FZ0001"]).catch((e) => { e2 = e; });
  check("wakeLock que falla no rompe la corrida", e2, null);
  const c3 = w.__C_PREFETCH_CORE.createPrefetchCore({ ...deps, wakeLock: undefined, search: async () => [] });
  let e3 = null; await c3.start(["FZ0001"]).catch((e) => { e3 = e; });
  check("sin wakeLock no falla", e3, null);
}
// R16 S4: stats expone fase y consultas.
{
  const core = w.__C_PREFETCH_CORE.createPrefetchCore({
    enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async () => {},
    search: async () => [], geo: async () => [], save: async () => {}, loadClosed: async () => [], saveClosed: async () => {}
  });
  await core.start(["FZ0001"], { full: true }).catch(() => {});
  const st = core.stats();
  check("stats: ultima fase y consultas", [st.phase, st.queries], ["otras", 937]);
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
      { code: "FZ0001", display: "a", objectId: 1, surrogateId: 1, pole: true }, // R17 S4: dup = mismo objectId (antes: mismo codigo)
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
// R17: las aperturas comparten codigo con el poste: se guardan como aparatos, no se descartan. Sintetico.
{
  const run = async (rowsByPrefix, { geoMissing = [], cached = {} } = {}) => {
    const saved = []; let closedStore = [];
    const core = w.__C_PREFETCH_CORE.createPrefetchCore({
      enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async () => {},
      search: async (p) => rowsByPrefix[p] || [],
      geo: async (ids) => ids.filter((i) => !geoMissing.includes(i)).map((id) => ({ id, lonlat: [-100 - id / 1000, -20 - id / 1000] })),
      save: async (r) => { saved.push({ code: r.code, kind: r.kind, objectId: r.objectId, lonlat: r.lonlat }); },
      has: async (c, row) => Boolean(cached[c]) && (!row || row.kind !== "device"),
      loadClosed: async () => [], saveClosed: async (a) => { closedStore = a; }
    });
    let err = null;
    try { await core.start(["FZ0001"]); } catch (e) { err = String(e && e.message); }
    return { saved, closed: closedStore, stats: core.stats(), err };
  };
  const P = (code, id) => ({ code, display: `${code} Poste`, objectId: id, surrogateId: id + 1000, pole: true, kind: "pole" });
  const D = (code, id) => ({ code, display: `${code} Seccionador`, objectId: id, surrogateId: id + 1000, pole: false, kind: "device" });
  const kinds = (r) => r.saved.filter((s) => s.code === "FZ0001").map((s) => s.kind).sort();

  const a = await run({ FZ00: [P("FZ0001", 1), D("FZ0001", 2), D("FZ0001", 3)] });
  check("R17: 1 poste + 2 aparatos en el mismo codigo se guardan", kinds(a), ["device", "device", "pole"]);
  check("R17: cada aparato con su propia coordenada", new Set(a.saved.filter((s) => s.kind === "device").map((s) => JSON.stringify(s.lonlat))).size, 2);
  check("R17: stats.devices cuenta los aparatos", a.stats.devices, 2);
  check("R17: aparatos ya no cuentan como notPole", a.stats.notPole, 0);
  check("R17: sin errores", a.err, null);

  const b = await run({ FZ00: [D("FZ0001", 2), P("FZ0001", 1)] });
  check("R17: aparato antes que poste: ambos se guardan", kinds(b), ["device", "pole"]);

  const c = await run({ FZ00: [D("FZ0001", 2), D("FZ0001", 2), P("FZ0001", 1), P("FZ0001", 1)] });
  check("R17: mismo objectId dos veces no duplica", kinds(c), ["device", "pole"]);
  check("R17: dup cuenta solo mismo objectId", c.stats.dup, 2);

  const d = await run({ FZ00: [D("FZ0002", 5), D("FZ0002", 6)] });
  check("R17: codigo solo con aparatos se guarda", d.saved.filter((s) => s.code === "FZ0002").length, 2);

  const e = await run({ FZ00: [P("FZ0001", 1), D("FZ0001", 2), D("FZ0001", 3)] }, { geoMissing: [1003] });
  check("R17: sin geometria de un aparato -> prefijo no se cierra", e.closed.includes("FZ00"), false);
  check("R17: sin geometria se cuenta noGeo", e.stats.noGeo, 1);

  const f = await run({ FZ00: [P("FZ0001", 1), D("FZ0001", 2)] }, { cached: { FZ0001: true } });
  check("R17: poste ya en cache no se repite pero el aparato nuevo si", kinds(f), ["device"]);

  // Fusion (dueno unico: mergePrefetchEntry, pura)
  const M = w.__C_PREFETCH_CORE.mergePrefetchEntry;
  check("R17: existe mergePrefetchEntry", typeof M, "function");
  if (typeof M === "function") {
    const pole = { code: "FZ0001", kind: "pole", lonlat: [1, 2], display: "FZ0001 Poste", objectId: 1, surrogateId: 1001, isOpeningDevice: false, devices: [], spans: [] };
    const dev = (id, ll) => ({ code: "FZ0001", kind: "device", lonlat: ll, display: "FZ0001 Seccionador", objectId: id, surrogateId: id + 1000, isOpeningDevice: true, devices: [{ objectId: id, surrogateId: id + 1000, display: "FZ0001 Seccionador", lonlat: ll }], spans: [] });
    let x = M(null, dev(2, [3, 4]));
    check("R17 merge: solo aparato -> lonlat del primer aparato", x.lonlat, [3, 4]);
    x = M(x, pole);
    check("R17 merge: aparato antes que poste -> el poste toma la base", [x.lonlat, x.objectId, x.isOpeningDevice], [[1, 2], 1, false]);
    check("R17 merge: ...y conserva el aparato", x.devices.map((d) => d.objectId), [2]);
    let y = M(pole, dev(2, [3, 4])); y = M(y, dev(3, [5, 6])); y = M(y, dev(2, [3, 4]));
    check("R17 merge: aparatos agregados sin duplicar por objectId", y.devices.map((d) => d.objectId), [2, 3]);
    check("R17 merge: no pisa los demas campos", [y.lonlat, y.objectId, y.display], [[1, 2], 1, "FZ0001 Poste"]);
    const resolved = { ...pole, isOpeningDevice: true, devices: [{ objectId: 2, surrogateId: 1002, display: "FZ0001 Seccionador" }], spans: [{ from: "A", to: "B" }] };
    const z = M(resolved, pole);
    check("R17 merge: poste no pisa una entrada ya resuelta", z === resolved, true);
    const z2 = M(resolved, dev(2, [3, 4]));
    check("R17 merge: aparato ya conocido sin coordenada la recibe", z2.devices[0].lonlat, [3, 4]);
    check("R17 merge: conserva spans", z2.spans, [{ from: "A", to: "B" }]);
  }
}
// R18: se registra TODO lo que devuelve el buscador en gnat_objects (saveObject), sin filtrar por clase. Sintetico.
{
  const run = async (rowsByPrefix, { geoFeat = {}, closedIn = [], hasObject } = {}) => {
    const objs = []; const cat = []; let closedStore = [];
    const core = w.__C_PREFETCH_CORE.createPrefetchCore({
      enumerate: w.__C_ENUMERATE_CORE, now: () => 1e9, lastUserActivity: () => 0, userBusy: () => false, sleep: async () => {},
      search: async (p) => rowsByPrefix[p] || [],
      geo: async (ids) => ids.filter((i) => geoFeat[i] !== null).map((id) => ({ id, lonlat: (geoFeat[id] || { ll: [-70 - id / 1000, -33] }).ll, geomType: (geoFeat[id] || {}).type || "Point" })),
      save: async (r) => { cat.push(r.code + ":" + r.kind); },
      saveObject: async (o) => { objs.push(o); },
      ...(hasObject ? { hasObject } : {}),
      loadClosed: async () => closedIn, saveClosed: async (a) => { closedStore = a; }
    });
    let err = null;
    try { await core.start(["FZ0001"]); } catch (e) { err = String(e && e.message); }
    return { objs, cat, closed: closedStore, stats: core.stats(), err };
  };
  const mk = (code, id, kind, display) => ({ code, display: display || `${code} (X)`, objectId: id, surrogateId: id + 1000, pole: kind === "pole", kind, raw: { object_id: id, display: display || `${code} (X)` } });
  const rows = [
    mk("FZ0001", 1, "pole"), mk("FZ0001", 2, "device"),
    mk("", 3, "other", "Calle Larga (Calle)"), // linea
    mk("", 4, "other", "Sin geo (Otro)"), // sin geometria
    mk("FZ0005", 5, "other", "FZ0005 - FZ0006 (Tramo)")
  ];
  const geoFeat = { 1001: undefined, 1002: undefined, 1003: { ll: [-71, -34], type: "LineString" }, 1004: null, 1005: undefined };
  const a = await run({ FZ00: [...rows, rows[0]] }, { geoFeat });
  check("R18: sin errores", a.err, null);
  check("R18: saveObject una vez por objectId (repetido no duplica)", a.objs.map((o) => o.objectId).sort(), [1, 2, 3, 4, 5]);
  const byId = Object.fromEntries(a.objs.map((o) => [o.objectId, o]));
  check("R18: forma del objeto poste", byId[1] && { ...byId[1], row: undefined }, { objectId: 1, surrogateId: 1001, display: "FZ0001 (X)", code: "FZ0001", kind: "pole", prefix: "FZ00", geomType: "Point", lonlat: [-70 - 1001 / 1000, -33], row: undefined });
  check("R18: row = fila original tal como llego", byId[1] && byId[1].row, { object_id: 1, display: "FZ0001 (X)" });
  check("R18: aparato registrado", byId[2] && [byId[2].kind, byId[2].geomType], ["device", "Point"]);
  check("R18: linea -> kind other, geomType y primera coordenada", byId[3] && [byId[3].kind, byId[3].geomType, byId[3].lonlat, byId[3].code], ["other", "LineString", [-71, -34], ""]);
  check("R18: sin geometria se guarda igual con geomType null", byId[4] && [byId[4].geomType, byId[4].lonlat], [null, null]);
  check("R18: 'other' con codigo registrado como other", byId[5] && [byId[5].kind, byId[5].code], ["other", "FZ0005"]);
  check("R18: gnat_catalog solo recibe poste y aparato", a.cat.sort(), ["FZ0001:device", "FZ0001:pole"]);
  check("R18: una fila 'other' sin geometria NO impide cerrar el prefijo", a.closed.includes("FZ00"), true);
  const b = await run({ FZ00: [mk("FZ0001", 1, "pole")] }, { geoFeat: { 1001: null } });
  check("R18: un poste sin geometria se registra (geomType null)", b.objs.map((o) => [o.objectId, o.geomType]), [[1, null]]);
  check("R18: un poste sin geometria SI impide cerrar el prefijo", b.closed.includes("FZ00"), false);
  const c = await run({ FZ00: [mk("FZ0001", 1, "pole"), mk("", 3, "other")] }, { hasObject: async (id) => id === 3 });
  check("R18: hasObject evita re-pedir lo ya registrado", c.objs.map((o) => o.objectId), [1]);
  // S4: la clave de cerrados es v2: lo que guarda app.js no se mezcla con la v1.
  const appSrc = fs.readFileSync(path.join(dir, "src", "app.js"), "utf8");
  const keyDefs = appSrc.match(/["']prefetch_done_prefixes_v2["']/g) || [];
  check("R18 S4: la clave v2 se define una sola vez en app.js", keyDefs.length, 1);
  check("R18 S4: app.js ya no usa la clave v1 como literal", /["']prefetch_done_prefixes["']/.test(appSrc), false);
  check("R18 S3: DB_VERSION 4 (gnat_history) con gnat_objects (keyPath objectId)", [/DB_VERSION\s*=\s*4\b/.test(appSrc), /createObjectStore\(\s*["']gnat_objects["']\s*,\s*\{\s*keyPath:\s*["']objectId["']/.test(appSrc)], [true, true]);
}
done();
