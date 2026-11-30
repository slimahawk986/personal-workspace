export function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isValidWorkspaceBackup(candidate) {
  if (!isRecord(candidate) || !Array.isArray(candidate.spaces)) return false;
  if (candidate.customLinks !== undefined && !Array.isArray(candidate.customLinks)) return false;
  if (candidate.filters !== undefined && !isRecord(candidate.filters)) return false;
  if (
    candidate.activeSpaceId !== undefined &&
    candidate.activeSpaceId !== null &&
    typeof candidate.activeSpaceId !== "string"
  ) return false;

  return candidate.spaces.every((space) => {
    if (!isRecord(space)) return false;
    if (space.title !== undefined && space.title !== null && typeof space.title !== "string") return false;
    for (const key of ["categories", "tasks", "logs"]) {
      if (space[key] !== undefined && !Array.isArray(space[key])) return false;
    }
    if (!(space.categories || []).every((category) => (
      isRecord(category) &&
      (category.steps === undefined || (
        Array.isArray(category.steps) && category.steps.every(isRecord)
      ))
    ))) return false;
    if (!(space.tasks || []).every((task) => (
      isRecord(task) &&
      (task.steps === undefined || (
        Array.isArray(task.steps) && task.steps.every(isRecord)
      ))
    ))) return false;
    return (space.logs || []).every(isRecord);
  });
}

export function initializeBackupUi(app) {
  function downloadTextFile(content, mimeType, filename) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportWorkspaceJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 2.1,
      theme: app.getTheme(),
      workspace: app.getState()
    };
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(JSON.stringify(payload, null, 2), "application/json", `workspace-backup-${stamp}.json`);
    app.showToast("Exported JSON backup");
  }

  function handleImportJsonFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        const candidate = isRecord(parsed) && isRecord(parsed.workspace)
          ? parsed.workspace
          : parsed;
        if (!isValidWorkspaceBackup(candidate)) {
          app.showToast("Invalid JSON backup file.", "error");
          return;
        }

        const empty = app.getEmptyState();
        const spaces = app.normalizeWorkspaceOrganizationFlags(candidate.spaces.map((space) => ({
          id: space.id || ("space-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6)),
          title: String(space.title || "Untitled Space").trim(),
          areaType: String(space.areaType || "Coursework"),
          targetDate: space.targetDate || "",
          notes: String(space.notes || "").trim(),
          teamsUrl: app.sanitizeHttpUrl(space.teamsUrl || ""),
          driveUrl: app.sanitizeHttpUrl(space.driveUrl || ""),
          canvaUrl: app.sanitizeHttpUrl(space.canvaUrl || ""),
          createdAt: space.createdAt || new Date().toISOString(),
          categories: Array.isArray(space.categories) ? space.categories : [],
          tasks: Array.isArray(space.tasks)
            ? space.tasks.map((task) => ({
                ...task,
                resourceUrl: app.sanitizeHttpUrl(task.resourceUrl || ""),
                canvaUrl: app.sanitizeHttpUrl(task.canvaUrl || "")
              }))
            : [],
          logs: Array.isArray(space.logs) ? space.logs : []
        })));
        const importedState = {
          spaces,
          activeSpaceId: spaces.some((space) => space.id === candidate.activeSpaceId)
            ? candidate.activeSpaceId
            : (spaces[0] ? spaces[0].id : null),
          customLinks: app.normalizeCustomLinks(candidate.customLinks),
          filters: { ...empty.filters, ...(candidate.filters || {}) }
        };
        const importedTheme = isRecord(parsed) ? parsed.theme : null;

        app.openConfirmModal(
          "Restore JSON Backup?",
          `This will replace the current workspace with ${spaces.length} space${spaces.length === 1 ? "" : "s"}. This cannot be undone.`,
          () => {
            app.setState(importedState);
            if (importedTheme === "dark" || importedTheme === "light") {
              app.applyTheme(importedTheme);
            }
            app.saveState();
            app.renderAll();
            app.showToast(`Imported ${spaces.length} space${spaces.length === 1 ? "" : "s"}`);
          }
        );
      } catch (error) {
        app.showToast("Invalid JSON backup file. Check the file contents and try again.", "error");
      }
    };
    reader.onerror = () => app.showToast("Could not read the selected JSON file.", "error");
    reader.readAsText(file);
  }

  function escapeMarkdown(value) {
    return String(value ?? "")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.replace(/([\\`*_{}\[\]<>#+.!|])/g, "\\$1"))
      .join("\n");
  }

  function formatExportTimestamp(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
  }

  function exportWorkspaceMarkdown() {
    const state = app.getState();
    const exportedAt = new Date();
    const lines = [
      "# Nexus Workspace",
      "",
      `Exported: ${exportedAt.toLocaleString()}`,
      ""
    ];

    if (!state.spaces.length) {
      lines.push("_No spaces in this workspace._", "");
    }

    state.spaces.forEach((space) => {
      lines.push(`## ${escapeMarkdown(space.title || "Untitled Space")}`, "");
      lines.push(`- Area: ${escapeMarkdown(space.areaType || "Coursework")}`);
      if (space.createdAt) lines.push(`- Created: ${escapeMarkdown(formatExportTimestamp(space.createdAt))}`);
      if (space.targetDate) lines.push(`- Target date: ${escapeMarkdown(space.targetDate)}`);
      if (space.canvaUrl) lines.push(`- Canva presentation: ${escapeMarkdown(space.canvaUrl)}`);
      lines.push("");

      if (space.notes) {
        lines.push("### Notes", "", escapeMarkdown(space.notes), "");
      }

      const tasks = Array.isArray(space.tasks) ? space.tasks : [];
      lines.push("### Tasks & Items", "");
      if (!tasks.length) {
        lines.push("_No tasks or items._", "");
      } else {
        tasks.forEach((task) => {
          const checked = task.status === "Done" ? "x" : " ";
          let summary = `- [${checked}] **${escapeMarkdown(task.title || "Untitled task")}**`;
          if (task.status) summary += ` — ${escapeMarkdown(task.status)}`;
          if (task.priority) summary += ` · Priority: ${escapeMarkdown(task.priority)}`;
          if (task.dueDate) summary += ` · Due: ${escapeMarkdown(task.dueDate)}`;
          lines.push(summary);
          if (task.createdAt) lines.push(`  - Created: ${escapeMarkdown(formatExportTimestamp(task.createdAt))}`);
          if (task.instructions) lines.push(`  - Notes: ${escapeMarkdown(task.instructions)}`);
          if (task.canvaUrl) lines.push(`  - Canva presentation: ${escapeMarkdown(task.canvaUrl)}`);
          (Array.isArray(task.steps) ? task.steps : []).forEach((step) => {
            lines.push(`  - [${step.done ? "x" : " "}] ${escapeMarkdown(step.text || "Untitled item")}`);
          });
        });
        lines.push("");
      }

      const categories = Array.isArray(space.categories) ? space.categories : [];
      lines.push("### Categories & Modules", "");
      if (!categories.length) {
        lines.push("_No categories or modules._", "");
      } else {
        categories.forEach((category) => {
          lines.push(`#### ${escapeMarkdown(category.name || "Untitled category")}`);
          if (category.focus) lines.push(`Focus: ${escapeMarkdown(category.focus)}`, "");
          if (category.notes) lines.push(escapeMarkdown(category.notes), "");
          (Array.isArray(category.steps) ? category.steps : []).forEach((step) => {
            lines.push(`- [${step.done ? "x" : " "}] ${escapeMarkdown(step.text || "Untitled item")}`);
          });
          lines.push("");
        });
      }

      const logs = Array.isArray(space.logs) ? space.logs : [];
      lines.push("### Notes & Activity", "");
      if (!logs.length) {
        lines.push("_No notes or activity entries._", "");
      } else {
        logs.forEach((entry) => {
          const timestamp = formatExportTimestamp(entry.timestamp) || "Timestamp unavailable";
          const type = entry.type ? ` **${escapeMarkdown(entry.type)}**` : "";
          lines.push(`- ${escapeMarkdown(timestamp)}${type}: ${escapeMarkdown(entry.message || "")}`);
        });
        lines.push("");
      }
    });

    if (Array.isArray(state.customLinks) && state.customLinks.length) {
      lines.push("## Quick Links", "");
      state.customLinks.forEach((link) => {
        lines.push(`- [${escapeMarkdown(link.label)}](${link.url})`);
      });
      lines.push("");
    }

    const stamp = exportedAt.toISOString().slice(0, 10);
    downloadTextFile(lines.join("\n"), "text/markdown;charset=utf-8", `workspace-export-${stamp}.md`);
    app.showToast("Exported Markdown workspace");
  }

  document.getElementById("exportJsonBtn").addEventListener("click", () => {
    app.closeWorkspaceMenu();
    exportWorkspaceJson();
  });
  document.getElementById("exportMarkdownBtn").addEventListener("click", () => {
    app.closeWorkspaceMenu();
    exportWorkspaceMarkdown();
  });
  const importInput = document.getElementById("importJsonInput");
  document.getElementById("triggerImportJsonBtn").addEventListener("click", () => {
    app.closeWorkspaceMenu();
    importInput.click();
  });
  document.getElementById("emptyImportJsonBtn").addEventListener("click", () => importInput.click());
  importInput.addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    handleImportJsonFile(file);
    event.target.value = "";
  });

  return { exportWorkspaceJson, exportWorkspaceMarkdown, handleImportJsonFile };
}
