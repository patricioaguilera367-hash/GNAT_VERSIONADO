// R19 — Respaldo absoluto: núcleo puro (src/backup-core.js) y cableado estructural.
//
//   node tools/harness/backup-check.mjs [raíz-del-repo]
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer algo
// Carga el src/backup-core.js real (no reimplementa). Fixtures SINTÉTICOS: sin datos reales.
// El hash lo inyecta quien llama (app.js usa crypto.subtle; acá, node:crypto).
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const ROOT = path.resolve(process.argv[2] || ".");
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) { failures++; console.error(`ROJO: ${name}${detail ? ` — ${detail}` : ""}`); }
  else console.log(`ok   ${name}`);
};
// Un throw es una aserción fallida, no un crash: así el rojo es exit 1 y dice qué cayó.
const guard = async (name, fn) => {
  try { await fn(); } catch (e) { check(name, false, `lanzó ${e && e.message}`); }
};
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch { return null; } };
const sha256 = async (bytes) => createHash("sha256").update(bytes).digest("hex");

const coreSrc = read("src/backup-core.js");
let core = null;
let historyCore = null;
if (coreSrc == null) check("src/backup-core.js existe", false);
else {
  try {
    const win = {};
    // describeLastBackup delega el formato de fecha en history-core (único dueño).
    new Function("window", read("src/history-core.js"))(win);
    new Function("window", coreSrc)(win);
    core = win.__C_BACKUP_CORE || null;
    historyCore = win.__C_HISTORY || null;
  } catch (e) { check("src/backup-core.js carga", false, e.message); }
  check("expone __C_BACKUP_CORE", !!core);
}

// Registros sintéticos: anidados, unicode, null, números.
const synth = (i) => ({
  id: `R${String(i).padStart(6, "0")}`,
  n: i * 1.5 - 7,
  nombre: i % 3 === 0 ? `ñandú «${i}» 日本語 😀` : `item ${i}`,
  nada: null,
  anidado: { lista: [i, null, "x\ny\"z", { k: [true, false] }], vacio: {} }
});

if (core) {
  const decode = (u8) => new TextDecoder().decode(u8);
  const encode = (s) => new TextEncoder().encode(s);

  await guard("ida y vuelta de 10 000 registros", async () => {
    const files = new Map();
    const sp = core.createSplitter({ store: "demo", maxBytes: 64 * 1024 * 1024, sha256, writeFile: async (n, b) => { files.set(n, b); } });
    const N = 10000;
    for (let i = 0; i < N; i++) {
      const r = core.serializeRecord(synth(i), `R${i}`, true);
      if (!r.ok) throw new Error("serialize " + i);
      await sp.push(r.line);
    }
    const out = await sp.finish();
    check("una sola parte para 10 000 sintéticos", out.archivos.length === 1 && files.size === 1, `${out.archivos.length} archivos`);
    const entry = out.archivos[0];
    const bytes = files.get(entry.nombre);
    check("bytes y sha256 del archivo coinciden con la entrada", entry.bytes === bytes.length && entry.sha256 === createHash("sha256").update(bytes).digest("hex") && entry.lineas === N);
    const parsed = core.parseNdjson(decode(bytes), true);
    check("sin errores al parsear", parsed.errors.length === 0, JSON.stringify(parsed.errors.slice(0, 2)));
    let same = parsed.records.length === N;
    for (let i = 0; same && i < N; i++) same = JSON.stringify(parsed.records[i].value) === JSON.stringify(synth(i));
    check("10 000 registros vuelven idénticos", same);
  });

  await guard("almacén sin llave en línea guarda la llave", async () => {
    const r = core.serializeRecord({ a: 1 }, ["x", 2], false);
    const p = core.parseNdjson(r.line + "\n", false);
    check("llave fuera de línea viaja con el valor", p.errors.length === 0 && JSON.stringify(p.records[0]) === JSON.stringify({ value: { a: 1 }, key: ["x", 2] }), JSON.stringify(p));
  });

  await guard("no-JSON se omite sin fallar", async () => {
    class FakeHandle {}
    Object.defineProperty(FakeHandle.prototype, Symbol.toStringTag, { value: "FileSystemDirectoryHandle" });
    const h = core.serializeRecord({ key: "backupDirHandle", value: new FakeHandle() }, "backupDirHandle", true);
    check("handle omitido con motivo", h.ok === false && typeof h.motivo === "string" && h.motivo.length > 0, JSON.stringify(h));
    const cyc = {}; cyc.yo = cyc;
    check("ciclo omitido sin lanzar", core.serializeRecord(cyc, "c", true).ok === false);
    check("función omitida", core.serializeRecord({ f() {} }, "f", true).ok === false);
    check("NaN omitido (JSON lo volvería null en silencio)", core.serializeRecord({ x: NaN }, "n", true).ok === false);
  });

  await guard("línea corrupta detectada", async () => {
    const good = core.serializeRecord(synth(1), "a", true).line;
    const p = core.parseNdjson(`${good}\n{"id": "trunc\n${good}\n`, true);
    check("una línea corrupta, con su número", p.errors.length === 1 && p.errors[0].linea === 2 && p.records.length === 2, JSON.stringify(p.errors));
  });

  await guard("partición exacta en el borde (límite inyectable)", async () => {
    const line = JSON.stringify({ id: "abcdefgh" });
    const per = core.utf8Length(line) + 1;
    const run = async (maxBytes, count) => {
      const files = new Map();
      const sp = core.createSplitter({ store: "s", maxBytes, sha256, writeFile: async (n, b) => { files.set(n, b); } });
      for (let i = 0; i < count; i++) await sp.push(line);
      return { out: await sp.finish(), files };
    };
    const a = await run(per * 3, 3);
    check("3 líneas en límite exacto = 1 archivo de exactamente maxBytes", a.out.archivos.length === 1 && a.out.archivos[0].bytes === per * 3, JSON.stringify(a.out.archivos));
    const b = await run(per * 3, 4);
    check("la línea que excede abre otro archivo", b.out.archivos.length === 2 && b.out.archivos[0].lineas === 3 && b.out.archivos[1].lineas === 1, JSON.stringify(b.out.archivos));
    const c = await run(per * 3 - 1, 3);
    check("un byte menos de límite: 2 + 1", c.out.archivos.map((x) => x.lineas).join() === "2,1", c.out.archivos.map((x) => x.lineas).join());
    const uni = JSON.stringify({ id: "ñ😀" });
    const sp = core.createSplitter({ store: "u", maxBytes: 1000, sha256, writeFile: async () => {} });
    await sp.push(uni);
    const ou = await sp.finish();
    check("el tamaño cuenta bytes UTF-8, no caracteres", ou.archivos[0].bytes === encode(uni + "\n").length && ou.archivos[0].bytes > uni.length + 1);
    check("nombres de parte distintos", new Set(b.out.archivos.map((x) => x.nombre)).size === 2);
    const e = await run(100, 0);
    check("almacén vacío: ningún archivo", e.out.archivos.length === 0 && e.files.size === 0);
  });

  // Respaldo completo en memoria para probar manifest y verificación.
  const makeBackup = async (opts = {}) => {
    const files = new Map();
    const almacenes = {};
    for (const [store, n] of [["alfa", 50], ["beta", 7]]) {
      const sp = core.createSplitter({ store, maxBytes: 2000, sha256, writeFile: async (nm, b) => { files.set(nm, b); } });
      for (let i = 0; i < n; i++) await sp.push(core.serializeRecord(synth(i), `k${i}`, true).line);
      const { archivos } = await sp.finish();
      almacenes[store] = { cantidad: n, llaveEnLinea: true, archivos, omitidos: [] };
    }
    const manifest = await core.buildManifest({ appVersion: "9.9.9", dbName: "DB_SINTETICA", dbVersion: opts.dbVersion ?? 3, fecha: "2026-12-02T10:00:00.000Z", almacenes }, sha256);
    return { manifest, files };
  };
  const reader = (files) => async (n) => { const b = files.get(n); if (!b) throw new Error("falta " + n); return b; };
  const verifyAll = async (manifest, files, appDbVersion = 3, appStores = ["alfa", "beta"]) => {
    const m = await core.verifyManifest(manifest, { sha256, appDbVersion, appStores });
    if (!m.ok) return m;
    return core.verifyFiles(manifest, { readFile: reader(files), sha256 });
  };

  await guard("manifest: formato y verificación feliz", async () => {
    const { manifest, files } = await makeBackup();
    const keys = Object.keys(manifest);
    check("manifest trae versión, dbName, dbVersion, fecha, almacenes", ["appVersion", "dbName", "dbVersion", "fecha", "almacenes"].every((k) => keys.includes(k)), keys.join());
    check("manifest por almacén: cantidad, archivos, omitidos", ["cantidad", "archivos", "omitidos"].every((k) => k in manifest.almacenes.alfa));
    check("archivo del manifest: nombre, bytes, sha256, lineas", ["nombre", "bytes", "sha256", "lineas"].every((k) => k in manifest.almacenes.alfa.archivos[0]));
    check("alfa se partió en varias partes con límite chico", manifest.almacenes.alfa.archivos.length > 1);
    const r = await verifyAll(manifest, files);
    check("respaldo íntegro verifica", r.ok === true, JSON.stringify(r.errors));
    check("sobrevive a JSON.stringify/parse (se escribe a disco)", (await verifyAll(JSON.parse(JSON.stringify(manifest)), files)).ok === true);
  });

  await guard("manifest alterado o sha distinto rechazado", async () => {
    const { manifest, files } = await makeBackup();
    const clone = () => JSON.parse(JSON.stringify(manifest));
    let m = clone(); m.almacenes.alfa.cantidad += 1;
    check("cantidad alterada rechazada", (await verifyAll(m, files)).ok === false);
    m = clone(); m.appVersion = "0.0.1";
    check("campo alterado sin rehacer integridad rechazado", (await verifyAll(m, files)).ok === false);
    m = clone(); m.almacenes.alfa.archivos[0].sha256 = "0".repeat(64); delete m.integridad;
    check("sha256 distinto (aun sin integridad) rechazado", (await verifyAll(m, files)).ok === false);
    m = clone(); m.formato = "otra-cosa";
    check("formato desconocido rechazado", (await verifyAll(m, files)).ok === false);
    const n0 = manifest.almacenes.alfa.archivos[0].nombre;
    const f2 = new Map(files); const b = Uint8Array.from(f2.get(n0)); b[5] = b[5] === 97 ? 98 : 97; f2.set(n0, b);
    check("archivo con un byte cambiado rechazado (sha256)", (await verifyAll(manifest, f2)).ok === false);
    const f3 = new Map(files); f3.set(n0, f3.get(n0).slice(0, -3));
    check("archivo truncado rechazado (bytes)", (await verifyAll(manifest, f3)).ok === false);
    const f4 = new Map(files); f4.delete(n0);
    check("archivo faltante rechazado sin lanzar", (await verifyAll(manifest, f4)).ok === false);
    // Línea corrupta CON bytes y sha coherentes: sólo el parseo la atrapa.
    const bad = encode("{no es json}\n");
    const f5 = new Map(files); f5.set(n0, bad);
    const m5 = clone(); delete m5.integridad;
    const prev = m5.almacenes.alfa.archivos[0];
    m5.almacenes.alfa.archivos[0] = { nombre: n0, bytes: bad.length, sha256: await sha256(bad), lineas: 1 };
    m5.almacenes.alfa.cantidad += 1 - prev.lineas;
    const m5b = await core.buildManifest(m5, sha256);
    check("línea corrupta con hash coherente rechazada", (await verifyAll(m5b, f5)).ok === false);
    m = clone(); delete m.integridad; m.almacenes.alfa.archivos[0].nombre = "../fuera.ndjson";
    const mp = await core.buildManifest(m, sha256);
    check("nombre con ruta rechazado", (await core.verifyManifest(mp, { sha256, appDbVersion: 3, appStores: ["alfa", "beta"] })).ok === false);
  });

  await guard("dbVersion y almacenes", async () => {
    const mayor = await makeBackup({ dbVersion: 4 });
    const r = await verifyAll(mayor.manifest, mayor.files, 3);
    check("dbVersion del respaldo mayor que el de la app: rechazado", r.ok === false && /dbVersion/.test(JSON.stringify(r.errors)), JSON.stringify(r.errors));
    const igual = await makeBackup({ dbVersion: 3 });
    check("dbVersion igual: aceptado", (await verifyAll(igual.manifest, igual.files, 3)).ok === true);
    const menor = await makeBackup({ dbVersion: 2 });
    check("dbVersion menor: aceptado", (await verifyAll(menor.manifest, menor.files, 3)).ok === true);
    check("almacén que la app no tiene: rechazado antes de escribir", (await verifyAll(igual.manifest, igual.files, 3, ["alfa"])).ok === false);
  });

  await guard("nombre de carpeta y último respaldo", async () => {
    const nm = core.backupFolderName(new Date(2026, 11, 2, 9, 5));
    check("backupFolderName", nm === "gnat-respaldo-20261202-0905", nm);
    const d = core.describeLastBackup({ fecha: "2026-12-02T10:00:00.000Z", registros: 12345 });
    const expectedDate = historyCore.formatDate("2026-12-02T10:00:00.000Z");
    check("describeLastBackup nombra fecha (DD-MM-AAAA HH:MM, la de history-core) y registros", /^\d{2}-\d{2}-\d{4} \d{2}:\d{2} · /.test(d) && d.startsWith(expectedDate) && /12\D?345/.test(d) && !/UTC|T10:00/.test(d), d);
    check("describeLastBackup con fecha inválida no revienta", /desconocida/.test(core.describeLastBackup({ fecha: "no-es-fecha", registros: 1 })));
    check("backup-core.js no formatea fechas por su cuenta (usa history-core)", /__C_HISTORY/.test(coreSrc) && !/\.slice\(0, 16\)/.test(coreSrc));
    check("describeLastBackup sin respaldo", /ninguno/i.test(core.describeLastBackup(null)));
  });
  check("el núcleo no toca DOM, IndexedDB ni crypto", !/\b(document|indexedDB|crypto|showDirectoryPicker)\b/.test(coreSrc.replace(/\/\/.*$/gm, "")));
}

// --- estructural --------------------------------------------------------------------
const bg = read("src/background.js");
const app = read("src/app.js");
if (bg == null || app == null) { console.error("no se pudo leer src/"); process.exit(2); }
const idx = (n) => bg.indexOf(`"src/${n}.js"`);
check("background.js lista backup-core.js antes de app.js", idx("backup-core") > 0 && idx("backup-core") < idx("app"));
check("un solo punto de inyección de archivos", (bg.match(/files:\s*\[/g) || []).length === 1);
// R22 / T22d: el historial vive en su propio almacén y entra al respaldo SOLO por la enumeración dinámica.
check("la base crea el almacén gnat_history (entra al respaldo por objectStoreNames)", /createObjectStore\("gnat_history"/.test(app) && /DB_VERSION = 4;/.test(app));
check("el almacén gnat_history no se nombra dentro del bloque de respaldo", (() => { const x = app.indexOf("R19 BACKUP BEGIN"), y = app.indexOf("R19 BACKUP END"); return x > 0 && y > x && !app.slice(x, y).includes("gnat_history"); })());
check("el panel tiene «Exportar respaldo completo»", app.includes("Exportar respaldo completo"));
check("el panel tiene «Restaurar respaldo»", app.includes("Restaurar respaldo"));
check("app.js usa __C_BACKUP_CORE", app.includes("__C_BACKUP_CORE"));
check("el hash lo inyecta app.js con crypto.subtle", /crypto\.subtle\.digest\(\s*["']SHA-256["']/.test(app));
const STORES = ["projects", "settings", "gnat_catalog", "gnat_objects"];
const a = app.indexOf("R19 BACKUP BEGIN"), b = app.indexOf("R19 BACKUP END");
check("app.js delimita el bloque de respaldo", a > 0 && b > a);
if (a > 0 && b > a) {
  const block = app.slice(a, b);
  const hit = STORES.filter((n) => block.includes(n));
  check("la enumeración de almacenes es dinámica (objectStoreNames dentro del bloque)", block.includes("objectStoreNames"));
  check("ningún nombre de almacén copiado en el bloque de respaldo", hit.length === 0, hit.join());
  check("la restauración usa put por clave, sin borrar", /\.put\(/.test(block) && !/\.(clear|delete)\(/.test(block));
  check("la exportación avisa progreso y se puede cancelar", /cancel/i.test(block) && /Cancelar/.test(block));
  check("la escritura a carpeta reusa writeFileInDir", /writeFileInDir\(/.test(block) && (app.match(/function writeFileInDir/g) || []).length === 1);
}
check("createWritable sólo en writeFileInDir", (app.match(/createWritable\(/g) || []).length === 1);
if (coreSrc) check("backup-core.js no copia nombres de almacén", !STORES.some((n) => coreSrc.includes(n)));

// Los módulos puros se cargan en `window` (el documento de arriba); `w` es el iframe del mapa y NO los tiene.
check("app.js lee los módulos desde window, no desde el iframe (w.__C_*)", !/(^|[^A-Za-z0-9_$])w.__C_/.test(app || ""));

if (failures) { console.error(`\n${failures} falla(s)`); process.exit(1); }
console.log("\nbackup-check verde");
