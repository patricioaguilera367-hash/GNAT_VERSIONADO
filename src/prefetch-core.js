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

  const createPrefetchCore = (deps) => {
    const tree = deps.enumerate || window.__C_ENUMERATE_CORE;
    let paused = false;
    let stopped = false;
    let running = false;
    let done = 0;

    const seedsFromCodes = (codes) => {
      const out = [];
      const seen = new Set();
      for (const c of codes || []) {
        const code = String(c || "").trim().toUpperCase();
        if (code.length < SEED_LEN) continue;
        const seed = code.slice(0, SEED_LEN);
        if (seen.has(seed)) continue;
        seen.add(seed);
        out.push(seed);
      }
      return out;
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

    const report = () => { if (deps.onProgress) deps.onProgress({ saved: done, running, paused }); };

    const start = async (codes) => {
      if (running) return;
      running = true; stopped = false; paused = false;
      const savedCodes = new Set();
      let pending = [];
      report();

      const flush = async () => {
        while (pending.length && !stopped) {
          if (!(await turn())) return;
          const batch = pending.splice(0, GEO_BATCH);
          const geos = await deps.geo(batch.map((r) => r.geoId));
          const byId = new Map((geos || []).map((g) => [g.id, g.lonlat]));
          for (const r of batch) {
            const ll = byId.get(r.geoId);
            if (!Array.isArray(ll) || ll.length !== 2 || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) continue;
            await deps.save({ ...r.row, lonlat: [ll[0], ll[1]] });
            done += 1;
          }
          report();
        }
      };

      try {
        for (const seed of seedsFromCodes(codes)) {
          const st = tree.newState({ seed });
          for (;;) {
            if (!(await turn())) break;
            const prefix = tree.next(st);
            if (prefix === null) break;
            const rows = (await deps.search(prefix)) || [];
            tree.absorb(st, prefix, rows.map((r) => r.code));
            for (const r of rows) {
              const code = String(r.code || "").toUpperCase();
              const geoId = Number(r.surrogateId || r.objectId);
              if (r.pole === false || !code || savedCodes.has(code) || !(geoId > 0)) continue;
              savedCodes.add(code);
              pending.push({ geoId, row: r });
            }
            if (pending.length >= GEO_BATCH) await flush();
          }
          await flush();
          if (stopped) break;
        }
      } finally {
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
      isPaused: () => paused,
      isRunning: () => running,
      saved: () => done
    };
  };

  window.__C_PREFETCH_CORE = { createPrefetchCore };
})();
