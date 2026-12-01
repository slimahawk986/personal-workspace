export function initializeShortcuts(app) {
  const commandPaletteModal = document.getElementById("commandPaletteModal");
  const commandPaletteInput = document.getElementById("commandPaletteInput");
  const commandPaletteResults = document.getElementById("commandPaletteResults");
  let commandPaletteReturnFocus = null;
  let visibleCommandActions = [];
  let activeCommandIndex = 0;

  function buildCommandActions() {
    const actions = [
      {
        label: "Create a new task",
        keywords: "add item task",
        run: () => document.getElementById("openAddTaskBtn").click()
      },
      {
        label: "Create a new space",
        keywords: "project",
        run: () => document.getElementById("openNewSpaceBtn").click()
      },
      {
        label: "Toggle light or dark theme",
        keywords: "appearance mode",
        run: () => document.getElementById("themeToggleBtn").click()
      },
      {
        label: "Focus workspace filters",
        keywords: "search category status filter",
        run: () => document.getElementById("taskFilterSelect").focus()
      },
      {
        label: "Export JSON backup",
        keywords: "download backup json",
        run: () => document.getElementById("exportJsonBtn").click()
      },
      {
        label: "Export Markdown",
        keywords: "download markdown md",
        run: () => document.getElementById("exportMarkdownBtn").click()
      }
    ];

    app.getState().spaces.forEach((space) => {
      actions.push({
        label: `Switch to ${space.title || "Untitled Space"}`,
        keywords: `switch space ${space.title || ""}`,
        run: () => app.switchSpace(space.id)
      });
    });

    const accountBtn = document.getElementById("accountBtn");
    if (!accountBtn.classList.contains("hidden")) {
      actions.push({
        label: "Open account settings",
        keywords: "profile account",
        run: () => accountBtn.click()
      });
    }

    const signOutBtn = document.getElementById("signOutBtn");
    if (!signOutBtn.classList.contains("hidden")) {
      actions.push({
        label: "Sign out",
        keywords: "sign out switch account",
        run: () => signOutBtn.click()
      });
    }
    return actions;
  }

  function renderCommandPaletteResults() {
    const query = commandPaletteInput.value.trim().toLowerCase();
    visibleCommandActions = buildCommandActions().filter((action) =>
      `${action.label} ${action.keywords}`.toLowerCase().includes(query)
    );
    activeCommandIndex = 0;
    commandPaletteResults.replaceChildren();

    if (!visibleCommandActions.length) {
      const empty = document.createElement("p");
      empty.className = "px-3 py-6 text-center text-sm text-slate-500 dark:text-slate-400";
      empty.textContent = "No matching commands.";
      commandPaletteResults.appendChild(empty);
      return;
    }

    visibleCommandActions.forEach((action, index) => {
      const option = document.createElement("button");
      option.type = "button";
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(index === activeCommandIndex));
      option.className = `command-palette-option flex w-full items-center rounded-xl px-3 py-2.5 text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#25213c] ${index === activeCommandIndex ? "bg-slate-100 dark:bg-[#2a2642]" : ""}`;
      option.textContent = action.label;
      option.addEventListener("mouseenter", () => {
        activeCommandIndex = index;
        updateCommandPaletteSelection();
      });
      option.addEventListener("click", () => executeCommandPaletteAction(index));
      commandPaletteResults.appendChild(option);
    });
  }

  function updateCommandPaletteSelection() {
    commandPaletteResults.querySelectorAll(".command-palette-option").forEach((option, index) => {
      const isSelected = index === activeCommandIndex;
      option.setAttribute("aria-selected", String(isSelected));
      option.classList.toggle("bg-slate-100", isSelected);
      option.classList.toggle("dark:bg-[#2a2642]", isSelected);
      if (isSelected) option.scrollIntoView({ block: "nearest" });
    });
  }

  function openCommandPalette() {
    commandPaletteReturnFocus = document.activeElement;
    app.openModal("commandPaletteModal");
    commandPaletteInput.value = "";
    renderCommandPaletteResults();
    commandPaletteInput.focus();
  }

  function closeCommandPalette(restoreFocus = true) {
    const shouldRestoreFocus = Boolean(
      restoreFocus &&
      commandPaletteReturnFocus?.isConnected &&
      !commandPaletteReturnFocus.closest(".hidden") &&
      !commandPaletteReturnFocus.closest('[data-modal-state="closing"]')
    );
    app.closeModal("commandPaletteModal");
    commandPaletteInput.value = "";
    if (shouldRestoreFocus) {
      commandPaletteReturnFocus.focus();
    } else {
      commandPaletteInput.blur();
    }
    commandPaletteReturnFocus = null;
  }

  function executeCommandPaletteAction(index) {
    const action = visibleCommandActions[index];
    if (!action) return;
    closeCommandPalette(false);
    action.run();
  }

  function closeWorkspaceOverlays() {
    app.clearPendingConfirm();
    app.closeWorkspaceMenu();
    ["spaceModal", "categoryModal", "taskModal", "confirmModal", "customLinksModal", "accountModal", "announcementsModal", "whatsNewModal", "pilotFeedbackModal", "helpGuideModal"]
      .forEach(app.closeModal);
    closeCommandPalette();
  }

  function handleWorkspaceShortcuts(event) {
    const paletteIsOpen = !commandPaletteModal.classList.contains("hidden");
    if (paletteIsOpen) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeWorkspaceOverlays();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        closeCommandPalette();
        return;
      }
      if (event.key === "ArrowDown" && visibleCommandActions.length) {
        event.preventDefault();
        activeCommandIndex = (activeCommandIndex + 1) % visibleCommandActions.length;
        updateCommandPaletteSelection();
        return;
      }
      if (event.key === "ArrowUp" && visibleCommandActions.length) {
        event.preventDefault();
        activeCommandIndex = (activeCommandIndex - 1 + visibleCommandActions.length) % visibleCommandActions.length;
        updateCommandPaletteSelection();
        return;
      }
      if (event.key === "Enter" && visibleCommandActions.length) {
        event.preventDefault();
        executeCommandPaletteAction(activeCommandIndex);
        return;
      }
      return;
    }

    if (event.key === "Escape") {
      closeWorkspaceOverlays();
      return;
    }

    const target = event.target;
    const tagName = target?.tagName || "";
    const isTyping = ["INPUT", "TEXTAREA", "SELECT"].includes(tagName) || target?.isContentEditable;
    if (isTyping) return;

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openCommandPalette();
      return;
    }
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      document.getElementById("taskSearchInput").focus();
      return;
    }
    if (event.altKey && event.key.toLowerCase() === "n") {
      event.preventDefault();
      app.openAddTaskModal();
    }
  }

  commandPaletteInput.addEventListener("input", renderCommandPaletteResults);
  document.getElementById("openShortcutsBtn")?.addEventListener("click", () => {
    app.closeWorkspaceMenu();
    openCommandPalette();
  });
  commandPaletteModal.addEventListener("click", (event) => {
    if (event.target === commandPaletteModal) closeCommandPalette();
  });
  document.getElementById("closeCommandPaletteBtn").addEventListener("click", () => closeCommandPalette());
  document.addEventListener("keydown", handleWorkspaceShortcuts);

  return { openCommandPalette, closeCommandPalette, handleWorkspaceShortcuts };
}
