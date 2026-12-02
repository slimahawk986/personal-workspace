# Nexus Workspace Project Instructions

## Permanent Project Rules
1. **Layout & IDs:** Keep the full-width 3-column dashboard layout, spacing proportions, and element IDs untouched unless explicitly requested.
2. **Typography Stack:** Maintain Plus Jakarta Sans for headings, Inter for body/UI, and JetBrains Mono (with tabular-nums) for counters, dates, and version tags.
3. **Themes & Borders:** Preserve the dark purple Dark Mode theme and high-contrast slate borders across all Light Mode grid cards and inputs.
4. **Data & Sync:** Preserve all existing localStorage keys, backup.js export/import compatibility, and `window.workspaceApp?.syncWorkspaceToCloud?.()` hooks.
5. **Announcements / Updates:** When publishing updates, prepend new entries at index 0 of `ANNOUNCEMENTS` and bump `LATEST_ANNOUNCEMENT_VERSION`.

## Architecture & Conventions
- Single-page vanilla JavaScript application with Tailwind CSS and modular JS files in `js/`.
- Firebase integration (`firebase.js`, `firestore-data.js`, `firestore.rules`) and PWA support (`service-worker.js`, `manifest.webmanifest`, `pwa.js`).
