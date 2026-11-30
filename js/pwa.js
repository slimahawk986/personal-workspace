// --- PWA LIFECYCLE START ---
function createUpdateNotice(registration) {
  if (document.getElementById("pwaUpdateNotice")) return;

  const notice = document.createElement("aside");
  notice.id = "pwaUpdateNotice";
  notice.className = "fixed bottom-4 left-4 z-[70] flex max-w-sm items-center gap-3 rounded-xl border border-[#37314f] bg-[#18152b] px-4 py-3 text-sm text-slate-100 shadow-xl";
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");

  const message = document.createElement("p");
  message.className = "flex-1";
  message.textContent = "A workspace update is ready.";

  const updateButton = document.createElement("button");
  updateButton.type = "button";
  updateButton.className = "shrink-0 rounded-lg bg-violet-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-violet-400 transition";
  updateButton.textContent = "Reload to update";
  updateButton.addEventListener("click", () => {
    const waitingWorker = registration.waiting;
    if (!waitingWorker) {
      window.location.reload();
      return;
    }
    reloadAfterUpdate = true;
    updateButton.disabled = true;
    updateButton.textContent = "Updating...";
    waitingWorker.postMessage({ type: "ACTIVATE_UPDATE" });
  });

  const dismissButton = document.createElement("button");
  dismissButton.type = "button";
  dismissButton.className = "shrink-0 rounded-md px-1.5 py-1 text-slate-400 hover:bg-[#201d36] hover:text-white transition";
  dismissButton.setAttribute("aria-label", "Dismiss update notice");
  dismissButton.textContent = "×";
  dismissButton.addEventListener("click", () => notice.remove());

  notice.append(message, updateButton, dismissButton);
  document.body.appendChild(notice);
}

let reloadAfterUpdate = false;

async function registerWorkspaceServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;

  try {
    const scriptUrl = new URL("../service-worker.js", import.meta.url);
    const scopeUrl = new URL("../", import.meta.url);
    const registration = await navigator.serviceWorker.register(scriptUrl.href, {
      scope: scopeUrl.href,
      updateViaCache: "none"
    });

    const showWaitingUpdate = () => createUpdateNotice(registration);
    if (registration.waiting && navigator.serviceWorker.controller) {
      showWaitingUpdate();
    }
    registration.addEventListener("updatefound", () => {
      const installingWorker = registration.installing;
      if (!installingWorker) return;
      installingWorker.addEventListener("statechange", () => {
        if (installingWorker.state === "installed" && navigator.serviceWorker.controller) {
          showWaitingUpdate();
        }
      });
    });

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloadAfterUpdate) window.location.reload();
    });

    registration.update().catch((error) => {
      console.warn("PWA update check will retry when the connection is available:", error);
    });
    window.addEventListener("online", () => {
      registration.update().catch((error) => {
        console.warn("PWA update check failed:", error);
      });
    });
  } catch (error) {
    console.warn("Offline app-shell registration is unavailable; online use is unaffected:", error);
  }
}

void registerWorkspaceServiceWorker();
// --- PWA LIFECYCLE END ---
