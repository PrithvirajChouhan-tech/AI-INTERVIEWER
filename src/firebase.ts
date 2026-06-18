/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, signInAnonymously as authSignInAnonymously } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  projectId: "gen-lang-client-0420095789",
  appId: "1:887622350355:web:bba1264b0857d5a6f171e6",
  apiKey: "AIzaSyDjOiFleb-HVBQLw0LZlXDs8zcN2zoaTS8",
  authDomain: "gen-lang-client-0420095789.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-075a3963-cfb9-409a-baba-2dc4459849cc",
  storageBucket: "gen-lang-client-0420095789.firebasestorage.app",
  messagingSenderId: "887622350355"
};

// Initialize Firebase App
const app = initializeApp(firebaseConfig);

// Initialize Services
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
export const signInAnonymously = () => authSignInAnonymously(auth);
export const db = getFirestore(app);

export default app;
