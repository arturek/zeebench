export interface PipPaneState {
  showWave: boolean;
  showMetrics: boolean;
  showDmm: boolean;
}

export type PipPaneKey = "wave" | "metrics" | "dmm";

export interface PipDimensions {
  width: number;
  height: number;
}

export function initialPipPaneState(opts: {
  dmmViewOpen: boolean;
  showBigReadouts: boolean;
  miniDmmVisible: boolean;
}): PipPaneState {
  if (opts.dmmViewOpen) {
    return { showWave: false, showMetrics: false, showDmm: true };
  }
  return {
    showWave: true,
    showMetrics: opts.showBigReadouts,
    showDmm: opts.miniDmmVisible,
  };
}

export function togglePipPane(state: PipPaneState, pane: PipPaneKey): PipPaneState {
  if (pane === "metrics") {
    return { ...state, showMetrics: !state.showMetrics };
  }
  if (pane === "wave") {
    if (state.showWave && !state.showDmm) {
      return { ...state, showWave: false, showDmm: true };
    }
    return { ...state, showWave: !state.showWave };
  }
  if (state.showDmm && !state.showWave) {
    return { ...state, showDmm: false, showWave: true };
  }
  return { ...state, showDmm: !state.showDmm };
}

export function initialPipDimensions(state: PipPaneState): PipDimensions {
  if (!state.showWave && state.showDmm) {
    return { width: 420, height: 220 };
  }
  return { width: 720, height: 440 };
}
