export function initializeCloudSync({ auth, app, firestoreData }) {
  const SYNC_DEBOUNCE_MS = 800;
  const cloudSyncBtn = document.getElementById("cloudSyncBtn");
  const cloudSyncDot = document.getElementById("cloudSyncDot");
  const cloudSyncLabel = document.getElementById("cloudSyncLabel");
  const cloudSyncStatusClasses = [
    "border-amber-500/40", "text-amber-700", "dark:text-amber-300",
    "border-emerald-500/40", "text-emerald-700", "dark:text-emerald-300",
    "border-rose-500/40", "text-rose-700", "dark:text-rose-300",
    "border-slate-500/40", "text-slate-600", "dark:text-slate-300"
  ];
  let lastCloudSyncAt = null;
  let pendingLocalSync = false;
  let pendingLocalSyncUid = null;
  let localWorkspaceRevision = 0;
  let cloudLoadPending = false;
  let activeUid = null;
  let activeLoadRevision = 0;
  let workspaceUnsubscribe = null;
  let syncDebounceTimer = null;
  let isSyncing = false;
  let syncQueued = false;
  let activeSyncRevision = null;

  function setCloudSyncStatus(status, error = null, errorSource = null) {
    if (!cloudSyncLabel || !cloudSyncDot || !cloudSyncBtn) return;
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
        label: "Offline",
        dotClass: "bg-amber-400",
        buttonClasses: ["border-amber-500/40", "text-amber-700", "dark:text-amber-300"]
      },
      error: {
        dotClass: "bg-rose-400",
        buttonClasses: ["border-rose-500/40", "text-rose-700", "dark:text-rose-300"]
      }
    };
    const display = statuses[status] || statuses.syncing;
    const statusLabel = status === "error"
      ? `${errorSource || "workspace"}: ${error?.code || "unknown"}`
      : display.label;
    cloudSyncLabel.textContent = statusLabel;
    cloudSyncDot.className = `h-2 w-2 rounded-full ${display.dotClass}`;
    cloudSyncBtn.classList.remove(...cloudSyncStatusClasses);
    cloudSyncBtn.classList.add(...display.buttonClasses);
    const lastSynced = lastCloudSyncAt
      ? lastCloudSyncAt.toLocaleString()
      : "Not synced yet";
    cloudSyncBtn.title = `${statusLabel}. Last synced: ${lastSynced}.${error ? ` ${error.message || error}` : ""}`;
    cloudSyncBtn.setAttribute("aria-label", `${statusLabel}. Last synced: ${lastSynced}.`);
  }

  function reportSyncError(syncError, fallbackSource = "workspace") {
    const isContextualError = syncError?.syncError === true;
    const error = isContextualError ? syncError.error : syncError;
    const source = isContextualError ? syncError.source : fallbackSource;
    if (!syncError?.reported) {
      console.error("Firestore sync error", {
        collectionName: source,
        code: error?.code ?? null,
        message: error?.message ?? String(error),
        uid: auth.currentUser?.uid ?? null,
        error
      });
    }
    if (!error?.code) {
      setCloudSyncStatus(navigator.onLine ? "syncing" : "offline");
      return;
    }
    setCloudSyncStatus("error", error, source);
  }

  function parseSyncDate(value) {
    try {
      const date = value?.toDate ? value.toDate() : new Date(value);
      return Number.isNaN(date.getTime()) ? new Date() : date;
    } catch {
      return new Date();
    }
  }

  function markCloudWorkspaceSynced(timestamp) {
    lastCloudSyncAt = parseSyncDate(timestamp);
    setCloudSyncStatus("synced");
  }

  function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
    if (value && typeof value === "object") {
      return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
  }

  function applyCloudWorkspace(cloudData) {
    if (!cloudData?.workspace) return false;
    const current = app.getState();
    const empty = app.getEmptyState();
    const next = {
      ...current,
      spaces: cloudData.workspace.spaces,
      activeSpaceId: cloudData.workspace.activeSpaceId,
      customLinks: cloudData.workspace.customLinks,
      filters: { ...empty.filters, ...cloudData.workspace.filters }
    };
    const workspaceView = (state) => ({
      spaces: state.spaces,
      activeSpaceId: state.activeSpaceId,
      customLinks: state.customLinks,
      filters: state.filters
    });
    if (stableStringify(workspaceView(current)) === stableStringify(workspaceView(next))) {
      return false;
    }

    app.setState(next);
    try {
      localStorage.setItem(app.storageKey, JSON.stringify(next));
    } catch (error) {
      console.error("Could not cache the latest cloud workspace locally:", error);
      app.showToast("Cloud changes loaded, but could not be cached on this device.", "error");
    }
    app.renderAll();
    return true;
  }

  function updateStatusFromSnapshot(snapshot) {
    if (!navigator.onLine) {
      setCloudSyncStatus("offline");
    } else if (snapshot.hasPendingWrites || snapshot.fromCache || pendingLocalSync) {
      setCloudSyncStatus("syncing");
    } else {
      markCloudWorkspaceSynced(snapshot.updatedAt);
    }
  }

  function applyLiveSnapshot(snapshot, uid) {
    if (auth.currentUser?.uid !== uid || activeUid !== uid) return;
    updateStatusFromSnapshot(snapshot);
    if (snapshot.hasPendingWrites || pendingLocalSync || !snapshot.hasData) return;
    applyCloudWorkspace(snapshot);
  }

  function resetActiveWorkspaceSession() {
    const hadAuthenticatedWorkspace = Boolean(activeUid || workspaceUnsubscribe);
    activeLoadRevision += 1;
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
    syncQueued = false;
    const unsubscribe = workspaceUnsubscribe;
    workspaceUnsubscribe = null;
    unsubscribe?.();
    activeUid = null;
    cloudLoadPending = false;
    pendingLocalSync = false;
    pendingLocalSyncUid = null;
    lastCloudSyncAt = null;

    if (!hadAuthenticatedWorkspace) return;
    const emptyWorkspace = app.getEmptyState();
    app.setState(emptyWorkspace);
    try {
      localStorage.setItem(app.storageKey, JSON.stringify(emptyWorkspace));
    } catch (error) {
      console.error("Could not clear the previous local workspace:", error);
      app.showToast("The previous workspace could not be cleared from this device.", "error");
    }
    app.renderAll();
  }

  async function loadWorkspaceFromCloud(user) {
    const uid = user?.uid;
    if (!uid) {
      updateAuthVisibility(null);
      return;
    }
    if (auth.currentUser?.uid !== uid) return;
    if (activeUid === uid && workspaceUnsubscribe && !cloudLoadPending) return;

    if (activeUid && activeUid !== uid) {
      resetActiveWorkspaceSession();
    } else {
      workspaceUnsubscribe?.();
    }
    workspaceUnsubscribe = null;
    activeUid = uid;
    const loadRevision = ++activeLoadRevision;
    const localRevisionAtLoadStart = localWorkspaceRevision;
    cloudLoadPending = true;
    setCloudSyncStatus(navigator.onLine ? "syncing" : "offline");

    let latestSnapshot = null;
    let initialSnapshotsReady = false;
    let listenerFailed = false;
    let subscription;
    try {
      subscription = firestoreData.listen(
        uid,
        (snapshot) => {
          if (loadRevision !== activeLoadRevision || auth.currentUser?.uid !== uid) return;
          latestSnapshot = snapshot;
          if (initialSnapshotsReady) {
            applyLiveSnapshot(snapshot, uid);
          } else if (!navigator.onLine) {
            setCloudSyncStatus("offline");
          } else {
            setCloudSyncStatus("syncing");
          }
        },
        (errorContext) => {
          if (loadRevision !== activeLoadRevision || auth.currentUser?.uid !== uid) return;
          listenerFailed = true;
          cloudLoadPending = false;
          workspaceUnsubscribe?.();
          workspaceUnsubscribe = null;
          reportSyncError(errorContext);
        }
      );
      workspaceUnsubscribe = subscription.unsubscribe;
      const firstSnapshot = await subscription.ready;
      if (listenerFailed || loadRevision !== activeLoadRevision || auth.currentUser?.uid !== uid) return;
      initialSnapshotsReady = true;
      cloudLoadPending = false;
      const cloudData = latestSnapshot || firstSnapshot;
      const localChangedDuringLoad =
        localWorkspaceRevision !== localRevisionAtLoadStart ||
        (pendingLocalSync && pendingLocalSyncUid === uid);

      if (localChangedDuringLoad) {
        void syncWorkspaceToCloud();
      } else if (cloudData.hasData && cloudData.workspace) {
        applyCloudWorkspace(cloudData);
        if (cloudData.needsMigration) {
          pendingLocalSync = true;
          pendingLocalSyncUid = uid;
          void syncWorkspaceToCloud();
        } else {
          pendingLocalSync = false;
          pendingLocalSyncUid = null;
          updateStatusFromSnapshot(cloudData);
        }
      } else {
        pendingLocalSync = true;
        pendingLocalSyncUid = uid;
        void syncWorkspaceToCloud();
      }
    } catch (error) {
      if (loadRevision !== activeLoadRevision || auth.currentUser?.uid !== uid) return;
      cloudLoadPending = false;
      workspaceUnsubscribe?.();
      workspaceUnsubscribe = null;
      reportSyncError(error);
    }
  }

  function scheduleWorkspaceSync(delay = SYNC_DEBOUNCE_MS) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => {
      syncDebounceTimer = null;
      void flushWorkspaceToCloud();
    }, delay);
  }

  function syncWorkspaceToCloud() {
    const user = auth.currentUser;
    const state = app.getState();
    if (!user || !state) return Promise.resolve();

    localWorkspaceRevision += 1;
    pendingLocalSync = true;
    pendingLocalSyncUid = user.uid;
    if (cloudLoadPending) {
      setCloudSyncStatus(navigator.onLine ? "syncing" : "offline");
      return Promise.resolve();
    }

    setCloudSyncStatus(navigator.onLine ? "syncing" : "offline");
    scheduleWorkspaceSync();
    return Promise.resolve();
  }

  async function flushWorkspaceToCloud() {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
    if (isSyncing) {
      if (localWorkspaceRevision > activeSyncRevision) syncQueued = true;
      return Promise.resolve();
    }

    const user = auth.currentUser;
    const state = app.getState();
    if (!user || !state) return;
    if (cloudLoadPending) return;

    isSyncing = true;
    const revisionBeingSynced = localWorkspaceRevision;
    activeSyncRevision = revisionBeingSynced;
    const updatedAt = new Date().toISOString();
    try {
      const workspaceSnapshot = JSON.parse(JSON.stringify(state));
      const themeSnapshot = app.getTheme() || "light";
      setCloudSyncStatus(navigator.onLine ? "syncing" : "offline");
      await firestoreData.save(user.uid, workspaceSnapshot, themeSnapshot, updatedAt);
      if (auth.currentUser?.uid !== user.uid || revisionBeingSynced !== localWorkspaceRevision) return;
      pendingLocalSync = false;
      pendingLocalSyncUid = null;
      lastCloudSyncAt = new Date(updatedAt);
      setCloudSyncStatus(navigator.onLine ? "synced" : "offline");
    } catch (error) {
      if (auth.currentUser?.uid !== user.uid) return;
      pendingLocalSync = true;
      pendingLocalSyncUid = user.uid;
      reportSyncError(error);
    } finally {
      isSyncing = false;
      activeSyncRevision = null;
      if (syncQueued) {
        syncQueued = false;
        void flushWorkspaceToCloud();
      }
    }
  }

  app.syncWorkspaceToCloud = syncWorkspaceToCloud;
  window.syncWorkspaceToCloud = syncWorkspaceToCloud;

  cloudSyncBtn?.addEventListener("click", async () => {
    if (auth.currentUser) await flushWorkspaceToCloud();
  });

  window.addEventListener("offline", () => {
    if (auth.currentUser) setCloudSyncStatus("offline");
  });
  window.addEventListener("online", () => {
    if (auth.currentUser && pendingLocalSync && !cloudLoadPending) {
      void flushWorkspaceToCloud();
    }
  });

  function updateAuthVisibility(user) {
    const uid = user?.uid;
    cloudSyncBtn?.classList.toggle("hidden", !uid);
    if (uid) {
      if (activeUid && activeUid !== uid) resetActiveWorkspaceSession();
      return;
    }
    resetActiveWorkspaceSession();
  }

  return { loadWorkspaceFromCloud, updateAuthVisibility, syncWorkspaceToCloud };
}
