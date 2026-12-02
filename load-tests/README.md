# Firestore workspace load test

This test targets only the local Firebase Auth and Firestore emulators. The script rejects non-local emulator URLs so it cannot load-test the production project accidentally.

## Run

Prerequisites: JDK 21 or newer, Node.js 20/22/24, npm, and k6. If multiple Java or Node versions are installed, ensure the emulator uses a supported Java runtime and invoke the Firebase CLI with a supported Node version.

1. Start the emulators in one terminal:

   ```powershell
   npx --yes --package=node@22 --package=firebase-tools@15.37.0 -c "node --version && firebase emulators:start --only auth,firestore --project nexus-personal-workspace-c9773"
   ```

2. Run the short boundary/read-write smoke test first:

   ```powershell
   k6 run -e PROFILE=smoke -e TASKS_PER_USER=5 load-tests\firestore-workspace.js
   ```

3. If the smoke test passes, run the staged load profile:

   ```powershell
   k6 run -e PROFILE=load -e VUS=25 -e TASKS_PER_USER=100 load-tests\firestore-workspace.js
   ```

The test creates one temporary emulator account per virtual user, seeds the configured number of task documents (default 50, maximum 450), exercises workspace metadata, subject and task writes, subject/task collection reads, a task read, the valid announcement limit (50), and an expected permission denial at 51. It then removes the test data and accounts. Use `-e RUN_ID=<unique-value>` to make a run identifier explicit.

## Roll out the bounded announcements query

The announcement list rule now requires a limit of 50. To avoid rejecting requests from an older open app tab, deploy the composite index first, publish the client query update, then deploy the rules. These commands require Firebase CLI authentication:

```powershell
npx --yes --package=node@22 --package=firebase-tools@15.37.0 -c "firebase deploy --only firestore:indexes --project nexus-personal-workspace-c9773"
# Publish the updated static app through its existing hosting provider.
npx --yes --package=node@22 --package=firebase-tools@15.37.0 -c "firebase deploy --only firestore:rules --project nexus-personal-workspace-c9773"
```

This repository has no Firebase Hosting configuration or `.firebaserc`. Confirm the Hosting site/target and public directory before adding a Hosting deploy command; do not deploy Hosting from this repository until those are configured and reviewed.

Ask users with an already-open older tab to reload if announcements stop refreshing after the rules rollout.

## Metrics and interpretation

- `firestore_read_latency` and `firestore_write_latency`: p95/p99 thresholds are declared in the script as local baseline guardrails.
- `http_reqs`: k6 reports request throughput; `http_req_failed` and `workspace_error_rate` track failures.
- `dropped_iterations`, active VUs, emulator logs, and host CPU/memory provide saturation signals.
- This repository has no background job queue, so queue depth and job latency are not applicable. When one is introduced, add its enqueue-to-completion latency, retry count, and queue depth to the workload before tuning it.

The emulator is useful for repeatable regression checks, not production capacity certification. For production SLOs, run an authorized, separately configured test and correlate client latency with Firebase/Google Cloud read/write, quota, and error metrics. Do not point this script at production.
