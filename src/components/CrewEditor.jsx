import { useState } from "react";
import { normalizeInstagram, saveEventInfo } from "../lib/queue";

/** Ekipa wieczoru: DJ i prowadzacy + Instagram (widoczne na stronie glownej). */
export default function CrewEditor({ info, busy, run }) {
  const [dj, setDj] = useState(info.djName);
  const [host, setHost] = useState(info.hostName);
  const [djIg, setDjIg] = useState(info.djInstagram ? `@${info.djInstagram}` : "");
  const [hostIg, setHostIg] = useState(info.hostInstagram ? `@${info.hostInstagram}` : "");

  const djIgNorm = normalizeInstagram(djIg);
  const hostIgNorm = normalizeInstagram(hostIg);
  const djIgInvalid = djIg.trim() !== "" && !djIgNorm;
  const hostIgInvalid = hostIg.trim() !== "" && !hostIgNorm;
  const invalid = djIgInvalid || hostIgInvalid;
  const dirty =
    dj.trim() !== info.djName ||
    host.trim() !== info.hostName ||
    djIgNorm !== info.djInstagram ||
    hostIgNorm !== info.hostInstagram;

  const save = () => {
    if (invalid || !dirty) return;
    run(
      () =>
        saveEventInfo({
          djName: dj,
          hostName: host,
          djInstagram: djIgNorm,
          hostInstagram: hostIgNorm,
        }),
      { ok: "Zapisano ekipe wieczoru", fail: "Nie udalo sie zapisac." }
    );
  };

  const onEnter = (e) => {
    if (e.key === "Enter") save();
  };

  return (
    <div className="card">
      <div className="cardTitle">Ekipa wieczoru</div>
      <div className="form">
        <div className="crewEditGroup">
          <label className="label" htmlFor="crewDj">DJ</label>
          <input
            id="crewDj"
            className="input"
            value={dj}
            onChange={(e) => setDj(e.target.value)}
            onKeyDown={onEnter}
            placeholder="np. DJ Max"
            maxLength={40}
          />
          <input
            className={`input ${djIgInvalid ? "inputInvalid" : ""}`}
            value={djIg}
            onChange={(e) => setDjIg(e.target.value)}
            onKeyDown={onEnter}
            placeholder="Instagram: @nick lub link"
            maxLength={120}
          />
        </div>

        <div className="crewEditGroup">
          <label className="label" htmlFor="crewHost">Prowadzacy</label>
          <input
            id="crewHost"
            className="input"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            onKeyDown={onEnter}
            placeholder="np. Kasia"
            maxLength={40}
          />
          <input
            className={`input ${hostIgInvalid ? "inputInvalid" : ""}`}
            value={hostIg}
            onChange={(e) => setHostIg(e.target.value)}
            onKeyDown={onEnter}
            placeholder="Instagram: @nick lub link"
            maxLength={120}
          />
        </div>

        {invalid ? (
          <div className="hint hintError">
            Nieprawidlowy Instagram — wpisz @nick albo link do profilu.
          </div>
        ) : null}

        <button
          className="btn btnPrimary"
          type="button"
          onClick={save}
          disabled={busy || !dirty || invalid}
        >
          {dirty ? "Zapisz" : "Zapisane"}
        </button>
        <div className="hint">
          Pokazuje sie na stronie glownej. Puste imie = karta ukryta.
          Z Instagramem karta jest klikalna.
        </div>
      </div>
    </div>
  );
}
