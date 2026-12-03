(() => {
  "use strict";

  // R22 / T22c — Historial de modificaciones. Funciones puras (la hora y el azar se inyectan);
  // el almacén en IndexedDB es otra tarea. Expone window.__C_HISTORY.
  const ORIGINS = ["user", "gnat", "import", "app"];
  let seq = 0;

  const isoOf = (at) => {
    const d = at instanceof Date ? at : at ? new Date(at) : new Date();
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  };
  const pad = (n) => String(n).padStart(2, "0");
  const randomNonce = () => Math.random().toString(36).slice(2, 8) + (++seq).toString(36);

  // ISO UTC -> "DD-MM-AAAA HH:MM" en hora local. Fecha inválida -> "".
  const formatDate = (iso) => {
    if (iso === null || iso === undefined || iso === "") return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return pad(d.getDate()) + "-" + pad(d.getMonth() + 1) + "-" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  };

  // Un pegado es un lote: quien pega pide UN batchId y se lo pasa a todas las entradas.
  const batchId = ({ kind = "batch", at, nonce } = {}) => {
    const iso = isoOf(at) || isoOf(null);
    return kind + "-" + iso.replace(/[^0-9]/g, "") + "-" + (nonce || randomNonce());
  };

  const makeEntry = ({ pointId, pointCode = "", field, before, after, origin, action, batchId: batch = "", reason = "", at, auto = false } = {}) => {
    if (!field) throw new Error("makeEntry: falta field");
    if (!ORIGINS.includes(origin)) throw new Error("makeEntry: origen inválido " + origin);
    const iso = isoOf(at);
    if (!iso) throw new Error("makeEntry: fecha inválida");
    return {
      id: "h-" + iso.replace(/[^0-9]/g, "") + "-" + randomNonce(),
      at: iso, pointId, pointCode, field, before, after, origin, action, batchId: batch, reason, auto: auto === true
    };
  };

  const norm = (v) => String(v ?? "").trim().toUpperCase();

  // Observación automática (marcada como tal) cuando cambia el código.
  const codeChangeObservation = (oldCode, newCode) => {
    const o = String(oldCode ?? "").trim();
    const n = String(newCode ?? "").trim();
    if (norm(o) === norm(n)) return null;
    let text;
    if (!o) text = "Código asignado: " + n;
    else if (!n) text = "Código quitado (era " + o + ")";
    else text = "Código cambiado: " + o + " → " + n;
    return { auto: true, kind: "code-change", text };
  };

  const same = (a, b) => JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

  // before/after: objetos campo→valor. meta: { pointId, pointCode, origin, action, batchId, at, reason }.
  // fields (opcional) restringe qué campos se comparan.
  const diffToEntries = ({ before = {}, after = {}, meta = {}, fields } = {}) => {
    const names = Array.isArray(fields) ? fields : [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])];
    const out = [];
    for (const field of names) {
      const b = before ? before[field] : undefined;
      const a = after ? after[field] : undefined;
      if (same(b, a)) continue;
      const entry = makeEntry({ ...meta, field, before: b ?? "", after: a ?? "" });
      if (field === "codigo") {
        const observation = codeChangeObservation(b, a);
        if (observation) entry.observation = observation;
      }
      out.push(entry);
    }
    return out;
  };

  // El motivo editable (S6): única forma de cambiar una entrada ya escrita. Devuelve una copia; recorta y limita.
  const MAX_REASON = 300;
  const withReason = (entry, reason) => ({ ...entry, reason: String(reason ?? "").trim().slice(0, MAX_REASON) });

  window.__C_HISTORY = { ORIGINS, makeEntry, formatDate, batchId, codeChangeObservation, diffToEntries, withReason };
})();
