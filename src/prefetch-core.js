(() => {
  "use strict";

  // R11 — Núcleo puro de la precarga de postes. Script clásico: expone
  // window.__C_PREFETCH_CORE.createPrefetchCore(deps). Sin red ni DOM: todo lo externo
  // (búsqueda, geometría, guardado, reloj, espera, actividad del usuario) se inyecta.
  // El árbol de prefijos NO se reimplementa: lo aporta window.__C_ENUMERATE_CORE.
  const GEO_BATCH = 150;
  const USER_IDLE_MS = 3000;
  const POLL_MS = 500;
  const SEED_LEN = 4;
  // R16: un search/geo que falla NO detiene la corrida; su prefijo va a `diferidos` y se reintenta al
  // final (DEFER_PASSES pasadas, espera creciente). Solo MAX_CONSECUTIVE_FAILS fallos seguidos detienen.
  const MAX_CONSECUTIVE_FAILS = 10;
  const DEFER_PASSES = 2;
  // R20: al llegar a MAX_CONSECUTIVE_FAILS no se detiene: pausa larga y reintento. Solo se detiene si agota
  // todas las pausas (~1 h 5 min) sin ningún éxito entre medio.
  const COOLDOWN_S = [60, 120, 300, 300, 600, 600, 900, 900];
  const DEFER_WAIT_MS = 30000;
  const ALNUM = [..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  // R16 S1: raíces de la red completa de DOS caracteres (una consulta de un carácter bloquea al
  // servidor). Fase "F": F0..FZ. Fase "otras": el resto de iniciales A-Z (sin F) por 0-9A-Z.
  const ROOTS_F = ALNUM.map((c) => "F" + c);
  const ROOTS_OTHER = [..."ABCDEGHIJKLMNOPQRSTUVWXYZ"].flatMap((a) => ALNUM.map((c) => a + c));

  const createPrefetchCore = (deps) => {
    const tree = deps.enumerate || window.__C_ENUMERATE_CORE;
    let paused = false;
    let stopped = false;
    let running = false;
    let done = 0;
    const learned = new Set(); // caracteres no dígito vistos tras un dígito; compartido entre árboles
    let release = null; // R16 S3: liberador del wakeLock (inyectado, el núcleo no toca DOM)
    const stats = { cooldown: 0, noGeo: 0, dup: 0, notPole: 0, devices: 0, nonPrefix: 0, objects: 0, learned: [], phase: "", queries: 0, deferred: 0, failed: 0 };
    const acquireLock = async () => {
      if (release || !deps.wakeLock) return;
      try { release = (await deps.wakeLock.acquire()) || null; } catch { release = null; }
    };
    const releaseLock = () => { const r = release; release = null; if (r) { try { r(); } catch { /* sin efecto */ } } };

    // Acepta strings o pares {code, priority}. Mayor prioridad sale antes; dentro de la misma
    // prioridad se conserva el orden de entrada. Un prefijo repetido toma la mayor prioridad.
    const seedsFromCodes = (codes) => {
      const best = new Map(); // seed -> { priority, order }
      let order = 0;
      for (const c of codes || []) {
        const isPair = c && typeof c === "object";
        const code = String((isPair ? c.code : c) || "").trim().toUpperCase();
        if (code.length < SEED_LEN) continue;
        const priority = isPair ? Number(c.priority) || 0 : 0;
        const seed = code.slice(0, SEED_LEN);
        const cur = best.get(seed);
        if (!cur) best.set(seed, { priority, order: order++ });
        else if (priority > cur.priority) cur.priority = priority;
      }
      return [...best.entries()]
        .sort((a, b) => b[1].priority - a[1].priority || a[1].order - b[1].order)
        .map(([seed]) => seed);
    };

    // Puerta única antes de CADA consulta: espera mientras esté en pausa, el usuario
    // tenga una consulta en vuelo o haya actuado hace menos de USER_IDLE_MS.
    const turn = async () => {
      for (;;) {
        if (stopped) return false;
        if (!paused && !deps.userBusy() && deps.now() - deps.lastUserActivity() >= USER_IDLE_MS) return true;
        await deps.sleep(POLL_MS);
      }
    };

    const report = () => { if (deps.onProgress) deps.onProgress({ saved: done, running, paused, stats: { ...stats, learned: [...learned] } }); };

    const start = async (codes, opts = {}) => {
      if (running) return;
      running = true; stopped = false; paused = false;
      const savedCodes = new Set(); // códigos con poste ya encolado
      const seen = new Set(); // `${kind}:${objectId}` ya vistos en esta corrida
      // R14: prefijos ya cerrados (devolvieron menos de SEARCH_LIMIT filas) de corridas anteriores.
      let pending = [];
      const dirty = new Set(); // prefijos con descartes: no se dan por cerrados
      const closed = new Set(deps.loadClosed ? (await deps.loadClosed()) || [] : []);
      let deferred = []; // R16: prefijos cuya consulta falló; NO se cierran, se reintentan al final
      let failStreak = 0; let geoStreak = 0; let cooldowns = 0;
      const rest = async (ms) => { for (let t = 0; t < ms && !stopped; t += POLL_MS) await deps.sleep(POLL_MS); };
      const cool = async (what, e) => {
        cooldowns += 1;
        if (cooldowns > COOLDOWN_S.length) throw tooMany(what, e);
        stats.cooldown = cooldowns; report();
        await rest(COOLDOWN_S[cooldowns - 1] * 1000);
        failStreak = 0; geoStreak = 0;
      };
      const ok = () => { failStreak = 0; geoStreak = 0; cooldowns = 0; stats.cooldown = 0; };
      const tooMany = (what, e) => new Error(`${MAX_CONSECUTIVE_FAILS} fallos consecutivos de ${what} (sesión vencida o servidor caído): ${String(e?.message || e)}. Lo avanzado quedó guardado.`);
      // Solo con la cola de geometrías vacía: un prefijo no se da por cerrado con postes sin guardar.
      const persistClosed = async () => { if (!pending.length && deps.saveClosed) await deps.saveClosed([...closed].filter((p) => !dirty.has(p))); };
      report();

      const flush = async () => {
        while (pending.length && !stopped) {
          if (!(await turn())) return;
          const batch = pending.slice(0, GEO_BATCH); // se saca de la cola solo tras guardarlo
          let geos;
          try { geos = await deps.geo(batch.map((r) => r.geoId)); geoStreak = 0; cooldowns = 0; stats.cooldown = 0; }
          catch (e) {
            stats.failed += 1; geoStreak += 1;
            if (geoStreak >= MAX_CONSECUTIVE_FAILS) await cool("geometría", e);
            return false; // el lote sigue en la cola (no se cierra nada); se reintenta en el próximo flush
          }
          const byId = new Map((geos || []).map((g) => [g.id, g]));
          const objs = [];
          for (const r of batch) {
            const g = byId.get(r.geoId);
            const ll = g && g.lonlat;
            const hasGeo = Array.isArray(ll) && ll.length === 2 && Number.isFinite(ll[0]) && Number.isFinite(ll[1]);
            // R18: sin geometría se registra igual (geomType null); solo poste/aparato bloquean el cierre del prefijo.
            if (!hasGeo) { stats.noGeo += 1; if (r.kind !== "other") dirty.add(r.prefix); }
            objs.push({
              objectId: r.objectId, surrogateId: Number(r.row.surrogateId) || r.geoId, display: String(r.row.display || ""),
              code: String(r.row.code || "").toUpperCase(), kind: r.kind, prefix: r.prefix,
              geomType: hasGeo ? (g.geomType || "Point") : null, lonlat: hasGeo ? [ll[0], ll[1]] : null,
              row: r.row.raw !== undefined ? r.row.raw : r.row
            });
            if (!hasGeo || !r.catalog) continue;
            await deps.save({ ...r.row, kind: r.kind, lonlat: [ll[0], ll[1]] });
            if (r.kind === "device") stats.devices += 1; else done += 1; // `saved` = postes; aparatos aparte
          }
          if (deps.saveObjects) await deps.saveObjects(objs);
          else if (deps.saveObject) for (const o of objs) await deps.saveObject(o);
          stats.objects += objs.length;
          pending.splice(0, batch.length);
          report();
        }
        await persistClosed();
        return !pending.length;
      };

      // Recorre un árbol desde `seed`; devuelve false si se detuvo.
      const runSeed = async (seed, phase) => {
        stats.phase = phase;
        const st = tree.newState({ seed, adaptive: true, learned, ...(opts.full ? { maxQueries: Infinity } : {}) });
        let seenNonPrefix = 0;
        for (;;) {
          if (!(await turn())) return false;
          const prefix = tree.next(st);
          if (prefix === null) break;
          if (closed.has(prefix)) continue; // cerrado antes: sin hijos que abrir, sin consulta
          let rows;
          stats.queries += 1;
          try { rows = (await deps.search(prefix)) || []; ok(); }
          catch (e) {
            stats.failed += 1; failStreak += 1;
            deferred.push(prefix); stats.deferred = deferred.length;
            if (failStreak >= MAX_CONSECUTIVE_FAILS) await cool("búsqueda", e);
            report();
            continue;
          }
          tree.absorb(st, prefix, rows.map((r) => r.code));
          stats.nonPrefix += st.nonPrefix - seenNonPrefix; seenNonPrefix = st.nonPrefix;
          if (rows.length < tree.SEARCH_LIMIT) closed.add(prefix);
          for (const r of rows) {
            const code = String(r.code || "").toUpperCase();
            const geoId = Number(r.surrogateId || r.objectId);
            // R17: 'pole' | 'device' (aparato de apertura, comparte código con el poste) | 'other'.
            // Compat: sin `kind`, `pole === false` es 'other' y el resto 'pole'.
            const kind = r.kind || (r.pole === false ? "other" : "pole");
            if (kind === "other") stats.notPole += 1; // R18: se cuenta, pero YA no se descarta
            const objectId = Number(r.objectId) > 0 ? Number(r.objectId) : geoId;
            if (!(geoId > 0) || !(objectId > 0)) continue; // sin id no hay clave ni geometría que pedir
            if (kind !== "other" && !code) continue;
            // dup = el MISMO objeto visto otra vez (mismo objectId); un código puede tener un poste y varios aparatos.
            if (seen.has(objectId)) { stats.dup += 1; continue; }
            seen.add(objectId);
            // R18: todo se registra en gnat_objects; gnat_catalog (catálogo) sigue con sus reglas (un poste por código, sin pisar lo cacheado).
            let catalog = kind !== "other";
            if (kind === "pole") { if (savedCodes.has(code)) catalog = false; else savedCodes.add(code); }
            const cachedHit = catalog && Boolean(deps.has) && (await deps.has(code, { ...r, kind })); // R14
            if (cachedHit) catalog = false;
            // Ya registrado y sin nada que escribir en el catálogo: no se vuelve a pedir geometría.
            const registered = deps.hasObject ? Boolean(await deps.hasObject(objectId)) : cachedHit;
            if (registered && !catalog) continue;
            pending.push({ geoId, objectId, row: r, kind, prefix, catalog });
          }
          if (pending.length >= GEO_BATCH) await flush();
        }
        await flush();
        return !stopped;
      };

      try {
        await acquireLock();
        // Fases: proyecto (zona de trabajo) -> F0..FZ -> otras iniciales. Ninguna raíz de un carácter.
        const plan = seedsFromCodes(codes).map((seed) => ({ seed, phase: "proyecto" }));
        if (opts.full) {
          for (const seed of ROOTS_F) plan.push({ seed, phase: "F" });
          for (const seed of ROOTS_OTHER) plan.push({ seed, phase: "otras" });
        }
        for (const { seed, phase } of plan) if (!(await runSeed(seed, phase))) break;
        // Diferidos: se reintentan al final con espera creciente; los que sigan fallando quedan sin cerrar.
        for (let pass = 1; pass <= DEFER_PASSES && !stopped && deferred.length; pass += 1) {
          stats.phase = "diferidos";
          for (let waited = 0; waited < DEFER_WAIT_MS * pass && !stopped; waited += 5000) await deps.sleep(5000);
          const batch = deferred; deferred = []; stats.deferred = 0;
          for (const prefix of batch) { if (!(await runSeed(prefix, "diferidos"))) break; }
          stats.deferred = deferred.length; report();
        }
        // Geometrías que quedaron en cola por fallos: último intento (sin cerrar nada si siguen fallando).
        for (let n = 0; n < DEFER_PASSES && !stopped && pending.length; n += 1) await flush();
      } finally {
        await persistClosed();
        releaseLock();
        running = false;
        report();
      }
    };

    return {
      seedsFromCodes,
      start,
      pause() { paused = true; releaseLock(); report(); },
      resume() { paused = false; if (running) acquireLock(); report(); },
      stop() { stopped = true; },
      stats: () => ({ ...stats, learned: [...learned] }),
      isPaused: () => paused,
      isRunning: () => running,
      saved: () => done
    };
  };

  // R12 S4 — la zona de trabajo manda: los puntos de las zonas D/T/F se siembran primero.
  // `zoneIdsOf` es el predicado de zona del punto (getPointZoneIds), inyectado: sin segunda copia.
  const WORK_ZONES = ["D", "T", "F"];
  const prioritizeCodes = (points, getCode, zoneIdsOf) => (points || [])
    .map((f) => ({ code: String(getCode(f) || ""), priority: zoneIdsOf(f).some((z) => WORK_ZONES.includes(z)) ? 1 : 0 }))
    .filter((i) => i.code);

  // R17 S3 — fusión pura de una entrada precargada con lo ya guardado para el mismo código. La entrada
  // entrante la arma app.js con la forma de resolveCodeInGnat y `kind` ('pole' | 'device'); un aparato trae
  // su descriptor en incoming.devices[0]. Devuelve `existing` (misma referencia) si no hay nada que escribir.
  //   poste     : sin existente -> entrada; existente solo-aparatos (deviceOnly) -> el poste toma la base y se
  //               conservan devices/spans; existente ya resuelto -> no se pisa.
  //   aparato   : sin existente -> entrada deviceOnly (lonlat = el del primer aparato); existente -> se agrega a
  //               devices sin duplicar por objectId (si ya estaba sin coordenada, la recibe); resto intacto.
  const mergePrefetchEntry = (existing, incoming) => {
    const strip = ({ kind, ...entry }) => entry; // `kind` es del mensaje, no se guarda
    if (incoming.kind === "device") {
      if (!existing) return { ...strip(incoming), deviceOnly: true };
      const dev = (incoming.devices || [])[0];
      if (!dev) return existing;
      const list = Array.isArray(existing.devices) ? existing.devices : [];
      const at = list.findIndex((d) => Number(d.objectId) === Number(dev.objectId));
      if (at < 0) return { ...existing, devices: [...list, dev] };
      if (list[at].lonlat || !dev.lonlat) return existing;
      return { ...existing, devices: list.map((d, i) => (i === at ? { ...d, lonlat: dev.lonlat } : d)) };
    }
    if (!existing) return strip(incoming);
    if (existing.deviceOnly) return { ...strip(incoming), devices: existing.devices || [], spans: existing.spans || [] };
    return existing;
  };

  window.__C_PREFETCH_CORE = { createPrefetchCore, prioritizeCodes, mergePrefetchEntry };
})();
