/**
 * `[Renderer]` `ui.sdui@v1` 白名单安全表达式解析器与模板插值求值模块（对应 `spec/0005` 与 `design/0091`）。
 *
 * @remarks
 * 纯递归下降解析实现，零 `eval` / `new Function`，拦截 `__proto__` / `constructor` / `prototype` 原型链键，
 * 支持 `state.*` 与宿主只读 `$host.*` 路径以及 `len(...)` / `contains(...)` 白名单函数，长度上限 512 字符。
 */

// ==============================
// 私有词法扫描与递归下降解析器
// ==============================

// SDUI 安全表达式支持的词法单元类别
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

// 词法扫描器输出的单个 Token 结构
interface Token {
  kind: TokenKind; // 词法单元类型标记
  value: string;   // 词法单元原始或解码后的文本值
}

const MAX_EXPR_LENGTH = 512; // 表达式允许的最大字符长度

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

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$') {
      let ident = ch;
      i += 1;
      while (
        i < input.length &&
        ((input[i] >= 'a' && input[i] <= 'z') ||
          (input[i] >= 'A' && input[i] <= 'Z') ||
          (input[i] >= '0' && input[i] <= '9') ||
          input[i] === '_' ||
          input[i] === '$' ||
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

/**
 * `[Renderer]` 按安全路径（支持 `state.*`、`$host.*` 与普通属性路径）读取嵌套状态值并拦截原型链逃逸。
 *
 * @param path - 点分属性路径（如 `'$host.activityState'`、`state.tab`）
 * @param state - 当前 SDUI 视图状态字典（可含宿主注入的 `$host` 只读命名空间）
 * @returns 对应属性的值；路径非法、触碰原型链键或未命中时返回 `undefined`
 */
export function resolveSafeStatePath(path: string, state: Record<string, unknown>): unknown {
  const parts = path.split('.').filter(Boolean);
  if (parts.length === 0) return undefined;
  // 同时兼容 `state.foo.bar` 完整前缀、`$host.activityState` 宿主只读命名空间与 `foo.bar` 简写路径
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

function resolveStatePath(path: string, state: Record<string, unknown>): unknown {
  return resolveSafeStatePath(path, state);
}

// 基于白名单语法的递归下降表达式解析器（绝不触发任意 JS 执行）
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
    this.consume(); // 消耗左括号 '('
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

// ==============================
// 导出安全表达式求值与文本插值
// ==============================

/**
 * `[Renderer]` 在严格白名单约束下解析并求值 `ui.sdui@v1` 声明式表达式。
 *
 * @remarks
 * 安全不变式（`spec/0005`）：
 * - **严禁**调用 `eval`、`new Function` 或任何动态代码编译机制；
 * - 仅允许 `==`、`!=`、`>`、`>=`、`<`、`<=`、`&&`、`||`、`!`、圆括号、基础字面量（字符串/数字/布尔/`null`）、
 *   `state.*` 或属性路径访问以及白名单函数 `len(...)` 和 `contains(...)`；
 * - 拦截 `__proto__`、`constructor`、`prototype` 访问，防止原型链逃逸；
 * - 表达式长度上限为 512 字符；任何词法、语法错误或未在白名单中的函数调用均安全捕获并返回 `false`。
 *
 * @param expr - 待求值的表达式文本；传入 `undefined` 或空白串时默认返回 `true`
 * @param state - 当前 SDUI 视图局部状态字典
 * @returns 表达式求值结果；解析失败或触发安全拦截时返回 `false`
 */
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

/**
 * `[Renderer]` 将 `visibleWhen` 或 `disabledWhen` 条件表达式安全求值为布尔值。
 *
 * @param expr - 条件表达式；当为空字符串或 `undefined` 时直接返回 `fallback`
 * @param state - 当前 SDUI 视图局部状态字典
 * @param fallback - 表达式缺失或为空白时的默认布尔回退值
 * @returns 条件求值后的布尔值；表达式非法时通过 {@link evaluateSafeExpr} 降级为 `false`
 */
export function evaluateSafeBool(
  expr: string | undefined,
  state: Record<string, unknown>,
  fallback: boolean,
): boolean {
  if (!expr || !expr.trim()) return fallback;
  return Boolean(evaluateSafeExpr(expr, state));
}

/**
 * `[Renderer]` 安全展开 SDUI 文本中的 `{{expr}}` 插值占位符。
 *
 * @remarks
 * 每个 `{{...}}` 内部表达式均交由 {@link evaluateSafeExpr} 求值，绝不执行任意 JavaScript；
 * 当求值结果为 `undefined` 或 `null` 时替换为空字符串。
 *
 * @param text - 包含可选 `{{expr}}` 占位符的模板字符串
 * @param state - 当前 SDUI 视图局部状态字典
 * @returns 替换完成后的纯文本结果；`text` 为空或 `undefined` 时返回 `''`
 */
export function interpolateSafeText(text: string | undefined, state: Record<string, unknown>): string {
  if (!text) return '';
  if (!text.includes('{{')) return text;
  return text.replace(/\{\{([^}]+)\}\}/g, (_match, rawExpr: string) => {
    const val = evaluateSafeExpr(rawExpr, state);
    if (val === undefined || val === null) return '';
    return String(val);
  });
}
