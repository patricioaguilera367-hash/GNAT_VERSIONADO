(() => {
  "use strict";

  // R22 / T22b — Qué dato manda. Funciones puras, sin estado. La distancia la calcula
  // haversineMeters de src/catalogs.js (único dueño); este módulo se carga después de catalogs.js
  // y la resuelve al llamar. Expone window.__C_RECONCILE.
  const ADOPT_THRESHOLD_M = 1;
  const DEFAULT_RADIUS_M = 10;
  const DEFAULT_PREFIX = "F";
  // Orden: el más largo primero, para que "SA" no se lea como otra cosa.
  const KNOWN_PREFIXES = ["SA", "E", "F"];

  const distance = (a, b) => window.__C_CATALOGS.haversineMeters(a, b);
  const validLL = (ll) => Array.isArray(ll) && ll.length >= 2 && Number.isFinite(ll[0]) && Number.isFinite(ll[1]);
  const norm = (v) => String(v ?? "").trim().toUpperCase();
  const isEmpty = (v) => v === null || v === undefined || String(v).trim() === "";

  // S2. confirmed: el usuario ya validó su coordenada; la sincronización no la mueve.
  const decideCoordinate = ({ userLonLat, gnatLonLat, confirmed } = {}) => {
    if (!validLL(gnatLonLat)) return { action: "keep", distance: null, discrepancy: null };
    if (!validLL(userLonLat)) return { action: "adopt-gnat", distance: null, discrepancy: null };
    const d = distance(userLonLat, gnatLonLat);
    if (confirmed) return { action: "keep", distance: d, discrepancy: null };
    if (d <= ADOPT_THRESHOLD_M) return { action: "adopt-gnat", distance: d, discrepancy: null };
    return { action: "keep", distance: d, discrepancy: { kind: "coordenada", distance: d } };
  };

  // S3. currentOrigin: "user" | "gnat" | "import" | "" (sin registro). Sin registro de que el valor
  // vino de GNAT, se lo trata como del usuario: nunca se pisa un dato sin saber de dónde salió.
  const decideField = ({ current, currentOrigin, gnatValue } = {}) => {
    if (isEmpty(gnatValue)) return { action: "none" };
    if (isEmpty(current)) return { action: "adopt-gnat", value: gnatValue };
    if (norm(current) === norm(gnatValue)) return { action: "none" };
    if (currentOrigin === "gnat") return { action: "update-gnat", value: gnatValue };
    return { action: "keep-user", discrepancy: { kind: "campo", current, gnat: gnatValue } };
  };

  const prefixOf = (code) => {
    const c = norm(code);
    return KNOWN_PREFIXES.find((p) => c.startsWith(p)) || null;
  };

  // S4. Métodos de tipo OR en jerarquía a, (b: solo probable), c, d. Basta uno; se informa cuál.
  // evidence: { code, userLonLat, gnatPoles: [{code, lonlat, adjacent?}], neighbors?: [code], radiusM? }
  const verifyCode = (evidence = {}) => {
    const code = norm(evidence.code);
    const radius = Number.isFinite(evidence.radiusM) ? evidence.radiusM : DEFAULT_RADIUS_M;
    const poles = Array.isArray(evidence.gnatPoles) ? evidence.gnatPoles : [];
    const neighbors = (Array.isArray(evidence.neighbors) ? evidence.neighbors : []).map(norm).filter(Boolean);
    const user = validLL(evidence.userLonLat) ? evidence.userLonLat : null;
    const prefix = prefixOf(code);
    const methods = { a: { ok: false }, b: { ok: false }, c: { ok: false }, d: { ok: false } };
    const result = { confirmed: false, method: null, probable: false, review: false, alert: null, prefix, candidates: [], methods };
    if (!code) return result;

    const same = poles.filter((p) => norm(p.code) === code && validLL(p.lonlat));
    const withDist = same.map((p) => ({ pole: p, distance: user ? distance(user, p.lonlat) : null }));
    const nearestSame = user ? withDist.slice().sort((x, y) => x.distance - y.distance)[0] : null;

    if (nearestSame && nearestSame.distance <= ADOPT_THRESHOLD_M) {
      methods.a = { ok: true, distance: nearestSame.distance, lonlat: nearestSame.pole.lonlat };
    } else if (same.length > 0) {
      methods.b = { ok: true, distance: nearestSame ? nearestSame.distance : null, lonlat: (nearestSame || withDist[0]).pole.lonlat };
    }

    if (user) {
      result.candidates = poles
        .filter((p) => validLL(p.lonlat))
        .map((p) => ({ code: p.code, distance: distance(user, p.lonlat) }))
        .filter((c) => c.distance <= radius)
        .sort((x, y) => x.distance - y.distance);
      const hit = withDist.filter((x) => x.distance <= radius).sort((x, y) => x.distance - y.distance)[0];
      if (hit) methods.c = { ok: true, distance: hit.distance, lonlat: hit.pole.lonlat };
    }

    if (neighbors.length > 0) {
      const hit = same.find((p) => (p.adjacent || []).map(norm).some((n) => neighbors.includes(n)));
      if (hit) methods.d = { ok: true, lonlat: hit.lonlat };
    }

    const confirming = ["a", "c", "d"].filter((m) => methods[m].ok);
    if (confirming.length > 0) {
      result.confirmed = true;
      result.method = confirming[0];
      // Contradicción: dos métodos confirmantes apuntan a postes distintos de GNAT.
      const lonlats = confirming.map((m) => methods[m].lonlat);
      const clash = confirming.filter((m) => distance(methods[m].lonlat, lonlats[0]) > ADOPT_THRESHOLD_M);
      if (clash.length > 0) {
        result.alert = { kind: "contradiccion", methods: confirming, message: "los métodos " + confirming.join(" y ") + " apuntan a postes distintos de GNAT" };
      }
    } else if (methods.b.ok) {
      result.probable = true;
      result.review = true;
      result.method = "b";
    }
    return result;
  };

  // S5. Un solo POSTE por código; los aparatos de apertura pueden repetir el código de su poste.
  // points: [{id, code, tipo, lonlat?}]. Devuelve [{code, entries}] con los postes repetidos.
  const findDuplicatePoles = (points) => {
    const groups = new Map();
    for (const p of Array.isArray(points) ? points : []) {
      if (p.tipo === "APERTURA") continue;
      const key = norm(p.code);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
    return [...groups].filter(([, entries]) => entries.length > 1).map(([code, entries]) => ({ code, entries }));
  };

  window.__C_RECONCILE = {
    ADOPT_THRESHOLD_M, DEFAULT_RADIUS_M, DEFAULT_PREFIX, KNOWN_PREFIXES,
    decideCoordinate, decideField, verifyCode, prefixOf, findDuplicatePoles
  };
})();
