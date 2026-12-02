const MAX_BACKUP_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const MAX_BACKUP_SPACES = 500;
const MAX_BACKUP_ITEMS_PER_COLLECTION = 2000;
const MAX_ASSIGNMENT_SECTIONS = 40;
const SAFE_IMPORTED_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const MAX_BACKUP_TEXT_LENGTH = 100000;
const MAX_BACKUP_JSON_DEPTH = 12;
const MAX_BACKUP_JSON_NODES = 250000;

export function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasSafeOptionalId(record) {
  return record.id === undefined || record.id === null ||
    (typeof record.id === "string" && SAFE_IMPORTED_ID.test(record.id));
}

function hasValidOptionalStrings(record, fields, maxLength = MAX_BACKUP_TEXT_LENGTH) {
  return fields.every((field) => (
    record[field] === undefined ||
    record[field] === null ||
    (typeof record[field] === "string" && record[field].length <= maxLength)
  ));
}

function hasValidOptionalNumbers(record, fields, { minimum = -1_000_000_000, maximum = 1_000_000_000 } = {}) {
  return fields.every((field) => {
    const value = record[field];
    if (value === undefined || value === null || value === "") return true;
    if (typeof value !== "number" && typeof value !== "string") return false;
    if (typeof value === "string" && !value.trim()) return false;
    const number = typeof value === "number" ? value : Number(value);
    return Number.isFinite(number) && number >= minimum && number <= maximum;
  });
}

function hasSafeJsonShape(value, depth = 0, budget = { remaining: MAX_BACKUP_JSON_NODES }) {
  if (depth > MAX_BACKUP_JSON_DEPTH || --budget.remaining < 0) return false;
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "string") return value.length <= MAX_BACKUP_TEXT_LENGTH;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) {
    return value.length <= MAX_BACKUP_ITEMS_PER_COLLECTION &&
      value.every((item) => hasSafeJsonShape(item, depth + 1, budget));
  }
  if (!isRecord(value)) return false;
  const entries = Object.entries(value);
  return entries.length <= 200 &&
    entries.every(([key, child]) =>
      key.length <= 200 && hasSafeJsonShape(child, depth + 1, budget)
    );
}

function isValidRecordArray(value, validateItem, maxLength = MAX_BACKUP_ITEMS_PER_COLLECTION) {
  return Array.isArray(value) &&
    value.length <= maxLength &&
    value.every((item) => isRecord(item) && validateItem(item));
}

function isValidOptionalSteps(record) {
  return record.steps === undefined || isValidRecordArray(
    record.steps,
    (step) => hasSafeOptionalId(step) &&
      hasValidOptionalStrings(step, ["text"], 2000) &&
      (step.done === undefined || typeof step.done === "boolean")
  );
}

function isValidOptionalGroupMembers(record) {
  return record.groupMembers === undefined || (
    Array.isArray(record.groupMembers) &&
    record.groupMembers.length <= 100 &&
    record.groupMembers.every((member) => typeof member === "string" && member.length <= 200)
  );
}

function isValidOptionalAssignmentSections(record) {
  return record.sections === undefined || isValidRecordArray(
    record.sections,
    (section) =>
      typeof section.id === "string" &&
      SAFE_IMPORTED_ID.test(section.id) &&
      typeof section.title === "string" &&
      section.title.trim().length > 0 &&
      section.title.length <= 120 &&
      typeof section.completed === "boolean",
    MAX_ASSIGNMENT_SECTIONS
  );
}

export function isValidWorkspaceBackup(candidate) {
  if (!isRecord(candidate) || !hasSafeJsonShape(candidate) || !Array.isArray(candidate.spaces)) return false;
  if (candidate.spaces.length > MAX_BACKUP_SPACES) return false;
  if (candidate.customLinks !== undefined && !Array.isArray(candidate.customLinks)) return false;
  if (candidate.customLinks?.length > MAX_BACKUP_ITEMS_PER_COLLECTION) return false;
  if (candidate.filters !== undefined && !isRecord(candidate.filters)) return false;
  if (
    candidate.filters &&
    Object.values(candidate.filters).some((value) =>
      !["string", "number", "boolean"].includes(typeof value) ||
      (typeof value === "string" && value.length > 2000) ||
      (typeof value === "number" && !Number.isFinite(value))
    )
  ) return false;
  if (
    candidate.activeSpaceId !== undefined &&
    candidate.activeSpaceId !== null &&
    (typeof candidate.activeSpaceId !== "string" ||
      (candidate.activeSpaceId !== "" && !SAFE_IMPORTED_ID.test(candidate.activeSpaceId)))
  ) return false;

  if (candidate.customLinks && !candidate.customLinks.every((link) =>
    isRecord(link) &&
    hasSafeOptionalId(link) &&
    hasValidOptionalStrings(link, ["label", "url"], 2000)
  )) return false;

  return candidate.spaces.every((space) => {
    if (
      !isRecord(space) ||
      !hasSafeOptionalId(space) ||
      !hasValidOptionalStrings(space, [
        "title", "courseCode", "courseTitle", "areaType", "semester", "lifecycleStatus",
        "accentColor", "scratchpad", "targetDate", "notes", "teamsUrl", "driveUrl",
        "canvaUrl", "createdAt"
      ]) ||
      !hasValidOptionalNumbers(space, ["targetGrade"], { minimum: 0, maximum: 100 })
    ) return false;

    const categoriesValid = space.categories === undefined || isValidRecordArray(
      space.categories,
      (category) => hasSafeOptionalId(category) &&
        hasValidOptionalStrings(category, ["name", "focus", "notes", "revisionStatus"]) &&
        isValidOptionalSteps(category)
    );
    const tasksValid = space.tasks === undefined || isValidRecordArray(
      space.tasks,
      (task) => hasSafeOptionalId(task) &&
        hasValidOptionalStrings(task, [
          "title", "instructions", "status", "priority", "dueDate", "categoryId",
          "resourceUrl", "canvaUrl", "createdAt"
        ]) &&
        hasValidOptionalNumbers(task, ["marks"], { minimum: 0, maximum: 1_000_000 }) &&
        isValidOptionalSteps(task) &&
        isValidOptionalGroupMembers(task) &&
        ["pinned", "archived", "isGroupWork"].every((field) =>
          task[field] === undefined || typeof task[field] === "boolean"
        )
    );
    const assessmentsValid = space.assessments === undefined || isValidRecordArray(
      space.assessments,
      (assessment) => hasSafeOptionalId(assessment) &&
        hasValidOptionalStrings(assessment, [
          "title", "category", "dueDate", "groupMembersText"
        ]) &&
        hasValidOptionalNumbers(assessment, ["weight"], { minimum: 0, maximum: 100 }) &&
        hasValidOptionalNumbers(assessment, ["score", "maxScore"], { minimum: 0 }) &&
        (
          assessment.maxScore === undefined ||
          assessment.maxScore === null ||
          assessment.maxScore === "" ||
          Number(assessment.maxScore) > 0
        ) &&
        (
          assessment.score === undefined ||
          assessment.score === null ||
          assessment.score === "" ||
          Number(assessment.score) <= (
            assessment.maxScore === undefined || assessment.maxScore === null || assessment.maxScore === ""
              ? 100
              : Number(assessment.maxScore)
          )
        ) &&
        isValidOptionalGroupMembers(assessment) &&
        isValidOptionalAssignmentSections(assessment) &&
        ["completed", "isGroupWork"].every((field) =>
          assessment[field] === undefined || typeof assessment[field] === "boolean"
        )
    );
    const referencesValid = space.references === undefined || isValidRecordArray(
      space.references,
      (reference) => hasSafeOptionalId(reference) &&
        hasValidOptionalStrings(reference, ["label", "url"], 2000)
    );
    const logsValid = space.logs === undefined || isValidRecordArray(
      space.logs,
      (entry) => hasSafeOptionalId(entry) &&
        hasValidOptionalStrings(entry, [
          "categoryId", "type", "message", "timestamp"
        ]) &&
        ["pinned", "archived"].every((field) =>
          entry[field] === undefined || typeof entry[field] === "boolean"
        )
    );

    return categoriesValid && tasksValid && assessmentsValid && referencesValid && logsValid;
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

  function getExportWorkspaceState() {
    try {
      const workspace = app.getState();
      if (isValidWorkspaceBackup(workspace)) {
        return { workspace, usedFallback: false };
      }
      console.error("Workspace data failed validation during backup export.");
    } catch (error) {
      console.error("Could not read workspace data during backup export:", error);
    }
    return { workspace: app.getEmptyState(), usedFallback: true };
  }

  function exportWorkspaceJson() {
    try {
      const { workspace, usedFallback } = getExportWorkspaceState();
      const payload = {
        exportedAt: new Date().toISOString(),
        version: 2.1,
        theme: app.getTheme(),
        workspace
      };
      const stamp = new Date().toISOString().slice(0, 10);
      downloadTextFile(JSON.stringify(payload, null, 2), "application/json", `workspace-backup-${stamp}.json`);
      app.showToast(
        usedFallback
          ? "Exported an empty JSON backup because saved workspace data was invalid."
          : "Exported JSON backup",
        usedFallback ? "error" : "success"
      );
    } catch (error) {
      console.error("Could not export JSON workspace backup:", error);
      app.showToast("Could not export JSON backup. Please try again.", "error");
    }
  }

  function handleImportJsonFile(file) {
    if (!file) return;
    if (file.size > MAX_BACKUP_FILE_SIZE_BYTES) {
      app.showToast("Backup file is too large. Choose a file smaller than 5 MB.", "error");
      return;
    }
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
          courseCode: String(space.courseCode || ""),
          courseTitle: String(space.courseTitle || ""),
          areaType: String(space.areaType || "Coursework"),
          semester: String(space.semester || ""),
          lifecycleStatus: space.lifecycleStatus === "Archived" ? "Archived" : "Active",
          targetGrade: space.targetGrade,
          assessments: Array.isArray(space.assessments) ? space.assessments : [],
          scratchpad: String(space.scratchpad || ""),
          references: app.normalizeCustomLinks(space.references),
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
    try {
      reader.readAsText(file);
    } catch (error) {
      app.showToast("Could not read the selected JSON file.", "error");
    }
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
    try {
      const { workspace: state, usedFallback } = getExportWorkspaceState();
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
      if (space.courseCode) lines.push(`- Course code: ${escapeMarkdown(space.courseCode)}`);
      if (space.courseTitle) lines.push(`- Course title: ${escapeMarkdown(space.courseTitle)}`);
      if (space.semester) lines.push(`- Semester: ${escapeMarkdown(space.semester)}`);
      if (space.lifecycleStatus) lines.push(`- Status: ${escapeMarkdown(space.lifecycleStatus)}`);
      if (Number.isFinite(Number(space.targetGrade))) lines.push(`- Target grade: ${escapeMarkdown(space.targetGrade)}%`);
      if (space.createdAt) lines.push(`- Created: ${escapeMarkdown(formatExportTimestamp(space.createdAt))}`);
      if (space.targetDate) lines.push(`- Target date: ${escapeMarkdown(space.targetDate)}`);
      if (space.canvaUrl) lines.push(`- Canva presentation: ${escapeMarkdown(space.canvaUrl)}`);
      lines.push("");

      if (space.notes) {
        lines.push("### Notes", "", escapeMarkdown(space.notes), "");
      }
      if (space.scratchpad) {
        lines.push("### Study scratchpad", "", escapeMarkdown(space.scratchpad), "");
      }

      const assessments = Array.isArray(space.assessments) ? space.assessments : [];
      lines.push("### Assessments", "");
      if (!assessments.length) {
        lines.push("_No assessments._", "");
      } else {
        assessments.forEach((assessment) => {
          const score = assessment.score === null || assessment.score === undefined
            ? "Not graded"
            : `${assessment.score}/${assessment.maxScore || 100}`;
          const due = assessment.dueDate ? ` · Due: ${escapeMarkdown(assessment.dueDate)}` : "";
          lines.push(`- [${assessment.completed ? "x" : " "}] **${escapeMarkdown(assessment.title || "Untitled assessment")}** · ${escapeMarkdown(assessment.category || "Assignment")} · ${escapeMarkdown(assessment.weight || 0)}% · ${escapeMarkdown(score)}${due}`);
          if (assessment.isGroupWork && assessment.groupMembers?.length) {
            lines.push(`  - Group members: ${escapeMarkdown(assessment.groupMembers.join(", "))}`);
          }
        });
        lines.push("");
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
          if (task.isGroupWork) summary += ` · Group Work${task.groupMembers?.length ? `: ${escapeMarkdown(task.groupMembers.join(", "))}` : ""}`;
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
          lines.push(`Revision status: ${escapeMarkdown(category.revisionStatus || "Not Started")}`);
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

      const references = Array.isArray(space.references) ? space.references : [];
      if (references.length) {
        lines.push("### Saved references", "");
        references.forEach((reference) => {
          lines.push(`- [${escapeMarkdown(reference.label || "Reference")}](${reference.url})`);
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
      app.showToast(
        usedFallback
          ? "Exported an empty Markdown workspace because saved workspace data was invalid."
          : "Exported Markdown workspace",
        usedFallback ? "error" : "success"
      );
    } catch (error) {
      console.error("Could not export Markdown workspace:", error);
      app.showToast("Could not export Markdown workspace. Please try again.", "error");
    }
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
  document.getElementById("emptyImportJsonBtn")?.addEventListener("click", () => importInput.click());
  importInput.addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    handleImportJsonFile(file);
    event.target.value = "";
  });

  return { exportWorkspaceJson, exportWorkspaceMarkdown, handleImportJsonFile };
}
