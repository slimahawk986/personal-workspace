import {
  doc,
  getDoc,
  setDoc
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

export function initializeCloudSync({ auth, db, app }) {
  const cloudSyncBtn = document.getElementById("cloudSyncBtn");
  const cloudSyncDot = document.getElementById("cloudSyncDot");
  const cloudSyncLabel = document.getElementById("cloudSyncLabel");
  const cloudSyncStatusClasses = [
    "border-amber-500/40", "text-amber-700", "dark:text-amber-300",
    "border-emerald-500/40", "text-emerald-700", "dark:text-emerald-300",
    "border-rose-500/40", "text-rose-700", "dark:text-rose-300",
    "border-slate-700", "text-slate-200"
  ];
  let lastCloudSyncAt = null;
  let pendingLocalSync = false;
  let pendingLocalSyncUid = null;
  let localWorkspaceRevision = 0;
  let cloudLoadPending = false;
  let cloudSyncPromise = null;

  function setCloudSyncStatus(status, error = null) {
    if (!cloudSyncLabel || !cloudSyncDot || !cloudSyncBtn) {
      console.warn("Cloud sync status elements are unavailable.");
      return;
    }
    const statuses = {
      syncing: {
        label: "Syncing...",
        dotClass: "bg-amber-400 animate-pulse",
        buttonClasses: ["border-amber-500/40", "text-amber-700", "dark:text-amber-300"]
      },
      synced: {
        label: "Synced",
        dotClass: "bg-emerald-400",
        buttonClasses: ["border-emerald-500/40", "text-emerald-700", "dark:text-emerald-300"]
      },
      offline: {
        label: "Offline / Pending",
        dotClass: "bg-amber-400",
        buttonClasses: ["border-amber-500/40", "text-amber-700", "dark:text-amber-300"]
      },
      error: {
        label: "Sync Error",
        dotClass: "bg-rose-400",
        buttonClasses: ["border-rose-500/40", "text-rose-700", "dark:text-rose-300"]
      }
    };
    const display = statuses[status];
    cloudSyncLabel.textContent = display.label;
    cloudSyncDot.className = `h-2 w-2 rounded-full ${display.dotClass}`;
    cloudSyncBtn.classList.remove(...cloudSyncStatusClasses);
    cloudSyncBtn.classList.add(...display.buttonClasses);
    const lastSynced = lastCloudSyncAt
      ? lastCloudSyncAt.toLocaleString()
      : "Not synced yet";
    cloudSyncBtn.title = `${display.label}. Last synced: ${lastSynced}. Click to sync local workspace changes now.${error ? ` ${error.message || error}` : ""}`;
    cloudSyncBtn.setAttribute("aria-label", `${display.label}. Last synced: ${lastSynced}. Click to sync local workspace changes now.`);
  }

  function markCloudWorkspaceSynced(timestamp) {
    const parsedTimestamp = timestamp ? new Date(timestamp) : new Date();
    lastCloudSyncAt = Number.isNaN(parsedTimestamp.getTime()) ? new Date() : parsedTimestamp;
    setCloudSyncStatus("synced");
  }

  async function loadWorkspaceFromCloud(user) {
    const revisionAtLoadStart = localWorkspaceRevision;
    setCloudSyncStatus(navigator.onLine ? "syncing" : "offline");
    try {
      const snap = await getDoc(doc(db, "workspaces", user.uid));
      if (auth.currentUser?.uid !== user.uid) return;
      cloudLoadPending = false;
      if (pendingLocalSync && pendingLocalSyncUid !== user.uid) {
        pendingLocalSync = false;
        pendingLocalSyncUid = null;
      }
      if (
        localWorkspaceRevision !== revisionAtLoadStart ||
        (pendingLocalSync && pendingLocalSyncUid === user.uid)
      ) {
        await syncWorkspaceToCloud();
        return;
      }
      if (snap.exists() && snap.data()?.workspace) {
        const cloud = snap.data().workspace;
        const state = app.getState();
        if (Array.isArray(cloud.spaces)) {
          state.spaces = app.normalizeWorkspaceOrganizationFlags(cloud.spaces);
        }
        if (cloud.activeSpaceId !== undefined) state.activeSpaceId = cloud.activeSpaceId;
        if (cloud.customLinks) state.customLinks = app.normalizeCustomLinks(cloud.customLinks);
        if (cloud.filters) state.filters = { ...app.getEmptyState().filters, ...cloud.filters };
        localStorage.setItem(app.storageKey, JSON.stringify(state));
        app.renderAll();
        pendingLocalSync = false;
        pendingLocalSyncUid = null;
        markCloudWorkspaceSynced(snap.data()?.updatedAt);
      } else {
        await syncWorkspaceToCloud();
      }
    } catch (error) {
      cloudLoadPending = !navigator.onLine;
      setCloudSyncStatus(navigator.onLine ? "error" : "offline", error);
    }
  }

  async function syncWorkspaceToCloud() {
    const user = auth.currentUser;
    const state = app.getState();
    if (!user || !state) return;
    localWorkspaceRevision += 1;
    pendingLocalSync = true;
    pendingLocalSyncUid = user.uid;
    if (!navigator.onLine) {
      setCloudSyncStatus("offline");
      return;
    }
    if (cloudSyncPromise) {
      try {
        await cloudSyncPromise;
      } catch (error) {
        pendingLocalSync = true;
        pendingLocalSyncUid = user.uid;
        setCloudSyncStatus(navigator.onLine ? "error" : "offline", error);
      }
      return;
    }

    cloudSyncPromise = (async () => {
      while (pendingLocalSync && navigator.onLine && auth.currentUser?.uid === user.uid) {
        pendingLocalSync = false;
        const revisionBeingSynced = localWorkspaceRevision;
        const updatedAt = new Date().toISOString();
        const workspaceSnapshot = JSON.parse(JSON.stringify(app.getState()));
        const themeSnapshot = app.getTheme() || "light";
        setCloudSyncStatus("syncing");
        try {
          await setDoc(
            doc(db, "workspaces", user.uid),
            { workspace: workspaceSnapshot, theme: themeSnapshot, updatedAt },
            { merge: true }
          );
          if (!navigator.onLine) {
            pendingLocalSync = true;
            pendingLocalSyncUid = user.uid;
            setCloudSyncStatus("offline");
            break;
          }
          if (auth.currentUser?.uid !== user.uid) {
            pendingLocalSync = true;
            pendingLocalSyncUid = user.uid;
            break;
          }
          lastCloudSyncAt = new Date(updatedAt);
          if (revisionBeingSynced !== localWorkspaceRevision) pendingLocalSync = true;
          if (!pendingLocalSync) {
            pendingLocalSyncUid = null;
            setCloudSyncStatus("synced");
          }
        } catch (error) {
          pendingLocalSync = true;
          pendingLocalSyncUid = user.uid;
          setCloudSyncStatus(navigator.onLine ? "error" : "offline", error);
          break;
        }
      }
    })();

    try {
      await cloudSyncPromise;
    } catch (error) {
      pendingLocalSync = true;
      pendingLocalSyncUid = user.uid;
      setCloudSyncStatus(navigator.onLine ? "error" : "offline", error);
    } finally {
      cloudSyncPromise = null;
    }
  }

  app.syncWorkspaceToCloud = syncWorkspaceToCloud;
  window.syncWorkspaceToCloud = syncWorkspaceToCloud;

  cloudSyncBtn?.addEventListener("click", async () => {
    if (!auth.currentUser) return;
    if (!navigator.onLine) {
      pendingLocalSync = true;
      pendingLocalSyncUid = auth.currentUser.uid;
      setCloudSyncStatus("offline");
      return;
    }
    await syncWorkspaceToCloud();
  });

  window.addEventListener("offline", () => {
    if (auth.currentUser) setCloudSyncStatus("offline");
  });
  window.addEventListener("online", () => {
    if (!auth.currentUser) return;
    if (cloudLoadPending) {
      void loadWorkspaceFromCloud(auth.currentUser);
    } else if (pendingLocalSync) {
      void syncWorkspaceToCloud();
    }
  });

  function updateAuthVisibility(user) {
    cloudSyncBtn?.classList.toggle("hidden", !user);
    if (!user) cloudLoadPending = false;
  }

  return { loadWorkspaceFromCloud, updateAuthVisibility, syncWorkspaceToCloud };
}
