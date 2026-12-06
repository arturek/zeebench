import { useEffect, useRef, useState } from "react";
import {
  DSO_PERSIST_START,
  type FlsValidationReport,
} from "../parsers/fls.ts";
import type { PersistManifest, ZwFlashDump } from "../parsers/zwflsh.ts";
import {
  W806_FLASH_BAUD_OPTIONS,
  type FlashProgress,
} from "../transport/w806-flasher.ts";

export type ToolsTab = "flash" | "firmware" | "demos";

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
  flsReport: FlsValidationReport | null;
  flsFlashProgress: FlashProgress | null;
  flsFlashError: string | null;
  flashingActive: boolean;
  onClose: () => void;
  onStartFlashBackup: () => void;
  onInspectOfflineFlash: (file: File) => void;
  onDownloadFlashBin: () => void;
  onDownloadFlashContainer: () => void;
  onDownloadFlashManifest: () => void;
  onInspectFlsFile: (file: File) => void;
  onStartFirmwareFlash: (targetBaud: number, autoResetPulse: boolean) => void;
  onCancelFirmwareFlash: () => void;
  onLoadPhosphorDemo: () => void;
  onLoadSincDemo: () => void;
  onLoadXyDemo: () => void;
}

function hex32(v: number): string {
  return `0x${(v >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

export function ToolsModal(props: ToolsModalProps) {
  const [tab, setTab] = useState<ToolsTab>(props.initialTab);
  const [flashBaud, setFlashBaud] = useState<number>(1000000);
  const [autoResetPulse, setAutoResetPulse] = useState<boolean>(false);
  const [confirmedRisk, setConfirmedRisk] = useState<boolean>(false);

  const flashFileRef = useRef<HTMLInputElement | null>(null);
  const flsFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTab(props.initialTab);
  }, [props.initialTab]);

  // Reset confirmation whenever a new .fls file is loaded
  useEffect(() => {
    setConfirmedRisk(false);
  }, [props.flsReport?.sha256]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && !props.flashingActive) props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);

  const backupPct =
    props.flashProgress && props.flashProgress.total > 0
      ? Math.min(100, (props.flashProgress.received / props.flashProgress.total) * 100)
      : 0;

  const flsPct =
    props.flsFlashProgress && props.flsFlashProgress.totalBlocks > 0
      ? Math.min(
          100,
          (props.flsFlashProgress.blocksSent / props.flsFlashProgress.totalBlocks) * 100,
        )
      : 0;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="zeebench Tools"
      onClick={(e) => {
        if (e.target === e.currentTarget && !props.flashingActive) props.onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <div className="modal-tabs">
            <button
              className={tab === "flash" ? "primary" : ""}
              disabled={props.flashingActive}
              onClick={() => setTab("flash")}
            >
              Flash Backup (0x17)
            </button>
            <button
              className={tab === "firmware" ? "primary" : ""}
              disabled={props.flashingActive}
              onClick={() => setTab("firmware")}
            >
              Firmware (.fls · Experimental)
            </button>
            <button
              className={tab === "demos" ? "primary" : ""}
              disabled={props.flashingActive}
              onClick={() => setTab("demos")}
            >
              Demo Traces
            </button>
          </div>
          <button disabled={props.flashingActive} onClick={props.onClose}>
            Close
          </button>
        </div>

        {tab === "flash" && (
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
                accept=".zwflsh,.zflsh,.bin"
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
                  <div className="progress-fill" style={{ width: `${backupPct}%` }} />
                </div>
                <span className="status-mono">
                  {props.flashProgress.received.toLocaleString()} /{" "}
                  {props.flashProgress.total.toLocaleString()} B ({backupPct.toFixed(1)}%)
                </span>
              </div>
            )}

            {props.flashError && (
              <div className="notice-banner error" style={{ marginBottom: 10 }}>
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
        )}

        {tab === "firmware" && (
          <div className="modal-body">
            <div className="notice-banner" style={{ marginBottom: 10 }}>
              <span>
                <strong>EXPERIMENTAL:</strong> The WebUSB W806 XMODEM-1K flasher has{" "}
                <strong>not yet been tested live on hardware</strong>. Always take a{" "}
                <strong>Flash Backup (0x17)</strong> first. The <strong>.fls validator</strong>{" "}
                below runs 100% offline and never touches USB until you explicitly confirm and start
                flashing.
              </span>
            </div>

            <div className="notice-banner" style={{ marginBottom: 10 }}>
              <span>
                <strong>Power-button warning (DSO3D12 &amp; soft-power scopes):</strong> Keep the
                oscilloscope&apos;s <strong>power button held down continuously</strong> while
                entering boot mode and throughout the entire flash transfer until it completes. In
                W806 ROM bootloader mode the firmware is not running to hold the soft-power latch,
                so releasing the button early can cut power mid-flash.
              </span>
            </div>

            <div className="ctrl-group" style={{ marginBottom: 10 }}>
              <input
                ref={flsFileRef}
                type="file"
                accept=".fls,.bin"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) props.onInspectFlsFile(file);
                  e.target.value = "";
                }}
              />
              <button
                className="primary"
                disabled={props.flashingActive}
                onClick={() => flsFileRef.current?.click()}
              >
                Select &amp; Validate .fls File…
              </button>
              {props.flsReport && (
                <span className={`badge ${props.flsReport.safeToFlash ? "ok" : "err"}`}>
                  {props.flsReport.safeToFlash ? "VALID & SAFE TO FLASH" : "REFUSED / UNSAFE"}
                </span>
              )}
            </div>

            {props.flsReport ? (
              <div className="panel-section" style={{ marginBottom: 10 }}>
                <h3>
                  <span>
                    {props.flsReport.fileName} ({props.flsReport.fileSize.toLocaleString()} B)
                  </span>
                  <span>{props.flsReport.records.length} record(s)</span>
                </h3>
                <div className="readout-list" style={{ marginBottom: 8 }}>
                  <div className="readout-row">
                    <span className="k">SHA-256</span>
                    <span>{props.flsReport.sha256}</span>
                  </div>
                  {props.flsReport.appRecord && (
                    <div className="readout-row">
                      <span className="k">App Flash Span</span>
                      <span>
                        {hex32(props.flsReport.appRecord.spanStart)}..
                        {hex32(props.flsReport.appRecord.spanEnd)} (headroom to calibration:{" "}
                        {(
                          DSO_PERSIST_START - props.flsReport.appRecord.spanEnd
                        ).toLocaleString()}{" "}
                        B)
                      </span>
                    </div>
                  )}
                </div>

                {props.flsReport.records.length > 0 && (
                  <table className="meas-table" style={{ marginBottom: 8 }}>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Type</th>
                        <th>Version</th>
                        <th>Header</th>
                        <th>Run Addr</th>
                        <th>Body</th>
                        <th>Sectors</th>
                        <th>CRCs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {props.flsReport.records.map((rec) => (
                        <tr key={rec.index}>
                          <td>{rec.index}</td>
                          <td
                            title={
                              rec.imageTypeLabel === "secboot"
                                ? "Secondary Bootloader (W806 stage-2 bootloader at 0x08002000). Already installed on your scope — skipped during flashing to avoid risking bootloader corruption."
                                : rec.imageTypeLabel === "app"
                                  ? "Main oscilloscope application firmware (0x08010000..0x08095FFF). Only this record is flashed."
                                  : undefined
                            }
                            style={
                              rec.imageTypeLabel === "secboot"
                                ? { textDecoration: "underline dotted", cursor: "help" }
                                : undefined
                            }
                          >
                            {rec.imageTypeLabel}
                          </td>
                          <td>{rec.version || "—"}</td>
                          <td>{hex32(rec.headerAddr)}</td>
                          <td>{hex32(rec.runAddr)}</td>
                          <td>{rec.runLen.toLocaleString()} B</td>
                          <td>
                            {rec.firstSector}–{rec.lastSector}
                          </td>
                          <td>
                            {rec.headerCrcOk && rec.bodyCrcOk
                              ? "OK"
                              : `${rec.headerCrcOk ? "H:OK" : "H:BAD"} ${rec.bodyCrcOk ? "B:OK" : "B:BAD"}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {props.flsReport.errors.map((err, i) => (
                  <div key={i} className="notice-banner error" style={{ marginBottom: 6 }}>
                    <span>
                      <strong>Refused:</strong> {err}
                    </span>
                  </div>
                ))}

                {props.flsReport.warnings.map((warn, i) => (
                  <div key={i} className="notice-banner" style={{ marginBottom: 6 }}>
                    <span>{warn}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-box" style={{ marginBottom: 10 }}>
                Select a WinnerMicro W806 <code>.fls</code> file (or drop it onto the main window)
                to inspect its header/body JAMCRC-32 checksums, sector map, and verify it does not
                overlap bootloader or persistent calibration (<code>0x08096000</code>).
              </div>
            )}

            {/* Experimental Flasher Controls */}
            <div className="panel-section">
              <h3>
                <span>Experimental WebUSB W806 Flasher</span>
                <span
                  title="Flashes only the validated app image (0x08010000..0x08095FFF). Skips secboot (W806 stage-2 bootloader at 0x08002000, already installed on the scope) and refuses any image that overlaps persistent calibration/settings (>= 0x08096000)."
                  style={{ textDecoration: "underline dotted", cursor: "help" }}
                >
                  App Image Only (Protects Secboot &amp; Cal) ⓘ
                </span>
              </h3>

              <div className="ctrl-group" style={{ marginBottom: 8 }}>
                <label className="check-label">
                  Download baud:
                  <select
                    value={flashBaud}
                    disabled={props.flashingActive}
                    onChange={(e) => setFlashBaud(Number(e.target.value))}
                  >
                    {W806_FLASH_BAUD_OPTIONS.map((rate) => (
                      <option key={rate} value={rate}>
                        {rate >= 1_000_000 ? `${rate / 1_000_000}M` : rate} baud
                      </option>
                    ))}
                  </select>
                </label>

                <label
                  className="check-label"
                  title="Pulse CH340 RTS/DTR at the start of flashing to reset into the W806 ROM bootloader"
                >
                  <input
                    type="checkbox"
                    checked={autoResetPulse}
                    disabled={props.flashingActive}
                    onChange={(e) => setAutoResetPulse(e.target.checked)}
                  />
                  Auto-enter bootloader via RTS/DTR
                </label>
              </div>
              <p className="hint-text" style={{ marginBottom: 8 }}>
                <strong>Leave unchecked (recommended):</strong> Click Flash, then power on / reset
                the scope while holding the power button until flashing completes.{" "}
                <strong>Check</strong> only if your device is already on and uses CH340 RTS/DTR to
                reset into ROM bootloader mode (still hold the power button on DSO3D12). The scope
                automatically reboots into the new firmware once flashing finishes.
              </p>

              <label className="check-label" style={{ marginBottom: 10 }}>
                <input
                  type="checkbox"
                  checked={confirmedRisk}
                  disabled={!props.flsReport?.safeToFlash || props.flashingActive}
                  onChange={(e) => setConfirmedRisk(e.target.checked)}
                />
                I have backed up persistent flash and understand this flasher is experimental.
              </label>

              <div className="ctrl-group">
                <button
                  className="danger"
                  disabled={
                    !props.connected ||
                    props.busy ||
                    !props.flsReport?.safeToFlash ||
                    !confirmedRisk
                  }
                  onClick={() => props.onStartFirmwareFlash(flashBaud, autoResetPulse)}
                >
                  {props.flashingActive ? "Flashing..." : "Flash Validated App Image (Experimental)"}
                </button>
                {props.flashingActive && (
                  <button onClick={props.onCancelFirmwareFlash}>Cancel</button>
                )}
              </div>

              {props.flsFlashProgress && (
                <div style={{ marginTop: 10 }}>
                  <div className="progress-wrap">
                    <div className="progress-bar">
                      <div className="progress-fill" style={{ width: `${flsPct}%` }} />
                    </div>
                    <span className="status-mono">
                      {props.flsFlashProgress.blocksSent}/{props.flsFlashProgress.totalBlocks} blks (
                      {flsPct.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="status-mono">{props.flsFlashProgress.message}</div>
                </div>
              )}

              {props.flsFlashError && (
                <div className="notice-banner error" style={{ marginTop: 8 }}>
                  <span>
                    <strong>Flash Error:</strong> {props.flsFlashError}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "demos" && (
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

            <div className="panel-section" style={{ marginBottom: 10 }}>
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

            <div className="panel-section">
              <h3>3. XY (Lissajous) Mode &amp; Phase Inspection</h3>
              <p className="hint-text">
                <strong>What it does:</strong> Plots <strong>CH1</strong> on the horizontal axis
                against <strong>CH2</strong> on the vertical axis using a true square 8×8 grid,
                computing live phase shift (φ), lead/lag direction, Pearson correlation, and X/Y
                cursor slopes for phase-shift inspection and I–V curves.
              </p>
              <p className="hint-text">
                <strong>Try it:</strong> Load the 12,000-sample 1 kHz 60° phase-shifted sine pair
                below to inspect its Lissajous ellipse in <strong>XY + Phosphor</strong> mode.
              </p>
              <button className="primary" onClick={props.onLoadXyDemo}>
                Load XY Lissajous Demo (switches to XY + Phosphor)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
