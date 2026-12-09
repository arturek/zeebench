import type { CaptureItem } from "../model/capture.ts";

interface WaveformHistoryBarProps {
  frames: readonly CaptureItem[];
  reviewedFrame: CaptureItem | null;
  streaming: boolean;
  rebuildingPersistence: boolean;
  onReview: (frame: CaptureItem | null) => void;
  onSave: (frame: CaptureItem) => void;
  onSaveHistory: () => void;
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

  return (
    <div className="waveform-history-bar" role="group" aria-label="Waveform history">
      <strong>Waveform history</strong>
      <button
        type="button"
        aria-label="Previous waveform frame"
        disabled={frameIndex <= 0}
        onClick={() => selectPosition(frameIndex - 1)}
      >
        Previous
      </button>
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
      <button
        type="button"
        aria-label={streaming && frameIndex === latestFrameIndex ? "Return to live" : "Next waveform frame"}
        disabled={frameIndex >= sliderMax}
        onClick={() => selectPosition(frameIndex + 1)}
      >
        Next
      </button>
      {reviewedFrame ? (
        <>
          <span>
            {position} · {reviewedFrame.kind === "live-envelope" ? "Fast" : "60k"} ·{" "}
            <time dateTime={reviewedFrame.createdAt}>
              {frameTimeFormat.format(new Date(reviewedFrame.createdAt))}
            </time>
          </span>
          <button type="button" onClick={() => onSave(reviewedFrame)}>Save frame to Gallery</button>
        </>
      ) : (
        <span>{frames.length} {frames.length === 1 ? "frame" : "frames"}</span>
      )}
      <button type="button" onClick={() => onReview(reviewedFrame ? null : frames[latestFrameIndex]!)}>
        {reviewedFrame && streaming ? "Return to live" : reviewedFrame ? "Exit history" : "Review latest"}
      </button>
      <button type="button" onClick={onSaveHistory}>Save history</button>
      <span role="status">{rebuildingPersistence ? "Building persistence…" : ""}</span>
    </div>
  );
}
