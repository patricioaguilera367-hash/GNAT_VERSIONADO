// Chequeo de field-policy: carga los scripts clásicos en un vm (como table-core-check) y prueba por interfaz pública.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); };
const finish = () => {
  console.log(JSON.stringify({ modulo: "field-policy", checks: fail.length === 0 ? "ok" : "fail", fail }, null, 2));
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
for (const p of ["../../src/field-policy-core.js"]) {
  try { vm.runInContext(read(p), ctx, { filename: p }); } catch (error) { fail.push("la carga de " + p + " tiró: " + error.message); finish(); }
}

const FP = ctx.__C_FIELD_POLICY;
ok(Boolean(FP), "field-policy-core.js no dejó window.__C_FIELD_POLICY");
if (!FP) finish();

// Clases acordadas (T22a): A canónico GNAT, B asignaciones, C libres, D derivadas.
const expectClass = {
  A: ["gnatMeta", "syncStatus", "syncNote", "sseeCode", "geometry", "fieldMeta"],
  B: ["bloqueId", "bloques", "supervisorId", "estadoEjec", "tipo", "aperturasIds"],
  C: ["coordConfirmed", "numero", "observaciones", "codigoTerreno", "colorPersonalizado", "codigo", "rolPT", "accionPT", "esRemate", "esIntermedio"],
  H: ["proteccionTipo", "tipoEquipo", "eptTipo"],
  D: ["zona", "sup", "estado", "equipo", "dist", "coci"]
};
for (const [cls, fields] of Object.entries(expectClass)) {
  for (const f of fields) ok(FP.classOf(f) === cls, "classOf(" + f + ") = " + FP.classOf(f) + ", se esperaba " + cls);
}
for (const f of expectClass.D) ok(FP.isReadOnly(f) === true, f + " es derivada y debe ser de solo lectura");
for (const f of [...expectClass.A, ...expectClass.B, ...expectClass.C, ...expectClass.H]) ok(FP.isReadOnly(f) === false, f + " no debe ser de solo lectura");

// S3: los que se llenan a mano pero vienen de GNAT se reconcilian por campo; la coordenada, por distancia.
for (const f of ["proteccionTipo", "tipoEquipo", "eptTipo", "sseeCode"]) ok(FP.policyOf(f)?.rule === "field", f + " debe reconciliarse con la regla de campo");
ok(FP.policyOf("geometry")?.rule === "coordinate", "geometry debe reconciliarse con la regla de coordenada");
// B solo cambia por acción de la app: la sincronización no los toca.
for (const f of expectClass.B) ok(FP.policyOf(f)?.syncMayWrite === false, f + " no debe poder escribirlo la sincronización");
ok(FP.policyOf("codigo")?.codeChange === true, "codigo debe marcar que su cambio genera observación automática");

// Desconocidos y validación.
ok(FP.classOf("campoInventado") === null, "un campo sin política debe dar null");
ok(FP.policyOf("campoInventado") === null, "policyOf de campo sin política debe dar null");
ok(FP.validate("esRemate", true).ok === true, "esRemate booleano debe validar");
const bad = FP.validate("esRemate", "si");
ok(bad.ok === false && typeof bad.reason === "string" && bad.reason.length > 0, "esRemate texto debe rechazarse con razón");
ok(FP.validate("bloques", ["z1"]).ok === true && FP.validate("bloques", "z1").ok === false, "bloques debe ser lista");
const ro = FP.validate("zona", "Z1");
ok(ro.ok === false && /derivad/i.test(ro.reason), "escribir una derivada debe rechazarse diciendo que es derivada: " + ro.reason);
ok(FP.validate("observaciones", "").ok === true, "un vacío es válido en un campo libre");
ok(FP.validate("campoInventado", 1).ok === false, "validar un campo sin política debe rechazar");

// Cobertura contra app.js: todo .set("campo" debe tener política. Se prueba la función con una fuente
// sintética (debe fallar) y con app.js real (debe pasar solo si se declararon todos).
const SET_RE = /\.set\("([A-Za-z_][A-Za-z0-9_]*)"/g;
const setFields = (source) => [...new Set([...source.matchAll(SET_RE)].map((m) => m[1]))];
const undeclared = (source) => setFields(source).filter((f) => FP.policyOf(f) === null);

const synthetic = 'f.set("numero", 1); f.set("campoNuevoSinPolitica", 2);';
ok(JSON.stringify(undeclared(synthetic)) === JSON.stringify(["campoNuevoSinPolitica"]), "el detector debe señalar el campo sin política en una fuente sintética: " + JSON.stringify(undeclared(synthetic)));
ok(setFields("sin nada").length === 0, "una fuente sin .set no debe producir campos");

const app = read("../../src/app.js");
const found = setFields(app);
ok(found.length > 10, "el recorrido de app.js encontró solo " + found.length + " campos: el patrón no funciona");
const missing = undeclared(app);
ok(missing.length === 0, "campos que app.js escribe con .set sin política declarada: " + missing.join(", "));

finish();
