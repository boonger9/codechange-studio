// Firebase 묶음 (tools/build_site.mjs가 esbuild로 lib/fb.js 하나로 만듦)
export { initializeApp } from 'firebase/app';
export {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut,
  browserLocalPersistence, setPersistence,
} from 'firebase/auth';
export {
  initializeFirestore, persistentLocalCache, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, collection,
  query, orderBy, where, getDocs, onSnapshot, serverTimestamp, arrayUnion, arrayRemove, Bytes,
} from 'firebase/firestore';
