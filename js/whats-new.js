const LAST_SEEN_VERSION_KEY = "nexus-whats-new-last-seen-version";
const LATEST_ANNOUNCEMENT_VERSION = "1.2.0";

// Keep newest first and update LATEST_ANNOUNCEMENT_VERSION when publishing a release.
const ANNOUNCEMENTS = [
  {
    version: "1.2.0",
    title: "Turn PDF and Word documents into tasks",
    date: "2026-12-02",
    highlights: [
      "Extract PDF text and Word paragraphs or table rows locally in your browser.",
      "Review and edit suggested titles, due dates, subjects, and deliverable formats before adding tasks."
    ]
  },
  {
    version: "1.1.0",
    title: "Smoother sign-in and sync",
    date: "2026-12-02",
    highlights: [
      "Improved sign-in feedback, password visibility, and loading states.",
      "Rapid workspace edits now queue safely before cloud sync.",
      "Backup import and export handle older or invalid workspace data more safely."
    ]
  },
  {
    version: "1.0.0",
    title: "A more personal workspace",
    date: "2026-12-01",
    highlights: [
      "Choose a friendly 8-bit profile picture in Account Settings.",
      "Shuffle through pixel faces and palettes, with your choice saved for this account on this browser.",
      "Browse future release highlights from Menu → What's New."
    ]
  }
];

function formatReleaseDate(value) {
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function renderReleaseNotes(container) {
  const fragment = document.createDocumentFragment();

  ANNOUNCEMENTS.forEach((release) => {
    const article = document.createElement("article");
    article.className = "rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#2a2642] dark:bg-[#131122]/60";

    const meta = document.createElement("div");
    meta.className = "mb-2 flex flex-wrap items-center gap-2";

    const version = document.createElement("span");
    version.className = "font-mono tabular-nums rounded-full bg-violet-500/10 px-2.5 py-1 text-[10px] font-bold text-violet-700 dark:text-violet-200";
    version.textContent = `Version ${release.version}`;

    const date = document.createElement("time");
    date.className = "text-[11px] text-slate-500 dark:text-slate-400";
    date.dateTime = release.date;
    date.textContent = formatReleaseDate(release.date);

    const title = document.createElement("h3");
    title.className = "text-sm font-bold text-slate-900 dark:text-slate-100";
    title.textContent = release.title;

    const highlights = document.createElement("ul");
    highlights.className = "mt-2 space-y-1.5";
    release.highlights.forEach((highlight) => {
      const item = document.createElement("li");
      item.className = "flex gap-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300";
      const bullet = document.createElement("span");
      bullet.className = "mt-1.5 h-1 w-1 shrink-0 rounded-full bg-violet-500";
      bullet.setAttribute("aria-hidden", "true");
      const text = document.createElement("span");
      text.textContent = highlight;
      item.append(bullet, text);
      highlights.append(item);
    });

    meta.append(version, date);
    article.append(meta, title, highlights);
    fragment.append(article);
  });

  container.replaceChildren(fragment);
}

export function initializeWhatsNew(app) {
  const menuButton = document.getElementById("whatsNewMenuBtn");
  const badge = document.getElementById("whatsNewMenuBadge");
  const menuUnreadDot = document.getElementById("workspaceMenuUnreadDot");
  const modal = document.getElementById("whatsNewModal");
  const closeButton = document.getElementById("closeWhatsNewModalBtn");
  const list = document.getElementById("whatsNewList");
  const storageStatus = document.getElementById("whatsNewStorageStatus");

  if ([menuButton, badge, menuUnreadDot, modal, closeButton, list, storageStatus].some((element) => !element)) {
    console.error("What's New could not be initialized because required UI elements are missing.");
    return;
  }

  function setStorageStatus(message) {
    storageStatus.textContent = message;
    storageStatus.classList.toggle("hidden", !message);
  }

  function setUnread(isUnread) {
    badge.classList.toggle("hidden", !isUnread);
    menuUnreadDot.classList.toggle("hidden", !isUnread);
    document.getElementById("workspaceMenuBtn")?.setAttribute(
      "aria-label",
      isUnread ? "Menu; a new What's New update is available" : "Open workspace menu"
    );
    menuButton.setAttribute(
      "aria-label",
      isUnread ? "What's New; a new update is available" : "What's New"
    );
  }

  function updateUnreadFromStorage() {
    if (!LATEST_ANNOUNCEMENT_VERSION) {
      setUnread(false);
      return;
    }

    try {
      setUnread(localStorage.getItem(LAST_SEEN_VERSION_KEY) !== LATEST_ANNOUNCEMENT_VERSION);
    } catch (error) {
      console.error("Unable to read the last-seen What's New version:", error);
      setStorageStatus("Your browser couldn't read the update-view preference; the new badge will remain visible.");
      setUnread(true);
    }
  }

  function openWhatsNew() {
    if (!app.openModal("whatsNewModal")) return;
    setStorageStatus("");
    if (!LATEST_ANNOUNCEMENT_VERSION) return;

    try {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, LATEST_ANNOUNCEMENT_VERSION);
      setUnread(false);
    } catch (error) {
      console.error("Unable to save the last-seen What's New version:", error);
      setStorageStatus("This update could not be marked as viewed in browser storage.");
      setUnread(true);
    }
  }

  renderReleaseNotes(list);
  updateUnreadFromStorage();
  menuButton.addEventListener("click", openWhatsNew);
  closeButton.addEventListener("click", () => app.closeModal("whatsNewModal"));
  modal.addEventListener("click", (event) => {
    if (event.target === modal) app.closeModal("whatsNewModal");
  });
}
