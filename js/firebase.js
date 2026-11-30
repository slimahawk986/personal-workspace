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
const authModeSubtitle = document.getElementById("authModeSubtitle");
const toggleAuthModeBtn = document.getElementById("toggleAuthModeBtn");
const googleAuthBtn = document.getElementById("googleAuthBtn");
const authErrorMsg = document.getElementById("authErrorMsg");
const signOutBtn = document.getElementById("signOutBtn");

let isSignUpMode = false;

function setError(msg) {
  authErrorMsg.textContent = msg;
  authErrorMsg.classList.remove("hidden");
}

function clearError() {
  authErrorMsg.textContent = "";
  authErrorMsg.classList.add("hidden");
}

toggleAuthModeBtn?.addEventListener("click", () => {
  isSignUpMode = !isSignUpMode;
  clearError();
  if (authSubmitBtn) authSubmitBtn.textContent = isSignUpMode ? "Create Account" : "Sign In";
  toggleAuthModeBtn.textContent = isSignUpMode
    ? "Already have an account? Sign In"
    : "Need an account? Sign Up";
  if (authModeSubtitle) {
    authModeSubtitle.textContent = isSignUpMode
      ? "Create a new account with email and password."
      : "Sign in to your account or create a new one to continue.";
  }
});

authForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearError();
  try {
    if (isSignUpMode) {
      await createUserWithEmailAndPassword(auth, authEmail.value.trim(), authPassword.value);
    } else {
      await signInWithEmailAndPassword(auth, authEmail.value.trim(), authPassword.value);
    }
  } catch (err) {
    setError(err.message);
  }
});

googleAuthBtn?.addEventListener("click", async () => {
  clearError();
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    setError(err.message);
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
