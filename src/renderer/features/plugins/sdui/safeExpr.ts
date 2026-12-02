/**
 * Strict allowlist expression evaluator for `ui.sdui@v1` (`visibleWhen`, `disabledWhen`,
 * and `{{expr}}` string interpolation).
 *
 * Security invariants (spec/0005):
 * - NEVER calls `eval`, `new Function`, or any dynamic code compilation.
 * - Supports only: `==`, `!=`, `>`, `>=`, `<`, `<=`, `&&`, `||`, `!`,
 *   parentheses, literals (string/number/boolean/null), `state.*` / identifier paths,
 *   and allowlisted functions `len(...)` and `contains(...)`.
 */

type TokenKind =
  | 'ident'
  | 'string'
  | 'number'
  | 'boolean'
  | 'null'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'eof';

interface Token {
  kind: TokenKind;
  value: string;
}

const MAX_EXPR_LENGTH = 512;

function tokenize(input: string): Token[] {
  if (input.length > MAX_EXPR_LENGTH) {
    throw new Error('expression exceeds maximum length');
  }
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ kind: 'lparen', value: '(' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', value: ')' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma', value: ',' });
      i += 1;
      continue;
    }

    const two = input.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '>=' || two === '<=' || two === '&&' || two === '||') {
      tokens.push({ kind: 'op', value: two });
      i += 2;
      continue;
    }
    if (ch === '!' || ch === '>' || ch === '<') {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let str = '';
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < input.length) {
          i += 1;
          str += input[i];
        } else {
          str += input[i];
        }
        i += 1;
      }
      if (input[i] !== quote) {
        throw new Error('unterminated string literal');
      }
      i += 1;
      tokens.push({ kind: 'string', value: str });
      continue;
    }

    if ((ch >= '0' && ch <= '9') || (ch === '-' && i + 1 < input.length && input[i + 1] >= '0' && input[i + 1] <= '9')) {
      let num = ch;
      i += 1;
      while (i < input.length && ((input[i] >= '0' && input[i] <= '9') || input[i] === '.')) {
        num += input[i];
        i += 1;
      }
      tokens.push({ kind: 'number', value: num });
      continue;
    }

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      let ident = ch;
      i += 1;
      while (
        i < input.length &&
        ((input[i] >= 'a' && input[i] <= 'z') ||
          (input[i] >= 'A' && input[i] <= 'Z') ||
          (input[i] >= '0' && input[i] <= '9') ||
          input[i] === '_' ||
          input[i] === '.' ||
          input[i] === '-')
      ) {
        ident += input[i];
        i += 1;
      }
      if (ident === 'true' || ident === 'false') {
        tokens.push({ kind: 'boolean', value: ident });
      } else if (ident === 'null') {
        tokens.push({ kind: 'null', value: ident });
      } else {
        tokens.push({ kind: 'ident', value: ident });
      }
      continue;
    }

    throw new Error(`unexpected character '${ch}' in expression`);
  }

  tokens.push({ kind: 'eof', value: '' });
  return tokens;
}

function resolveStatePath(path: string, state: Record<string, unknown>): unknown {
  const parts = path.split('.').filter(Boolean);
  if (parts.length === 0) return undefined;
  // Support both `state.foo.bar` and shorthand `foo.bar`.
  const startIdx = parts[0] === 'state' ? 1 : 0;
  let cur: unknown = state;
  for (let i = startIdx; i < parts.length; i += 1) {
    const key = parts[i];
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return undefined;
    }
    if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, key)) {
      cur = (cur as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }
  return cur;
}

class ExprParser {
  private pos = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly state: Record<string, unknown>,
  ) {}

  private peek(): Token {
    return this.tokens[this.pos] ?? { kind: 'eof', value: '' };
  }

  private consume(): Token {
    const tok = this.peek();
    this.pos += 1;
    return tok;
  }

  public parse(): unknown {
    const val = this.parseOr();
    if (this.peek().kind !== 'eof') {
      throw new Error(`unexpected token ${this.peek().value}`);
    }
    return val;
  }

  private parseOr(): unknown {
    let left = this.parseAnd();
    while (this.peek().kind === 'op' && this.peek().value === '||') {
      this.consume();
      const right = this.parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  }

  private parseAnd(): unknown {
    let left = this.parseEquality();
    while (this.peek().kind === 'op' && this.peek().value === '&&') {
      this.consume();
      const right = this.parseEquality();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  }

  private parseEquality(): unknown {
    let left = this.parseCompare();
    while (this.peek().kind === 'op' && (this.peek().value === '==' || this.peek().value === '!=')) {
      const op = this.consume().value;
      const right = this.parseCompare();
      left = op === '==' ? left === right : left !== right;
    }
    return left;
  }

  private parseCompare(): unknown {
    let left = this.parseUnary();
    while (
      this.peek().kind === 'op' &&
      (this.peek().value === '>' ||
        this.peek().value === '>=' ||
        this.peek().value === '<' ||
        this.peek().value === '<=')
    ) {
      const op = this.consume().value;
      const right = this.parseUnary();
      const lNum = Number(left);
      const rNum = Number(right);
      if (Number.isNaN(lNum) || Number.isNaN(rNum)) {
        left = false;
      } else if (op === '>') {
        left = lNum > rNum;
      } else if (op === '>=') {
        left = lNum >= rNum;
      } else if (op === '<') {
        left = lNum < rNum;
      } else {
        left = lNum <= rNum;
      }
    }
    return left;
  }

  private parseUnary(): unknown {
    if (this.peek().kind === 'op' && this.peek().value === '!') {
      this.consume();
      return !Boolean(this.parseUnary());
    }
    return this.parsePrimary();
  }

  private parsePrimary(): unknown {
    const tok = this.peek();
    if (tok.kind === 'lparen') {
      this.consume();
      const val = this.parseOr();
      if (this.peek().kind !== 'rparen') {
        throw new Error('expected closing parenthesis');
      }
      this.consume();
      return val;
    }
    if (tok.kind === 'string') {
      this.consume();
      return tok.value;
    }
    if (tok.kind === 'number') {
      this.consume();
      return Number(tok.value);
    }
    if (tok.kind === 'boolean') {
      this.consume();
      return tok.value === 'true';
    }
    if (tok.kind === 'null') {
      this.consume();
      return null;
    }
    if (tok.kind === 'ident') {
      this.consume();
      if (this.peek().kind === 'lparen') {
        return this.parseCall(tok.value);
      }
      return resolveStatePath(tok.value, this.state);
    }
    throw new Error(`unexpected token ${tok.kind}:${tok.value}`);
  }

  private parseCall(fnName: string): unknown {
    this.consume(); // '('
    const args: unknown[] = [];
    if (this.peek().kind !== 'rparen') {
      args.push(this.parseOr());
      while (this.peek().kind === 'comma') {
        this.consume();
        args.push(this.parseOr());
      }
    }
    if (this.peek().kind !== 'rparen') {
      throw new Error(`expected ')' after arguments to ${fnName}`);
    }
    this.consume();

    if (fnName === 'len') {
      const target = args[0];
      if (typeof target === 'string' || Array.isArray(target)) {
        return target.length;
      }
      if (target && typeof target === 'object') {
        return Object.keys(target).length;
      }
      return 0;
    }
    if (fnName === 'contains') {
      const haystack = args[0];
      const needle = args[1];
      if (typeof haystack === 'string') {
        return haystack.toLowerCase().includes(String(needle ?? '').toLowerCase());
      }
      if (Array.isArray(haystack)) {
        return haystack.includes(needle);
      }
      return false;
    }
    throw new Error(`function '${fnName}' is not in the SDUI expression allowlist`);
  }
}

/** Evaluates a safe allowlist expression against local SDUI state. */
export function evaluateSafeExpr(expr: string | undefined, state: Record<string, unknown>): unknown {
  const trimmed = (expr ?? '').trim();
  if (!trimmed) return true;
  try {
    const tokens = tokenize(trimmed);
    const parser = new ExprParser(tokens, state);
    return parser.parse();
  } catch {
    return false;
  }
}

/** Evaluates a boolean condition (`visibleWhen` / `disabledWhen`), defaulting to `fallback` when empty. */
export function evaluateSafeBool(
  expr: string | undefined,
  state: Record<string, unknown>,
  fallback: boolean,
): boolean {
  if (!expr || !expr.trim()) return fallback;
  return Boolean(evaluateSafeExpr(expr, state));
}

/** Interpolates `{{expr}}` placeholders inside SDUI text strings without ever executing JS. */
export function interpolateSafeText(text: string | undefined, state: Record<string, unknown>): string {
  if (!text) return '';
  if (!text.includes('{{')) return text;
  return text.replace(/\{\{([^}]+)\}\}/g, (_match, rawExpr: string) => {
    const val = evaluateSafeExpr(rawExpr, state);
    if (val === undefined || val === null) return '';
    return String(val);
  });
}
