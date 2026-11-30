import {
  addDoc,
  collection,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const FEEDBACK_CATEGORIES = new Set(["Bug", "Feature Idea", "UI / Mobile Issue"]);

export function initializePilotFeedback({ db, auth, app }) {
  const feedbackButton = document.getElementById("pilotFeedbackBtn");
  const modal = document.getElementById("pilotFeedbackModal");
  const closeButton = document.getElementById("closePilotFeedbackBtn");
  const form = document.getElementById("pilotFeedbackForm");
  const categoryInput = document.getElementById("pilotFeedbackCategory");
  const messageInput = document.getElementById("pilotFeedbackMessage");
  const status = document.getElementById("pilotFeedbackStatus");
  const submitButton = form?.querySelector('button[type="submit"]');

  function setStatus(message, isError = false) {
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("hidden", !message);
    status.classList.toggle("text-rose-600", isError);
    status.classList.toggle("dark:text-rose-400", isError);
    status.classList.toggle("text-emerald-700", Boolean(message) && !isError);
    status.classList.toggle("dark:text-emerald-300", Boolean(message) && !isError);
  }

  function showWriteError(error) {
    const errorCode = error?.code || "unknown";
    console.error("Pilot feedback write failed with Firestore error code:", errorCode, error);
    const message = errorCode === "permission-denied"
      ? "Feedback could not be sent: Firestore denied permission. Please check the pilotFeedback rules and sign-in status."
      : `Feedback could not be sent (${errorCode}). Please try again when your connection is available.`;
    setStatus(message, true);
    app.showToast(message, "error");
  }

  function openFeedbackModal() {
    if (!auth.currentUser) return;
    setStatus("");
    app.openModal("pilotFeedbackModal");
    messageInput?.focus();
  }

  feedbackButton?.addEventListener("click", openFeedbackModal);
  closeButton?.addEventListener("click", () => app.closeModal("pilotFeedbackModal"));
  modal?.addEventListener("click", (event) => {
    if (event.target === modal) app.closeModal("pilotFeedbackModal");
  });

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    const user = auth.currentUser;
    const category = categoryInput?.value || "";
    const message = messageInput?.value.trim() || "";
    if (!user || !FEEDBACK_CATEGORIES.has(category) || !message) {
      setStatus("Choose a category and enter a message before sending.", true);
      return;
    }

    const selectedRating = form.querySelector('input[name="pilotFeedbackRating"]:checked')?.value;
    const payload = {
      uid: user.uid,
      email: user.email,
      category,
      message,
      rating: selectedRating ? Number(selectedRating) : null,
      userAgent: navigator.userAgent,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      createdAt: serverTimestamp()
    };

    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Sending…";
    }

    let writePromise;
    try {
      writePromise = addDoc(collection(db, "pilotFeedback"), payload);
    } catch (error) {
      showWriteError(error);
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "Send feedback";
      }
      return;
    }

    form.reset();
    setStatus("");
    app.closeModal("pilotFeedbackModal");
    app.showToast("Feedback saved and will sync when online.");
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Send feedback";
    }

    void Promise.resolve(writePromise).catch(showWriteError);
  });

  function updateAuthVisibility(user) {
    feedbackButton?.classList.toggle("hidden", !user);
    if (!user) app.closeModal("pilotFeedbackModal");
  }

  return { updateAuthVisibility };
}
