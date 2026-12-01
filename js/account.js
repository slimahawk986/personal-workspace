import {
  updateProfile,
  updatePassword,
  sendPasswordResetEmail,
  signOut,
  deleteUser
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";

const ACCOUNT_AVATAR_STORAGE_PREFIX = "nexusAccountAvatarPreset:";
const ACCOUNT_AVATAR_PRESETS = [
  {
    id: "orchid",
    grid: [
      "..HHHH..",
      ".HHHHHH.",
      ".HSSSSH.",
      ".SESSES.",
      ".BSSSSB.",
      ".SSMMSS.",
      "..SSSS..",
      "...SS..."
    ],
    colors: { H: "#422768", S: "#FFD3A6", E: "#33224A", M: "#D65772", B: "#F08D9C" }
  },
  {
    id: "mint",
    grid: [
      ".HHHHH..",
      "HHHHHHH.",
      ".HSSSSH.",
      ".SESSES.",
      ".BSSSSB.",
      ".SSMMSS.",
      "..SSSS..",
      "...SS..."
    ],
    colors: { H: "#245A54", S: "#F3C28F", E: "#263B45", M: "#C94F67", B: "#E98986" }
  },
  {
    id: "sunset",
    grid: [
      ".CCCCCC.",
      ".CCCCCC.",
      ".HSSSSH.",
      ".SESSES.",
      ".BSSSSB.",
      ".SSMMSS.",
      "..SSSS..",
      "...SS..."
    ],
    colors: { C: "#FFC56D", H: "#6B3145", S: "#FFD1A2", E: "#3A2634", M: "#D84F57", B: "#F18A7E" }
  }
];

export function initializeAccountManagement({ auth, app, firestoreData }) {
  const accountBtn = document.getElementById("accountBtn");
  const accountModal = document.getElementById("accountModal");
  const closeAccountModalBtn = document.getElementById("closeAccountModalBtn");
  const accountEmail = document.getElementById("accountEmail");
  const accountProvider = document.getElementById("accountProvider");
  const accountPixelAvatar = document.getElementById("accountPixelAvatar");
  const shuffleAccountAvatarBtn = document.getElementById("shuffleAccountAvatarBtn");
  const accountAvatarInitials = document.getElementById("accountAvatarInitials");
  const accountDisplayNamePreview = document.getElementById("accountDisplayNamePreview");
  const displayNameForm = document.getElementById("displayNameForm");
  const accountDisplayName = document.getElementById("accountDisplayName");
  const displayNameMessage = document.getElementById("displayNameMessage");
  const passwordManagementSection = document.getElementById("passwordManagementSection");
  const passwordForm = document.getElementById("passwordForm");
  const accountNewPassword = document.getElementById("accountNewPassword");
  const passwordMessage = document.getElementById("passwordMessage");
  const sendPasswordResetBtn = document.getElementById("sendPasswordResetBtn");
  const accountActionMessage = document.getElementById("accountActionMessage");
  const deleteAccountBtn = document.getElementById("deleteAccountBtn");
  const switchAccountBtn = document.getElementById("switchAccountBtn");
  const signOutBtn = document.getElementById("signOutBtn");
  let currentAvatarPresetIndex = 0;
  let currentAvatarStorageKey = "";

  function setAccountMessage(element, message, isError = false) {
    if (!element) {
      console.warn("Account message element is unavailable:", message);
      return;
    }
    element.textContent = message;
    element.classList.remove("hidden", "text-rose-600", "dark:text-rose-400", "text-emerald-600", "dark:text-emerald-400");
    element.classList.add(isError ? "text-rose-600" : "text-emerald-600");
    element.classList.add(isError ? "dark:text-rose-400" : "dark:text-emerald-400");
  }

  function getAccountErrorMessage(error, action) {
    if (error?.code === "auth/requires-recent-login") {
      return `For security, sign out and sign back in before ${action}.`;
    }
    return error?.message || `Unable to ${action}. Please try again.`;
  }

  function updateProfilePreview() {
    const displayName = accountDisplayName.value.trim();
    const nameParts = displayName.split(/\s+/).filter(Boolean);
    const initials = nameParts.length > 1
      ? `${nameParts[0][0]}${nameParts[nameParts.length - 1][0]}`
      : nameParts[0]?.slice(0, 2) || "NW";
    if (accountAvatarInitials) accountAvatarInitials.textContent = initials.toLocaleUpperCase();
    if (accountDisplayNamePreview) accountDisplayNamePreview.textContent = displayName || "Your name";
  }

  function renderAccountPixelAvatar(preset) {
    if (!accountPixelAvatar) return;
    const svgNamespace = "http://www.w3.org/2000/svg";
    const pixels = preset.grid.flatMap((row, y) => [...row].map((pixel, x) => ({ pixel, x, y })));
    accountPixelAvatar.replaceChildren(...pixels
      .filter(({ pixel }) => pixel !== ".")
      .map(({ pixel, x, y }) => {
        const rect = document.createElementNS(svgNamespace, "rect");
        rect.setAttribute("x", String(x));
        rect.setAttribute("y", String(y));
        rect.setAttribute("width", "1");
        rect.setAttribute("height", "1");
        rect.setAttribute("fill", preset.colors[pixel]);
        return rect;
      }));
  }

  function loadAccountPixelAvatar(user) {
    currentAvatarStorageKey = `${ACCOUNT_AVATAR_STORAGE_PREFIX}${user.uid}`;
    let savedPresetId = null;
    try {
      savedPresetId = localStorage.getItem(currentAvatarStorageKey);
    } catch (error) {
      console.error("Unable to load the saved account avatar preset:", error);
      setAccountMessage(accountActionMessage, "The saved profile picture could not be loaded; using the default.", true);
    }
    const savedIndex = ACCOUNT_AVATAR_PRESETS.findIndex((preset) => preset.id === savedPresetId);
    currentAvatarPresetIndex = savedIndex >= 0 ? savedIndex : 0;
    renderAccountPixelAvatar(ACCOUNT_AVATAR_PRESETS[currentAvatarPresetIndex]);
  }

  function shuffleAccountPixelAvatar() {
    currentAvatarPresetIndex = (currentAvatarPresetIndex + 1) % ACCOUNT_AVATAR_PRESETS.length;
    const preset = ACCOUNT_AVATAR_PRESETS[currentAvatarPresetIndex];
    renderAccountPixelAvatar(preset);
    try {
      localStorage.setItem(currentAvatarStorageKey, preset.id);
      accountActionMessage.classList.add("hidden");
    } catch (error) {
      console.error("Unable to save the account avatar preset:", error);
      setAccountMessage(accountActionMessage, "The picture changed, but this choice could not be saved in this browser.", true);
    }
  }

  function openAccountModal(user) {
    if (!user) return;
    if (
      !accountModal ||
      !accountEmail ||
      !accountProvider ||
      !accountDisplayName ||
      !passwordManagementSection ||
      !displayNameMessage ||
      !passwordMessage ||
      !accountActionMessage ||
      !accountNewPassword
    ) {
      console.warn("Account settings are unavailable because required UI elements are missing.");
      return;
    }
    const providers = user.providerData.map((provider) => provider.providerId);
    accountEmail.textContent = user.email || "No email address";
    accountProvider.textContent = providers.includes("google.com")
      ? "Google"
      : "Email & Password";
    accountDisplayName.value = user.displayName || "";
    updateProfilePreview();
    passwordManagementSection.classList.toggle("hidden", !providers.includes("password"));
    displayNameMessage.classList.add("hidden");
    passwordMessage.classList.add("hidden");
    accountActionMessage.classList.add("hidden");
    accountNewPassword.value = "";
    loadAccountPixelAvatar(user);
    app.openModal("accountModal");
  }

  function updateAuthVisibility(user) {
    if (user) {
      accountBtn?.classList.remove("hidden");
      signOutBtn?.classList.remove("hidden");
    } else {
      accountBtn?.classList.add("hidden");
      signOutBtn?.classList.add("hidden");
      app.closeModal("accountModal");
    }
  }

  accountBtn?.addEventListener("click", () => openAccountModal(auth.currentUser));
  closeAccountModalBtn?.addEventListener("click", () => {
    app.closeModal("accountModal");
  });
  accountModal?.addEventListener("click", (event) => {
    if (event.target === accountModal) {
      app.closeModal("accountModal");
    }
  });

  accountDisplayName?.addEventListener("input", updateProfilePreview);
  shuffleAccountAvatarBtn?.addEventListener("click", shuffleAccountPixelAvatar);

  displayNameForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user) return;
    try {
      await updateProfile(user, { displayName: accountDisplayName.value.trim() });
      setAccountMessage(displayNameMessage, "Display name updated.");
    } catch (error) {
      setAccountMessage(displayNameMessage, getAccountErrorMessage(error, "updating your display name"), true);
    }
  });

  passwordForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user) return;
    try {
      await updatePassword(user, accountNewPassword.value);
      accountNewPassword.value = "";
      setAccountMessage(passwordMessage, "Password updated.");
    } catch (error) {
      setAccountMessage(passwordMessage, getAccountErrorMessage(error, "updating your password"), true);
    }
  });

  sendPasswordResetBtn?.addEventListener("click", async () => {
    const email = auth.currentUser?.email;
    if (!email) {
      setAccountMessage(passwordMessage, "A password reset email cannot be sent because this account has no email address.", true);
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      setAccountMessage(passwordMessage, `Password reset email sent to ${email}.`);
    } catch (error) {
      setAccountMessage(passwordMessage, getAccountErrorMessage(error, "sending a password reset email"), true);
    }
  });

  switchAccountBtn?.addEventListener("click", async () => {
    try {
      await signOut(auth);
    } catch (error) {
      setAccountMessage(accountActionMessage, getAccountErrorMessage(error, "switching accounts"), true);
    }
  });

  deleteAccountBtn?.addEventListener("click", async () => {
    const user = auth.currentUser;
    if (!user || !window.confirm("Delete your account and its cloud workspace? This cannot be undone.")) return;
    let dataSnapshot;
    try {
      dataSnapshot = await firestoreData.snapshotUserData(user.uid);
      await firestoreData.deleteUserData(user.uid, dataSnapshot);
      await deleteUser(user);
    } catch (error) {
      if (dataSnapshot && auth.currentUser?.uid === user.uid) {
        try {
          await firestoreData.restoreUserData(user.uid, dataSnapshot);
        } catch (restoreError) {
          setAccountMessage(
            accountActionMessage,
            `${getAccountErrorMessage(error, "deleting your account")} Workspace data could not be restored: ${restoreError.message}`,
            true
          );
          return;
        }
      }
      setAccountMessage(accountActionMessage, getAccountErrorMessage(error, "deleting your account"), true);
      return;
    }
    try {
      localStorage.removeItem(app.storageKey);
      localStorage.removeItem(`${ACCOUNT_AVATAR_STORAGE_PREFIX}${user.uid}`);
    } catch {
      app.showToast("Account deleted, but local workspace data could not be cleared.", "error");
    }
    app.setState(app.getEmptyState());
    app.renderAll();
  });

  signOutBtn?.addEventListener("click", async () => {
    try {
      await signOut(auth);
    } catch (error) {
      console.error("Sign out error:", error);
    }
  });

  return { updateAuthVisibility };
}
