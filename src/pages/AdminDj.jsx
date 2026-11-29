import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import AuthGate from "../components/AuthGate";
import CrewEditor from "../components/CrewEditor";
import {
  addEntryByDj,
  advanceQueue,
  clearHistory,
  clearQueue,
  computeOrderForMove,
  deleteEntry,
  finishEntry,
  formatStatus,
  formatTrackLine,
  getQueueStats,
  returnToPending,
  setCurrentEntry,
  setEntryOrder,
  updateEntryDetails,
} from "../lib/queue";
import { useEventInfo, useOnline, useQueue } from "../lib/useQueue";

export default function AdminDj() {
  return (
    <AuthGate title="Panel DJ">
      <AdminInner />
    </AuthGate>
  );
}

function cx(...items) {
  return items.filter(Boolean).join(" ");
}

function friendlyError(err, fallback) {
  if (err?.code === "permission-denied") return "Brak uprawnien. Zaloguj sie ponownie.";
  if (err?.code === "unavailable") return "Brak polaczenia. Sprobuj ponownie.";
  return err?.message && !err?.code ? err.message : fallback;
}

// ===== Wiersz listy z drag & drop =====
function SortableQueueItem({ entry, index, isNow, isSelected, dragDisabled, onSelect, onCallNow, busy }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: entry.id, disabled: dragDisabled || isNow });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={cx(
        "queueRow",
        isNow && "queueRowNow",
        isSelected && "queueRowSelected",
        isDragging && "dragging",
        !isNow && !dragDisabled && "draggable"
      )}
      onClick={() => onSelect(entry.id)}
    >
      <div className="queueNum">{index + 1}</div>
      <div className="queueMain">
        <div className="queueName">
          {entry.name || "—"}
          {entry.addedByDj ? <span className="tagDj">DJ</span> : null}
        </div>
        <div className="queueTrack">{formatTrackLine(entry)}</div>
      </div>
      {isNow ? (
        <div className="nowBadge">● TERAZ</div>
      ) : (
        <div className="rowTail">
          <button
            type="button"
            className="rowQuickBtn"
            title="Na scene"
            disabled={busy}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onCallNow(entry.id);
            }}
          >
            ▶
          </button>
          {!dragDisabled ? <div className="dragHandle">⠿</div> : null}
        </div>
      )}
    </div>
  );
}

function AdminInner() {
  const { entries, active, pending, history, byId, nowId, nowEntry, loading, error: dbError, fromCache, hasPendingWrites } =
    useQueue({ includeHistory: true });
  const online = useOnline();
  const eventInfo = useEventInfo();

  const [selectedId, setSelectedId] = useState(null);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("active");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [lastCopied, setLastCopied] = useState(null);
  const [orderOverrides, setOrderOverrides] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState("");
  const [editTrack, setEditTrack] = useState("");
  const [addName, setAddName] = useState("");
  const [addTrack, setAddTrack] = useState("");
  const [addToFront, setAddToFront] = useState(false);
  const toastTimer = useRef(null);

  const showToast = useCallback((text, type = "ok") => {
    clearTimeout(toastTimer.current);
    setToast({ text, type });
    toastTimer.current = setTimeout(() => setToast(null), type === "error" ? 3200 : 1400);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // Wspolny wrapper akcji: blokada podwojnych klikniec + komunikaty.
  const run = useCallback(
    async (fn, { ok, fail = "Operacja nie powiodla sie." } = {}) => {
      if (busy) return undefined;
      setBusy(true);
      let timer;
      try {
        // Zapis bez potwierdzenia serwera (np. slaby internet) nie blokuje panelu na zawsze.
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Brak potwierdzenia z serwera. Sprawdz internet.")),
            12000
          );
        });
        const result = await Promise.race([fn(), timeout]);
        if (ok) showToast(ok);
        return result;
      } catch (err) {
        console.error(err);
        showToast(friendlyError(err, fail), "error");
        return undefined;
      } finally {
        clearTimeout(timer);
        setBusy(false);
      }
    },
    [busy, showToast]
  );

  // ----- optymistyczna kolejnosc po przeciagnieciu -----
  // Nadpisanie obowiazuje, dopoki serwer nie zmieni wartosci `order`
  // (baseOrder = wartosc w chwili przeciagniecia).
  const pendingView = useMemo(() => {
    if (!Object.keys(orderOverrides).length) return pending;
    return pending
      .map((x) => {
        const o = orderOverrides[x.id];
        return o && x.order === o.baseOrder ? { ...x, order: o.order } : x;
      })
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  }, [pending, orderOverrides]);

  const activeView = useMemo(
    () => (nowEntry && nowEntry.status === "now" ? [nowEntry, ...pendingView] : pendingView),
    [nowEntry, pendingView]
  );

  const stats = useMemo(() => getQueueStats(entries), [entries]);
  const lowerQuery = query.trim().toLowerCase();
  const filtering = lowerQuery.length > 0;
  const list = useMemo(() => {
    const source = mode === "history" ? history : activeView;
    if (!lowerQuery) return source;
    return source.filter((x) =>
      `${x?.name || ""} ${formatTrackLine(x)}`.toLowerCase().includes(lowerQuery)
    );
  }, [mode, history, activeView, lowerQuery]);

  const selected = selectedId ? byId.get(selectedId) || null : null;
  const selectedIsNow = selected && selected.id === nowId;
  const editing = Boolean(selected) && editingId === selected.id;
  const setEditing = (on) => setEditingId(on && selected ? selected.id : null);
  const nextEntry = pendingView[0] || null;
  const selectedPendingIndex = selected ? pendingView.findIndex((x) => x.id === selected.id) : -1;


  // ----- akcje -----
  const callNow = (id) =>
    run(() => setCurrentEntry(id), { ok: "Ustawiono: TERAZ", fail: "Nie udalo sie ustawic osoby na scenie." });

  const doneAndNext = () =>
    run(
      async () => {
        const nextId = await advanceQueue(pendingView.map((x) => x.id), "done");
        setSelectedId(null);
        return nextId;
      },
      { ok: nextEntry ? `Na scene: ${nextEntry.name}` : "Kolejka pusta", fail: "Nie udalo sie przejsc dalej." }
    );

  const finish = (id, status, ok) =>
    run(async () => {
      await finishEntry(id, status);
      if (id === selectedId) setSelectedId(null);
    }, { ok });

  const backToQueue = (id, toEnd = false) =>
    run(() => returnToPending(id, { toEnd }), { ok: "Przywrocono do kolejki" });

  const moveTo = async (id, targetIndex) => {
    if (busy) return;
    const order = computeOrderForMove(pendingView, id, targetIndex);
    const baseOrder = byId.get(id)?.order;
    setOrderOverrides((prev) => ({ ...prev, [id]: { order, baseOrder } }));
    const ok = await run(
      async () => {
        await setEntryOrder(id, order);
        return true;
      },
      { fail: "Nie udalo sie przesunac." }
    );
    if (!ok) {
      setOrderOverrides((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const remove = (id) => {
    const entry = byId.get(id);
    if (!window.confirm(`Usunac zgloszenie "${entry?.name || ""}" na stale?`)) return;
    run(async () => {
      await deleteEntry(id);
      setSelectedId(null);
    }, { ok: "Usunieto" });
  };

  const saveEdit = () => {
    if (!selected) return;
    const name = editName.trim();
    const track = editTrack.trim();
    if (!name || !track) {
      showToast("Imie i utwor nie moga byc puste.", "error");
      return;
    }
    const patch = { name };
    if (track !== formatTrackLine(selected)) patch.track = track;
    run(async () => {
      await updateEntryDetails(selected.id, patch);
      setEditing(false);
    }, { ok: "Zapisano zmiany" });
  };

  const addManual = () => {
    const name = addName.trim();
    const track = addTrack.trim();
    if (!name || !track) {
      showToast("Wpisz imie i utwor.", "error");
      return;
    }
    run(
      async () => {
        await addEntryByDj({ name, track, toFront: addToFront, firstOrder: pendingView[0]?.order });
        setAddName("");
        setAddTrack("");
      },
      { ok: "Dodano do kolejki" }
    );
  };

  const resetQueue = () => {
    if (!window.confirm("Wyczyscic CALA kolejke razem z historia? Tego nie da sie cofnac.")) return;
    run(async () => {
      await clearQueue();
      setSelectedId(null);
    }, { ok: "Kolejka wyczyszczona" });
  };

  const resetHistory = () => {
    if (!window.confirm("Usunac historie (zakonczone zgloszenia)?")) return;
    run(() => clearHistory(), { ok: "Historia wyczyszczona" });
  };

  // ----- drag & drop -----
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  function handleDragEnd({ active: dragged, over }) {
    if (!over || dragged.id === over.id) return;
    if (dragged.id === nowId) return;
    const targetIndex = pendingView.findIndex((x) => x.id === over.id);
    if (targetIndex === -1) return;
    moveTo(dragged.id, targetIndex);
  }

  // ----- kopiowanie -----
  async function copyText(text, meta) {
    if (!text) return;
    const label = meta?.field === "name" ? "Skopiowano: imie" : "Skopiowano: utwor";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement("textarea");
      el.value = text;
      el.style.position = "fixed";
      el.style.left = "-9999px";
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
    }
    setLastCopied(meta || null);
    showToast(label);
  }

  // ----- skroty klawiszowe -----
  const doneAndNextRef = useRef(doneAndNext);
  useEffect(() => {
    doneAndNextRef.current = doneAndNext;
  });
  useEffect(() => {
    function onKey(e) {
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        doneAndNextRef.current();
      } else if (e.key === "Escape") {
        setSelectedId(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ----- status polaczenia -----
  const conn = !online
    ? { cls: "connOff", text: "Offline — zmiany wysla sie po polaczeniu" }
    : hasPendingWrites
    ? { cls: "connWarn", text: "Zapisywanie..." }
    : fromCache
    ? { cls: "connWarn", text: "Laczenie..." }
    : { cls: "connOk", text: "Polaczono" };

  return (
    <div className="grid gridAdmin adminGrid">
      {/* ================= LEWA: KOLEJKA ================= */}
      <div className="card">
        <div className="adminHeader">
          <div className="cardTitle">Kolejka</div>
          <div className={cx("connPill", conn.cls)}>
            <span className="connDot" />
            {conn.text}
          </div>
        </div>

        <div className="toolbar">
          <input
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Szukaj po imieniu lub utworze"
          />
          <div className="modeRow">
            <button className={cx("btn btnSmall", mode === "active" && "btnActive")} type="button" onClick={() => setMode("active")}>
              Aktywne ({active.length})
            </button>
            <button className={cx("btn btnSmall", mode === "history" && "btnActive")} type="button" onClick={() => setMode("history")}>
              Historia ({history.length})
            </button>
          </div>
        </div>

        <div className="statsGrid">
          <div className="statChip">W kolejce: <b>{pending.length}</b></div>
          <div className="statChip">Wykonane: <b>{stats.done || 0}</b></div>
          <div className="statChip">Pominieto: <b>{stats.skipped || 0}</b></div>
          <div className="statChip">Brak utworu: <b>{stats.no_track || 0}</b></div>
        </div>

        {dbError ? <div className="error">{dbError}</div> : null}

        {mode === "active" ? (
          <div className="dragHint">
            <span className="dragHintIcon">⠿</span>
            {filtering
              ? "Przeciaganie wylaczone podczas wyszukiwania."
              : "Przeciagnij, aby zmienic kolejnosc. Kliknij, aby wybrac. ▶ = na scene."}
          </div>
        ) : null}

        <div className="queue">
          {loading ? (
            <div className="skeletonList">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="skeletonRow" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <div className="hint">{filtering ? "Brak wynikow." : "Na razie pusto."}</div>
          ) : mode === "history" ? (
            list.map((x, idx) => (
              <button
                key={x.id}
                type="button"
                className={cx("queueRow", `queueRow-${x.status}`, x.id === selectedId && "queueRowSelected")}
                onClick={() => setSelectedId(x.id)}
              >
                <div className="queueNum">{idx + 1}</div>
                <div className="queueMain">
                  <div className="queueName">{x.name || "—"}</div>
                  <div className="queueTrack">{formatTrackLine(x)}</div>
                </div>
                <div className={cx("statusTag", `statusTag-${x.status}`)}>{formatStatus(x.status)}</div>
              </button>
            ))
          ) : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={list.map((x) => x.id)} strategy={verticalListSortingStrategy}>
                {list.map((x, idx) => (
                  <SortableQueueItem
                    key={x.id}
                    entry={x}
                    index={filtering ? activeView.indexOf(x) : idx}
                    isNow={x.id === nowId}
                    isSelected={x.id === selectedId}
                    dragDisabled={filtering || busy}
                    onSelect={setSelectedId}
                    onCallNow={callNow}
                    busy={busy}
                  />
                ))}
              </SortableContext>
            </DndContext>
          )}
        </div>
      </div>

      {/* ================= PRAWA: AKCJE ================= */}
      <div className="adminSide">
        {/* --- Scena --- */}
        <div className={cx("card stagePanel", nowEntry && "stagePanelLive")}>
          <div className="cardTitle">Na scenie</div>
          {nowEntry ? (
            <div className="status" key={nowEntry.id}>
              <div className="stageName">{nowEntry.name}</div>
              <div className="stageTrack">{formatTrackLine(nowEntry)}</div>
              <button className="btn btnPrimary btnBig" type="button" onClick={doneAndNext} disabled={busy}>
                ✓ Wykonane i nastepny <span className="kbd">N</span>
              </button>
              <div className="btnRow">
                <button className="btn btnSmall" type="button" disabled={busy} onClick={() => finish(nowEntry.id, "done", "Wykonane")}>
                  Wykonane
                </button>
                <button className="btn btnSmall" type="button" disabled={busy} onClick={() => finish(nowEntry.id, "skipped", "Pominieto")}>
                  Pomin
                </button>
                <button className="btn btnSmall btnDanger" type="button" disabled={busy} onClick={() => finish(nowEntry.id, "no_track", "Oznaczono: brak utworu")}>
                  Brak utworu
                </button>
                <button className="btn btnSmall btnGhost" type="button" disabled={busy} onClick={() => backToQueue(nowEntry.id)}>
                  Wroc do kolejki
                </button>
              </div>
            </div>
          ) : (
            <div className="status">
              <div className="hint">Scena wolna.</div>
              <button className="btn btnPrimary btnBig" type="button" onClick={doneAndNext} disabled={busy || !nextEntry}>
                ▶ Wywolaj nastepna osobe <span className="kbd">N</span>
              </button>
            </div>
          )}
          <div className="nextPreview">
            <span className="nextPreviewLabel">Nastepny:</span>{" "}
            {nextEntry ? (
              <>
                <b>{nextEntry.name}</b> — {formatTrackLine(nextEntry)}
              </>
            ) : (
              "brak"
            )}
          </div>
        </div>

        {/* --- Wybrana osoba --- */}
        {selected && !selectedIsNow ? (
          <div className="card selectedPanel">
            <div className="adminHeader">
              <div className="cardTitle">Wybrano</div>
              <button className="btn btnSmall btnGhost" type="button" onClick={() => setSelectedId(null)}>
                ✕
              </button>
            </div>

            {editing ? (
              <div className="form">
                <label className="label">Imie</label>
                <input className="input" value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={28} />
                <label className="label">Utwor</label>
                <input
                  className="input"
                  value={editTrack}
                  onChange={(e) => setEditTrack(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && saveEdit()}
                  maxLength={160}
                />
                <div className="btnRow">
                  <button className="btn btnSmall btnPrimary" type="button" onClick={saveEdit} disabled={busy}>
                    Zapisz
                  </button>
                  <button className="btn btnSmall btnGhost" type="button" onClick={() => setEditing(false)}>
                    Anuluj
                  </button>
                </div>
              </div>
            ) : (
              <div className="status">
                <div className="stageName stageNameSm">{selected.name}</div>
                <div className="stageTrack">{formatTrackLine(selected)}</div>
                <div className="statusText">
                  Status: <span className={cx("statusTag", `statusTag-${selected.status}`)}>{formatStatus(selected.status)}</span>
                  {selectedPendingIndex >= 0 ? (
                    <>
                      {" "}· pozycja <b>{selectedPendingIndex + 1 + (nowEntry ? 1 : 0)}</b>
                    </>
                  ) : null}
                </div>

                {selected.status === "pending" ? (
                  <>
                    <button className="btn btnPrimary" type="button" disabled={busy} onClick={() => callNow(selected.id)}>
                      ▶ Na scene teraz
                    </button>
                    <div className="moveButtons">
                      <button className="btn" type="button" title="Na poczatek" disabled={busy || selectedPendingIndex <= 0} onClick={() => moveTo(selected.id, 0)}>
                        ⤒
                      </button>
                      <button className="btn" type="button" title="Wyzej" disabled={busy || selectedPendingIndex <= 0} onClick={() => moveTo(selected.id, selectedPendingIndex - 1)}>
                        ▲
                      </button>
                      <button className="btn" type="button" title="Nizej" disabled={busy || selectedPendingIndex >= pendingView.length - 1} onClick={() => moveTo(selected.id, selectedPendingIndex + 1)}>
                        ▼
                      </button>
                      <button className="btn" type="button" title="Na koniec" disabled={busy || selectedPendingIndex >= pendingView.length - 1} onClick={() => moveTo(selected.id, pendingView.length)}>
                        ⤓
                      </button>
                    </div>
                    <div className="btnRow">
                      <button className="btn btnSmall" type="button" disabled={busy} onClick={() => finish(selected.id, "skipped", "Pominieto")}>
                        Pomin
                      </button>
                      <button className="btn btnSmall btnDanger" type="button" disabled={busy} onClick={() => finish(selected.id, "no_track", "Oznaczono: brak utworu")}>
                        Brak utworu
                      </button>
                      <button className="btn btnSmall btnGhost" type="button" disabled={busy} onClick={() => finish(selected.id, "cancelled", "Anulowano")}>
                        Anuluj
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="btnRow">
                    <button className="btn btnSmall btnPrimary" type="button" disabled={busy} onClick={() => backToQueue(selected.id, true)}>
                      Przywroc (na koniec)
                    </button>
                    <button className="btn btnSmall" type="button" disabled={busy} onClick={() => backToQueue(selected.id, false)}>
                      Przywroc (stara pozycja)
                    </button>
                  </div>
                )}

                <div className="btnRow">
                  <button
                    className="btn btnSmall btnGhost"
                    type="button"
                    onClick={() => {
                      setEditName(selected.name || "");
                      setEditTrack(formatTrackLine(selected));
                      setEditing(true);
                    }}
                  >
                    ✎ Edytuj
                  </button>
                  <button className="btn btnSmall btnGhost" type="button" disabled={busy} onClick={() => remove(selected.id)}>
                    🗑 Usun
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {eventInfo.loaded ? (
          <CrewEditor
            key={`${eventInfo.djName}|${eventInfo.hostName}|${eventInfo.djInstagram}|${eventInfo.hostInstagram}`}
            info={eventInfo}
            busy={busy}
            run={run}
          />
        ) : null}

        {/* --- Dodaj recznie --- */}
        <div className="card">
          <div className="cardTitle">Dodaj osobe</div>
          <div className="form">
            <input className="input" value={addName} onChange={(e) => setAddName(e.target.value)} placeholder="Imie / pseudonim" maxLength={28} />
            <input
              className="input"
              value={addTrack}
              onChange={(e) => setAddTrack(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addManual()}
              placeholder="Wykonawca - tytul"
              maxLength={160}
            />
            <label className="checkRow">
              <input type="checkbox" checked={addToFront} onChange={(e) => setAddToFront(e.target.checked)} />
              Na poczatek kolejki
            </label>
            <button className="btn" type="button" onClick={addManual} disabled={busy}>
              + Dodaj
            </button>
          </div>
        </div>

        {/* --- Kopiowanie --- */}
        <div className="card">
          <div className="cardTitle">Kopiowanie</div>
          <div className="copyList">
            {activeView.length === 0 ? (
              <div className="hint">Brak aktywnych.</div>
            ) : (
              activeView.slice(0, 30).map((x, idx) => (
                <div key={x.id} className={cx("copyRow", x.id === nowId && "copyRowNow")}>
                  <div className="copyNum">{idx + 1}</div>
                  <div className="copyBody">
                    <div className="copyLine">
                      <div className="copyText">{x.name || "—"}</div>
                      <button
                        className={cx("copyBtn", lastCopied?.id === x.id && lastCopied?.field === "name" && "copyBtnActive")}
                        type="button"
                        onClick={() => copyText(x.name || "", { id: x.id, field: "name" })}
                      >
                        Imie
                      </button>
                    </div>
                    <div className="copyLine">
                      <div className="copyText copyMuted">{formatTrackLine(x)}</div>
                      <button
                        className={cx("copyBtn", lastCopied?.id === x.id && lastCopied?.field === "track" && "copyBtnActive")}
                        type="button"
                        onClick={() => copyText(formatTrackLine(x), { id: x.id, field: "track" })}
                      >
                        Utwor
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* --- Inne --- */}
        <div className="card">
          <div className="cardTitle">Inne</div>
          <div className="hint">
            Ekran zapowiedzi:{" "}
            <Link className="linkInline" to="/dwaczelJG" target="_blank">
              /dwaczelJG
            </Link>
          </div>
          <div className="hint">
            Skroty: <span className="kbd">N</span> wykonane i nastepny · <span className="kbd">Esc</span> odznacz
          </div>
          <div className="dangerZone">
            <button className="btn btnSmall btnGhost" type="button" onClick={resetHistory} disabled={busy || history.length === 0}>
              Wyczysc historie
            </button>
            <button className="btn btnSmall btnDanger" type="button" onClick={resetQueue} disabled={busy}>
              Wyczysc cala kolejke
            </button>
          </div>
        </div>
      </div>

      <div className={cx("toast", toast && "toastShow", toast?.type === "error" && "toastError")}>
        {toast?.text}
      </div>
    </div>
  );
}
