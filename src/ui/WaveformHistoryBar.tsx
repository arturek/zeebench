import type { CaptureItem } from "../model/capture.ts";

export interface WaveformHistoryBarProps {
  frames: readonly CaptureItem[];
  reviewedFrame: CaptureItem | null;
  streaming: boolean;
  rebuildingPersistence: boolean;
  inline?: boolean;
  onReview: (frame: CaptureItem | null) => void;
  onSave: (frame: CaptureItem) => void;
  onSaveHistory: () => void;
}

export const INLINE_HISTORY_MIN_PX = 340;
export const INLINE_HISTORY_REVIEW_MIN_PX = 500;

export function shouldInlineWaveformHistory(
  availableWidth: number,
  isReviewing: boolean,
): boolean {
  return availableWidth >= (isReviewing ? INLINE_HISTORY_REVIEW_MIN_PX : INLINE_HISTORY_MIN_PX);
}

export function formatHistoryToggleLabel(
  frames: readonly CaptureItem[],
  reviewedFrame: CaptureItem | null,
): string {
  if (!reviewedFrame) return `History (${frames.length})`;
  const idx = frames.indexOf(reviewedFrame);
  if (idx === -1) return "History (held)";
  return `History (${idx + 1}/${frames.length})`;
}

const frameTimeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
});

export function WaveformHistoryBar({
  frames,
  reviewedFrame,
  streaming,
  rebuildingPersistence,
  inline = false,
  onReview,
  onSave,
  onSaveHistory,
}: WaveformHistoryBarProps) {
  const latestFrameIndex = frames.length - 1;
  const sliderMax = streaming ? frames.length : latestFrameIndex;
  const frameIndex = reviewedFrame ? frames.indexOf(reviewedFrame) : sliderMax;
  const held = reviewedFrame !== null && frameIndex === -1;
  const position = frameIndex === frames.length
    ? "Live"
    : held ? "Held frame" : `Frame ${frameIndex + 1} of ${frames.length}`;

  const selectPosition = (index: number): void => {
    if (streaming && index === sliderMax) onReview(null);
    else onReview(frames[index] ?? reviewedFrame);
  };

  const prevButton = (
    <button
      type="button"
      className={inline ? "waveform-history-step-btn" : undefined}
      aria-label="Previous waveform frame"
      title="Previous waveform frame"
      disabled={frameIndex <= 0}
      onClick={() => selectPosition(frameIndex - 1)}
    >
      {inline ? "◀" : "Previous"}
    </button>
  );

  const slider = (
    <input
      type="range"
      aria-label="Waveform history frame"
      aria-valuetext={position}
      min={held ? -1 : 0}
      max={sliderMax}
      value={frameIndex}
      disabled={sliderMax === 0 && !held}
      onChange={(event) => selectPosition(event.currentTarget.valueAsNumber)}
    />
  );

  const nextButton = (
    <button
      type="button"
      className={inline ? "waveform-history-step-btn" : undefined}
      aria-label={streaming && frameIndex === latestFrameIndex ? "Return to live" : "Next waveform frame"}
      title={streaming && frameIndex === latestFrameIndex ? "Return to live" : "Next waveform frame"}
      disabled={frameIndex >= sliderMax}
      onClick={() => selectPosition(frameIndex + 1)}
    >
      {inline ? "▶" : "Next"}
    </button>
  );

  const statusAndActions = (
    <>
      {reviewedFrame ? (
        <>
          <span>
            {inline
              ? `${held ? "Held" : `${frameIndex + 1}/${frames.length}`} · ${reviewedFrame.kind === "live-envelope" ? "Fast" : "60k"}`
              : (
                <>
                  {position} · {reviewedFrame.kind === "live-envelope" ? "Fast" : "60k"} ·{" "}
                  <time dateTime={reviewedFrame.createdAt}>
                    {frameTimeFormat.format(new Date(reviewedFrame.createdAt))}
                  </time>
                </>
              )}
          </span>
          <button
            type="button"
            title="Save frame to Gallery"
            onClick={() => onSave(reviewedFrame)}
          >
            {inline ? "Save" : "Save frame to Gallery"}
          </button>
        </>
      ) : (
        <span>
          {inline ? `${frames.length}` : `${frames.length} ${frames.length === 1 ? "frame" : "frames"}`}
        </span>
      )}
      <button type="button" onClick={() => onReview(reviewedFrame ? null : frames[latestFrameIndex]!)}>
        {inline
          ? (reviewedFrame && streaming ? "Live" : reviewedFrame ? "Exit" : "Review")
          : (reviewedFrame && streaming ? "Return to live" : reviewedFrame ? "Exit history" : "Review latest")}
      </button>
      <button
        type="button"
        title="Save waveform history"
        onClick={onSaveHistory}
      >
        {inline ? "Save ZIP" : "Save history"}
      </button>
      {(!inline || rebuildingPersistence) && (
        <span role="status">{rebuildingPersistence ? "Building persistence…" : ""}</span>
      )}
    </>
  );

  return (
    <div
      className={inline ? "waveform-history-bar waveform-history-bar-inline" : "waveform-history-bar"}
      role="group"
      aria-label="Waveform history"
    >
      {inline ? (
        <>
          <strong>History</strong>
          {statusAndActions}
          {prevButton}
          {slider}
          {nextButton}
        </>
      ) : (
        <>
          <strong>Waveform history</strong>
          {prevButton}
          {slider}
          {nextButton}
          {statusAndActions}
        </>
      )}
    </div>
  );
}
