import {
  getAuth,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { initializeAccountManagement } from "./account.js";
import { initializeAnnouncements } from "./announcements.js";
import { initializeCloudSync } from "./cloud-sync.js";
import { createFirestoreDataLayer } from "./firestore-data.js";
import { initializePilotFeedback } from "./pilot-feedback.js";

const firebaseConfig = {
    apiKey: "AIzaSyDeoZCT-UjewiLh4KbLZBIFSXkWXS_XxCw",
    authDomain: "nexus-personal-workspace-c9773.firebaseapp.com",
    projectId: "nexus-personal-workspace-c9773",
    storageBucket: "nexus-personal-workspace-c9773.firebasestorage.app",
    messagingSenderId: "304290182341",
    appId: "1:304290182341:web:bf4229ceb6afb2aa47ecac"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager()
    })
  });
} catch (error) {
  if (!["failed-precondition", "unimplemented"].includes(error?.code)) throw error;
  console.warn("Persistent Firestore cache is unavailable; using the in-memory cache.", error);
  db = getFirestore(app);
}
const workspaceApi = window.workspaceApp;
const firestoreData = createFirestoreDataLayer({ db, auth, app: workspaceApi });
const accountManagement = initializeAccountManagement({ auth, app: workspaceApi, firestoreData });
const announcements = initializeAnnouncements({ db, auth, app: workspaceApi });
const pilotFeedback = initializePilotFeedback({ db, auth, app: workspaceApi });
const cloudSync = initializeCloudSync({ auth, app: workspaceApi, firestoreData });

const authForm = document.getElementById("authForm");
const authEmail = document.getElementById("authEmail");
const authPassword = document.getElementById("authPassword");
const authSubmitBtn = document.getElementById("authSubmitBtn");
const authSubmitBtnLabel = document.getElementById("authSubmitBtnLabel");
const authSubmitSpinner = document.getElementById("authSubmitSpinner");
const authModeSubtitle = document.getElementById("authModeSubtitle");
const authSignInTab = document.getElementById("authSignInTab");
const toggleAuthModeBtn = document.getElementById("toggleAuthModeBtn");
const toggleAuthPasswordVisibilityBtn = document.getElementById("toggleAuthPasswordVisibilityBtn");
const googleAuthBtn = document.getElementById("googleAuthBtn");
const googleAuthBtnLabel = document.getElementById("googleAuthBtnLabel");
const googleAuthIcon = document.getElementById("googleAuthIcon");
const googleAuthSpinner = document.getElementById("googleAuthSpinner");
const authErrorMsg = document.getElementById("authErrorMsg");
const authErrorText = document.getElementById("authErrorText");
const signOutBtn = document.getElementById("signOutBtn");

let isSignUpMode = false;

const authErrorMessages = {
  "auth/invalid-email": "Enter a valid email address and try again.",
  "auth/invalid-credential": "That email and password combination doesn't match. Check your details and try again.",
  "auth/user-not-found": "That email and password combination doesn't match. Check your details and try again.",
  "auth/wrong-password": "That email and password combination doesn't match. Check your details and try again.",
  "auth/email-already-in-use": "An account already uses this email. Switch to Sign In or use another email.",
  "auth/weak-password": "Choose a stronger password with at least 6 characters.",
  "auth/too-many-requests": "There have been too many attempts. Wait a little while, then try again.",
  "auth/network-request-failed": "We couldn't reach the sign-in service. Check your connection and try again.",
  "auth/popup-closed-by-user": "The Google sign-in window was closed before sign-in finished.",
  "auth/popup-blocked": "Your browser blocked the Google sign-in window. Allow pop-ups and try again.",
  "auth/account-exists-with-different-credential": "An account already exists with this email. Sign in using its original method.",
  "auth/user-disabled": "This account is currently disabled. Contact support for help.",
  "auth/operation-not-allowed": "This sign-in method is currently unavailable. Try another method."
};

function setError(error) {
  const code = error?.code;
  authErrorText.textContent = Object.hasOwn(authErrorMessages, code)
    ? authErrorMessages[code]
    : "We couldn't complete sign-in. Check your details and try again.";
  authErrorMsg.classList.remove("hidden");
  authErrorMsg.classList.add("flex");
}

function clearError() {
  authErrorText.textContent = "";
  authErrorMsg.classList.add("hidden");
  authErrorMsg.classList.remove("flex");
}

function updateAuthMode(isSignUp) {
  isSignUpMode = isSignUp;
  clearError();
  const selectedTabClasses = ["bg-white", "shadow-sm", "text-slate-900", "dark:bg-[#29243f]", "dark:text-white"];
  const unselectedTabClasses = ["text-slate-600", "hover:text-slate-900", "dark:text-slate-400", "dark:hover:text-slate-100"];
  [authSignInTab, toggleAuthModeBtn].forEach((tab, index) => {
    const selected = index === 1 ? isSignUpMode : !isSignUpMode;
    tab.setAttribute("aria-selected", String(selected));
    tab.classList.remove(...selectedTabClasses, ...unselectedTabClasses);
    tab.classList.add("rounded-lg", "px-3", "py-2", "text-sm", "font-semibold", "transition");
    tab.classList.add(...(selected ? selectedTabClasses : unselectedTabClasses));
  });
  if (authSubmitBtnLabel) authSubmitBtnLabel.textContent = isSignUpMode ? "Create Account" : "Sign In";
  if (authModeSubtitle) {
    authModeSubtitle.textContent = isSignUpMode
      ? "Create a new account with email and password."
      : "Sign in to your account or create a new one to continue.";
  }
  if (authPassword) authPassword.autocomplete = isSignUpMode ? "new-password" : "current-password";
}

function setAuthSubmitting(isSubmitting, method = "password") {
  authSubmitBtn.disabled = isSubmitting;
  googleAuthBtn.disabled = isSubmitting;
  authSignInTab.disabled = isSubmitting;
  toggleAuthModeBtn.disabled = isSubmitting;
  toggleAuthPasswordVisibilityBtn.disabled = isSubmitting;
  authForm.setAttribute("aria-busy", String(isSubmitting));
  authSubmitSpinner.classList.toggle("hidden", !isSubmitting || method !== "password");
  googleAuthIcon?.classList.toggle("hidden", isSubmitting && method === "google");
  googleAuthSpinner.classList.toggle("hidden", !isSubmitting || method !== "google");
  authSubmitBtnLabel.textContent = isSubmitting && method === "password"
    ? (isSignUpMode ? "Creating account..." : "Signing in...")
    : (isSignUpMode ? "Create Account" : "Sign In");
  googleAuthBtnLabel.textContent = isSubmitting && method === "google"
    ? "Connecting..."
    : "Continue with Google";
}

authSignInTab?.addEventListener("click", () => updateAuthMode(false));
toggleAuthModeBtn?.addEventListener("click", () => updateAuthMode(true));
toggleAuthPasswordVisibilityBtn?.addEventListener("click", () => {
  const showPassword = authPassword.type === "password";
  authPassword.type = showPassword ? "text" : "password";
  toggleAuthPasswordVisibilityBtn.textContent = showPassword ? "Hide" : "Show";
  toggleAuthPasswordVisibilityBtn.setAttribute("aria-label", showPassword ? "Hide password" : "Show password");
  toggleAuthPasswordVisibilityBtn.setAttribute("aria-pressed", String(showPassword));
});

authForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearError();
  setAuthSubmitting(true);
  try {
    if (isSignUpMode) {
      await createUserWithEmailAndPassword(auth, authEmail.value.trim(), authPassword.value);
    } else {
      await signInWithEmailAndPassword(auth, authEmail.value.trim(), authPassword.value);
    }
  } catch (err) {
    console.error("Firebase email authentication failed:", err);
    setError(err);
  } finally {
    setAuthSubmitting(false);
  }
});

googleAuthBtn?.addEventListener("click", async () => {
  clearError();
  setAuthSubmitting(true, "google");
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    if (err?.code !== "auth/popup-closed-by-user") {
      console.error("Firebase Google authentication failed:", err);
      setError(err);
    }
  } finally {
    setAuthSubmitting(false);
  }
});

onAuthStateChanged(auth, async (user) => {
  void announcements.updateAuthVisibility(user);
  pilotFeedback.updateAuthVisibility(user);
// --- ACCOUNT MANAGEMENT START ---
  accountManagement.updateAuthVisibility(user);
// --- ACCOUNT MANAGEMENT END ---
// --- CLOUD SYNC STATUS START ---
  cloudSync.updateAuthVisibility(user);
// --- CLOUD SYNC STATUS END ---
  if (!user?.uid) {
    workspaceApi.openModal("authGateModal");
    return;
  }
  signOutBtn?.classList.remove("hidden");
  workspaceApi.closeModal("authGateModal");

  await cloudSync.loadWorkspaceFromCloud(user);
  if (auth.currentUser?.uid === user.uid) {
    window.dispatchEvent(new Event("nexus-workspace-auth-ready"));
  }
});
