---
name: nexus-workspace
description: Specialized instructions and workflow rules for working on the Nexus Workspace project, including layout, typography, theme, state/sync compatibility, and announcement update conventions.
---

# Nexus Workspace Skill

Use this skill whenever working on code, UI components, data storage, backups, cloud sync, or announcements within the Nexus Workspace project.

## Permanent Project Rules
1. **Layout & IDs:** Keep the full-width 3-column dashboard layout, spacing proportions, and element IDs untouched unless explicitly requested.
2. **Typography Stack:** Maintain Plus Jakarta Sans for headings, Inter for body/UI, and JetBrains Mono (with tabular-nums) for counters, dates, and version tags.
3. **Themes & Borders:** Preserve the dark purple Dark Mode theme and high-contrast slate borders across all Light Mode grid cards and inputs.
4. **Data & Sync:** Preserve all existing localStorage keys, backup.js export/import compatibility, and `window.workspaceApp?.syncWorkspaceToCloud?.()` hooks.
5. **Announcements / Updates:** When publishing updates, prepend new entries at index 0 of `ANNOUNCEMENTS` and bump `LATEST_ANNOUNCEMENT_VERSION`.

## Core Guidelines
- Inspect surrounding code in `index.html` and `js/` before making modifications.
- Ensure all styling adheres to Tailwind classes and the specified design system.
- Verify state preservation and localStorage keys during any feature additions or refactoring.
