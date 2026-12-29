/**
 * Safe recursive-descent math formula parser/compiler (no eval / Function).
 * Shared by the Arbitrary Waveform Generator and formula Math Channels.
 */

type Token =
  | { kind: "num"; value: number }
  | { kind: "id"; name: string }
  | { kind: "op"; op: "+" | "-" | "*" | "/" | "%" | "^" }
  | { kind: "lparen" }
  | { kind: "rparen" }
  | { kind: "comma" };

type ExprNode =
  | { kind: "num"; value: number }
  | { kind: "var"; index: number }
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

function parseFormulaAst(expr: string, varNames: readonly string[]): ExprNode {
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
      const varIndex = varNames.indexOf(tok.name);
      if (varIndex >= 0) {
        return { kind: "var", index: varIndex };
      }
      const constant = CONSTANTS[tok.name];
      if (constant !== undefined) {
        return { kind: "num", value: constant };
      }
      throw new Error(`Unknown variable "${tok.name}" (use ${varNames.join(", ")}, pi, tau, e)`);
    }
    throw new Error("Unexpected token in formula");
  };

  const ast = parseAdd();
  if (pos < tokens.length) {
    throw new Error("Unexpected trailing tokens in formula");
  }
  return ast;
}

type EvalFn = (vars: Float64Array) => number;

function compileNode(node: ExprNode, used: Set<number>): EvalFn {
  switch (node.kind) {
    case "num": {
      const v = node.value;
      return () => v;
    }
    case "var": {
      const idx = node.index;
      used.add(idx);
      return (vars) => vars[idx]!;
    }
    case "unary": {
      const arg = compileNode(node.arg, used);
      return node.op === "-" ? (vars) => -arg(vars) : arg;
    }
    case "binary": {
      const l = compileNode(node.left, used);
      const r = compileNode(node.right, used);
      switch (node.op) {
        case "+":
          return (vars) => l(vars) + r(vars);
        case "-":
          return (vars) => l(vars) - r(vars);
        case "*":
          return (vars) => l(vars) * r(vars);
        case "/":
          return (vars) => {
            const a = l(vars);
            const b = r(vars);
            return b === 0 ? 0 : a / b;
          };
        case "%":
          return (vars) => {
            const a = l(vars);
            const b = r(vars);
            return b === 0 ? 0 : a % b;
          };
        case "^":
          return (vars) => Math.pow(l(vars), r(vars));
      }
    }
    // eslint-disable-next-line no-fallthrough
    case "call": {
      const spec = FUNCTIONS[node.name]!;
      const args = node.args.map((a) => compileNode(a, used));
      const buf: number[] = new Array<number>(args.length).fill(0);
      return (vars) => {
        for (let k = 0; k < args.length; k++) buf[k] = args[k]!(vars);
        return spec.fn(buf);
      };
    }
  }
}

export interface CompiledFormula {
  /** Names (from `varNames`) actually referenced by the expression. */
  readonly usedVars: ReadonlySet<string>;
  /** Evaluate with `vars[k]` holding the value of `varNames[k]`. */
  evaluate(vars: Float64Array): number;
}

const COMPILE_CACHE = new Map<string, CompiledFormula>();
const COMPILE_CACHE_MAX = 32;

/** Parse and compile `expr`. Throws an Error with a readable message on syntax errors. */
export function compileFormula(expr: string, varNames: readonly string[]): CompiledFormula {
  const key = `${varNames.join(",")}|${expr}`;
  const cached = COMPILE_CACHE.get(key);
  if (cached) return cached;
  const ast = parseFormulaAst(expr.trim(), varNames);
  const used = new Set<number>();
  const fn = compileNode(ast, used);
  const compiled: CompiledFormula = {
    usedVars: new Set([...used].map((k) => varNames[k]!)),
    evaluate: fn,
  };
  if (COMPILE_CACHE.size >= COMPILE_CACHE_MAX) {
    const first = COMPILE_CACHE.keys().next().value;
    if (first !== undefined) COMPILE_CACHE.delete(first);
  }
  COMPILE_CACHE.set(key, compiled);
  return compiled;
}

/** Returns null when `expr` compiles, otherwise the parser's error message. */
export function getFormulaError(expr: string, varNames: readonly string[]): string | null {
  try {
    compileFormula(expr, varNames);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
