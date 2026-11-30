(() => {
  "use strict";

  // R8 — Núcleo de geometría. Las funciones que ya tienen cobertura en el arnés
  // (`null-geometry-check`) viven acá, fuera del IIFE de app.js. Es un script clásico
  // (sin import/export): expone una fábrica en window.__C_GEO_CORE, igual que
  // src/table-core.js expone window.__C_TABLE_CORE. app.js la invoca con el estado y
  // los helpers que antes cerraban sobre su IIFE, y recibe las funciones listas.
  const createGeoCore = (env) => {
    const {
      state,
      map,
      ol,
      getPointZoneIds,
      convexHullLonLat
    } = env;

    // R6.5 — Guardia única de geometría nula: devuelve las coordenadas o null. Ningún
    // llamador desreferencia `getGeometry().getCoordinates()` por su cuenta: los sitios
    // pasan por acá y saltan ante null en vez de lanzar.
    function getFeatureCoordinates(f) {
      const geometry = f && typeof f.getGeometry === "function" ? f.getGeometry() : null;
      return geometry ? geometry.getCoordinates() : null;
    }

    function getZoneRingLonLat(zoneId) {
      const z = state.zones.get(zoneId);
      if (!z) return null;
      if (Array.isArray(z.customRing) && z.customRing.length >= 3) {
        return z.customRing;
      }
      const proj = map.getView().getProjection();
      const zPts = state.points
        .filter(f => f.getGeometry() && getPointZoneIds(f).includes(zoneId))
        .map(f => ol.proj.toLonLat(f.getGeometry().getCoordinates(), proj));
      if (zPts.length < 3) return null;
      return convexHullLonLat(zPts);
    }

    return { getFeatureCoordinates, getZoneRingLonLat };
  };

  window.__C_GEO_CORE = { createGeoCore };
})();
