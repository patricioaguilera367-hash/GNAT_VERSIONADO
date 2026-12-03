// Launcher de Centrality V10: requiere clic del usuario en la pestaña activa.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id) return;
  try {
    const [inspection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: () => {
        const iframe = document.querySelector("iframe#content");
        if (!iframe) {
          return { status: "not_ready", message: "Abre el módulo Mapas en GNAT antes de iniciar Centrality Local." };
        }
        try {
          const w = iframe.contentWindow;
          if (!w?.webMap_?.map || !w?.ol) {
            return { status: "not_ready", message: "El mapa todavía no está listo. Espera a que cargue GNAT." };
          }
          if (typeof w.__centralityV10?.toggle === "function") {
            return { status: "running" };
          }
          return { status: "ready" };
        } catch (_) {
          return { status: "not_ready", message: "No se puede acceder al mapa dentro del iframe. Revisa la sesión de GNAT." };
        }
      }
    });

    const state = inspection?.result;
    if (state?.status === "running") {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        func: () => {
          const w = document.querySelector("iframe#content")?.contentWindow;
          w?.__centralityV10?.toggle?.();
        }
      });
      return;
    }
    if (state?.status === "ready") {
      // La versión sale del manifest (único dueño); se inyecta antes que los scripts.
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        func: (version) => { window.__C_VERSION = version; },
        args: [chrome.runtime.getManifest().version]
      });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        files: ["src/icons.js", "src/styles.js", "src/catalogs.js", "src/field-policy-core.js", "src/reconcile-core.js", "src/history-core.js", "src/review-core.js", "src/table-core.js", "src/table-view-core.js", "src/table-edit-core.js", "src/legend-core.js", "src/geo-core.js", "src/enumerate-core.js", "src/prefetch-core.js", "src/info-core.js", "src/patchnotes.js", "src/backup-core.js", "src/vendor-tabulator.js", "src/vendor-tabulator-css.js", "src/app.js"]
      });
      return;
    }
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: (message) => alert(message),
      args: [state?.message || "Abre el módulo Mapas de GNAT y vuelve a intentarlo."]
    });
  } catch (error) {
    console.warn("Centrality Local V10:", error?.message || String(error));
    try {
      await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#dc2626" });
      await chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
    } catch (_) {}
  }
});
