/**
 * Clean-room 256-sample arbitrary waveform synthesis, safe math formula parser,
 * scope-capture replay resampler, transforms, and binary/CSV import/export.
 */

import type { CaptureItem, WaveformChannel } from "../model/capture.ts";
import { GEN_WAVE_TABLE_LEN } from "../protocol/frame.ts";

export const ARB_WAVE_LEN = GEN_WAVE_TABLE_LEN;
export const MAX_WAVE_HISTORY = 50;

export interface WaveHistory {
  readonly past: readonly Uint8Array[];
  readonly present: Uint8Array;
  readonly future: readonly Uint8Array[];
}

export function wavesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function createWaveHistory(initial: Uint8Array): WaveHistory {
  return {
    past: [],
    present: initial.slice(),
    future: [],
  };
}

export function pushWaveHistory(
  history: WaveHistory,
  next: Uint8Array,
  maxEntries = MAX_WAVE_HISTORY,
): WaveHistory {
  if (wavesEqual(history.present, next)) {
    return history;
  }
  const past = [...history.past, history.present.slice()];
  if (past.length > maxEntries) {
    past.splice(0, past.length - maxEntries);
  }
  return {
    past,
    present: next.slice(),
    future: [],
  };
}

export function undoWaveHistory(history: WaveHistory): WaveHistory {
  if (history.past.length === 0) return history;
  const prev = history.past[history.past.length - 1]!;
  return {
    past: history.past.slice(0, -1),
    present: prev.slice(),
    future: [history.present.slice(), ...history.future],
  };
}

export function redoWaveHistory(history: WaveHistory): WaveHistory {
  if (history.future.length === 0) return history;
  const next = history.future[0]!;
  return {
    past: [...history.past, history.present.slice()],
    present: next.slice(),
    future: history.future.slice(1),
  };
}

export type ArbPresetId =
  | "sine"
  | "square"
  | "triangle"
  | "sawtooth"
  | "sinc"
  | "am"
  | "damped"
  | "staircase"
  | "ecg"
  | "harmonics"
  | "exp_decay"
  | "pulse"
  | "noise";

export interface ArbPresetMeta {
  readonly id: ArbPresetId;
  readonly label: string;
  readonly description: string;
}

export const ARB_PRESETS: readonly ArbPresetMeta[] = [
  { id: "sine", label: "Sine", description: "Single-cycle pure sine wave" },
  { id: "square", label: "Square", description: "50% duty square wave" },
  { id: "triangle", label: "Triangle", description: "Symmetric linear triangle" },
  { id: "sawtooth", label: "Sawtooth", description: "Rising linear ramp 0 -> 255" },
  { id: "sinc", label: "Sinc", description: "Windowed sin(6*pi*u) / (6*pi*u) pulse" },
  { id: "am", label: "AM Carrier", description: "Amplitude-modulated 12-cycle carrier" },
  { id: "damped", label: "Damped Ring", description: "Exponentially decaying 6-cycle sinusoid" },
  { id: "staircase", label: "Staircase (8)", description: "8-level monotonic DAC linearity test" },
  { id: "ecg", label: "ECG (PQRST)", description: "Synthetic cardiac PQRST pulse" },
  { id: "harmonics", label: "Multi-Tone", description: "1st + 3rd + 5th harmonic composite" },
  { id: "exp_decay", label: "RC Charge/Decay", description: "RC step charge and exponential discharge" },
  { id: "pulse", label: "Narrow Pulse", description: "10% duty crisp impulse" },
  { id: "noise", label: "PRNG Noise", description: "Deterministic broadband pseudo-random table" },
];

export interface ArbFormulaExample {
  readonly label: string;
  readonly expr: string;
}

export const ARB_FORMULA_EXAMPLES: readonly ArbFormulaExample[] = [
  { label: "3-Harmonic", expr: "sin(t) + 0.4*sin(3*t) + 0.2*sin(5*t)" },
  { label: "AM Mod", expr: "(0.5 + 0.5*cos(t)) * sin(12*t)" },
  { label: "FM Chirp", expr: "sin(t + 3*sin(2*t))" },
  { label: "Damped Sine", expr: "exp(-4*x) * sin(8*t)" },
  { label: "Sinc 6π", expr: "sinc(6*(x - 0.5))" },
  { label: "PWM 25%", expr: "pulse(x, 0.25)" },
  { label: "Double Peak", expr: "exp(-((x-0.35)/0.07)^2) - 0.8*exp(-((x-0.65)/0.09)^2)" },
];

export const BUILTIN_SIGGEN_NAMES: readonly string[] = [
  "Sine",
  "Square",
  "Triangle",
  "Sawtooth",
  "Half-Wave",
  "Full-Wave",
  "Sinc",
  "Noise",
];

export function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 128;
  return Math.max(0, Math.min(255, Math.round(v)));
}

/**
 * Convert an array of floating-point samples into a 256-byte [0..255] table.
 * When `autoScale` is true, stretches [min, max] to [0, 255] (flat signals -> 128).
 * When `autoScale` is false, maps [-1, 1] directly to [0, 255] with clipping.
 */
export function quantizeWaveFloats(values: ArrayLike<number>, autoScale: boolean): Uint8Array {
  const out = new Uint8Array(ARB_WAVE_LEN);
  const n = Math.min(values.length, ARB_WAVE_LEN);
  if (n === 0) {
    out.fill(128);
    return out;
  }

  if (autoScale) {
    let minV = Number.POSITIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < n; i++) {
      const v = values[i]!;
      if (Number.isFinite(v)) {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
    if (!Number.isFinite(minV) || !Number.isFinite(maxV) || maxV - minV < 1e-12) {
      out.fill(128);
      return out;
    }
    const span = maxV - minV;
    for (let i = 0; i < n; i++) {
      const v = values[i]!;
      out[i] = Number.isFinite(v) ? clampByte(((v - minV) / span) * 255) : 128;
    }
    return out;
  }

  for (let i = 0; i < n; i++) {
    const v = values[i]!;
    out[i] = Number.isFinite(v) ? clampByte((v * 0.5 + 0.5) * 255) : 128;
  }
  return out;
}

/**
 * Synthesize one of the built-in mathematical preset waveforms (256 bytes, 0..255).
 */
export function generatePresetWave(preset: ArbPresetId): Uint8Array {
  const f = new Float64Array(ARB_WAVE_LEN);
  const twoPi = 2 * Math.PI;

  switch (preset) {
    case "sine":
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        f[i] = Math.sin((twoPi * i) / ARB_WAVE_LEN);
      }
      return quantizeWaveFloats(f, false);

    case "square": {
      const out = new Uint8Array(ARB_WAVE_LEN);
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        out[i] = i < ARB_WAVE_LEN / 2 ? 255 : 0;
      }
      return out;
    }

    case "triangle":
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        const x = i / ARB_WAVE_LEN;
        f[i] = x < 0.25 ? 4 * x : x < 0.75 ? 2 - 4 * x : 4 * x - 4;
      }
      return quantizeWaveFloats(f, false);

    case "sawtooth": {
      const out = new Uint8Array(ARB_WAVE_LEN);
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        out[i] = i;
      }
      return out;
    }

    case "sinc":
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        const u = (i / (ARB_WAVE_LEN - 1) - 0.5) * 6 * Math.PI;
        f[i] = Math.abs(u) < 1e-9 ? 1 : Math.sin(u) / u;
      }
      return quantizeWaveFloats(f, true);

    case "am":
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        const t = (twoPi * i) / ARB_WAVE_LEN;
        const env = 0.5 - 0.5 * Math.cos(t);
        f[i] = env * Math.sin(12 * t);
      }
      return quantizeWaveFloats(f, true);

    case "damped":
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        const x = i / ARB_WAVE_LEN;
        f[i] = Math.exp(-4.5 * x) * Math.sin(6 * twoPi * x);
      }
      return quantizeWaveFloats(f, true);

    case "staircase": {
      const out = new Uint8Array(ARB_WAVE_LEN);
      const steps = 8;
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        const s = Math.floor((i * steps) / ARB_WAVE_LEN);
        out[i] = Math.round((s / (steps - 1)) * 255);
      }
      return out;
    }

    case "ecg": {
      const gauss = (x: number, mu: number, sigma: number, amp: number): number =>
        amp * Math.exp(-0.5 * ((x - mu) / sigma) ** 2);
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        const x = i / ARB_WAVE_LEN;
        f[i] =
          gauss(x, 0.22, 0.032, 0.16) +
          gauss(x, 0.36, 0.011, -0.18) +
          gauss(x, 0.4, 0.014, 1.0) +
          gauss(x, 0.44, 0.012, -0.28) +
          gauss(x, 0.65, 0.055, 0.32);
      }
      return quantizeWaveFloats(f, true);
    }

    case "harmonics":
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        const t = (twoPi * i) / ARB_WAVE_LEN;
        f[i] = Math.sin(t) + 0.45 * Math.sin(3 * t) + 0.25 * Math.sin(5 * t);
      }
      return quantizeWaveFloats(f, true);

    case "exp_decay":
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        const x = i / ARB_WAVE_LEN;
        f[i] = x < 0.5 ? 1 - Math.exp(-8 * x) : Math.exp(-8 * (x - 0.5));
      }
      return quantizeWaveFloats(f, true);

    case "pulse": {
      const out = new Uint8Array(ARB_WAVE_LEN);
      const width = Math.max(1, Math.round(ARB_WAVE_LEN * 0.1));
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        out[i] = i < width ? 255 : 0;
      }
      return out;
    }

    case "noise": {
      // Deterministic xorshift32 PRNG for reproducible test waveforms
      const out = new Uint8Array(ARB_WAVE_LEN);
      let s = 0x9e3779b9;
      for (let i = 0; i < ARB_WAVE_LEN; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        out[i] = (s >>> 24) & 0xff;
      }
      return out;
    }
  }
}

// ── Safe Recursive-Descent Math Formula Evaluator (No eval / Function) ──────

type Token =
  | { kind: "num"; value: number }
  | { kind: "id"; name: string }
  | { kind: "op"; op: "+" | "-" | "*" | "/" | "%" | "^" }
  | { kind: "lparen" }
  | { kind: "rparen" }
  | { kind: "comma" };

type ExprNode =
  | { kind: "num"; value: number }
  | { kind: "var"; name: string }
  | { kind: "unary"; op: "+" | "-"; arg: ExprNode }
  | { kind: "binary"; op: "+" | "-" | "*" | "/" | "%" | "^"; left: ExprNode; right: ExprNode }
  | { kind: "call"; name: string; args: ExprNode[] };

const CONSTANTS: Readonly<Record<string, number>> = {
  pi: Math.PI,
  tau: 2 * Math.PI,
  e: Math.E,
};

const FUNCTIONS: Readonly<Record<string, { min: number; max: number; fn: (args: number[]) => number }>> = {
  sin: { min: 1, max: 1, fn: ([a]) => Math.sin(a!) },
  cos: { min: 1, max: 1, fn: ([a]) => Math.cos(a!) },
  tan: { min: 1, max: 1, fn: ([a]) => Math.tan(a!) },
  asin: { min: 1, max: 1, fn: ([a]) => Math.asin(a!) },
  acos: { min: 1, max: 1, fn: ([a]) => Math.acos(a!) },
  atan: { min: 1, max: 1, fn: ([a]) => Math.atan(a!) },
  atan2: { min: 2, max: 2, fn: ([y, x]) => Math.atan2(y!, x!) },
  sinh: { min: 1, max: 1, fn: ([a]) => Math.sinh(a!) },
  cosh: { min: 1, max: 1, fn: ([a]) => Math.cosh(a!) },
  tanh: { min: 1, max: 1, fn: ([a]) => Math.tanh(a!) },
  abs: { min: 1, max: 1, fn: ([a]) => Math.abs(a!) },
  sqrt: { min: 1, max: 1, fn: ([a]) => Math.sqrt(a!) },
  exp: { min: 1, max: 1, fn: ([a]) => Math.exp(a!) },
  log: { min: 1, max: 1, fn: ([a]) => Math.log(a!) },
  ln: { min: 1, max: 1, fn: ([a]) => Math.log(a!) },
  log10: { min: 1, max: 1, fn: ([a]) => Math.log10(a!) },
  floor: { min: 1, max: 1, fn: ([a]) => Math.floor(a!) },
  ceil: { min: 1, max: 1, fn: ([a]) => Math.ceil(a!) },
  round: { min: 1, max: 1, fn: ([a]) => Math.round(a!) },
  sign: { min: 1, max: 1, fn: ([a]) => Math.sign(a!) },
  min: { min: 2, max: 8, fn: (args) => Math.min(...args) },
  max: { min: 2, max: 8, fn: (args) => Math.max(...args) },
  clamp: {
    min: 3,
    max: 3,
    fn: ([v, lo, hi]) => Math.max(lo!, Math.min(hi!, v!)),
  },
  step: {
    min: 2,
    max: 2,
    fn: ([edge, v]) => (v! >= edge! ? 1 : 0),
  },
  sinc: {
    min: 1,
    max: 1,
    fn: ([a]) => {
      const u = Math.PI * a!;
      return Math.abs(u) < 1e-9 ? 1 : Math.sin(u) / u;
    },
  },
  pulse: {
    min: 2,
    max: 2,
    fn: ([phase, duty]) => {
      const p = ((phase! % 1) + 1) % 1;
      return p < duty! ? 1 : -1;
    },
  },
};

function tokenizeFormula(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const start = i;
      let sawDot = ch === ".";
      i++;
      while (i < input.length) {
        const c = input[i]!;
        if (/[0-9]/.test(c)) {
          i++;
        } else if (c === "." && !sawDot) {
          sawDot = true;
          i++;
        } else {
          break;
        }
      }
      if (i < input.length && (input[i] === "e" || input[i] === "E")) {
        const expPos = i;
        i++;
        if (i < input.length && (input[i] === "+" || input[i] === "-")) i++;
        const digitsStart = i;
        while (i < input.length && /[0-9]/.test(input[i]!)) i++;
        if (i === digitsStart) {
          i = expPos;
        }
      }
      const raw = input.slice(start, i);
      const num = Number(raw);
      if (!Number.isFinite(num)) {
        throw new Error(`Invalid number "${raw}" at column ${start + 1}`);
      }
      tokens.push({ kind: "num", value: num });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      i++;
      while (i < input.length && /[a-zA-Z0-9_]/.test(input[i]!)) i++;
      tokens.push({ kind: "id", name: input.slice(start, i).toLowerCase() });
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%" || ch === "^") {
      tokens.push({ kind: "op", op: ch });
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma" });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${ch}" at column ${i + 1}`);
  }
  return tokens;
}

function parseFormulaAst(expr: string): ExprNode {
  const tokens = tokenizeFormula(expr);
  if (tokens.length === 0) {
    throw new Error("Formula is empty");
  }
  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++]!;

  const parseAdd = (): ExprNode => {
    let left = parseMul();
    while (true) {
      const tok = peek();
      if (tok?.kind === "op" && (tok.op === "+" || tok.op === "-")) {
        consume();
        left = { kind: "binary", op: tok.op, left, right: parseMul() };
      } else {
        break;
      }
    }
    return left;
  };

  const parseMul = (): ExprNode => {
    let left = parseUnary();
    while (true) {
      const tok = peek();
      if (tok?.kind === "op" && (tok.op === "*" || tok.op === "/" || tok.op === "%")) {
        consume();
        left = { kind: "binary", op: tok.op, left, right: parseUnary() };
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): ExprNode => {
    const tok = peek();
    if (tok?.kind === "op" && (tok.op === "+" || tok.op === "-")) {
      consume();
      return { kind: "unary", op: tok.op, arg: parseUnary() };
    }
    return parsePow();
  };

  const parsePow = (): ExprNode => {
    const base = parsePrimary();
    const tok = peek();
    if (tok?.kind === "op" && tok.op === "^") {
      consume();
      // Right-associative exponentiation, supporting negative exponents like x^-2
      return { kind: "binary", op: "^", left: base, right: parseUnary() };
    }
    return base;
  };

  const parsePrimary = (): ExprNode => {
    const tok = peek();
    if (!tok) {
      throw new Error("Unexpected end of formula");
    }
    if (tok.kind === "num") {
      consume();
      return { kind: "num", value: tok.value };
    }
    if (tok.kind === "lparen") {
      consume();
      const inner = parseAdd();
      if (peek()?.kind !== "rparen") {
        throw new Error('Missing closing ")"');
      }
      consume();
      return inner;
    }
    if (tok.kind === "id") {
      consume();
      if (peek()?.kind === "lparen") {
        const spec = FUNCTIONS[tok.name];
        if (!spec) {
          throw new Error(`Unknown function "${tok.name}()"`);
        }
        consume(); // '('
        const args: ExprNode[] = [];
        if (peek()?.kind !== "rparen") {
          while (true) {
            args.push(parseAdd());
            if (peek()?.kind === "comma") {
              consume();
              continue;
            }
            break;
          }
        }
        if (peek()?.kind !== "rparen") {
          throw new Error(`Missing closing ")" after ${tok.name}(...)`);
        }
        consume();
        if (args.length < spec.min || args.length > spec.max) {
          throw new Error(
            `${tok.name}() expects ${spec.min === spec.max ? spec.min : `${spec.min}-${spec.max}`} argument(s), got ${args.length}`,
          );
        }
        return { kind: "call", name: tok.name, args };
      }
      if (tok.name === "x" || tok.name === "t" || tok.name === "i" || tok.name in CONSTANTS) {
        return { kind: "var", name: tok.name };
      }
      throw new Error(`Unknown variable "${tok.name}" (use x, t, i, pi, tau, e)`);
    }
    throw new Error("Unexpected token in formula");
  };

  const ast = parseAdd();
  if (pos < tokens.length) {
    throw new Error("Unexpected trailing tokens in formula");
  }
  return ast;
}

function evalAst(node: ExprNode, env: { x: number; t: number; i: number }): number {
  switch (node.kind) {
    case "num":
      return node.value;
    case "var":
      if (node.name === "x") return env.x;
      if (node.name === "t") return env.t;
      if (node.name === "i") return env.i;
      return CONSTANTS[node.name] ?? 0;
    case "unary": {
      const v = evalAst(node.arg, env);
      return node.op === "-" ? -v : v;
    }
    case "binary": {
      const l = evalAst(node.left, env);
      const r = evalAst(node.right, env);
      switch (node.op) {
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return r === 0 ? 0 : l / r;
        case "%":
          return r === 0 ? 0 : l % r;
        case "^":
          return Math.pow(l, r);
      }
    }
    case "call": {
      const spec = FUNCTIONS[node.name]!;
      const args = node.args.map((a) => evalAst(a, env));
      return spec.fn(args);
    }
  }
}

export interface FormulaEvalResult {
  samples: Uint8Array;
  minRaw: number;
  maxRaw: number;
}

/**
 * Evaluate a math formula across 256 samples (`x` in [0, 1), `t` in [0, 2*pi), `i` in [0, 255]).
 */
export function evaluateFormulaWave(expr: string, autoScale = true): FormulaEvalResult {
  const ast = parseFormulaAst(expr.trim());
  const raw = new Float64Array(ARB_WAVE_LEN);
  let minRaw = Number.POSITIVE_INFINITY;
  let maxRaw = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < ARB_WAVE_LEN; i++) {
    const x = i / ARB_WAVE_LEN;
    const t = x * 2 * Math.PI;
    const v = evalAst(ast, { x, t, i });
    raw[i] = Number.isFinite(v) ? v : 0;
    if (raw[i]! < minRaw) minRaw = raw[i]!;
    if (raw[i]! > maxRaw) maxRaw = raw[i]!;
  }

  return {
    samples: quantizeWaveFloats(raw, autoScale),
    minRaw: Number.isFinite(minRaw) ? minRaw : 0,
    maxRaw: Number.isFinite(maxRaw) ? maxRaw : 0,
  };
}

// ── Replay Captured Scope Trace ─────────────────────────────────────────────

export interface ReplayTraceOptions {
  channel: 1 | 2;
  /** Restrict extraction to the capture's visible screen slice (default true for FPGA dumps). */
  useVisibleSlice?: boolean;
  /** Optional unit-X subrange [start, end] in [0, 1] (e.g. X1-X2 pink cursors). */
  unitRange?: { start: number; end: number } | null;
  /** Stretch extracted samples to full [0..255] dynamic range (default true). */
  autoNormalize?: boolean;
}

function channelToDacFloats(
  ch: WaveformChannel,
  visibleRange: { start: number; end: number } | null,
  useVisibleSlice: boolean,
): Float64Array {
  // Calibrated ADC codes increase with voltage. Legacy screen bytes decrease.
  const toDacCode = (code: number) => ch.calibration ? code : 255 - code;
  if (ch.kind === "raw") {
    const slice =
      useVisibleSlice && visibleRange
        ? ch.samples.subarray(visibleRange.start, visibleRange.end)
        : ch.samples;
    const out = new Float64Array(slice.length);
    for (let i = 0; i < slice.length; i++) {
      out[i] = toDacCode(slice[i] ?? 128);
    }
    return out;
  }

  const n = Math.min(ch.min.length, ch.max.length);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const mid = ((ch.min[i] ?? 128) + (ch.max[i] ?? 128)) * 0.5;
    out[i] = toDacCode(mid);
  }
  return out;
}

/**
 * Extract and resample a captured scope channel into a 256-byte (0..255) signal generator table.
 */
export function extractWaveFromCapture(
  capture: CaptureItem,
  options: ReplayTraceOptions,
): Uint8Array {
  const ch = options.channel === 1 ? capture.ch1 : capture.ch2;
  if (!ch) {
    throw new Error(`Active capture has no CH${options.channel} waveform data`);
  }
  const full = channelToDacFloats(ch, capture.visibleRange, options.useVisibleSlice ?? true);
  if (full.length === 0) {
    throw new Error(`CH${options.channel} waveform is empty`);
  }

  let startIdx = 0;
  let endIdx = full.length;
  if (options.unitRange) {
    const lo = Math.max(0, Math.min(1, Math.min(options.unitRange.start, options.unitRange.end)));
    const hi = Math.max(0, Math.min(1, Math.max(options.unitRange.start, options.unitRange.end)));
    if (hi - lo > 1e-6) {
      startIdx = Math.floor(lo * full.length);
      endIdx = Math.max(startIdx + 1, Math.ceil(hi * full.length));
      endIdx = Math.min(full.length, endIdx);
    }
  }

  const slice = full.subarray(startIdx, endIdx);
  const resampled = new Float64Array(ARB_WAVE_LEN);

  if (slice.length === 1) {
    resampled.fill(slice[0]!);
  } else if (slice.length >= ARB_WAVE_LEN) {
    // Anti-aliased box-average downsampling across each bin
    for (let i = 0; i < ARB_WAVE_LEN; i++) {
      const a = Math.floor((i * slice.length) / ARB_WAVE_LEN);
      const b = Math.max(a + 1, Math.floor(((i + 1) * slice.length) / ARB_WAVE_LEN));
      let sum = 0;
      for (let k = a; k < b && k < slice.length; k++) {
        sum += slice[k]!;
      }
      resampled[i] = sum / Math.max(1, Math.min(b, slice.length) - a);
    }
  } else {
    // Linear interpolation upsampling
    const maxSrc = slice.length - 1;
    for (let i = 0; i < ARB_WAVE_LEN; i++) {
      const pos = (i / (ARB_WAVE_LEN - 1)) * maxSrc;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const v0 = slice[idx]!;
      const v1 = slice[Math.min(maxSrc, idx + 1)]!;
      resampled[i] = v0 + (v1 - v0) * frac;
    }
  }

  if (options.autoNormalize ?? true) {
    return quantizeWaveFloats(resampled, true);
  }
  const out = new Uint8Array(ARB_WAVE_LEN);
  for (let i = 0; i < ARB_WAVE_LEN; i++) {
    out[i] = clampByte(resampled[i]!);
  }
  return out;
}

// ── Waveform Transforms & Drawing Helpers ───────────────────────────────────

export function normalizeWave(samples: Uint8Array): Uint8Array {
  return quantizeWaveFloats(samples, true);
}

export function invertWave(samples: Uint8Array): Uint8Array {
  const out = new Uint8Array(ARB_WAVE_LEN);
  for (let i = 0; i < ARB_WAVE_LEN; i++) {
    out[i] = 255 - (samples[i] ?? 128);
  }
  return out;
}

export function reverseWave(samples: Uint8Array): Uint8Array {
  const out = new Uint8Array(ARB_WAVE_LEN);
  for (let i = 0; i < ARB_WAVE_LEN; i++) {
    out[i] = samples[ARB_WAVE_LEN - 1 - i] ?? 128;
  }
  return out;
}

export function shiftWavePhase(samples: Uint8Array, delta: number): Uint8Array {
  const out = new Uint8Array(ARB_WAVE_LEN);
  const shift = ((Math.round(delta) % ARB_WAVE_LEN) + ARB_WAVE_LEN) % ARB_WAVE_LEN;
  for (let i = 0; i < ARB_WAVE_LEN; i++) {
    out[(i + shift) % ARB_WAVE_LEN] = samples[i] ?? 128;
  }
  return out;
}

export function smoothWave(samples: Uint8Array): Uint8Array {
  const out = new Uint8Array(ARB_WAVE_LEN);
  for (let i = 0; i < ARB_WAVE_LEN; i++) {
    const prev = samples[(i + ARB_WAVE_LEN - 1) % ARB_WAVE_LEN] ?? 128;
    const curr = samples[i] ?? 128;
    const next = samples[(i + 1) % ARB_WAVE_LEN] ?? 128;
    out[i] = Math.round((prev + 2 * curr + next) / 4);
  }
  return out;
}

/**
 * Draw a linearly interpolated stroke between two sample indices `(x0, y0)` -> `(x1, y1)`
 * into a copy of `samples`.
 */
export function drawWaveSegment(
  samples: Uint8Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Uint8Array {
  const out = samples.slice();
  const ix0 = Math.max(0, Math.min(ARB_WAVE_LEN - 1, Math.round(x0)));
  const ix1 = Math.max(0, Math.min(ARB_WAVE_LEN - 1, Math.round(x1)));
  const iy0 = clampByte(y0);
  const iy1 = clampByte(y1);

  if (ix0 === ix1) {
    out[ix0] = iy1;
    return out;
  }
  const steps = Math.abs(ix1 - ix0);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = Math.round(ix0 + (ix1 - ix0) * t);
    const y = Math.round(iy0 + (iy1 - iy0) * t);
    out[x] = clampByte(y);
  }
  return out;
}

// ── File Import / Export (.bin 256 B & .csv) ────────────────────────────────

export function exportWaveCsv(samples: Uint8Array): string {
  const lines = ["index,value"];
  for (let i = 0; i < ARB_WAVE_LEN; i++) {
    lines.push(`${i},${samples[i] ?? 0}`);
  }
  return lines.join("\n") + "\n";
}

/**
 * Parse either a 256-byte raw `.bin` table or a CSV/text list of numbers
 * (automatically resampling & normalizing if the text file has arbitrary length/range).
 */
export function parseImportedWave(bytes: Uint8Array, filename: string): Uint8Array {
  const lower = filename.toLowerCase();
  if (bytes.length === ARB_WAVE_LEN && (lower.endsWith(".bin") || lower.endsWith(".raw"))) {
    return bytes.slice();
  }

  const text = new TextDecoder().decode(bytes);
  const values: number[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const cols = line.split(/[,;\s]+/).filter(Boolean);
    if (cols.length === 0) continue;
    // Skip CSV header rows like "index,value"
    const candidate = cols.length >= 2 ? cols[1]! : cols[0]!;
    const num = Number(candidate);
    if (Number.isFinite(num)) {
      values.push(num);
    }
  }

  if (values.length === 0) {
    if (bytes.length === ARB_WAVE_LEN) {
      return bytes.slice();
    }
    throw new Error("Could not parse waveform file (expected 256-byte .bin or numeric .csv)");
  }

  // If exactly 256 values already in [0..255], preserve exact integer table
  if (values.length === ARB_WAVE_LEN && values.every((v) => v >= 0 && v <= 255)) {
    const out = new Uint8Array(ARB_WAVE_LEN);
    for (let i = 0; i < ARB_WAVE_LEN; i++) out[i] = clampByte(values[i]!);
    return out;
  }

  // Otherwise resample to 256 and auto-normalize
  const resampled = new Float64Array(ARB_WAVE_LEN);
  if (values.length === 1) {
    resampled.fill(values[0]!);
  } else {
    const maxSrc = values.length - 1;
    for (let i = 0; i < ARB_WAVE_LEN; i++) {
      const pos = (i / (ARB_WAVE_LEN - 1)) * maxSrc;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const v0 = values[idx]!;
      const v1 = values[Math.min(maxSrc, idx + 1)]!;
      resampled[i] = v0 + (v1 - v0) * frac;
    }
  }
  return quantizeWaveFloats(resampled, true);
}

export function formatGenFreqHz(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return "—";
  if (hz >= 1_000_000) return `${(hz / 1_000_000).toFixed(3)} MHz`;
  if (hz >= 1_000) return `${(hz / 1_000).toFixed(3)} kHz`;
  return `${hz.toFixed(1)} Hz`;
}
