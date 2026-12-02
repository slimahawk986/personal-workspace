import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const ANNOUNCEMENT_LIMIT = 50;
const ANNOUNCEMENT_ADMIN_UID = "WwqZa62msLfR86z9cZKrRSLnBou2";
const READ_STORAGE_PREFIX = "nexus-announcements-read-v1:";
const CATEGORY_CLASSES = {
  Update: "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-200",
  Notice: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-200",
  Fix: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"
};

function announcementCategory(value) {
  return Object.hasOwn(CATEGORY_CLASSES, value) ? value : "Notice";
}

function announcementDate(value) {
  try {
    const date = value?.toDate ? value.toDate() : new Date(value);
    if (Number.isNaN(date.getTime())) return "Recently posted";
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(date);
  } catch {
    return "Recently posted";
  }
}

function announcementDateTime(value) {
  try {
    const date = value?.toDate ? value.toDate() : new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
  } catch {
    return "";
  }
}

function readAnnouncementIds(uid) {
  try {
    const value = JSON.parse(localStorage.getItem(`${READ_STORAGE_PREFIX}${uid}`) || "[]");
    return new Set(Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function initializeAnnouncements({ db, auth, app }) {
  const announcementsButton = document.getElementById("announcementsBtn");
  const unreadDot = document.getElementById("announcementsUnreadDot");
  const banner = document.getElementById("announcementBanner");
  const bannerCategory = document.getElementById("announcementBannerCategory");
  const bannerTitle = document.getElementById("announcementBannerTitle");
  const bannerMessage = document.getElementById("announcementBannerMessage");
  const bannerTime = document.getElementById("announcementBannerTime");
  const bannerDismiss = document.getElementById("announcementBannerDismiss");
  const modal = document.getElementById("announcementsModal");
  const closeButton = document.getElementById("closeAnnouncementsModalBtn");
  const historyList = document.getElementById("announcementsHistoryList");
  const adminSection = document.getElementById("announcementAdminSection");
  const adminForm = document.getElementById("announcementForm");
  const adminStatus = document.getElementById("announcementAdminStatus");
  const categoryInput = document.getElementById("announcementCategoryInput");
  const titleInput = document.getElementById("announcementTitleInput");
  const messageInput = document.getElementById("announcementMessageInput");

  let currentUid = null;
  let isAdmin = false;
  let announcements = [];
  let readIds = new Set();
  let unsubscribe = null;
  let authRevision = 0;
  let hasLoaded = false;

  function publishedAnnouncements() {
    return announcements.filter(({ data }) =>
      data.active === true && data.published === true
    );
  }

  function markRead(ids) {
    ids.forEach((id) => readIds.add(id));
    if (currentUid) {
      try {
        localStorage.setItem(
          `${READ_STORAGE_PREFIX}${currentUid}`,
          JSON.stringify([...readIds])
        );
      } catch {
        // The in-memory read state remains available for this session.
      }
    }
    renderBanner();
    renderHistory();
  }

  function setCategoryBadge(element, category) {
    const normalized = announcementCategory(category);
    element.textContent = normalized;
    element.className = `inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${CATEGORY_CLASSES[normalized]}`;
  }

  function renderBanner() {
    if (!banner || !currentUid) {
      banner?.classList.add("hidden");
      unreadDot?.classList.add("hidden");
      return;
    }

    const active = publishedAnnouncements();
    const unread = active.filter(({ id }) => !readIds.has(id));
    unreadDot?.classList.toggle("hidden", unread.length === 0);
    const latest = active[0];
    if (!latest || readIds.has(latest.id)) {
      banner.classList.add("hidden");
      return;
    }

    const { data } = latest;
    setCategoryBadge(bannerCategory, data.category);
    bannerTitle.textContent = typeof data.title === "string" && data.title.trim()
      ? data.title.trim()
      : "Workspace announcement";
    bannerMessage.textContent = typeof data.message === "string" ? data.message : "";
    bannerTime.textContent = announcementDate(data.createdAt);
    bannerTime.dateTime = announcementDateTime(data.createdAt);
    banner.classList.remove("hidden");
  }

  function setAdminStatus(message, isError = false) {
    if (!adminStatus) return;
    adminStatus.textContent = message;
    adminStatus.classList.toggle("hidden", !message);
    adminStatus.classList.toggle("text-rose-600", isError);
    adminStatus.classList.toggle("dark:text-rose-400", isError);
    adminStatus.classList.toggle("text-emerald-700", Boolean(message) && !isError);
    adminStatus.classList.toggle("dark:text-emerald-300", Boolean(message) && !isError);
  }

  function createAnnouncementCard({ id, data }) {
    const card = document.createElement("article");
    card.className = "rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-[#2a2642] dark:bg-[#131122]/70";

    const header = document.createElement("div");
    header.className = "flex flex-wrap items-start justify-between gap-2";
    const titleGroup = document.createElement("div");
    titleGroup.className = "min-w-0 flex-1";
    const titleLine = document.createElement("div");
    titleLine.className = "flex flex-wrap items-center gap-2";
    const badge = document.createElement("span");
    badge.className = "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-bold";
    setCategoryBadge(badge, data.category);
    const title = document.createElement("h3");
    title.className = "break-words text-sm font-bold text-slate-900 dark:text-slate-100";
    title.textContent = typeof data.title === "string" && data.title.trim()
      ? data.title.trim()
      : "Workspace announcement";
    titleLine.append(badge, title);

    const time = document.createElement("time");
    time.className = "mt-1 block text-[11px] text-slate-500 dark:text-slate-400";
    time.textContent = announcementDate(data.createdAt);
    time.dateTime = announcementDateTime(data.createdAt);
    titleGroup.append(titleLine, time);
    header.appendChild(titleGroup);

    const message = document.createElement("p");
    message.className = "mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700 dark:text-slate-300";
    message.textContent = typeof data.message === "string" ? data.message : "";
    card.append(header, message);

    if (isAdmin) {
      const controls = document.createElement("div");
      controls.className = "mt-3 flex flex-wrap gap-2 border-t border-slate-200 pt-3 dark:border-[#2a2642]";
      const isPublished = data.active === true && data.published === true;
      const toggleButton = document.createElement("button");
      toggleButton.type = "button";
      toggleButton.className = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-white dark:border-[#37314f] dark:text-slate-200 dark:hover:bg-[#201d36]";
      toggleButton.textContent = isPublished ? "Deactivate" : "Publish";
      toggleButton.addEventListener("click", async () => {
        try {
          await updateDoc(doc(db, "announcements", id), {
            active: !isPublished,
            published: true,
            updatedAt: serverTimestamp()
          });
          setAdminStatus(isPublished ? "Announcement deactivated." : "Announcement published.");
        } catch {
          setAdminStatus("Could not update this announcement. Check your connection and admin access.", true);
        }
      });

      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "rounded-lg px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30";
      deleteButton.textContent = "Delete";
      deleteButton.addEventListener("click", async () => {
        if (!window.confirm("Delete this announcement permanently?")) return;
        try {
          await deleteDoc(doc(db, "announcements", id));
          setAdminStatus("Announcement deleted.");
        } catch {
          setAdminStatus("Could not delete this announcement. Check your connection and admin access.", true);
        }
      });
      controls.append(toggleButton, deleteButton);
      card.appendChild(controls);
    }

    return card;
  }

  function renderHistory() {
    if (!historyList) return;
    historyList.replaceChildren();
    if (!hasLoaded) {
      const loading = document.createElement("p");
      loading.className = "py-8 text-center text-sm text-slate-500 dark:text-slate-400";
      loading.textContent = "Loading announcements…";
      historyList.appendChild(loading);
      return;
    }

    const visible = isAdmin
      ? announcements
      : publishedAnnouncements();
    if (!visible.length) {
      const empty = document.createElement("p");
      empty.className = "py-8 text-center text-sm text-slate-500 dark:text-slate-400";
      empty.textContent = "No announcements are available right now.";
      historyList.appendChild(empty);
      return;
    }

    visible.forEach((announcement) => {
      historyList.appendChild(createAnnouncementCard(announcement));
    });
  }

  function render() {
    renderBanner();
    renderHistory();
  }

  announcementsButton?.addEventListener("click", () => {
    app.openModal("announcementsModal");
    markRead(publishedAnnouncements().map(({ id }) => id));
  });
  closeButton?.addEventListener("click", () => app.closeModal("announcementsModal"));
  modal?.addEventListener("click", (event) => {
    if (event.target === modal) app.closeModal("announcementsModal");
  });
  bannerDismiss?.addEventListener("click", () => {
    const latestUnread = publishedAnnouncements().find(({ id }) => !readIds.has(id));
    if (latestUnread) markRead([latestUnread.id]);
  });

  adminForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const user = auth.currentUser;
    const category = announcementCategory(categoryInput?.value);
    const title = titleInput?.value.trim() || "";
    const message = messageInput?.value.trim() || "";
    if (!user || !isAdmin || !title || !message) {
      setAdminStatus("Enter a title and message before publishing.", true);
      return;
    }

    const submitButton = adminForm.querySelector('button[type="submit"]');
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Publishing…";
    }
    setAdminStatus("");
    try {
      await addDoc(collection(db, "announcements"), {
        category,
        title,
        message,
        active: true,
        published: true,
        authorUid: user.uid,
        createdAt: serverTimestamp()
      });
      adminForm.reset();
      setAdminStatus("Announcement published.");
    } catch {
      setAdminStatus("Could not publish. Check your connection and admin access.", true);
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "Publish announcement";
      }
    }
  });

  async function updateAuthVisibility(user) {
    const revision = ++authRevision;
    const nextUid = user?.uid || null;
    unsubscribe?.();
    unsubscribe = null;
    currentUid = nextUid;
    isAdmin = false;
    announcements = [];
    readIds = nextUid ? readAnnouncementIds(nextUid) : new Set();
    hasLoaded = !nextUid;
    announcementsButton?.classList.toggle("hidden", !nextUid);
    adminSection?.classList.add("hidden");
    render();

    if (!user) {
      app.closeModal("announcementsModal");
      return;
    }

    if (!nextUid || auth.currentUser?.uid !== nextUid) return;
    let hasAdminClaim = false;
    if (nextUid !== ANNOUNCEMENT_ADMIN_UID) {
      try {
        const token = await user.getIdTokenResult();
        if (revision !== authRevision || auth.currentUser?.uid !== nextUid) return;
        hasAdminClaim = token.claims.announcementsAdmin === true;
      } catch {
        hasAdminClaim = false;
      }
    }

    isAdmin = nextUid === ANNOUNCEMENT_ADMIN_UID || hasAdminClaim;
    adminSection?.classList.toggle("hidden", !isAdmin);
    render();

    const announcementsCollection = collection(db, "announcements");
    const announcementsQuery = isAdmin
      ? query(
          announcementsCollection,
          orderBy("createdAt", "desc"),
          limit(ANNOUNCEMENT_LIMIT)
        )
      : query(
          announcementsCollection,
          where("active", "==", true),
          where("published", "==", true),
          orderBy("createdAt", "desc"),
          limit(ANNOUNCEMENT_LIMIT)
        );
    unsubscribe = onSnapshot(
      announcementsQuery,
      (snapshot) => {
        if (auth.currentUser?.uid !== nextUid) return;
        announcements = snapshot.docs.map((announcement) => ({
          id: announcement.id,
          data: announcement.data()
        })).sort((left, right) =>
          announcementDateTime(right.data.createdAt).localeCompare(
            announcementDateTime(left.data.createdAt)
          )
        ).slice(0, ANNOUNCEMENT_LIMIT);
        hasLoaded = true;
        if (modal && !modal.classList.contains("hidden")) {
          markRead(publishedAnnouncements().map(({ id }) => id));
        } else {
          render();
        }
      },
      (error) => {
        if (auth.currentUser?.uid !== nextUid) return;
        console.error("Announcements snapshot error:", error);
        hasLoaded = true;
        render();
      }
    );
  }

  return { updateAuthVisibility };
}
