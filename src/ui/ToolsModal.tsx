import { useEffect, useRef, useState } from "react";
import type { PersistManifest, ZwFlashDump } from "../parsers/zwflsh.ts";

export type ToolsTab = "flash" | "demos";

export interface FlashBackupState {
  dump: ZwFlashDump;
  rawContainer: Uint8Array;
  manifest: PersistManifest;
  elapsedMs?: number;
}

export interface ToolsModalProps {
  initialTab: ToolsTab;
  connected: boolean;
  busy: boolean;
  currentBaud: number;
  supportsFlashBackup: boolean | null;
  flashProgress: { received: number; total: number } | null;
  flashBackup: FlashBackupState | null;
  flashError: string | null;
  onClose: () => void;
  onStartFlashBackup: () => void;
  onInspectOfflineFlash: (file: File) => void;
  onDownloadFlashBin: () => void;
  onDownloadFlashContainer: () => void;
  onDownloadFlashManifest: () => void;
  onLoadPhosphorDemo: () => void;
  onLoadSincDemo: () => void;
}

export function ToolsModal(props: ToolsModalProps) {
  const [tab, setTab] = useState<ToolsTab>(props.initialTab);
  const flashFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTab(props.initialTab);
  }, [props.initialTab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);

  const progressPct =
    props.flashProgress && props.flashProgress.total > 0
      ? Math.min(100, (props.flashProgress.received / props.flashProgress.total) * 100)
      : 0;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="zeebench Tools"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <div className="modal-tabs">
            <button
              className={tab === "flash" ? "primary" : ""}
              onClick={() => setTab("flash")}
            >
              Persistent Flash Backup (0x17)
            </button>
            <button
              className={tab === "demos" ? "primary" : ""}
              onClick={() => setTab("demos")}
            >
              Demo Traces (Phosphor &amp; Sinc)
            </button>
          </div>
          <button onClick={props.onClose}>Close</button>
        </div>

        {tab === "flash" ? (
          <div className="modal-body">
            <p className="hint-text">
              Reads the scope&apos;s persistent flash window (<code>0x08096000..0x080FF000</code>,
              430,080 B) containing factory UUID, settings, scope &amp; DMM calibration, and all 63
              saved Gallery screenshots. Requires <strong>ZeeTweak 5.x</strong> firmware with{" "}
              <code>CAP_FLASH (0x80)</code>.
              {props.connected && props.currentBaud < 1_000_000 && (
                <>
                  {" "}
                  <strong>Tip:</strong> Switch to <strong>1M</strong> or <strong>2M</strong> baud
                  first for a ~3 second backup (at 115.2k it takes ~40 s).
                </>
              )}
            </p>

            <div className="ctrl-group" style={{ marginBottom: 10 }}>
              <button
                className="primary"
                disabled={!props.connected || props.busy}
                onClick={props.onStartFlashBackup}
              >
                {props.flashProgress ? "Reading Flash..." : "Backup Persistent Flash (USB)"}
              </button>

              <input
                ref={flashFileRef}
                type="file"
                accept=".zwflsh,.bin"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) props.onInspectOfflineFlash(file);
                  e.target.value = "";
                }}
              />
              <button disabled={props.busy} onClick={() => flashFileRef.current?.click()}>
                Inspect Offline .zwflsh…
              </button>

              {props.supportsFlashBackup !== null && (
                <span className={`badge ${props.supportsFlashBackup ? "ok" : "warn"}`}>
                  CAP_FLASH: {props.supportsFlashBackup ? "Supported" : "Unavailable"}
                </span>
              )}
            </div>

            {props.flashProgress && (
              <div className="progress-wrap">
                <div className="progress-bar">
                  <div className="progress-fill" style={{ width: `${progressPct}%` }} />
                </div>
                <span className="status-mono">
                  {props.flashProgress.received.toLocaleString()} /{" "}
                  {props.flashProgress.total.toLocaleString()} B ({progressPct.toFixed(1)}%)
                </span>
              </div>
            )}

            {props.flashError && (
              <div
                className="notice-banner"
                style={{
                  borderColor: "#da3633",
                  background: "rgba(248, 81, 73, 0.14)",
                  color: "#ffb4ae",
                  marginBottom: 10,
                }}
              >
                <span>
                  <strong>Error:</strong> {props.flashError}
                </span>
              </div>
            )}

            {props.flashBackup ? (
              <div className="panel-section">
                <h3>
                  <span>
                    Verified Backup · {props.flashBackup.manifest.addrHex} (
                    {props.flashBackup.manifest.length.toLocaleString()} B)
                    {props.flashBackup.elapsedMs !== undefined
                      ? ` · ${(props.flashBackup.elapsedMs / 1000).toFixed(1)} s`
                      : ""}
                  </span>
                  <span>CRC32 {props.flashBackup.manifest.crc32Hex}</span>
                </h3>
                <div className="readout-list" style={{ marginBottom: 8 }}>
                  <div className="readout-row">
                    <span className="k">Flash Base / Size</span>
                    <span>
                      {props.flashBackup.manifest.flashBaseHex} (
                      {(props.flashBackup.manifest.flashSize / 1024).toFixed(0)} KB)
                    </span>
                  </div>
                  <div className="readout-row">
                    <span className="k">SHA-256</span>
                    <span>{props.flashBackup.manifest.sha256}</span>
                  </div>
                </div>

                <table className="meas-table" style={{ marginBottom: 10 }}>
                  <thead>
                    <tr>
                      <th>Region</th>
                      <th>Address</th>
                      <th>Size</th>
                      <th>CRC-32</th>
                      <th>SHA-256</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.flashBackup.manifest.regions.map((r) => (
                      <tr key={r.addrHex}>
                        <td>{r.label}</td>
                        <td>{r.addrHex}</td>
                        <td>{r.length.toLocaleString()} B</td>
                        <td>{r.crc32Hex}</td>
                        <td title={r.sha256}>{r.sha256.slice(0, 14)}…</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="flash-export-list">
                  <div className="flash-export-row">
                    <button className="primary" onClick={props.onDownloadFlashBin}>
                      Save Raw .bin
                    </button>
                    <span>
                      Exact {props.flashBackup.manifest.length.toLocaleString()}-byte flash memory
                      image (<code>0x08096000..0x080FF000</code>) for recovery tools or hex
                      inspection.
                    </span>
                  </div>
                  <div className="flash-export-row">
                    <button onClick={props.onDownloadFlashContainer}>Save .zwflsh Container</button>
                    <span>
                      Self-verifying ZeeTweak container (32-byte header + CRC-32 + payload) that can
                      be reopened and integrity-checked offline.
                    </span>
                  </div>
                  <div className="flash-export-row">
                    <button onClick={props.onDownloadFlashManifest}>Save Manifest .json</button>
                    <span>
                      Checksum report with overall and per-region CRC-32 / SHA-256 hashes (UUID,
                      settings, calibration, screenshots) to archive alongside your backup.
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="empty-box">
                Connect your ZeeTweak 5.x scope and click{" "}
                <strong>Backup Persistent Flash (USB)</strong>, or inspect an existing{" "}
                <code>.zwflsh</code> file. Once verified, download buttons for{" "}
                <code>.bin</code>, <code>.zwflsh</code>, and <code>.manifest.json</code> will appear
                here.
              </div>
            )}
          </div>
        ) : (
          <div className="modal-body">
            <p className="hint-text">
              Load these purpose-built test captures to see how <strong>View: Phosphor</strong> and{" "}
              <strong>View: Sinc</strong> differ from standard <strong>View: Line</strong>.
            </p>

            <div className="panel-section" style={{ marginBottom: 10 }}>
              <h3>1. Digital-Phosphor Mode (View: Phosphor)</h3>
              <p className="hint-text">
                <strong>What it does:</strong> Instead of drawing every sample at the same flat
                brightness, Phosphor counts how often the signal hits each pixel. Dense signal cores
                glow bright while Gaussian noise fades into a soft haze and rare glitch spikes stay
                visible — just like a bench DPO oscilloscope.
              </p>
              <p className="hint-text">
                <strong>Try it:</strong> Load the 60,000-sample noisy AM + glitch trace below, then
                switch between <strong>View: Line</strong> (solid opaque yellow band) and{" "}
                <strong>View: Phosphor</strong> (bright modulated core + faint 3 glitch spikes!).
              </p>
              <button className="primary" onClick={props.onLoadPhosphorDemo}>
                Load 60k Phosphor Demo (switches to Phosphor)
              </button>
            </div>

            <div className="panel-section">
              <h3>2. Windowed Sinc Interpolation (View: Sinc)</h3>
              <p className="hint-text">
                <strong>What it does:</strong> At very fast timebases (&lt; 100 ns/div) or deep
                horizontal zoom, there are fewer ADC samples than screen pixels.{" "}
                <strong>View: Line</strong> connects dots with jagged straight segments;{" "}
                <strong>View: Sinc</strong> applies a 15-tap Blackman-windowed sinc filter to
                reconstruct the true smooth band-limited analog waveform passing through every
                sample dot.
              </p>
              <p className="hint-text">
                <strong>Try it:</strong> Load the 48-sample 50 ns/div ringing pulse below, then
                toggle between <strong>View: Line</strong> (jagged polygon) and{" "}
                <strong>View: Sinc</strong> (smooth ringing curve + sample dots).
              </p>
              <button className="primary" onClick={props.onLoadSincDemo}>
                Load 48-pt Sinc Demo (switches to Sinc)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
