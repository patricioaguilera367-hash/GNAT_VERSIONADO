(() => {
  "use strict";

  // R22 / T22a — Política por campo de un punto. Es el único lugar que dice de qué clase es cada
  // campo, quién puede escribirlo y con qué regla de sincronización se reconcilia. Script clásico
  // sin dependencias: expone window.__C_FIELD_POLICY. El chequeo field-policy-check recorre app.js
  // y FALLA si algún f.set("campo" no tiene política acá.
  //
  // Clases:
  //   A  canónico de GNAT        — lo escribe la sincronización.
  //   B  asignaciones            — solo por acción de la app; la sincronización no las toca.
  //   C  libres                  — el usuario manda; la sincronización no las toca.
  //   H  derivado de GNAT pero llenado a mano (S3) — regla de campo: vacío→GNAT, usuario gana si difiere.
  //   D  derivadas (columnas)    — solo lectura, se calculan.
  // rule: "coordinate" (S2) | "field" (S3) | "none".
  const policy = (cls, type, reason, extra) => Object.freeze({
    cls, type, reason, rule: "none", readOnly: cls === "D", syncMayWrite: cls === "A" || cls === "H", codeChange: false, ...extra
  });

  const POLICY = Object.freeze({
    // A
    gnatMeta: policy("A", "object", "Metadatos de procedencia que trae GNAT."),
    syncStatus: policy("A", "string", "Estado de la última sincronización."),
    syncNote: policy("A", "string", "Nota que deja la sincronización."),
    sseeCode: policy("A", "string", "Código de subestación que informa GNAT; se llena a mano si GNAT no lo trae.", { rule: "field" }),
    geometry: policy("A", "array", "Coordenada del punto: GNAT manda a <= 1 m, sobre eso es discrepancia.", { rule: "coordinate" }),
    fieldMeta: policy("A", "object", "Procedencia de cada campo: { campo: { origin: user|gnat|import|app, at: ISO } }."),
    // B
    bloqueId: policy("B", "string", "Zona principal: se asigna por acción de la app.", { syncMayWrite: false }),
    bloques: policy("B", "array", "Zonas del punto: se asignan por acción de la app.", { syncMayWrite: false }),
    supervisorId: policy("B", "string", "Supervisor asignado: acción de la app.", { syncMayWrite: false }),
    estadoEjec: policy("B", "string", "Estado de ejecución: acción de la app.", { syncMayWrite: false }),
    tipo: policy("B", "string", "Tipo de punto: acción de la app.", { syncMayWrite: false }),
    aperturasIds: policy("B", "array", "Aperturas asociadas al poste: acción de la app.", { syncMayWrite: false }),
    // C
    coordConfirmed: policy("C", "boolean", "El usuario confirmó la coordenada del punto; la sincronización no la mueve."),
    numero: policy("C", "any", "Número libre del usuario."),
    observaciones: policy("C", "string", "Observaciones libres."),
    codigoTerreno: policy("C", "string", "Código de terreno libre."),
    colorPersonalizado: policy("C", "string", "Color elegido por el usuario."),
    codigo: policy("C", "string", "Código del punto; su cambio deja observación automática.", { codeChange: true }),
    rolPT: policy("C", "string", "Rol del PT, escrito a mano."),
    accionPT: policy("C", "string", "Acción del PT, escrita a mano."),
    esRemate: policy("C", "boolean", "Marca del usuario."),
    esIntermedio: policy("C", "boolean", "Marca del usuario."),
    // H (S3)
    proteccionTipo: policy("H", "string", "Se llena a mano pero viene de GNAT.", { rule: "field" }),
    tipoEquipo: policy("H", "string", "Se llena a mano pero viene de GNAT.", { rule: "field" }),
    eptTipo: policy("H", "string", "Se llena a mano pero viene de GNAT.", { rule: "field" }),
    // D
    zona: policy("D", "any", "Columna derivada de las zonas del punto."),
    sup: policy("D", "any", "Columna derivada del supervisor."),
    estado: policy("D", "any", "Columna derivada del estado de ejecución."),
    equipo: policy("D", "any", "Columna derivada del tipo de equipo."),
    dist: policy("D", "any", "Columna derivada de distancias."),
    coci: policy("D", "any", "Columna derivada de la cocina de la red.")
  });

  const policyOf = (field) => (Object.prototype.hasOwnProperty.call(POLICY, field) ? POLICY[field] : null);
  const classOf = (field) => policyOf(field)?.cls ?? null;
  const isReadOnly = (field) => policyOf(field)?.readOnly === true;

  const typeOk = (type, value) => {
    if (type === "any") return true;
    if (type === "array") return Array.isArray(value);
    if (type === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
    return typeof value === type;
  };

  // Devuelve { ok, reason }. El vacío (null/undefined/"") siempre es válido salvo en solo lectura.
  const validate = (field, value) => {
    const p = policyOf(field);
    if (!p) return { ok: false, reason: "el campo " + field + " no tiene política declarada" };
    if (p.readOnly) return { ok: false, reason: field + " es una columna derivada y es de solo lectura" };
    if (value === null || value === undefined || value === "") return { ok: true, reason: "" };
    if (!typeOk(p.type, value)) return { ok: false, reason: field + " debe ser " + p.type };
    return { ok: true, reason: "" };
  };

  window.__C_FIELD_POLICY = { POLICY, FIELDS: Object.keys(POLICY), policyOf, classOf, isReadOnly, validate };
})();
