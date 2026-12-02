(() => {
  "use strict";

  // R21·C4 — Núcleo puro de la leyenda de colores: sin DOM ni estado de la app, evaluable en
  // Node. Expone window.__C_LEGEND_CORE. La regla de color NO se repite acá: quien dice de
  // qué color sale un punto es `getPointColor` (table-core), que se inyecta como `getColor`.
  // La leyenda sólo agrupa por ese color y le pone nombre desde el catálogo del modo activo,
  // así no puede discrepar de lo que se ve en el mapa.
  const LEGEND_MODES = ["normal", "plegada", "oculta"];
  const normalizeLegendMode = (m) => (LEGEND_MODES.includes(m) ? m : "normal");
  // El atajo `L` recorre los tres estados: normal → plegada → oculta → normal.
  const nextLegendMode = (m) => LEGEND_MODES[(LEGEND_MODES.indexOf(normalizeLegendMode(m)) + 1) % LEGEND_MODES.length];

  // features: los puntos que están en pantalla (ya filtrados).
  // catalog:  [{ label, color }] del modo activo, en el orden en que se muestran.
  // Devuelve [{ color, label, count }] sólo con los colores presentes (count > 0), en este orden:
  // los del catálogo, «Apertura», los colores sin nombre (por cantidad) y «sin asignar» al final.
  const buildLegend = ({ features, getColor, catalog, openingColor = null, openingLabel = "Apertura", unassignedColor, unassignedLabel }) => {
    const up = (c) => String(c || "").toUpperCase();
    const counts = new Map();
    for (const f of features) {
      const c = getColor(f);
      const k = up(c);
      const cur = counts.get(k);
      if (cur) cur.count++;
      else counts.set(k, { color: c, count: 1 });
    }
    const out = [];
    const emitted = new Set();
    const emit = (k, label) => {
      const hit = counts.get(k);
      if (!hit || emitted.has(k)) return;
      emitted.add(k);
      out.push({ color: hit.color, label, count: hit.count });
    };
    const unassignedKey = up(unassignedColor);
    const openingKey = openingColor ? up(openingColor) : null;
    // Varios elementos del catálogo pueden compartir color: una línea con todos sus nombres.
    const byColor = new Map();
    for (const item of catalog) {
      const k = up(item.color);
      if (!byColor.has(k)) byColor.set(k, []);
      if (!byColor.get(k).includes(item.label)) byColor.get(k).push(item.label);
    }
    for (const [k, labels] of byColor) emit(k, labels.join(" / "));
    if (openingKey) emit(openingKey, openingLabel);
    const rest = [...counts.keys()].filter((k) => !emitted.has(k) && k !== unassignedKey)
      .sort((a, b) => counts.get(b).count - counts.get(a).count || (a < b ? -1 : 1));
    for (const k of rest) emit(k, k);
    emit(unassignedKey, unassignedLabel);
    return out;
  };

  window.__C_LEGEND_CORE = { LEGEND_MODES, normalizeLegendMode, nextLegendMode, buildLegend };
})();
