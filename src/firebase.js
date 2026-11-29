import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import {
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyBghDQYhpnLcXzzKsG8MtKHEre_wUaIYJM",
  authDomain: "lapose-d2a83.firebaseapp.com",
  projectId: "lapose-d2a83",
  storageBucket: "lapose-d2a83.firebasestorage.app",
  messagingSenderId: "633119883215",
  appId: "1:633119883215:web:9edb546bdd7ee505919cba",
  measurementId: "G-XBH8CV4L5Y",
};

export const firebaseApp = initializeApp(firebaseConfig);

// Firestore z lokalnym cache (IndexedDB): dane sa dostepne od razu po
// odswiezeniu strony, a zapisy offline sa wysylane po odzyskaniu sieci.
// Jesli IndexedDB jest niedostepne (np. tryb prywatny), uzywamy pamieci.
function createDb() {
  try {
    return initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
      ignoreUndefinedProperties: true,
    });
  } catch {
    return initializeFirestore(firebaseApp, {
      localCache: memoryLocalCache(),
      ignoreUndefinedProperties: true,
    });
  }
}

export const db = createDb();
export const auth = getAuth(firebaseApp);
