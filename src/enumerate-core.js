(() => {
  "use strict";

  // R11 — Único dueño del árbol de prefijos. Script clásico (sin import/export): expone
  // window.__C_ENUMERATE_CORE y también globalThis, para evaluarlo en Node (arnés).
  /**
   * Prefix-tree enumeration over GNAT's `textual_search`.
   *
   * Why a prefix tree: the endpoint returns at most SEARCH_LIMIT rows per query
   * and ignores paging (`start` returns the same page). A prefix that comes back
   * saturated may have more rows behind it, so it gets drilled one character
   * deeper; a prefix that comes back short is complete and its subtree is pruned.
   * The tree closes itself: it never needs to know how many codes exist.
   *
   * Pure logic only: no network, no DOM. The caller supplies what each prefix
   * returned.
   */

  /** Rows per query. The endpoint caps here and paging does not exist. */
  const SEARCH_LIMIT = 40;

  const DIGITS = '0123456789';
  const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  function newState({ seed, maxLength = 9, maxQueries = 5000, alphabet = DIGITS, adaptive = false, learned = new Set() } = {}) {
    if (!seed) throw new Error('seed prefix is required');
    return {
      seed,
      alphabet,
      adaptive,
      learned,
      nonPrefix: 0,
      maxLength,
      maxQueries,
      queue: [seed],
      asked: new Set(),
      found: new Set(),
      saturated: new Map(),
      truncated: [],
      queries: 0,
      stopped: null,
    };
  }

  /**
   * Hijos de un prefijo lleno. Fijo: `state.alphabet`. Adaptativo: antes del primer digito (zona
   * de letras: FBC, FAH, FT...) se abre con 0-9 y A-Z; despues de un digito, con digitos mas los
   * caracteres que ya aparecieron en los resultados (state.learned, compartido entre arboles).
   */
  function childAlphabet(state, prefix, codes) {
    if (!state.adaptive) return state.alphabet;
    for (const code of codes) {
      const c = String(code);
      if (c.startsWith(prefix) && c.length > prefix.length) {
        const ch = c[prefix.length];
        if (!/[0-9]/.test(ch) && /[A-Z0-9]/i.test(ch) && /\d/.test(prefix)) state.learned.add(ch.toUpperCase());
      }
    }
    if (!/\d/.test(prefix)) return ALNUM;
    return DIGITS + [...state.learned].join('');
  }

  /** Next prefix to query, or null when the tree is closed. */
  function next(state) {
    if (state.queries >= state.maxQueries) {
      state.stopped = 'max-queries';
      return null;
    }
    while (state.queue.length > 0) {
      const prefix = state.queue.shift();
      if (state.asked.has(prefix)) continue;
      state.asked.add(prefix);
      state.queries += 1;
      return prefix;
    }
    state.stopped = 'queue-empty';
    return null;
  }

  /**
   * Record what one prefix returned.
   *
   * Saturated means "the endpoint may be hiding rows behind the cap". At
   * maxLength a saturated prefix cannot be drilled further, so it is reported as
   * truncated instead of being silently trusted as complete.
   */
  function absorb(state, prefix, codes) {
    for (const code of codes) {
      state.found.add(code);
      if (!String(code).startsWith(prefix)) state.nonPrefix += 1;
    }
    const saturated = codes.length >= SEARCH_LIMIT;
    state.saturated.set(prefix, saturated);

    if (!saturated) return { saturated, drilled: false, truncated: false };
    if (prefix.length >= state.maxLength) {
      state.truncated.push(prefix);
      return { saturated, drilled: false, truncated: true };
    }
    for (const ch of childAlphabet(state, prefix, codes)) state.queue.push(prefix + ch);
    return { saturated, drilled: true, truncated: false };
  }

  function summarize(state) {
    return {
      seed: state.seed,
      queries: state.queries,
      codes: state.found.size,
      saturatedPrefixes: [...state.saturated.values()].filter(Boolean).length,
      truncatedPrefixes: state.truncated.length,
      stopped: state.stopped,
      complete: state.stopped === 'queue-empty' && state.truncated.length === 0,
    };
  }

  const api = { SEARCH_LIMIT, DIGITS, newState, next, absorb, summarize };
  const g = typeof window !== "undefined" ? window : globalThis;
  g.__C_ENUMERATE_CORE = api;
  globalThis.__C_ENUMERATE_CORE = api;
})();
