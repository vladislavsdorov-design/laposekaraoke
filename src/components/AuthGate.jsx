// import { useMemo, useState } from 'react'
// import { deleteCookie, getCookie, setCookie } from '../lib/cookies'

// export default function AuthGate({ cookieName, password, title, children }) {
//   const [value, setValue] = useState('')
//   const isAuthed = useMemo(() => getCookie(cookieName) === '1', [cookieName])
//   const [localAuthed, setLocalAuthed] = useState(isAuthed)

//   if (localAuthed) {
//     return (
//       <div className="page">
//         <div className="topbar">
//           <div className="brand">
//             <div className="brandMark">LaPose</div>
//             <div className="brandSub">{title}</div>
//           </div>
//           <button
//             className="btn btnGhost"
//             type="button"
//             onClick={() => {
//               deleteCookie(cookieName)
//               setLocalAuthed(false)
//             }}
//           >
//             Wyloguj
//           </button>
//         </div>
//         {children}
//       </div>
//     )
//   }

//   return (
//     <div className="page">
//       <div className="card">
//         <div className="brandBlock">
//           <div className="brandMark">LaPose</div>
//           <div className="brandSub">{title}</div>
//         </div>
//         <div className="form">
//           <label className="label" htmlFor="password">
//             Haslo
//           </label>
//           <input
//             id="password"
//             className="input"
//             type="password"
//             value={value}
//             onChange={(e) => setValue(e.target.value)}
//             placeholder="Wpisz haslo"
//             autoComplete="current-password"
//           />
//           <button
//             className="btn"
//             type="button"
//             onClick={() => {
//               if (value === password) {
//                 setCookie(cookieName, '1', { days: 30 })
//                 setLocalAuthed(true)
//               } else {
//                 setValue('')
//               }
//             }}
//           >
//             Zaloguj
//           </button>
//           <div className="hint">Jesli haslo jest niepoprawne, pole zostanie wyczyszczone.</div>
//         </div>
//       </div>
//     </div>
//   )
// }
import { useEffect, useState } from "react";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import { auth } from "../firebase";

export default function AuthGate({ title, children }) {
  const [user, setUser] = useState(undefined); // undefined = ladowanie, null = niezalogowany
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => onAuthStateChanged(auth, setUser), []);

  async function handleLogin() {
    setError("");
    setBusy(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      setPassword("");
    } catch {
      setError("Niepoprawny e-mail lub haslo.");
      setPassword("");
    } finally {
      setBusy(false);
    }
  }

  if (user === undefined) {
    return (
      <div className="page">
        <div className="hint">Ladowanie...</div>
      </div>
    );
  }

  if (user) {
    return (
      <div className="page">
        <div className="topbar">
          <div className="brand">
            <div className="brandMark">LaPose</div>
            <div className="brandSub">{title}</div>
          </div>
          <button
            className="btn btnGhost"
            type="button"
            onClick={() => signOut(auth)}
          >
            Wyloguj
          </button>
        </div>
        {children}
      </div>
    );
  }

  return (
    <div className="page">
      <div className="card">
        <div className="brandBlock">
          <div className="brandMark">LaPose</div>
          <div className="brandSub">{title}</div>
        </div>
        <div className="form">
          <label className="label" htmlFor="email">
            E-mail
          </label>
          <input
            id="email"
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="admin@lapose.pl"
            autoComplete="username"
          />
          <label className="label" htmlFor="password">
            Haslo
          </label>
          <input
            id="password"
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleLogin()}
            placeholder="Wpisz haslo"
            autoComplete="current-password"
          />
          <button
            className="btn"
            type="button"
            onClick={handleLogin}
            disabled={busy}
          >
            {busy ? "..." : "Zaloguj"}
          </button>
          {error ? <div className="hint">{error}</div> : null}
        </div>
      </div>
    </div>
  );
}
