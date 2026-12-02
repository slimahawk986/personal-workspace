import http from "k6/http";
import { check, sleep } from "k6";
import { Rate, Trend } from "k6/metrics";

const PROJECT_ID = __ENV.PROJECT_ID || "nexus-personal-workspace-c9773";
const PROFILE = __ENV.PROFILE || "load";
const VUS = Number(__ENV.VUS || (PROFILE === "smoke" ? 1 : 25));
const TASKS_PER_USER = Number(__ENV.TASKS_PER_USER || (PROFILE === "smoke" ? 5 : 50));
const RAMP_VUS = Math.min(VUS, 10);
const RUN_ID = __ENV.RUN_ID || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const firestoreReadLatency = new Trend("firestore_read_latency", true);
const firestoreWriteLatency = new Trend("firestore_write_latency", true);
const workspaceErrorRate = new Rate("workspace_error_rate");
const announcementLimitBoundaryFailure = new Rate("announcement_limit_boundary_failure");
const expectedForbidden = http.expectedStatuses(403);

function localEmulatorOrigin(value, fallback, name) {
  const match = /^(http):\/\/(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?\/?$/i.exec(
    value || fallback
  );
  const port = match?.[3] === undefined ? undefined : Number(match[3]);
  if (!match || (port !== undefined && port > 65535)) {
    throw new Error(`${name} must point to a local HTTP emulator.`);
  }
  return `http://${match[2].toLowerCase()}${port === undefined ? "" : `:${port}`}`;
}

if (!Number.isInteger(VUS) || VUS < 1) {
  throw new Error("VUS must be a positive integer.");
}
if (!["smoke", "load"].includes(PROFILE) || (PROFILE === "smoke" && VUS !== 1)) {
  throw new Error("PROFILE must be 'smoke' or 'load'; smoke tests require exactly one VU.");
}
if (!Number.isInteger(TASKS_PER_USER) || TASKS_PER_USER < 1 || TASKS_PER_USER > 450) {
  throw new Error("TASKS_PER_USER must be an integer from 1 to 450.");
}

const AUTH_ORIGIN = localEmulatorOrigin(
  __ENV.AUTH_EMULATOR_HOST,
  "http://127.0.0.1:9099",
  "AUTH_EMULATOR_HOST"
);
const FIRESTORE_ORIGIN = localEmulatorOrigin(
  __ENV.FIRESTORE_EMULATOR_HOST,
  "http://127.0.0.1:8080",
  "FIRESTORE_EMULATOR_HOST"
);
const DOCUMENTS_URL = `${FIRESTORE_ORIGIN}/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/(default)/documents`;

export const options = {
  stages: PROFILE === "smoke"
    ? [
        { duration: "5s", target: 1 },
        { duration: "10s", target: 1 },
        { duration: "5s", target: 0 }
      ]
    : [
        { duration: "30s", target: RAMP_VUS },
        { duration: "1m", target: RAMP_VUS },
        { duration: "30s", target: VUS },
        { duration: "1m", target: VUS },
        { duration: "30s", target: 0 }
      ],
  thresholds: {
    firestore_read_latency: ["p(95)<500", "p(99)<1500"],
    firestore_write_latency: ["p(95)<500", "p(99)<1500"],
    workspace_error_rate: ["rate<0.01"],
    announcement_limit_boundary_failure: ["rate<0.01"],
    http_req_failed: ["rate<0.01"]
  }
};

function stringValue(value) {
  return { stringValue: String(value) };
}

function integerValue(value) {
  return { integerValue: String(value) };
}

function authHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json"
  };
}

function record(response, metric, operation) {
  metric.add(response.timings.duration, { operation });
  const ok = check(response, {
    [`${operation} returned success`]: (result) => result.status >= 200 && result.status < 300
  });
  workspaceErrorRate.add(!ok, { operation });
}

function announcementQueryBody(limit) {
  const equalityFilter = (fieldPath) => ({
    fieldFilter: {
      field: { fieldPath },
      op: "EQUAL",
      value: { booleanValue: true }
    }
  });
  return {
    structuredQuery: {
      from: [{ collectionId: "announcements" }],
      where: {
        compositeFilter: {
          op: "AND",
          filters: [equalityFilter("active"), equalityFilter("published")]
        }
      },
      orderBy: [{ field: { fieldPath: "createdAt" }, direction: "DESCENDING" }],
      limit
    }
  };
}

function taskSeedWrite(uid, subjectId, index) {
  const taskId = `load-seed-${uid}-${index}`;
  return {
    update: {
      name: `projects/${PROJECT_ID}/databases/(default)/documents/users/${uid}/tasks/${taskId}`,
      fields: {
        id: stringValue(taskId),
        subjectId: stringValue(subjectId),
        title: stringValue(`Seed task ${index}`),
        status: stringValue("To Do"),
        sortOrder: integerValue(index)
      }
    }
  };
}

export function setup() {
  const users = [];
  for (let index = 0; index < VUS; index += 1) {
    const email = `load-${RUN_ID}-${index}@example.test`;
    const response = http.post(
      `${AUTH_ORIGIN}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=emulator`,
      JSON.stringify({
        email,
        password: "NexusLoadTest_123!",
        returnSecureToken: true
      }),
      { headers: { "Content-Type": "application/json" }, tags: { operation: "auth_setup" } }
    );
    if (response.status !== 200) {
      throw new Error(`Could not create emulator test user (${response.status}): ${response.body}`);
    }
    const account = response.json();
    const uid = account.localId;
    const subjectId = `load-subject-${uid}`;
    const seedResponse = http.post(
      `${DOCUMENTS_URL}:commit`,
      JSON.stringify({
        writes: Array.from(
          { length: TASKS_PER_USER },
          (_, taskIndex) => taskSeedWrite(uid, subjectId, taskIndex)
        )
      }),
      {
        headers: authHeaders(account.idToken),
        tags: { operation: "seed_workspace" }
      }
    );
    if (seedResponse.status !== 200) {
      throw new Error(`Could not seed emulator workspace (${seedResponse.status}): ${seedResponse.body}`);
    }
    users.push({ uid, token: account.idToken });
  }
  return { users };
}

export default function ({ users }) {
  const user = users[(__VU - 1) % users.length];
  const subjectId = `load-subject-${user.uid}`;
  const taskId = `load-task-${user.uid}`;
  const userUrl = `${DOCUMENTS_URL}/users/${user.uid}`;
  const subjectUrl = `${DOCUMENTS_URL}/users/${user.uid}/subjects/${encodeURIComponent(subjectId)}`;
  const taskUrl = `${DOCUMENTS_URL}/users/${user.uid}/tasks/${encodeURIComponent(taskId)}`;
  const headers = authHeaders(user.token);
  const now = new Date().toISOString();

  const userWrite = http.patch(userUrl, JSON.stringify({
    fields: {
      workspaceSchemaVersion: integerValue(1),
      activeSpaceId: stringValue(subjectId),
      updatedAt: { timestampValue: now }
    }
  }), { headers, tags: { operation: "workspace_metadata_write" } });
  record(userWrite, firestoreWriteLatency, "workspace_metadata_write");

  const subjectWrite = http.patch(subjectUrl, JSON.stringify({
    fields: {
      id: stringValue(subjectId),
      userId: stringValue(user.uid),
      title: stringValue(`Load subject ${__ITER}`),
      sortOrder: integerValue(0)
    }
  }), { headers, tags: { operation: "subject_write" } });
  record(subjectWrite, firestoreWriteLatency, "subject_write");

  const taskWrite = http.patch(taskUrl, JSON.stringify({
    fields: {
      id: stringValue(taskId),
      subjectId: stringValue(subjectId),
      title: stringValue(`Load task ${__ITER}`),
      status: stringValue("To Do"),
      sortOrder: integerValue(0)
    }
  }), { headers, tags: { operation: "task_write" } });
  record(taskWrite, firestoreWriteLatency, "task_write");

  const subjectRead = http.get(
    `${DOCUMENTS_URL}/users/${user.uid}/subjects?pageSize=100`,
    { headers, tags: { operation: "subject_collection_read" } }
  );
  record(subjectRead, firestoreReadLatency, "subject_collection_read");

  const taskCollectionRead = http.get(
    `${DOCUMENTS_URL}/users/${user.uid}/tasks?pageSize=500`,
    { headers, tags: { operation: "task_collection_read" } }
  );
  record(taskCollectionRead, firestoreReadLatency, "task_collection_read");

  const taskRead = http.get(taskUrl, { headers, tags: { operation: "task_read" } });
  record(taskRead, firestoreReadLatency, "task_read");

  const announcementRead = http.post(
    `${DOCUMENTS_URL}:runQuery`,
    JSON.stringify(announcementQueryBody(50)),
    { headers, tags: { operation: "announcement_query" } }
  );
  record(announcementRead, firestoreReadLatency, "announcement_query");

  const overLimitRead = http.post(
    `${DOCUMENTS_URL}:runQuery`,
    JSON.stringify(announcementQueryBody(51)),
    {
      headers,
      responseCallback: expectedForbidden,
      tags: { operation: "announcement_limit_boundary" }
    }
  );
  const overLimitBody = overLimitRead.json();
  const deniedByRules = overLimitRead.status === 403 &&
    overLimitBody?.error?.status === "PERMISSION_DENIED";
  const boundaryCheck = check(overLimitRead, {
    "announcement query over 50 is denied": () => deniedByRules
  });
  announcementLimitBoundaryFailure.add(!boundaryCheck);

  sleep(0.5);
}

export function teardown({ users }) {
  users.forEach(({ uid, token }) => {
    const headers = authHeaders(token);
    const subjectId = `load-subject-${uid}`;
    const taskId = `load-task-${uid}`;
    const deletes = Array.from({ length: TASKS_PER_USER }, (_, index) => ({
      delete: `projects/${PROJECT_ID}/databases/(default)/documents/users/${uid}/tasks/load-seed-${uid}-${index}`
    }));
    deletes.push(
      { delete: `projects/${PROJECT_ID}/databases/(default)/documents/users/${uid}/tasks/${taskId}` },
      { delete: `projects/${PROJECT_ID}/databases/(default)/documents/users/${uid}/subjects/${subjectId}` },
      { delete: `projects/${PROJECT_ID}/databases/(default)/documents/users/${uid}` }
    );
    const cleanupResponse = http.post(
      `${DOCUMENTS_URL}:commit`,
      JSON.stringify({ writes: deletes }),
      { headers, tags: { operation: "cleanup" } }
    );
    if (cleanupResponse.status !== 200) {
      console.error(`Firestore emulator cleanup failed (${cleanupResponse.status}) for ${uid}.`);
    }

    const response = http.post(
      `${AUTH_ORIGIN}/identitytoolkit.googleapis.com/v1/accounts:delete?key=emulator`,
      JSON.stringify({ idToken: token }),
      { headers: { "Content-Type": "application/json" }, tags: { operation: "cleanup" } }
    );
    if (response.status !== 200) {
      console.error(`Auth emulator cleanup failed (${response.status}) for ${uid}.`);
    }
  });
}
