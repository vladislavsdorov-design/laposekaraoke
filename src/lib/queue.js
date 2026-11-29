/**
 * Warstwa danych kolejki karaoke — Cloud Firestore.
 *
 * Struktura:
 *   queue/{entryId}   — zgloszenie (name, track, status, order, ...)
 *   state/current     — { nowId } — kto jest teraz na scenie
 *   state/event       — { djName, hostName } — ekipa wieczoru (strona glowna)
 *
 * Kolejnosc kolejki wyznacza pole `order` (liczba). Nowe zgloszenia dostaja
 * order = Date.now(), a przeciaganie ustawia wartosc pomiedzy sasiadami,
 * dzieki czemu zmiana pozycji to zapis jednego dokumentu.
 *
 * Operacje zmieniajace "TERAZ" wykonywane sa w transakcjach, wiec dwa
 * urzadzenia DJ-a nie rozjada stanu kolejki.
 */
import {
  addDoc,
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "../firebase";

export const ACTIVE_STATUSES = ["pending", "now"];
export const FINISHED_STATUSES = ["done", "no_track", "skipped", "cancelled"];

const MAX_NAME = 28;
const MAX_TRACK = 160;

const queueCol = collection(db, "queue");
const stateRef = doc(db, "state", "current");
const eventRef = doc(db, "state", "event");
const entryRef = (id) => doc(db, "queue", id);

// ---------- helpers ----------

function tsToMillis(value) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value.toMillis === "function") return value.toMillis();
  return 0;
}

function fromSnap(snap) {
  const data = snap.data({ serverTimestamps: "estimate" }) || {};
  return {
    id: snap.id,
    ...data,
    order: typeof data.order === "number" ? data.order : tsToMillis(data.createdAt),
    createdAtMs: tsToMillis(data.createdAt),
    updatedAtMs: tsToMillis(data.updatedAt),
  };
}

function byOrder(a, b) {
  if (a.order !== b.order) return a.order - b.order;
  return a.id.localeCompare(b.id);
}

function clip(value, max) {
  const clean = String(value ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max) : clean;
}

/** Aktywna kolejka: najpierw osoba "TERAZ", potem oczekujacy wg `order`. */
export function sortActive(entries, nowId) {
  const active = entries.filter((x) => ACTIVE_STATUSES.includes(x.status));
  const now = active.filter((x) => x.id === nowId || x.status === "now");
  const pending = active
    .filter((x) => !(x.id === nowId || x.status === "now"))
    .sort(byOrder);
  return [...now.sort(byOrder), ...pending];
}

export function sortHistory(entries, limit = 60) {
  return entries
    .filter((x) => FINISHED_STATUSES.includes(x.status))
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, limit);
}

export function getQueueStats(entries) {
  return entries.reduce(
    (acc, item) => {
      const status = item?.status || "unknown";
      acc.total += 1;
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    },
    { total: 0 }
  );
}

export function formatStatus(status) {
  const map = {
    pending: "W kolejce",
    now: "Teraz",
    done: "Wykonane",
    no_track: "Brak utworu",
    skipped: "Pominieto",
    cancelled: "Anulowano",
  };
  return map[status] || "Nieznany";
}

export function formatTrackLine(entry) {
  if (!entry) return "—";
  if (entry.trackArtist && entry.trackTitle) {
    const meta = [entry.trackYear, entry.trackStyle].filter(Boolean).join(", ");
    return meta
      ? `${entry.trackArtist} - ${entry.trackTitle} (${meta})`
      : `${entry.trackArtist} - ${entry.trackTitle}`;
  }
  return entry.track || "—";
}

export function formatEta(minutes) {
  if (minutes <= 0) return "Wkrotce";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0) return `${h} godz ${m} min`;
  return `${m} min`;
}

// ---------- subskrypcje ----------

function snapshotMeta(snap) {
  return {
    fromCache: snap.metadata.fromCache,
    hasPendingWrites: snap.metadata.hasPendingWrites,
  };
}

/** Tylko aktywne zgloszenia (strona glowna, ekran zapowiedzi). */
export function subscribeActive(callback, onError) {
  const q = query(queueCol, where("status", "in", ACTIVE_STATUSES));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => callback(snap.docs.map(fromSnap), snapshotMeta(snap)),
    (err) => onError?.(err)
  );
}

/** Wszystkie zgloszenia (panel DJ — aktywne + historia). */
export function subscribeAll(callback, onError) {
  return onSnapshot(
    queueCol,
    { includeMetadataChanges: true },
    (snap) => callback(snap.docs.map(fromSnap), snapshotMeta(snap)),
    (err) => onError?.(err)
  );
}

export function subscribeNowId(callback, onError) {
  return onSnapshot(
    stateRef,
    (snap) => callback(snap.exists() ? snap.data()?.nowId || null : null),
    (err) => onError?.(err)
  );
}

export function subscribeEntry(entryId, callback, onError) {
  if (!entryId) return () => {};
  return onSnapshot(
    entryRef(entryId),
    (snap) => callback(snap.exists() ? fromSnap(snap) : null),
    (err) => onError?.(err)
  );
}

// ---------- zapis gosci ----------

export async function createQueueEntry({
  clientId,
  name,
  track,
  trackId = null,
  trackTitle = null,
  trackArtist = null,
  trackYear = null,
  trackStyle = null,
  trackLanguage = null,
}) {
  const ref = await addDoc(queueCol, {
    clientId: String(clientId || ""),
    name: clip(name, MAX_NAME),
    track: clip(track, MAX_TRACK),
    trackId,
    trackTitle,
    trackArtist,
    trackYear,
    trackStyle,
    trackLanguage,
    status: "pending",
    order: Date.now(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

/** Gosc anuluje swoje zgloszenie (dozwolone tylko ze statusu "pending"). */
export async function cancelEntry(entryId) {
  if (!entryId) return;
  await updateDoc(entryRef(entryId), {
    status: "cancelled",
    cancelledAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

// ---------- akcje DJ (wymagaja zalogowania) ----------

/** Ustawia osobe jako "TERAZ" (poprzednia wraca do kolejki). */
export async function setCurrentEntry(entryId) {
  await runTransaction(db, async (tx) => {
    const stateSnap = await tx.get(stateRef);
    const prevId = stateSnap.exists() ? stateSnap.data()?.nowId || null : null;

    const prevSnap =
      prevId && prevId !== entryId ? await tx.get(entryRef(prevId)) : null;
    const nextSnap = entryId ? await tx.get(entryRef(entryId)) : null;

    if (entryId && !nextSnap?.exists()) {
      throw new Error("To zgloszenie juz nie istnieje.");
    }

    if (prevSnap?.exists() && prevSnap.data().status === "now") {
      tx.update(prevSnap.ref, {
        status: "pending",
        updatedAt: serverTimestamp(),
      });
    }
    if (entryId) {
      tx.update(nextSnap.ref, {
        status: "now",
        calledAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    tx.set(
      stateRef,
      { nowId: entryId || null, updatedAt: serverTimestamp() },
      { merge: true }
    );
  });
}

/**
 * Zamyka zgloszenie ze statusem done / no_track / skipped / cancelled.
 * Jesli to byla osoba "TERAZ" — scena zostaje zwolniona.
 */
export async function finishEntry(entryId, status) {
  if (!entryId) return;
  if (!FINISHED_STATUSES.includes(status)) throw new Error("Zly status");
  const stampField = {
    done: "doneAt",
    no_track: "noTrackAt",
    skipped: "skippedAt",
    cancelled: "cancelledAt",
  }[status];

  await runTransaction(db, async (tx) => {
    const stateSnap = await tx.get(stateRef);
    const snap = await tx.get(entryRef(entryId));
    if (!snap.exists()) throw new Error("To zgloszenie juz nie istnieje.");

    tx.update(snap.ref, {
      status,
      [stampField]: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (stateSnap.exists() && stateSnap.data()?.nowId === entryId) {
      tx.set(stateRef, { nowId: null, updatedAt: serverTimestamp() }, { merge: true });
    }
  });
}

export const markDone = (id) => finishEntry(id, "done");
export const markNoTrack = (id) => finishEntry(id, "no_track");
export const markSkipped = (id) => finishEntry(id, "skipped");

/**
 * Zamyka aktualna osobe (domyslnie jako "Wykonane") i od razu wywoluje
 * nastepna. Wszystko w jednej transakcji.
 * `candidates` — id oczekujacych w kolejnosci (z widoku klienta);
 * transakcja wybiera pierwszego, ktory nadal ma status "pending".
 */
export async function advanceQueue(candidates, finishStatus = "done") {
  return runTransaction(db, async (tx) => {
    const stateSnap = await tx.get(stateRef);
    const currentId = stateSnap.exists() ? stateSnap.data()?.nowId || null : null;
    const currentSnap = currentId ? await tx.get(entryRef(currentId)) : null;

    let nextSnap = null;
    for (const id of candidates.slice(0, 10)) {
      if (id === currentId) continue;
      const s = await tx.get(entryRef(id));
      if (s.exists() && s.data().status === "pending") {
        nextSnap = s;
        break;
      }
    }

    if (currentSnap?.exists() && currentSnap.data().status === "now") {
      tx.update(currentSnap.ref, {
        status: finishStatus,
        [finishStatus === "done" ? "doneAt" : "skippedAt"]: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    if (nextSnap) {
      tx.update(nextSnap.ref, {
        status: "now",
        calledAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    tx.set(
      stateRef,
      { nowId: nextSnap ? nextSnap.id : null, updatedAt: serverTimestamp() },
      { merge: true }
    );
    return nextSnap ? nextSnap.id : null;
  });
}

/** Przywraca zgloszenie do kolejki. `toEnd` — na koniec kolejki. */
export async function returnToPending(entryId, { toEnd = false } = {}) {
  if (!entryId) return;
  await runTransaction(db, async (tx) => {
    const stateSnap = await tx.get(stateRef);
    const snap = await tx.get(entryRef(entryId));
    if (!snap.exists()) throw new Error("To zgloszenie juz nie istnieje.");

    const patch = { status: "pending", updatedAt: serverTimestamp() };
    if (toEnd) patch.order = Date.now();
    tx.update(snap.ref, patch);

    if (stateSnap.exists() && stateSnap.data()?.nowId === entryId) {
      tx.set(stateRef, { nowId: null, updatedAt: serverTimestamp() }, { merge: true });
    }
  });
}

/**
 * Wylicza nowa wartosc `order` dla elementu przenoszonego na pozycje
 * `targetIndex` w liscie oczekujacych (`pendingList` posortowana, bez "TERAZ").
 */
export function computeOrderForMove(pendingList, entryId, targetIndex) {
  const rest = pendingList.filter((x) => x.id !== entryId);
  const idx = Math.max(0, Math.min(targetIndex, rest.length));
  const before = rest[idx - 1];
  const after = rest[idx];
  if (!before && !after) return Date.now();
  if (!before) return after.order - 1000;
  if (!after) return before.order + 1000;
  return (before.order + after.order) / 2;
}

export async function setEntryOrder(entryId, order) {
  if (!entryId || typeof order !== "number" || !Number.isFinite(order)) return;
  await updateDoc(entryRef(entryId), { order, updatedAt: serverTimestamp() });
}

/** DJ dodaje osobe recznie. */
export async function addEntryByDj({ name, track, toFront = false, firstOrder }) {
  const order =
    toFront && typeof firstOrder === "number" ? firstOrder - 1000 : Date.now();
  const ref = await addDoc(queueCol, {
    clientId: "dj",
    name: clip(name, MAX_NAME),
    track: clip(track, MAX_TRACK),
    trackId: null,
    trackTitle: null,
    trackArtist: null,
    trackYear: null,
    trackStyle: null,
    trackLanguage: null,
    status: "pending",
    order,
    addedByDj: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

/** DJ poprawia imie / utwor. Reczna zmiana utworu kasuje dane z bazy. */
export async function updateEntryDetails(entryId, { name, track }) {
  if (!entryId) return;
  const patch = { updatedAt: serverTimestamp() };
  if (typeof name === "string") patch.name = clip(name, MAX_NAME);
  if (typeof track === "string") {
    patch.track = clip(track, MAX_TRACK);
    patch.trackId = null;
    patch.trackTitle = null;
    patch.trackArtist = null;
    patch.trackYear = null;
    patch.trackStyle = null;
    patch.trackLanguage = null;
  }
  await updateDoc(entryRef(entryId), patch);
}

export async function deleteEntry(entryId) {
  if (!entryId) return;
  await runTransaction(db, async (tx) => {
    const stateSnap = await tx.get(stateRef);
    if (stateSnap.exists() && stateSnap.data()?.nowId === entryId) {
      tx.set(stateRef, { nowId: null, updatedAt: serverTimestamp() }, { merge: true });
    }
    tx.delete(entryRef(entryId));
  });
}

async function deleteDocsInBatches(docs) {
  for (let i = 0; i < docs.length; i += 400) {
    const batch = writeBatch(db);
    for (const d of docs.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
}

/** Usuwa cala kolejke (aktywne + historia). */
export async function clearQueue() {
  const snap = await getDocs(queueCol);
  await deleteDocsInBatches(snap.docs);
  const batch = writeBatch(db);
  batch.set(stateRef, { nowId: null, updatedAt: serverTimestamp() }, { merge: true });
  await batch.commit();
}

/** Usuwa tylko zakonczone zgloszenia (historia). */
export async function clearHistory() {
  const snap = await getDocs(
    query(queueCol, where("status", "in", FINISHED_STATUSES))
  );
  await deleteDocsInBatches(snap.docs);
}

// ---------- ekipa wieczoru (DJ / prowadzacy) ----------

export function subscribeEventInfo(callback, onError) {
  return onSnapshot(
    eventRef,
    (snap) => {
      const d = snap.exists() ? snap.data() : {};
      callback({
        djName: typeof d.djName === "string" ? d.djName : "",
        hostName: typeof d.hostName === "string" ? d.hostName : "",
        djInstagram: typeof d.djInstagram === "string" ? d.djInstagram : "",
        hostInstagram:
          typeof d.hostInstagram === "string" ? d.hostInstagram : "",
      });
    },
    (err) => onError?.(err)
  );
}

/**
 * Zamienia "@nick", "nick" lub link do profilu na sama nazwe konta.
 * Zwraca "" jesli wartosc nie wyglada jak konto Instagram.
 */
export function normalizeInstagram(value) {
  let v = String(value || "").trim();
  if (!v) return "";
  v = v.replace(/^https?:\/\//i, "").replace(/^(www\.)?instagram\.com\//i, "");
  v = v.replace(/^@/, "").split(/[/?#]/)[0];
  return /^[A-Za-z0-9._]{1,30}$/.test(v) ? v : "";
}

export function instagramUrl(handle) {
  const h = normalizeInstagram(handle);
  return h ? `https://www.instagram.com/${h}/` : "";
}

export async function saveEventInfo({ djName, hostName, djInstagram, hostInstagram }) {
  await setDoc(
    eventRef,
    {
      djName: clip(djName, 40),
      hostName: clip(hostName, 40),
      djInstagram: normalizeInstagram(djInstagram),
      hostInstagram: normalizeInstagram(hostInstagram),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}
