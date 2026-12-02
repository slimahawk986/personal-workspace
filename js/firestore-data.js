import {
  collection,
  doc,
  onSnapshot as firestoreOnSnapshot,
  query,
  where,
  writeBatch
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const DATA_SCHEMA_VERSION = 1;
const COLLECTION_NAMES = ["subjects", "assessments", "tasks", "studyItems"];
const MAX_BATCH_OPERATIONS = 450;
const MAX_CONCURRENT_BATCH_COMMITS = 4;
const MAX_BATCH_COMMIT_RETRIES = 2;
const RETRYABLE_BATCH_ERROR_CODES = new Set([
  "aborted",
  "deadline-exceeded",
  "internal",
  "unavailable"
]);
const LEGACY_WORKSPACE_DOCUMENT_LIMIT_BYTES = 900_000;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function timestampValue(value) {
  const timestamp = value?.toDate
    ? value.toDate().getTime()
    : value
      ? new Date(value).getTime()
      : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function decodeDocumentId(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function safeDocumentId(value, fallback) {
  const id = String(value || fallback).trim();
  return encodeURIComponent(id || fallback);
}

export function createFirestoreDataLayer({ db, auth, app }) {
  const WATCH_KEYS = ["user", "legacy", ...COLLECTION_NAMES];
  let cachedUid = null;
  let cachedSnapshots = null;

  async function commitBatchWithRetry(operations, source, uid) {
    for (let attempt = 0; ; attempt += 1) {
      if (auth.currentUser?.uid !== uid) {
        throw {
          syncError: true,
          source,
          error: new Error("The signed-in account changed during a Firestore write.")
        };
      }

      const batch = writeBatch(db);
      operations.forEach(({ type, ref, data, options }) => {
        if (type === "delete") batch.delete(ref);
        else if (options) batch.set(ref, data, options);
        else batch.set(ref, data);
      });

      try {
        await batch.commit();
        return;
      } catch (error) {
        if (attempt >= MAX_BATCH_COMMIT_RETRIES || !RETRYABLE_BATCH_ERROR_CODES.has(error?.code)) {
          throw { syncError: true, source, error };
        }
        const delay = 200 * (2 ** attempt) + Math.floor(Math.random() * 100);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  async function commitBatchesInBoundedGroups(tasks, uid) {
    for (let offset = 0; offset < tasks.length; offset += MAX_CONCURRENT_BATCH_COMMITS) {
      const group = tasks.slice(offset, offset + MAX_CONCURRENT_BATCH_COMMITS);
      const results = await Promise.allSettled(
        group.map(({ operations, source }) => commitBatchWithRetry(operations, source, uid))
      );
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
    }
  }

  function normalizeSpaces(rawSpaces) {
    const spaces = (Array.isArray(rawSpaces) ? rawSpaces : [])
      .filter(isRecord)
      .map((space, spaceIndex) => {
        const id = String(space.id || `subject-${spaceIndex + 1}`);
        return {
          ...space,
          id,
          title: String(space.title || "Untitled Subject").trim(),
          categories: (Array.isArray(space.categories) ? space.categories : [])
            .filter(isRecord)
            .map((category, index) => ({
              ...category,
              id: String(category.id || `${id}-module-${index + 1}`)
            })),
          tasks: (Array.isArray(space.tasks) ? space.tasks : [])
            .filter(isRecord)
            .map((task, index) => ({
              ...task,
              id: String(task.id || `${id}-task-${index + 1}`)
            })),
          logs: (Array.isArray(space.logs) ? space.logs : [])
            .filter(isRecord)
            .map((entry, index) => ({
              ...entry,
              id: String(entry.id || `${id}-log-${index + 1}`)
            }))
        };
      });
    return app.normalizeWorkspaceOrganizationFlags(spaces);
  }

  function normalizeWorkspace(workspace) {
    const empty = app.getEmptyState();
    const source = isRecord(workspace) ? workspace : {};
    const spaces = normalizeSpaces(source.spaces);
    return {
      ...empty,
      ...source,
      spaces,
      activeSpaceId: spaces.some((space) => space.id === source.activeSpaceId)
        ? source.activeSpaceId
        : (spaces[0]?.id || null),
      customLinks: app.normalizeCustomLinks(source.customLinks),
      filters: { ...empty.filters, ...(isRecord(source.filters) ? source.filters : {}) }
    };
  }

  function buildCollectionData(workspace, uid) {
    const normalized = normalizeWorkspace(workspace);
    const desired = Object.fromEntries(COLLECTION_NAMES.map((name) => [name, new Map()]));
    const put = (collectionName, key, data) => {
      desired[collectionName].set(safeDocumentId(key, `${collectionName}-item`), data);
    };

    normalized.spaces.forEach((space, spaceIndex) => {
      const subjectId = String(space.id || `subject-${spaceIndex + 1}`);
      const subject = { ...space };
      delete subject.assessments;
      delete subject.tasks;
      delete subject.categories;
      delete subject.logs;
      delete subject.scratchpad;
      delete subject.references;
      put("subjects", subjectId, { ...subject, id: subjectId, userId: uid, sortOrder: spaceIndex });

      space.assessments.forEach((assessment, index) => {
        const id = String(assessment.id || `${subjectId}-assessment-${index + 1}`);
        put("assessments", `${subjectId}::${id}`, {
          ...assessment,
          id,
          subjectId,
          userId: uid,
          sortOrder: index
        });
      });
      space.tasks.forEach((task, index) => {
        const id = String(task.id || `${subjectId}-task-${index + 1}`);
        put("tasks", `${subjectId}::${id}`, { ...task, id, subjectId, sortOrder: index });
      });

      const addStudyItem = (kind, itemId, payload, sortOrder = 0) => {
        put("studyItems", `${subjectId}::${kind}::${itemId}`, {
          subjectId,
          kind,
          itemId: String(itemId),
          sortOrder,
          payload
        });
      };
      space.categories.forEach((category, index) => {
        addStudyItem("module", category.id || `${subjectId}-module-${index + 1}`, category, index);
      });
      addStudyItem("scratchpad", "scratchpad", String(space.scratchpad || ""));
      space.references.forEach((reference, index) => {
        addStudyItem("reference", reference.id || `${subjectId}-reference-${index + 1}`, reference, index);
      });
      space.logs.forEach((entry, index) => {
        addStudyItem("log", entry.id || `${subjectId}-log-${index + 1}`, entry, index);
      });
    });

    return { normalized, desired };
  }

  function hydrateWorkspace(collections, metadata) {
    const rawSpaces = collections.subjects.docs.map((snapshot) => {
      const data = snapshot.data();
      return {
        ...data,
        id: String(data.id || decodeDocumentId(snapshot.id)),
        assessments: [],
        tasks: [],
        categories: [],
        logs: [],
        references: [],
        scratchpad: ""
      };
    });
    rawSpaces.sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
    rawSpaces.forEach((space) => delete space.sortOrder);
    const spacesById = new Map(rawSpaces.map((space) => [space.id, space]));

    for (const snapshot of collections.assessments.docs) {
      const data = snapshot.data();
      if (!isRecord(data)) continue;
      const space = spacesById.get(String(data.subjectId || ""));
      if (!space) continue;
      const { subjectId, sortOrder, ...assessment } = data;
      space.assessments.push({
        ...assessment,
        id: String(assessment.id || snapshot.id),
        sortOrder: Number(sortOrder) || 0
      });
    }

    for (const snapshot of collections.tasks.docs) {
      const data = snapshot.data();
      if (!isRecord(data)) continue;
      const space = spacesById.get(String(data.subjectId || ""));
      if (!space) continue;
      const { subjectId, sortOrder, ...task } = data;
      space.tasks.push({
        ...task,
        id: String(task.id || snapshot.id),
        sortOrder: Number(sortOrder) || 0
      });
    }

    for (const snapshot of collections.studyItems.docs) {
      const data = snapshot.data();
      if (!isRecord(data)) continue;
      const space = spacesById.get(String(data.subjectId || ""));
      if (!space) continue;
      const itemId = String(data.itemId || snapshot.id);
      if (data.kind === "module" && isRecord(data.payload)) {
        space.categories.push({
          ...data.payload,
          id: String(data.payload.id || itemId),
          sortOrder: Number(data.sortOrder) || 0
        });
      } else if (data.kind === "scratchpad") {
        space.scratchpad = typeof data.payload === "string" ? data.payload : "";
      } else if (data.kind === "reference" && isRecord(data.payload)) {
        space.references.push({
          ...data.payload,
          id: String(data.payload.id || itemId),
          sortOrder: Number(data.sortOrder) || 0
        });
      } else if (data.kind === "log" && isRecord(data.payload)) {
        space.logs.push({
          ...data.payload,
          id: String(data.payload.id || itemId),
          sortOrder: Number(data.sortOrder) || 0
        });
      }
    }

    rawSpaces.forEach((space) => {
      for (const key of ["assessments", "tasks", "categories", "references", "logs"]) {
        space[key].sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
        space[key].forEach((item) => delete item.sortOrder);
      }
    });

    return normalizeWorkspace({
      spaces: rawSpaces,
      activeSpaceId: metadata.activeSpaceId,
      customLinks: metadata.customLinks,
      filters: metadata.filters
    });
  }

  function workspaceFromSnapshots(snapshots) {
    const userSnapshot = snapshots.user;
    const legacySnapshot = snapshots.legacy;
    const metadata = userSnapshot.exists() ? userSnapshot.data() : {};
    const legacy = legacySnapshot.exists() ? legacySnapshot.data() : null;
    const legacyWorkspace = isRecord(legacy?.workspace) ? legacy.workspace : null;
    const collections = Object.fromEntries(
      COLLECTION_NAMES.map((name) => [name, snapshots[name]])
    );
    const hasSchemaMarker = Number(metadata.workspaceSchemaVersion) >= DATA_SCHEMA_VERSION;
    const hasCollectionData = COLLECTION_NAMES.some((name) => !collections[name].empty);
    const legacyIsNewer = Boolean(
      legacyWorkspace &&
      timestampValue(legacy.updatedAt) > timestampValue(metadata.updatedAt)
    );
    const hasData = Boolean(legacyWorkspace || hasSchemaMarker || hasCollectionData);
    const snapshotMetadata = Object.values(snapshots).map((snapshot) => snapshot.metadata);

    let workspace = null;
    let needsMigration = false;
    if (hasSchemaMarker && !legacyIsNewer) {
      workspace = hydrateWorkspace(collections, metadata);
    } else if (legacyWorkspace && (!hasSchemaMarker || legacyIsNewer)) {
      workspace = normalizeWorkspace(legacyWorkspace);
      needsMigration = true;
    } else if (hasCollectionData) {
      workspace = hydrateWorkspace(collections, metadata);
      needsMigration = true;
    }

    return {
      workspace,
      theme: legacyIsNewer && legacy?.theme ? legacy.theme : (metadata.theme || legacy?.theme || "light"),
      updatedAt: legacyIsNewer ? legacy?.updatedAt : metadata.updatedAt || legacy?.updatedAt,
      needsMigration,
      hasData,
      hasPendingWrites: snapshotMetadata.some((item) => item?.hasPendingWrites),
      fromCache: snapshotMetadata.some((item) => item?.fromCache)
    };
  }

  function listen(uid, onChange, onError) {
    if (!uid || auth.currentUser?.uid !== uid) {
      throw new Error("Cannot listen to workspace data for a user who is not signed in.");
    }

    let active = true;
    let readySettled = false;
    const snapshots = {};
    const unsubscribeFunctions = [];
    let subjectQueryAttached = false;
    let subjectMigrationUnsubscribe = null;
    let subjectMigrationSnapshot = null;
    let subjectMigrationInProgress = false;
    let resolveReady;
    let rejectReady;
    const ready = new Promise((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });

    const recordSnapshot = (key, snapshot) => {
      if (!active || auth.currentUser?.uid !== uid) return;
      snapshots[key] = snapshot;
      if (!WATCH_KEYS.every((watchKey) => snapshots[watchKey])) return;

      cachedUid = uid;
      cachedSnapshots = { ...snapshots };
      const workspaceSnapshot = workspaceFromSnapshots(cachedSnapshots);
      onChange(workspaceSnapshot);
      if (!readySettled) {
        readySettled = true;
        resolveReady(workspaceSnapshot);
      }
    };

    const handleError = (source, error) => {
      if (!active) return;
      active = false;
      unsubscribeFunctions.forEach((unsubscribe) => unsubscribe());
      if (cachedUid === uid) {
        cachedUid = null;
        cachedSnapshots = null;
      }
      const errorContext = { syncError: true, source, error, reported: true };
      console.error("Firestore onSnapshot error", {
        collectionName: source,
        code: error?.code ?? null,
        message: error?.message ?? String(error),
        uid: auth.currentUser?.uid ?? null,
        error
      });
      if (!readySettled) {
        readySettled = true;
        rejectReady(errorContext);
      } else {
        onError(errorContext);
      }
    };

    const watch = (key, reference, source = key) => {
      unsubscribeFunctions.push(
        firestoreOnSnapshot(
          reference,
          { includeMetadataChanges: true },
          (snapshot) => recordSnapshot(key, snapshot),
          (error) => handleError(source, error)
        )
      );
    };

    const watchFilteredSubjects = () => {
      if (!active || subjectQueryAttached || auth.currentUser?.uid !== uid) return;
      subjectQueryAttached = true;
      const subjectsQuery = query(
        collection(db, "users", uid, "subjects"),
        where("userId", "==", uid)
      );
      watch("subjects", subjectsQuery, "subjects");
    };

    const migrateAndWatchSubjects = (initialSnapshot) => {
      if (subjectMigrationInProgress || !active) return;
      subjectMigrationInProgress = true;
      let snapshot = initialSnapshot;

      while (snapshot && active && auth.currentUser?.uid === uid) {
        subjectMigrationSnapshot = null;
        const missingOwnership = snapshot.docs.filter(
          (subjectSnapshot) => subjectSnapshot.data().userId !== uid
        );

        const migrationBatches = [];
        for (let offset = 0; offset < missingOwnership.length; offset += MAX_BATCH_OPERATIONS) {
          migrationBatches.push({
            source: "subjects",
            operations: missingOwnership
              .slice(offset, offset + MAX_BATCH_OPERATIONS)
              .map((subjectSnapshot) => ({
                type: "set",
                ref: subjectSnapshot.ref,
                data: { userId: uid },
                options: { merge: true }
              }))
          });
        }
        if (migrationBatches.length) {
          void commitBatchesInBoundedGroups(migrationBatches, uid).catch((error) =>
            handleError("subjects", error?.syncError ? error.error : error)
          );
        }

        watchFilteredSubjects();
        if (!snapshot.metadata.fromCache && missingOwnership.length === 0) {
          subjectMigrationUnsubscribe?.();
          subjectMigrationUnsubscribe = null;
        }

        snapshot = subjectMigrationSnapshot;
      }

      subjectMigrationInProgress = false;
      if (subjectMigrationSnapshot && active) {
        migrateAndWatchSubjects(subjectMigrationSnapshot);
      }
    };

    watch("user", doc(db, "users", uid), "users");
    watch("legacy", doc(db, "workspaces", uid), "workspaces");
    COLLECTION_NAMES.filter((name) => name !== "subjects").forEach((name) => {
      watch(name, collection(db, "users", uid, name));
    });
    // Backfill legacy docs in this user's path before relying on the filtered listener.
    subjectMigrationUnsubscribe = firestoreOnSnapshot(
      collection(db, "users", uid, "subjects"),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!active || auth.currentUser?.uid !== uid) return;
        subjectMigrationSnapshot = snapshot;
        if (!subjectMigrationInProgress) migrateAndWatchSubjects(snapshot);
      },
      (error) => handleError("subjects", error)
    );
    unsubscribeFunctions.push(() => subjectMigrationUnsubscribe?.());

    return {
      ready,
      unsubscribe() {
        active = false;
        unsubscribeFunctions.forEach((unsubscribe) => unsubscribe());
        if (!readySettled) {
          readySettled = true;
          rejectReady(new Error("Workspace listener stopped before initial sync completed."));
        }
        if (cachedUid === uid) {
          cachedUid = null;
          cachedSnapshots = null;
        }
      }
    };
  }

  async function save(uid, workspace, theme, updatedAt) {
    if (!uid || auth.currentUser?.uid !== uid) {
      throw new Error("Cannot save workspace data for a user who is not signed in.");
    }
    const { normalized, desired } = buildCollectionData(workspace, uid);
    const existing = cachedUid === uid ? cachedSnapshots : null;

    const operations = [];
    for (const name of COLLECTION_NAMES) {
      const collectionRef = collection(db, "users", uid, name);
      const desiredItems = desired[name];
      const existingDocs = existing?.[name]?.docs || [];
      const existingById = new Map(existingDocs.map((snapshot) => [snapshot.id, snapshot]));
      for (const [documentId, data] of desiredItems) {
        const existingSnapshot = existingById.get(documentId);
        const serializedData = JSON.parse(JSON.stringify(data));
        if (!existingSnapshot || stableStringify(existingSnapshot.data()) !== stableStringify(serializedData)) {
          operations.push({
            type: "set",
            ref: doc(collectionRef, documentId),
            data: serializedData,
            source: name
          });
        }
      }
      for (const snapshot of existingDocs) {
        if (!desiredItems.has(snapshot.id)) {
          operations.push({ type: "delete", ref: snapshot.ref, source: name });
        }
      }
    }

    const batchTasks = [];
    for (const name of COLLECTION_NAMES) {
      const sourceOperations = operations.filter((operation) => operation.source === name);
      for (let offset = 0; offset < sourceOperations.length; offset += MAX_BATCH_OPERATIONS) {
        if (auth.currentUser?.uid !== uid) return;
        batchTasks.push({
          source: name,
          operations: sourceOperations.slice(offset, offset + MAX_BATCH_OPERATIONS)
        });
      }
    }
    if (auth.currentUser?.uid !== uid) return;

    const workspaceSnapshot = JSON.parse(JSON.stringify(normalized));
    batchTasks.push({
      source: "users",
      operations: [{
        type: "set",
        ref: doc(db, "users", uid),
        data: {
          workspaceSchemaVersion: DATA_SCHEMA_VERSION,
          activeSpaceId: normalized.activeSpaceId,
          customLinks: normalized.customLinks,
          filters: normalized.filters,
          theme: theme || "light",
          updatedAt
        },
        options: { merge: true }
      }]
    });
    const legacySnapshot = { workspace: workspaceSnapshot, theme: theme || "light", updatedAt };
    const legacySnapshotSize = new TextEncoder().encode(JSON.stringify(legacySnapshot)).byteLength;
    if (legacySnapshotSize <= LEGACY_WORKSPACE_DOCUMENT_LIMIT_BYTES) {
      batchTasks.push({
        source: "workspaces",
        operations: [{
          type: "set",
          ref: doc(db, "workspaces", uid),
          data: legacySnapshot,
          options: { merge: true }
        }]
      });
    }
    await commitBatchesInBoundedGroups(batchTasks, uid);
  }

  async function snapshotUserData(uid) {
    if (!uid || auth.currentUser?.uid !== uid) {
      throw new Error("Cannot read workspace data for a user who is not signed in.");
    }
    if (cachedUid !== uid || !cachedSnapshots) {
      throw new Error("Workspace data is still loading. Please try again in a moment.");
    }
    return {
      userDocument: cachedSnapshots.user.exists() ? cachedSnapshots.user.data() : null,
      legacyDocument: cachedSnapshots.legacy.exists() ? cachedSnapshots.legacy.data() : null,
      collections: Object.fromEntries(COLLECTION_NAMES.map((name) => [
        name,
        cachedSnapshots[name].docs.map((snapshot) => ({
          id: snapshot.id,
          data: snapshot.data()
        }))
      ]))
    };
  }

  async function deleteUserData(uid, snapshot) {
    if (!uid || auth.currentUser?.uid !== uid) {
      throw new Error("Cannot delete workspace data for a user who is not signed in.");
    }
    const operations = [];
    for (const name of COLLECTION_NAMES) {
      const collectionRef = collection(db, "users", uid, name);
      for (const item of snapshot.collections[name]) {
        operations.push({ type: "delete", ref: doc(collectionRef, item.id) });
      }
    }
    operations.push(
      { type: "delete", ref: doc(db, "users", uid) },
      { type: "delete", ref: doc(db, "workspaces", uid) }
    );

    for (let offset = 0; offset < operations.length; offset += MAX_BATCH_OPERATIONS) {
      if (auth.currentUser?.uid !== uid) {
        throw new Error("The signed-in account changed while workspace data was being deleted.");
      }
      const batch = writeBatch(db);
      operations.slice(offset, offset + MAX_BATCH_OPERATIONS).forEach(({ ref }) => batch.delete(ref));
      await batch.commit();
    }
  }

  async function restoreUserData(uid, snapshot) {
    if (!uid || auth.currentUser?.uid !== uid) {
      throw new Error("Cannot restore workspace data for a user who is not signed in.");
    }
    const operations = [];
    if (snapshot.userDocument) {
      operations.push({ ref: doc(db, "users", uid), data: snapshot.userDocument });
    }
    if (snapshot.legacyDocument) {
      operations.push({ ref: doc(db, "workspaces", uid), data: snapshot.legacyDocument });
    }
    for (const name of COLLECTION_NAMES) {
      const collectionRef = collection(db, "users", uid, name);
      for (const item of snapshot.collections[name]) {
        const data = ["subjects", "assessments"].includes(name)
          ? { ...item.data, userId: uid }
          : item.data;
        operations.push({ ref: doc(collectionRef, item.id), data });
      }
    }

    for (let offset = 0; offset < operations.length; offset += MAX_BATCH_OPERATIONS) {
      if (auth.currentUser?.uid !== uid) {
        throw new Error("The signed-in account changed while workspace data was being restored.");
      }
      const batch = writeBatch(db);
      operations.slice(offset, offset + MAX_BATCH_OPERATIONS).forEach(({ ref, data }) => batch.set(ref, data));
      await batch.commit();
    }
  }

  return { listen, save, snapshotUserData, deleteUserData, restoreUserData };
}
