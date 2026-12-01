/**
 * Prefix-tree enumeration over GNAT's `textual_search`.
 *
 * La lógica vive en src/enumerate-core.js (script clásico que carga la extensión).
 * Este módulo la lee y la evalúa para que el arnés y la página usen el MISMO código,
 * y re-exporta las mismas funciones.
 */
import fs from "node:fs";

const src = fs.readFileSync(new URL("../../src/enumerate-core.js", import.meta.url), "utf8");
const holder = {};
new Function("window", "globalThis", src)(holder, holder);
const core = holder.__C_ENUMERATE_CORE;

export const { SEARCH_LIMIT, DIGITS, newState, next, absorb, summarize } = core;
