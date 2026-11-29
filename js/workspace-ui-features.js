import { initializeBackupUi } from "./backup.js";
import { initializeShortcuts } from "./shortcuts.js";

const app = window.workspaceApp;
if (!app) {
  throw new Error("Workspace UI modules require the workspace application API.");
}

initializeBackupUi(app);
initializeShortcuts(app);
