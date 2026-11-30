import {
  updateProfile,
  updatePassword,
  sendPasswordResetEmail,
  signOut,
  deleteUser
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
export function initializeAccountManagement({ auth, app, firestoreData }) {
  const accountBtn = document.getElementById("accountBtn");
  const accountModal = document.getElementById("accountModal");
  const closeAccountModalBtn = document.getElementById("closeAccountModalBtn");
  const accountEmail = document.getElementById("accountEmail");
  const accountProvider = document.getElementById("accountProvider");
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
    passwordManagementSection.classList.toggle("hidden", !providers.includes("password"));
    displayNameMessage.classList.add("hidden");
    passwordMessage.classList.add("hidden");
    accountActionMessage.classList.add("hidden");
    accountNewPassword.value = "";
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
