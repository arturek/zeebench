import { useState } from "react";
import type { PatchRelease } from "../firmware/catalog.ts";
import { firmwarePatchCatalog } from "../firmware/releases.ts";
import type { FirmwareState } from "../firmware/workflow.ts";
import "./FirmwarePatch.css";

function LiveDisplay() {
  return (
    <svg className="patch-scope" viewBox="0 0 180 90" aria-hidden="true">
      <defs>
        <pattern id="patch-grid" width="15" height="15" patternUnits="userSpaceOnUse">
          <path d="M15 0H0V15" fill="none" stroke="var(--border-hi)" />
        </pattern>
      </defs>
      <rect width="180" height="90" fill="url(#patch-grid)" />
      <path d="M0 26 Q22 -8 45 26 T90 26 T135 26 T180 26" stroke="var(--ch1)" fill="none" strokeWidth="2" />
      <path d="M0 65H22V49H67V65H112V49H157V65H180" stroke="var(--ch2)" fill="none" strokeWidth="2" />
      <rect y="72" width="180" height="18" fill="var(--btn-hover)" />
      <text x="7" y="85" fill="var(--muted)" fontSize="11">Mini-DMM</text>
      <text x="173" y="85" textAnchor="end" fill="var(--live-text)" fontSize="12">3.302 V</text>
    </svg>
  );
}

interface FirmwarePatchProps {
  state: FirmwareState;
  flashFailed: boolean;
  onInspect: (file: File, release: PatchRelease) => void;
  onClear: () => void;
  onPrepare: () => void;
  onCancel: () => void;
}

export function FirmwarePatch({ state, flashFailed, onInspect, onClear, onPrepare, onCancel }: FirmwarePatchProps) {
  const { releases } = firmwarePatchCatalog;
  const [releaseId, setReleaseId] = useState(releases[0]?.id ?? "");
  const match = "match" in state ? state.match : undefined;
  const activeReleaseId = match?.release.id ?? releaseId;
  const release = releases.find(({ id }) => id === activeReleaseId);
  const preparing = state.status === "preparing";
  const flashing = state.status === "flashing";

  if (!release) {
    return (
      <div className="patch-preview">
        <h3>Experimental firmware patches</h3>
        <p>No firmware patches are available in this version of ZeeBench.</p>
      </div>
    );
  }

  const noteLines = release.notes.split(/\r?\n/);
  const hasFeatureList = noteLines.every((line) => line.startsWith("- "));

  return (
    <div className="patch-preview">
      {releases.length > 1 && <label className="patch-row">
        Release
        <select value={activeReleaseId} disabled={flashing} onChange={(event) => {
          onClear();
          setReleaseId(event.currentTarget.value);
        }}>
          {releases.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>}
      <section className="patch-release">
        <LiveDisplay />
        <div>
          <div className="patch-row">
            <h3>{release.label}</h3>
            <code>{release.model}</code>
          </div>
          <p>Tested hardware revisions {release.hardwareRevisions.join(", ")}</p>
          {hasFeatureList ? (
            <ul className="patch-notes">
              {noteLines.map((line) => <li key={line}>{line.slice(2)}</li>)}
            </ul>
          ) : (
            <p className="patch-notes">{release.notes}</p>
          )}
          <div className="patch-row patch-release-links">
            <a href={release.sourceUrl} target="_blank" rel="noreferrer">Pinned source ↗</a>
            <a href={release.buildInstructionsUrl} target="_blank" rel="noreferrer">Build notes ↗</a>
            <a href={release.noticesUrl} target="_blank" rel="noreferrer">License notices ↗</a>
          </div>
        </div>
      </section>
      <section>
        <h3>1. Base firmware</h3>
        <p>Select a local copy of one of these publisher releases. ZeeBench matches the application by SHA-256.</p>
        <ul className="patch-bases">
          {release.bases.map((base) => (
            <li key={base.baseAppSha256}>
              <a href={base.downloadPageUrl} target="_blank" rel="noreferrer">{base.label} ↗</a>
            </li>
          ))}
        </ul>
        <div className="patch-row">
          <label>
            Local base file{" "}
            <input type="file" accept=".fls" disabled={flashing} onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) onInspect(file, release);
            }} />
          </label>
          {preparing ? (
            <button type="button" onClick={onCancel}>Cancel preparation</button>
          ) : (
            <button type="button" className="primary" disabled={!match || flashing} onClick={onPrepare}>
              {state.status === "error" && match ? "Retry preparation" : "Prepare patched firmware"}
            </button>
          )}
        </div>
        {state.status === "inspecting" && <div role="status">Checking the local firmware…</div>}
        {state.status === "unsupported" && (
          <div className="patch-fail" role="status">Unsupported version. Choose an exact publisher release from the list above.</div>
        )}
        {state.status === "error" && !flashFailed && (
          <div className="patch-fail" role="alert">
            {match ? "Preparation failed. " : "Invalid firmware file. "}{state.message}
          </div>
        )}
        {match && <div className="patch-pass" role="status">Application matches {match.base.label}.</div>}
      </section>
      <section className="patch-output">
        <h3>2. Review patched firmware</h3>
        {preparing && <p role="status">Downloading and verifying the firmware patch…</p>}
        {(state.status === "ready" || flashing) && match && (
          <div className="patch-row" role="status">
            <code>{match.base.label} → {release.label}</code>
            <strong className="patch-pass">Patch and output hashes verified</strong>
          </div>
        )}
        {state.status !== "ready" && !flashing && !preparing &&
          <p>Prepare the patch to see the validation report and flashing controls.</p>}
      </section>
    </div>
  );
}
