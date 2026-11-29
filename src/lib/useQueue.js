import { useEffect, useMemo, useState } from "react";
import {
  sortActive,
  sortHistory,
  subscribeActive,
  subscribeAll,
  subscribeEventInfo,
  subscribeNowId,
} from "./queue";

function describeError(err) {
  if (err?.code === "permission-denied") {
    return "Brak dostepu do bazy (sprawdz reguly Firestore).";
  }
  if (err?.code === "unavailable") {
    return "Brak polaczenia z baza. Ponawiam...";
  }
  return "Blad polaczenia z baza danych.";
}

/** Sledzi navigator.onLine. */
export function useOnline() {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

/**
 * Subskrypcja kolejki w czasie rzeczywistym.
 * @param {{ includeHistory?: boolean }} options
 *   includeHistory — pobiera tez zakonczone zgloszenia (panel DJ).
 */
export function useQueue({ includeHistory = false } = {}) {
  const [entries, setEntries] = useState([]);
  const [nowId, setNowId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [meta, setMeta] = useState({ fromCache: true, hasPendingWrites: false });

  useEffect(() => {
    const subscribe = includeHistory ? subscribeAll : subscribeActive;
    const unsubQueue = subscribe(
      (list, m) => {
        setEntries(list);
        setMeta(m);
        setLoading(false);
        setError("");
      },
      (err) => {
        console.error("[queue]", err);
        setError(describeError(err));
        setLoading(false);
      }
    );
    const unsubNow = subscribeNowId(setNowId, (err) => {
      console.error("[state]", err);
      setError(describeError(err));
    });
    return () => {
      unsubQueue();
      unsubNow();
    };
  }, [includeHistory]);

  const active = useMemo(() => sortActive(entries, nowId), [entries, nowId]);
  const pending = useMemo(
    () => active.filter((x) => x.status === "pending" && x.id !== nowId),
    [active, nowId]
  );
  const history = useMemo(
    () => (includeHistory ? sortHistory(entries) : []),
    [entries, includeHistory]
  );
  const byId = useMemo(() => {
    const map = new Map();
    for (const e of entries) map.set(e.id, e);
    return map;
  }, [entries]);
  const nowEntry = nowId ? byId.get(nowId) || null : null;

  return {
    entries,
    active,
    pending,
    history,
    byId,
    nowId,
    nowEntry,
    loading,
    error,
    fromCache: meta.fromCache,
    hasPendingWrites: meta.hasPendingWrites,
  };
}

/** Imiona DJ-a i prowadzacego (state/event). */
export function useEventInfo() {
  const [info, setInfo] = useState({ djName: "", hostName: "", loaded: false });
  useEffect(
    () =>
      subscribeEventInfo(
        (d) => setInfo({ ...d, loaded: true }),
        (err) => {
          console.error("[event]", err);
          setInfo((prev) => ({ ...prev, loaded: true }));
        }
      ),
    []
  );
  return info;
}
