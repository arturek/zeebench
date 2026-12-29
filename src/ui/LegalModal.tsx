import { useEffect, useState } from "react";

export type LegalTab = "disclaimer" | "privacy";

export interface LegalModalProps {
  initialTab: LegalTab;
  savedCaptureCount: number;
  onClose: () => void;
  onClearLocalData: () => Promise<void>;
}

export function LegalModal(props: LegalModalProps) {
  const [tab, setTab] = useState<LegalTab>(props.initialTab);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [cleared, setCleared] = useState(false);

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

  const handleClear = async (): Promise<void> => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setClearing(true);
    try {
      await props.onClearLocalData();
      setCleared(true);
      setConfirmClear(false);
    } finally {
      setClearing(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Disclaimer and Privacy Notice"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="modal-card legal-modal-card" data-help="more">
        <div className="modal-header">
          <div className="modal-tabs">
            <button
              type="button"
              className={tab === "disclaimer" ? "primary" : ""}
              onClick={() => setTab("disclaimer")}
            >
              Disclaimer &amp; Terms
            </button>
            <button
              type="button"
              className={tab === "privacy" ? "primary" : ""}
              onClick={() => setTab("privacy")}
            >
              Privacy &amp; Analytics
            </button>
          </div>
          <div className="ctrl-group">
            <a
              className="repo-link"
              href="/privacy.html"
              target="_blank"
              rel="noopener noreferrer"
              title="Open standalone Disclaimer & Privacy page"
            >
              Standalone Page ↗
            </a>
            <button type="button" onClick={props.onClose}>
              Close
            </button>
          </div>
        </div>

        <div className="modal-body legal-body">
          {tab === "disclaimer" ? (
            <>
              <div className="notice-banner" style={{ marginBottom: 12 }}>
                <span>
                  <strong>Use at Your Own Risk:</strong> <code>zeebench</code> is provided{" "}
                  <strong>&ldquo;AS IS&rdquo;</strong> without warranty of any kind. By using this
                  application, you accept sole responsibility for any hardware damage, bricked
                  devices, measurement errors, electrical hazards, or data loss.
                </span>
              </div>

              <section className="panel-section legal-section">
                <h3>1. User Responsibility &amp; No Warranty</h3>
                <p className="legal-text">
                  <code>zeebench</code> is an independent open-source software tool licensed under
                  the{" "}
                  <a
                    href="https://github.com/arturek/zeebench/blob/main/LICENSE"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    MIT License
                  </a>
                  . The authors and contributors make no guarantees regarding accuracy, reliability,
                  completeness, or fitness for any particular purpose, and shall not be liable for
                  any direct, indirect, incidental, or consequential damages arising from your use
                  of the software.
                </p>
              </section>

              <section className="panel-section legal-section">
                <h3>2. Hardware, USB Drivers &amp; Firmware Flashing</h3>
                <ul className="legal-list">
                  <li>
                    <strong>USB &amp; Drivers:</strong> Communicating with oscilloscopes over WebUSB
                    or replacing host USB drivers (such as installing WinUSB via Zadig on Windows)
                    modifies host/device behavior and is performed entirely at your own risk.
                  </li>
                  <li>
                    <strong>Flash Operations &amp; Experimental Flasher:</strong> Reading flash,
                    modifying firmware, or using the experimental W806 XMODEM-1K flasher can render
                    your oscilloscope unbootable or lose calibration/settings if interrupted,
                    misconfigured, or used with an incompatible image. Always back up persistent
                    flash first and verify firmware compatibility yourself.
                  </li>
                </ul>
              </section>

              <section className="panel-section legal-section">
                <h3>3. Electrical Safety &amp; Measurement Accuracy</h3>
                <ul className="legal-list">
                  <li>
                    <strong>Not Certified Instrumentation:</strong> Software-computed values (FFT,
                    THD, SFDR, math channels, cursors, protocol decodes, and DMM trend readouts) may
                    contain software bugs, quantization limits, or calibration discrepancies.
                  </li>
                  <li>
                    <strong>Safety-Critical Applications:</strong> Do not rely on{" "}
                    <code>zeebench</code> for high-voltage safety verification, mains isolation
                    checks, medical, automotive, avionics, or life/property-critical decisions.
                    Always observe proper electrical safety practices and verify critical
                    measurements with calibrated instruments.
                  </li>
                </ul>
              </section>

              <section className="panel-section legal-section">
                <h3>4. Independent Project &amp; Trademarks</h3>
                <p className="legal-text">
                  <code>zeebench</code> is an independent community project and is{" "}
                  <strong>not affiliated with, endorsed by, or sponsored by</strong> Zeeweii,
                  WinnerMicro, WCH (Nanjing Qinheng Microelectronics), or Cloudflare. All product
                  names and trademarks belong to their respective owners.
                </p>
              </section>
            </>
          ) : (
            <>
              <div className="notice-banner" style={{ marginBottom: 12 }}>
                <span>
                  <strong>100% Client-Side Workbench · No Tracking Cookies:</strong> All USB
                  communication, waveform captures, DMM logs, and flash backups stay locally in your
                  browser. Only aggregate, cookie-less site traffic metrics are collected via{" "}
                  <strong>Cloudflare Web Analytics</strong>.
                </span>
              </div>

              <section className="panel-section legal-section">
                <h3>1. Local Processing (Zero Capture Uploads)</h3>
                <p className="legal-text">
                  <code>zeebench</code> runs entirely in your browser. Oscilloscope waveforms, LCD
                  screenshots, DMM readings, flash backups, <code>.fls</code> files, and WebUSB
                  device details are processed strictly on your device and are{" "}
                  <strong>never transmitted</strong> to any backend server. There are no user
                  accounts, no ad networks, and no third-party tracking scripts.
                </p>
                <p className="legal-text">
                  When a firmware file matches a release in Apply experimental patch, ZeeBench automatically
                  requests the public patch from the host in the built-in release catalog, without credentials or
                  a referrer. This also happens when you switch to patch mode with a matching file selected.
                  Direct inspection alone stays local. The host can see the requested patch path and standard
                  HTTP metadata such as your IP address. The selected firmware, filename, computed base hash, and
                  reconstructed image stay in browser memory and are excluded from analytics and persistent storage.
                </p>
              </section>

              <section className="panel-section legal-section">
                <h3>2. Cloudflare Hosting &amp; Cloudflare Web Analytics</h3>
                <ul className="legal-list">
                  <li>
                    <strong>Cloudflare Web Analytics:</strong> The hosted site uses Cloudflare Web
                    Analytics to measure aggregate page views and performance (Core Web Vitals).
                    Cloudflare Web Analytics is privacy-first and <strong>cookie-less</strong>: it
                    does not set tracking cookies, does not use <code>localStorage</code> for
                    tracking, does not fingerprint your browser, and does not track you across
                    sites. Only aggregated metrics (page path, referrer, country/region, browser/OS
                    family, and load timings) are reported.
                  </li>
                  <li>
                    <strong>Edge Network Infrastructure:</strong> Because the site is served via
                    Cloudflare, Cloudflare processes standard HTTP request metadata (such as IP
                    address, user-agent, requested URL, and timestamp) at its network edge to
                    deliver static assets securely and protect against abuse/DDoS, governed by the{" "}
                    <a
                      href="https://www.cloudflare.com/privacypolicy/"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Cloudflare Privacy Policy
                    </a>
                    .
                  </li>
                </ul>
              </section>

              <section className="panel-section legal-section">
                <h3>3. Browser-Local Storage (Strictly Functional)</h3>
                <p className="legal-text">
                  To preserve your workspace between sessions on your own device,{" "}
                  <code>zeebench</code> stores data strictly locally in your browser:
                </p>
                <ul className="legal-list">
                  <li>
                    <code>localStorage[&quot;zeebench:settings:v1&quot;]</code> — UI preferences
                    (baud rate, default save format, theme, custom trace colors, Math/Protocol/FFT configuration, pinned
                    metrics, inspector visibility, the preview features setting, UI tour state, and IDs of announcements already seen).
                  </li>
                  <li>
                    <code>IndexedDB (&quot;zeebench-v1&quot;)</code> — Captures you choose to save
                    in your local gallery (currently{" "}
                    <strong>{props.savedCaptureCount}</strong> saved capture
                    {props.savedCaptureCount === 1 ? "" : "s"}), and — if you link a gallery folder —
                    the browser-local folder permission handle (files stay in your chosen folder on
                    disk and are never uploaded; clearing local browser data unlinks the folder
                    without deleting files on disk).
                  </li>
                  <li>
                    <code>Cache Storage (zeebench-shell-*)</code> — The service worker saves app
                    files, icons, help, and this notice for offline use. It excludes captures, device
                    data, firmware, and patch downloads. Clearing settings and captures below keeps
                    the offline app available. Clear site data in your browser to remove it too.
                  </li>
                </ul>
                <div className="legal-clear-bar">
                  <button
                    type="button"
                    className={confirmClear ? "danger" : ""}
                    disabled={clearing}
                    onClick={() => void handleClear()}
                  >
                    {clearing
                      ? "Clearing…"
                      : confirmClear
                        ? "Click Again to Erase Local Settings & Saved Captures"
                        : "Clear Local Browser Data"}
                  </button>
                  {confirmClear && (
                    <button type="button" onClick={() => setConfirmClear(false)}>
                      Cancel
                    </button>
                  )}
                  {cleared && (
                    <span className="badge ok">Local settings &amp; captures cleared</span>
                  )}
                </div>
              </section>

              <section className="panel-section legal-section">
                <h3>4. External Links, Rights &amp; Contact</h3>
                <p className="legal-text">
                  External links (such as GitHub or Zadig) are governed by their own privacy
                  policies. Because <code>zeebench</code> maintains no user accounts or personal
                  databases, you can erase all locally stored data via your browser&apos;s site-data
                  controls at any time. For privacy questions or inquiries, please open an
                  issue on{" "}
                  <a
                    href="https://github.com/arturek/zeebench/issues"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    github.com/arturek/zeebench
                  </a>
                  .
                </p>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
