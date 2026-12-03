// Chequeo de reconcile: carga los scripts clásicos en un vm (como table-core-check) y prueba por interfaz pública.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); };
const finish = () => {
  console.log(JSON.stringify({ modulo: "reconcile", checks: fail.length === 0 ? "ok" : "fail", fail }, null, 2));
  process.exit(fail.length === 0 ? 0 : 1);
};
const read = (p) => {
  try {
    return readFileSync(new URL(p, import.meta.url), "utf8");
  } catch (error) {
    fail.push("no se pudo leer " + p + ": " + error.code);
    finish();
  }
};
const ctx = vm.createContext({ console });
ctx.window = ctx;
ctx.globalThis = ctx;
for (const p of ["../../src/catalogs.js","../../src/reconcile-core.js"]) {
  try { vm.runInContext(read(p), ctx, { filename: p }); } catch (error) { fail.push("la carga de " + p + " tiró: " + error.message); finish(); }
}

const R = ctx.__C_RECONCILE;
ok(Boolean(R), "reconcile-core.js no dejó window.__C_RECONCILE");
if (!R) finish();

// Coordenadas inventadas. A latitud ~-45, 1e-5 grados de latitud ≈ 1.11 m.
const P = [-72.0, -45.0];
const north = (m) => [P[0], P[1] + m / 111195];

// --- decideCoordinate ---
let d = R.decideCoordinate({ userLonLat: P, gnatLonLat: north(0.5), confirmed: false });
ok(d.action === "adopt-gnat" && d.discrepancy === null, "0,5 m debe adoptar GNAT: " + JSON.stringify(d));
ok(Math.abs(d.distance - 0.5) < 0.05, "distancia 0,5 m = " + d.distance);
d = R.decideCoordinate({ userLonLat: P, gnatLonLat: P, confirmed: false });
ok(d.action === "adopt-gnat" && d.distance === 0, "coordenada idéntica debe adoptar GNAT");
d = R.decideCoordinate({ userLonLat: P, gnatLonLat: north(14), confirmed: false });
ok(d.action === "keep" && d.discrepancy && Math.abs(d.discrepancy.distance - 14) < 0.2, "14 m no mueve y deja discrepancia con distancia: " + JSON.stringify(d));
d = R.decideCoordinate({ userLonLat: P, gnatLonLat: north(1.5), confirmed: false });
ok(d.action === "keep" && d.discrepancy, "1,5 m (>1 m) no debe moverse solo");
d = R.decideCoordinate({ userLonLat: P, gnatLonLat: north(0.5), confirmed: true });
ok(d.action === "keep", "una coordenada confirmada no la mueve la sincronización ni a 0,5 m: " + JSON.stringify(d));
d = R.decideCoordinate({ userLonLat: P, gnatLonLat: north(40), confirmed: true });
ok(d.action === "keep" && d.discrepancy === null, "confirmada y lejana: sigue sin moverse ni reabrir discrepancia");
d = R.decideCoordinate({ userLonLat: null, gnatLonLat: P, confirmed: false });
ok(d.action === "adopt-gnat", "punto sin coordenada del usuario debe tomar la de GNAT");
d = R.decideCoordinate({ userLonLat: P, gnatLonLat: null, confirmed: false });
ok(d.action === "keep" && d.discrepancy === null, "sin coordenada de GNAT no se mueve nada");
d = R.decideCoordinate({ userLonLat: [NaN, 1], gnatLonLat: P, confirmed: false });
ok(d.action === "adopt-gnat", "coordenada de usuario no finita se trata como ausente");

// --- decideField ---
let f = R.decideField({ current: "", currentOrigin: "", gnatValue: "CORTACIRCUITO" });
ok(f.action === "adopt-gnat" && f.value === "CORTACIRCUITO", "vacío -> GNAT: " + JSON.stringify(f));
f = R.decideField({ current: null, currentOrigin: "user", gnatValue: "X" });
ok(f.action === "adopt-gnat", "null cuenta como vacío");
f = R.decideField({ current: "  abc ", currentOrigin: "user", gnatValue: "ABC" });
ok(f.action === "none", "igual (sin mayúsculas ni espacios) -> nada: " + JSON.stringify(f));
f = R.decideField({ current: "FUSIBLE", currentOrigin: "user", gnatValue: "SECCIONADOR" });
ok(f.action === "keep-user" && f.discrepancy && f.discrepancy.current === "FUSIBLE" && f.discrepancy.gnat === "SECCIONADOR", "editado por usuario y GNAT difiere -> mantiene y discrepancia: " + JSON.stringify(f));
f = R.decideField({ current: "FUSIBLE", currentOrigin: "gnat", gnatValue: "SECCIONADOR" });
ok(f.action === "update-gnat" && f.value === "SECCIONADOR", "origen GNAT y GNAT cambió -> actualiza: " + JSON.stringify(f));
f = R.decideField({ current: "FUSIBLE", currentOrigin: "", gnatValue: "SECCIONADOR" });
ok(f.action === "keep-user", "sin procedencia registrada no se pisa un dato existente");
f = R.decideField({ current: "FUSIBLE", currentOrigin: "gnat", gnatValue: "" });
ok(f.action === "none", "GNAT sin valor no borra el dato");
f = R.decideField({ current: "", currentOrigin: "", gnatValue: "" });
ok(f.action === "none", "ambos vacíos -> nada");

// --- verifyCode ---
const poles = [
  { code: "FZ0001", lonlat: P, adjacent: ["FZ0002"] },
  { code: "FZ0002", lonlat: north(40), adjacent: ["FZ0001", "FZ0003"] },
  { code: "FZ0003", lonlat: north(80), adjacent: ["FZ0002"] },
  { code: "SA0100", lonlat: north(500), adjacent: [] },
  { code: "E0200", lonlat: north(900), adjacent: [] }
];
let v = R.verifyCode({ code: "FZ0001", userLonLat: north(0.4), gnatPoles: poles });
ok(v.confirmed === true && v.method === "a" && v.alert === null, "(a) código en GNAT a <=1 m: " + JSON.stringify(v));
v = R.verifyCode({ code: "FZ0002", userLonLat: north(60), gnatPoles: poles });
ok(v.confirmed === false && v.probable === true && v.review === true && v.method === "b", "(b) existe pero lejos -> probable/revisar: " + JSON.stringify(v));
// (c) en 10 m hay 4 códigos y uno coincide
const crowd = [
  { code: "FZ0010", lonlat: north(3) }, { code: "FZ0011", lonlat: north(5) },
  { code: "FZ0012", lonlat: north(6) }, { code: "FZ0013", lonlat: north(8) }
];
v = R.verifyCode({ code: "FZ0012", userLonLat: P, gnatPoles: crowd });
ok(v.confirmed === true && v.method === "c", "(c) 4 candidatos en 10 m y uno coincide: " + JSON.stringify(v));
ok(Array.isArray(v.candidates) && v.candidates.length === 4, "(c) debe informar los candidatos: " + JSON.stringify(v.candidates));
v = R.verifyCode({ code: "FZ0013", userLonLat: P, gnatPoles: crowd, radiusM: 5 });
ok(v.confirmed === false && v.method !== "c", "(c) con radio 5 m el de 8 m no cuenta (radio configurable): " + JSON.stringify(v));
v = R.verifyCode({ code: "FZ0013", userLonLat: P, gnatPoles: [{ code: "FZ0013", lonlat: north(11) }] });
ok(v.method !== "c", "(c) a 11 m queda fuera del radio por defecto de 10 m");
ok(R.DEFAULT_RADIUS_M === 10, "radio por defecto = " + R.DEFAULT_RADIUS_M);
// (d) poste contiguo
v = R.verifyCode({ code: "FZ0002", userLonLat: north(400), gnatPoles: poles, neighbors: ["FZ0003"] });
ok(v.confirmed === true && v.method === "d", "(d) el contiguo ingresado coincide con el de GNAT: " + JSON.stringify(v));
v = R.verifyCode({ code: "FZ0002", userLonLat: north(400), gnatPoles: poles, neighbors: ["FZ0999"] });
ok(v.confirmed === false, "(d) contiguo que no coincide no confirma");
// OR: basta uno; guarda cuál; jerarquía a antes que c
v = R.verifyCode({ code: "FZ0001", userLonLat: P, gnatPoles: poles, neighbors: ["FZ0002"] });
ok(v.confirmed === true && v.method === "a" && v.alert === null, "a y d coinciden: gana a, sin alerta: " + JSON.stringify(v));
ok(v.methods && v.methods.a.ok === true && v.methods.d.ok === true, "debe informar el estado de cada método");
// contradicción: dos postes con el mismo código en GNAT; a/c confirman uno, d confirma el otro
const dup = [
  { code: "FZ0001", lonlat: P, adjacent: [] },
  { code: "FZ0001", lonlat: north(500), adjacent: ["FZ0777"] }
];
v = R.verifyCode({ code: "FZ0001", userLonLat: P, gnatPoles: dup, neighbors: ["FZ0777"] });
ok(v.confirmed === true && v.alert && v.alert.methods.includes("a") && v.alert.methods.includes("d"), "dos métodos que apuntan a postes distintos -> alerta: " + JSON.stringify(v.alert));
// prefijos
for (const [code, prefix] of [["FZ0001", "F"], ["SA0100", "SA"], ["E0200", "E"]]) {
  const r = R.verifyCode({ code, userLonLat: poles.find((p) => p.code === code).lonlat, gnatPoles: poles });
  ok(r.confirmed === true && r.method === "a" && r.prefix === prefix, code + ": prefijo " + r.prefix + " y confirma por a sin asumir F");
}
ok(R.prefixOf("X123") === null, "prefijo desconocido -> null, no se asume F");
ok(R.DEFAULT_PREFIX === "F", "prefijo por defecto F");
// sin evidencia
v = R.verifyCode({ code: "FZ9999", userLonLat: P, gnatPoles: poles });
ok(v.confirmed === false && v.method === null && v.probable === false, "código inexistente y sin candidato: no confirma: " + JSON.stringify(v));
v = R.verifyCode({ code: "FZ0001", userLonLat: null, gnatPoles: poles });
ok(v.confirmed === false && v.probable === true, "sin coordenada del usuario solo se puede decir que existe (probable)");
v = R.verifyCode({ code: "", userLonLat: P, gnatPoles: poles });
ok(v.confirmed === false, "código vacío no confirma");

// --- unicidad (S5) ---
const pts = [
  { id: 1, code: "FZ0001", tipo: "POSTE", lonlat: P },
  { id: 2, code: "fz0001 ", tipo: "POSTE", lonlat: north(30) },
  { id: 3, code: "FZ0001", tipo: "APERTURA", lonlat: P },
  { id: 4, code: "FZ0002", tipo: "POSTE", lonlat: north(40) },
  { id: 5, code: "", tipo: "POSTE" }, { id: 6, code: "", tipo: "POSTE" }
];
const dups = R.findDuplicatePoles(pts);
ok(dups.length === 1 && dups[0].code === "FZ0001" && dups[0].entries.map((e) => e.id).join() === "1,2", "dos postes con un código -> una alerta con ambos, la apertura no cuenta: " + JSON.stringify(dups));
ok(R.findDuplicatePoles(pts.filter((p) => p.id !== 2)).length === 0, "poste + apertura con el mismo código no es duplicado");

finish();
