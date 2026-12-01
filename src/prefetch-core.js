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
  const RETRIES = 3;
  const RETRY_WAIT_MS = 5000;
  // Raíces de la red completa: los 36 caracteres iniciales posibles (0-9, A-Z). El árbol adaptativo
  // abre en letras y dígitos mientras no haya aparecido un dígito (FBC, FAH, FT...).
  const ROOT_SEEDS = [..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

  const createPrefetchCore = (deps) => {
    const tree = deps.enumerate || window.__C_ENUMERATE_CORE;
    let paused = false;
    let stopped = false;
    let running = false;
    let done = 0;
    const learned = new Set(); // caracteres no dígito vistos tras un dígito; compartido entre árboles
    const stats = { noGeo: 0, dup: 0, notPole: 0, nonPrefix: 0, learned: [] };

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
      const savedCodes = new Set();
      // R14: prefijos ya cerrados (devolvieron menos de SEARCH_LIMIT filas) de corridas anteriores.
      let pending = [];
      const dirty = new Set(); // prefijos con descartes: no se dan por cerrados
      const closed = new Set(deps.loadClosed ? (await deps.loadClosed()) || [] : []);
      // Solo con la cola de geometrías vacía: un prefijo no se da por cerrado con postes sin guardar.
      const persistClosed = async () => { if (!pending.length && deps.saveClosed) await deps.saveClosed([...closed].filter((p) => !dirty.has(p))); };
      report();

      const flush = async () => {
        while (pending.length && !stopped) {
          if (!(await turn())) return;
          const batch = pending.slice(0, GEO_BATCH); // se saca de la cola solo tras guardarlo
          const geos = await deps.geo(batch.map((r) => r.geoId));
          const byId = new Map((geos || []).map((g) => [g.id, g.lonlat]));
          for (const r of batch) {
            const ll = byId.get(r.geoId);
            if (!Array.isArray(ll) || ll.length !== 2 || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) { stats.noGeo += 1; dirty.add(r.prefix); continue; }
            await deps.save({ ...r.row, lonlat: [ll[0], ll[1]] });
            done += 1;
          }
          pending.splice(0, batch.length);
          report();
        }
        await persistClosed();
      };

      try {
        // Modo red completa: primero lo del proyecto (la zona de trabajo manda), luego todas las raíces.
        const seeds = seedsFromCodes(codes);
        if (opts.full) for (const r of ROOT_SEEDS) if (!seeds.includes(r)) seeds.push(r);
        for (const seed of seeds) {
          const st = tree.newState({ seed, adaptive: true, learned, ...(opts.full ? { maxQueries: Infinity } : {}) });
          let seenNonPrefix = 0;
          for (;;) {
            if (!(await turn())) break;
            const prefix = tree.next(st);
            if (prefix === null) break;
            if (closed.has(prefix)) continue; // cerrado antes: sin hijos que abrir, sin consulta
            let rows;
            for (let attempt = 0; ; attempt += 1) {
              try { rows = (await deps.search(prefix)) || []; break; }
              catch (e) { if (attempt >= RETRIES) throw e; await deps.sleep(RETRY_WAIT_MS); if (!(await turn())) return; }
            }
            tree.absorb(st, prefix, rows.map((r) => r.code));
            stats.nonPrefix += st.nonPrefix - seenNonPrefix; seenNonPrefix = st.nonPrefix;
            if (rows.length < tree.SEARCH_LIMIT) closed.add(prefix);
            for (const r of rows) {
              const code = String(r.code || "").toUpperCase();
              const geoId = Number(r.surrogateId || r.objectId);
              if (r.pole === false) { stats.notPole += 1; continue; }
              if (savedCodes.has(code)) { stats.dup += 1; continue; }
              if (!code || !(geoId > 0)) continue;
              savedCodes.add(code);
              if (deps.has && (await deps.has(code))) continue; // R14: ya en caché, sin pedir geometría
              pending.push({ geoId, row: r, prefix });
            }
            if (pending.length >= GEO_BATCH) await flush();
          }
          await flush();
          if (stopped) break;
        }
      } finally {
        await persistClosed();
        running = false;
        report();
      }
    };

    return {
      seedsFromCodes,
      start,
      pause() { paused = true; report(); },
      resume() { paused = false; report(); },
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

  window.__C_PREFETCH_CORE = { createPrefetchCore, prioritizeCodes };
})();
