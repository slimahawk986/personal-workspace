# Firestore workspace load test

This test targets only the local Firebase Auth and Firestore emulators. The script rejects non-local emulator URLs so it cannot load-test the production project accidentally.

## Run

Prerequisites: Firebase CLI and k6 installed locally.

1. Start the emulators in one terminal:

   ```powershell
   firebase emulators:start --only auth,firestore --project nexus-personal-workspace-c9773
   ```

2. Run the test in another terminal:

   ```powershell
   k6 run -e VUS=25 -e TASKS_PER_USER=100 load-tests/firestore-workspace.js
   ```

The test creates one temporary emulator account per virtual user, seeds the configured number of task documents (default 50, maximum 450), exercises workspace metadata, subject and task writes, subject/task collection reads, a task read, and the bounded announcements query, then removes the test data and accounts. Use `-e RUN_ID=<unique-value>` to make a run identifier explicit.

## Roll out the bounded announcements query

The announcement list rule now requires a limit of 50. To avoid rejecting requests from an older open app tab, deploy the composite index first, publish the client query update, then deploy the rules:

```powershell
firebase deploy --only firestore:indexes --project nexus-personal-workspace-c9773
# Publish the updated static app through its existing hosting provider.
firebase deploy --only firestore:rules --project nexus-personal-workspace-c9773
```

Ask users with an already-open older tab to reload if announcements stop refreshing after the rules rollout.

## Metrics and interpretation

- `firestore_read_latency` and `firestore_write_latency`: p95/p99 thresholds are declared in the script as local baseline guardrails.
- `http_reqs`: k6 reports request throughput; `http_req_failed` and `workspace_error_rate` track failures.
- `dropped_iterations`, active VUs, emulator logs, and host CPU/memory provide saturation signals.
- This repository has no background job queue, so queue depth and job latency are not applicable. When one is introduced, add its enqueue-to-completion latency, retry count, and queue depth to the workload before tuning it.

The emulator is useful for repeatable regression checks, not production capacity certification. For production SLOs, run an authorized, separately configured test and correlate client latency with Firebase/Google Cloud read/write, quota, and error metrics. Do not point this script at production.
