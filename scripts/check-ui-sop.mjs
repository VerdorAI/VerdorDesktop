/**
 * `[SOP-4]` VerdorDesktop UI/UX、文案表达与视觉工艺静态门禁巡检脚本。
 *
 * @remarks
 * 零外部依赖 ESM 脚本，依据以下规范执行提交前自动化巡检：
 * - `spec/0007`（面向用户的产品界面表达与 UX Writing 规范）条款 9 SOP-4；
 * - `spec/0008`（产品 UI/UX、动效与设计哲学落地规范）条款 2、4、8；
 * - `spec/0015`（圆角与形状系统规范）条款 20 静态门禁要求；
 * - `design/0026` & `design/0029`（多色 AI 品牌与文件类型图标单点导入网关要求）。
 *
 * ## 规则与白名单豁免说明
 *
 * - **规则 A（L0–L2 禁用工程词与 Spec-Speak）**：
 *   扫描 `src/renderer/**\/*.{ts,tsx}` 与 `src/main/connection-manager.ts` 中 `transportLabel` 赋值。
 *   - 豁免：`src/renderer/features/harness-config/DiagnosticsView.tsx` 与 `DiagnosticsModal.tsx`
 *     （依据 `spec/0007` 条款 2，L3 按需诊断模块允许展示底层运行参数与协议标识）。
 * - **规则 B（6 级 `--z-*` 守护）**：
 *   扫描 `src/renderer/**\/*.{ts,tsx,css}`，拦截 `z-40`、`z-50` 及 `z-[N]`（`N >= 10`）。
 *   - 豁免：`src/renderer/styles/globals.css`（6 级 `--z-*` 全局变量定义源）；允许局部微调 `z-[1]` / `z-[2]`
 *     及语义变量写法 `z-[var(--z-...)]` / `z-[calc(var(--z-...))]`。
 * - **规则 C（业务硬编码 Hex 守护）**：
 *   扫描 `src/renderer/**\/*.{ts,tsx,css}`，拦截未豁免的 `#RGB` / `#RRGGBB` / `#RRGGBBAA` 色值。
 *   - 白名单豁免（均具明确工程与美学依据）：
 *     1. `src/renderer/styles/themes/*.css`：纸墨轩 Light / Dark 主题 CSS 变量定义源；
 *     2. `src/renderer/styles/globals.css`：基础样式、全局滚动条与兜底默认变量定义；
 *     3. `src/renderer/components/icons/`：品牌徽标、Provider 彩标、文件类型彩标与幽篁灵多色 SVG 资产；
 *     4. `src/renderer/features/terminal/xtermThemes.ts`：终端 ANSI 16 色标准调色板；
 *     5. `src/renderer/app/ErrorBoundary.tsx`：样式表加载失效时的顶层崩溃兜底 `var(--token, #fallback)`；
 *     6. `src/renderer/features/connection/WelcomeOnboardingSplit.tsx` 中位于
 *        `@sop-exempt-hex: shoji-illustration-start` 与 `@sop-exempt-hex: shoji-illustration-end`
 *        标记之间的东方「日和竹影障子门」品牌矢量插画 SVG。
 * - **规则 D（动效红线防回退）**：
 *   扫描 `src/renderer/**\/*.{ts,tsx,css}`，拦截 `transition-all`（含 CSS `transition: all`）
 *   以及独立的 `ease-in`（放行 `ease-in-out`）。
 * - **规则 E（依赖原语防回退守护）**：
 *   扫描 `src/renderer/**\/*.{ts,tsx}`（含全仓 `src/**\/*.{ts,tsx}`）的静态 `import` / `export ... from` / 动态 `import()` / `require()`，
 *   全仓零容忍拦截任何 `framer-motion`、`@radix-ui/*`、`@lobehub/icons`（主包）、`@lobehub/ui` 与 `@react-symbols/icons/utils` 导入，
 *   以及 `src/renderer/components/icons/aiBrandRegistry.ts` 之外对 `@lobehub/icons-static-svg` 的越界直导、
 *   `src/renderer/components/icons/fileTypeIconRegistry.ts` 之外对 `@react-symbols/icons` 的越界直导
 *   （保留 `--strict-radix` 参数向后兼容，默认即等效严格模式）。
 * - **规则 F（桌面原生文本选择基线守护）**：
 *   校验 `src/renderer/styles/globals.css` 根层 `html, body` 默认声明 `user-select: none`（去网页感铁律），
 *   且显式对输入编辑域（`input` / `textarea` / `[contenteditable]`）放行 `user-select: text`。
 * - **规则 G（圆角尺度阶梯守护，对齐 `spec/0015` 条款 20）**：
 *   扫描 `src/renderer/**\/*.{ts,tsx,css}`，拦截超出七档的档位（`rounded-3xl` / `rounded-4xl`）、非白名单裸值圆角
 *   （`rounded-[Npx]`，仅放行 `rounded-[1px]` 独立导引条、`rounded-[inherit]` 与品牌图标光学百分比 `rounded-[N%]`）、
 *   组件内局部覆写 `--radius` / `--radius-*`（如 `[--radius:8px]`），以及渲染层反向依赖插件兼容锚点
 *   `var(--radius)` / `var(--radius-*)`（必须改用 `--verdor-radius-*` 七档阶梯唯一源）。
 * - **规则 H（无头悬浮卡片防回退守护，对齐 `spec/0008` 条款 2 & `design/0057`）**：
 *   扫描 `src/renderer/**\/*.{ts,tsx,css}`，全仓零容忍拦截已废止的 `--popover-footer`、`--popover-rail`、
 *   `--popover-hairline` 与 `--popover-subsurface` 历史三段式浮层结构令牌。
 * - **规则 I（唯一弹簧真源守护，对齐 `spec/0020` 条款 2–3）**：
 *   扫描 `src/renderer/**\/*.{ts,tsx}`，仅白名单放行中心动效模块 `src/renderer/lib/motion.ts` 与底层环境画布
 *   `src/renderer/app/layout/WorkbenchAmbientCanvas.tsx`，全仓零容忍拦截业务组件私自硬编码 `stiffness:` / `damping:`。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const RENDERER_DIR = path.join(ROOT_DIR, 'src/renderer');
const MAIN_CONNECTION_MANAGER = path.join(ROOT_DIR, 'src/main/connection-manager.ts');

/** 规则 A 豁免的 L3 按需诊断模块（相对路径） */
const RULE_A_EXEMPT_FILES = new Set([
  'src/renderer/features/harness-config/DiagnosticsView.tsx',
  'src/renderer/features/harness-config/DiagnosticsModal.tsx',
]);

/** 规则 B 豁免文件（全局变量定义源与纯数值几何算法函数） */
const RULE_B_EXEMPT_FILES = new Set([
  'src/renderer/styles/globals.css',
  'src/renderer/features/right-side/rightSideHelpers.ts',
]);

/** 规则 C 允许使用的成对豁免区域标签白名单 */
const ALLOWED_EXEMPT_HEX_TAGS = new Set(['shoji-illustration']);

/** 规则 C 白名单精确文件路径 */
const RULE_C_EXEMPT_FILES = new Set([
  'src/renderer/styles/globals.css',
  'src/renderer/features/terminal/xtermThemes.ts',
  'src/renderer/app/ErrorBoundary.tsx',
]);

/** 规则 C 白名单目录前缀 */
const RULE_C_EXEMPT_PREFIXES = [
  'src/renderer/styles/themes/',
  'src/renderer/components/icons/',
];

/** 规则 C 成对区域豁免白名单（仅允许对应文件中的特定视觉插画区块） */
const RULE_C_EXEMPT_REGION_FILES = new Set([
  'src/renderer/features/connection/WelcomeOnboardingSplit.tsx',
]);

/**
 * 规则 A 禁用词列表（按长度降序排列以便最长词优先去重匹配）。
 */
const RULE_A_LITERAL_TERMS = [
  'canFloatPetWindow = false',
  '锁定紧凑（locked-compact）',
  'First-Decision-Wins',
  'Plugin Mention API',
  'ACP ConfigOptions',
  '纯静态 Web 运行态',
  '协议策略仅作副标',
  '本机常驻 Daemon',
  '模拟部署运行态',
  '临时隔离边车',
  '临时试用边车',
  '本地临时边车',
  'SSH 端口/UDS',
  '常驻 Daemon',
  '本地 Daemon',
  'Ephemeral ·',
  'local_uds ·',
  'Daemon 内置',
  'models.json',
  'Elicitation',
  '为保持诚实',
  '--ephemeral',
  'Noise NK',
  'd-*.sock',
  'Hub E2EE',
  '建会后水合',
  '自动水合',
  '缓存快照',
  '诚实降级',
  '诚实置灰',
  '临时边车',
  '原型检验',
  '0 挂载',
  '纯对话',
  '零功耗',
  '0..N',
  '0fps',
].sort((a, b) => b.length - a.length);

/** 仅在 JSX 文本节点、面向用户的可见属性或双语 JSON 词典中禁止的内部代号 */
const RULE_A_UI_VISIBLE_CODES = [
  'ephemeral-sidecar',
  'sheet-on-select',
  'locked-compact',
  'hub_zk_relay',
  'local_uds',
  'local-uds',
];

/** 规则 A 英文 Spec-Speak / 工程黑话词表（扫描双语 JSON 叶子值时无需汉字前置门控） */
const RULE_A_ENGLISH_JARGON = [
  'honest degradation',
  'First-Decision-Wins',
  'Plugin Mention API',
  'ACP ConfigOptions',
  'models.json',
  '--ephemeral',
  'Noise NK',
  'd-*.sock',
  'Hub E2EE',
];

const I18N_LOCALES_DIR = path.join(ROOT_DIR, 'src/shared/i18n/locales');
const RULE_A_EXEMPT_I18N_NAMESPACES = new Set(['diagnostics.json']);

// ==============================
// 文件枚举与路径标准化工具
// ==============================

function toPosixRelative(absPath) {
  return path.relative(ROOT_DIR, absPath).split(path.sep).join('/');
}

function walkFiles(dir, extensions) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, extensions));
    } else if (entry.isFile() && extensions.has(path.extname(entry.name))) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

// ==============================
// 词法降噪：注释剥离与区域豁免计算
// ==============================

/**
 * 计算规则 C 的成对注释区域豁免行集合（1-based 行号）。
 * 识别 `@sop-exempt-hex: <name>-start` 与 `@sop-exempt-hex: <name>-end`。
 */
function computeExemptHexLines(source, relPath) {
  const exemptLines = new Set();
  const markerErrors = [];
  const lines = source.split('\n');
  let activeTag = null;
  let activeStartLine = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;
    const startMatch = line.match(/@sop-exempt-hex:\s*([a-zA-Z0-9_-]+)-start\b/);
    const endMatch = line.match(/@sop-exempt-hex:\s*([a-zA-Z0-9_-]+)-end\b/);

    if (startMatch) {
      const tag = startMatch[1];
      if (!ALLOWED_EXEMPT_HEX_TAGS.has(tag)) {
        markerErrors.push({
          rule: 'C',
          file: relPath,
          line: lineNo,
          detail: `未授权的 Hex 豁免区域标签 [${tag}]`,
          snippet: line.trim(),
        });
        continue;
      }
      if (activeTag !== null) {
        markerErrors.push({
          rule: 'C',
          file: relPath,
          line: lineNo,
          detail: `嵌套或未闭合的 Hex 豁免区域 [${activeTag}]`,
          snippet: line.trim(),
        });
      }
      activeTag = tag;
      activeStartLine = lineNo;
      exemptLines.add(lineNo);
      continue;
    }

    if (activeTag !== null) {
      exemptLines.add(lineNo);
      if (endMatch && endMatch[1] === activeTag) {
        activeTag = null;
        activeStartLine = 0;
      }
    } else if (endMatch) {
      markerErrors.push({
        rule: 'C',
        file: relPath,
        line: lineNo,
        detail: `孤立的 Hex 豁免结束标记 [${endMatch[1]}]`,
        snippet: line.trim(),
      });
    }
  }

  if (activeTag !== null) {
    markerErrors.push({
      rule: 'C',
      file: relPath,
      line: activeStartLine,
      detail: `未闭合的 Hex 豁免区域标记 [${activeTag}-start]，缺少对应 -end`,
      snippet: (lines[activeStartLine - 1] ?? '').trim(),
    });
  }

  return { exemptLines, markerErrors };
}

const REGEX_PREV_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'typeof',
  'void',
  'delete',
  'in',
  'instanceof',
  'new',
  'await',
  'yield',
  'else',
]);

const REGEX_PREV_CHARS = new Set([
  '',
  '=',
  '(',
  '[',
  '{',
  ',',
  ':',
  ';',
  '!',
  '?',
  '&',
  '|',
  '^',
  '~',
  '+',
  '-',
  '*',
  '%',
  '<',
]);

/**
 * 若当前位置 `i` 为 JS/TS 正则字面量起始（`/`），返回扫描至正则结束标志后的索引；否则返回 `-1`。
 */
function scanRegexEnd(source, i, prevNonWsChar, prevIdent) {
  const len = source.length;
  const next = i + 1 < len ? source[i + 1] : '';
  if (
    source[i] !== '/' ||
    next === '/' ||
    next === '*' ||
    (!REGEX_PREV_CHARS.has(prevNonWsChar) && !REGEX_PREV_KEYWORDS.has(prevIdent))
  ) {
    return -1;
  }

  let idx = i + 1;
  let inCharClass = false;
  while (idx < len && source[idx] !== '\n') {
    const rch = source[idx];
    if (rch === '\\' && idx + 1 < len && source[idx + 1] !== '\n') {
      idx += 2;
      continue;
    }
    if (rch === '[' && !inCharClass) {
      inCharClass = true;
    } else if (rch === ']' && inCharClass) {
      inCharClass = false;
    } else if (rch === '/' && !inCharClass) {
      idx += 1;
      while (idx < len && /[a-z]/i.test(source[idx])) {
        idx += 1;
      }
      return idx;
    }
    idx += 1;
  }
  return idx;
}

/**
 * 剥离 JS/TS/TSX/CSS 注释并保留精确换行数，不破坏字符串、正则字面量与 URL 中的 `//`、`/*`。
 */
function stripCommentsPreservingLines(source, isCss) {
  const out = [];
  const len = source.length;
  let i = 0;

  let quote = null; // "'" | '"'
  // 模板字符串栈：每层记录是否在 `${...}` 表达式内以及大括号深度
  const templateStack = [];
  // 上一个非空白非注释字符（用于区分正则字面量 `/.../` 与除法 `/`）
  let prevNonWsChar = '';
  let prevIdent = '';

  const inTemplateText = () =>
    templateStack.length > 0 && templateStack[templateStack.length - 1].exprDepth === 0;

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    // 1. 普通单/双引号字符串内
    if (quote !== null) {
      out.push(ch);
      if (ch === '\\' && i + 1 < len) {
        out.push(next);
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
        prevNonWsChar = ch;
        prevIdent = '';
      }
      i += 1;
      continue;
    }

    // 2. 模板字符串静态文本段内（非 CSS）
    if (!isCss && inTemplateText()) {
      if (ch === '\\' && i + 1 < len) {
        out.push(ch, next);
        i += 2;
        continue;
      }
      if (ch === '$' && next === '{') {
        out.push('${');
        templateStack[templateStack.length - 1].exprDepth = 1;
        prevNonWsChar = '{';
        prevIdent = '';
        i += 2;
        continue;
      }
      if (ch === '`') {
        out.push('`');
        templateStack.pop();
        prevNonWsChar = '`';
        prevIdent = '';
        i += 1;
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    // 3. 在模板插值表达式内部追踪大括号平衡
    if (!isCss && templateStack.length > 0 && templateStack[templateStack.length - 1].exprDepth > 0) {
      if (ch === '{') {
        templateStack[templateStack.length - 1].exprDepth += 1;
      } else if (ch === '}') {
        templateStack[templateStack.length - 1].exprDepth -= 1;
        if (templateStack[templateStack.length - 1].exprDepth === 0) {
          out.push('}');
          i += 1;
          continue;
        }
      }
    }

    // 4. 进入块注释 /* ... */（兼容 JSX `{/* ... */}`）
    if (ch === '/' && next === '*') {
      out.push('  ');
      i += 2;
      while (i < len) {
        if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          out.push('  ');
          i += 2;
          break;
        }
        out.push(source[i] === '\n' ? '\n' : ' ');
        i += 1;
      }
      continue;
    }

    // 5. 进入行注释 // ...（非 CSS，且避免误杀 URL 协议 `://`）
    if (!isCss && ch === '/' && next === '/') {
      const prev = i > 0 ? source[i - 1] : '';
      if (prev !== ':') {
        while (i < len && source[i] !== '\n') {
          out.push(' ');
          i += 1;
        }
        continue;
      }
    }

    // 6. JS/TS 正则字面量 `/.../flags`（不跨行，避免内部的引号干扰字符串状态）
    if (!isCss) {
      const regexEnd = scanRegexEnd(source, i, prevNonWsChar, prevIdent);
      if (regexEnd !== -1) {
        out.push(source.slice(i, regexEnd));
        i = regexEnd;
        prevNonWsChar = '/';
        prevIdent = '';
        continue;
      }
    }

    // 7. 进入引号或模板字符串
    if (ch === "'" || ch === '"') {
      quote = ch;
      out.push(ch);
      i += 1;
      continue;
    }
    if (!isCss && ch === '`') {
      templateStack.push({ exprDepth: 0 });
      out.push(ch);
      i += 1;
      continue;
    }

    out.push(ch);
    if (!/\s/.test(ch)) {
      prevNonWsChar = ch;
      if (/[A-Za-z0-9_$]/.test(ch)) {
        prevIdent += ch;
      } else {
        prevIdent = '';
      }
    } else if (ch === '\n' && prevNonWsChar !== ')') {
      prevIdent = '';
    }
    i += 1;
  }

  return out.join('');
}

/**
 * 计算剥离注释后的 TS/TSX 中需要跳过的 `import` / `export type` / `interface` / `type` 声明行。
 * 注意仅返回 1-based 行号集合。
 */
function computeDeclarationLines(strippedSource) {
  const skipLines = new Set();
  const lines = strippedSource.split('\n');
  let inMultiLineImport = false;
  let inTypeBlock = false;
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    const lineNo = i + 1;

    if (inMultiLineImport) {
      skipLines.add(lineNo);
      if (trimmed.includes(' from ') || trimmed.endsWith(';')) {
        inMultiLineImport = false;
      }
      continue;
    }

    if (inTypeBlock) {
      skipLines.add(lineNo);
      for (const ch of lines[i]) {
        if (ch === '{') braceDepth += 1;
        else if (ch === '}') braceDepth -= 1;
      }
      if (braceDepth <= 0 && (trimmed.endsWith('}') || trimmed.endsWith('};') || trimmed.endsWith(';'))) {
        inTypeBlock = false;
        braceDepth = 0;
      }
      continue;
    }

    if (/^import\b/.test(trimmed)) {
      skipLines.add(lineNo);
      if (!trimmed.includes(' from ') && !trimmed.endsWith(';')) {
        inMultiLineImport = true;
      }
      continue;
    }

    if (/^(?:export\s+)?(?:interface|type)\s+[A-Za-z_$][\w$]*/.test(trimmed)) {
      skipLines.add(lineNo);
      let openBraces = 0;
      for (const ch of lines[i]) {
        if (ch === '{') openBraces += 1;
        else if (ch === '}') openBraces -= 1;
      }
      if (openBraces > 0) {
        inTypeBlock = true;
        braceDepth = openBraces;
      }
      continue;
    }

    if (/^export\s+type\s*\{/.test(trimmed)) {
      skipLines.add(lineNo);
      if (!trimmed.includes('}')) {
        inMultiLineImport = true;
      }
    }
  }

  return skipLines;
}

/**
 * 从剥离注释后的 TS/TSX 源码中提取用于上下文检查的字符串字面量（按行记录）和 JSX 文本片段。
 * 返回 `{ stringsByLine, jsxTextsByLine }`，用于精准判断 `Worktree` 等易混淆词。
 */
function extractUiTextFragments(strippedSource, isTsx) {
  const stringsByLine = new Map();
  const jsxTextsByLine = new Map();

  const pushMap = (map, line, text) => {
    if (!text) return;
    const arr = map.get(line) ?? [];
    arr.push(text);
    map.set(line, arr);
  };

  // 提取单引号、双引号和模板字符串字面量（跳过正则字面量并剥离 ${...} 插值表达式）
  const len = strippedSource.length;
  let i = 0;
  let line = 1;
  let quote = null;
  let buf = '';
  let startLine = 1;
  let prevNonWsChar = '';
  let prevIdent = '';
  const templateStack = [];

  while (i < len) {
    const ch = strippedSource[i];
    const next = i + 1 < len ? strippedSource[i + 1] : '';

    if (quote !== null) {
      if (ch === '\\' && i + 1 < len) {
        buf += ch + next;
        if (next === '\n') line += 1;
        i += 2;
        continue;
      }
      if (ch === quote) {
        pushMap(stringsByLine, startLine, buf);
        quote = null;
        buf = '';
        prevNonWsChar = ch;
        prevIdent = '';
        i += 1;
        continue;
      }
      buf += ch;
      if (ch === '\n') line += 1;
      i += 1;
      continue;
    }

    if (templateStack.length > 0) {
      const top = templateStack[templateStack.length - 1];
      if (top.exprDepth === 0) {
        if (ch === '\\' && i + 1 < len) {
          top.buf += ch + next;
          if (next === '\n') line += 1;
          i += 2;
          continue;
        }
        if (ch === '$' && next === '{') {
          pushMap(stringsByLine, top.startLine, top.buf);
          top.buf = '';
          top.exprDepth = 1;
          prevNonWsChar = '{';
          prevIdent = '';
          i += 2;
          continue;
        }
        if (ch === '`') {
          pushMap(stringsByLine, top.startLine, top.buf);
          templateStack.pop();
          prevNonWsChar = '`';
          prevIdent = '';
          i += 1;
          continue;
        }
        top.buf += ch;
        if (ch === '\n') line += 1;
        i += 1;
        continue;
      } else {
        if (ch === '{') top.exprDepth += 1;
        else if (ch === '}') {
          top.exprDepth -= 1;
          if (top.exprDepth === 0) {
            top.startLine = line;
            prevNonWsChar = '}';
            prevIdent = '';
            i += 1;
            continue;
          }
        }
      }
    }

    const regexEnd = scanRegexEnd(strippedSource, i, prevNonWsChar, prevIdent);
    if (regexEnd !== -1) {
      i = regexEnd;
      prevNonWsChar = '/';
      prevIdent = '';
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      buf = '';
      startLine = line;
      i += 1;
      continue;
    }
    if (ch === '`') {
      templateStack.push({ exprDepth: 0, buf: '', startLine: line });
      i += 1;
      continue;
    }

    if (ch === '\n') line += 1;
    if (!/\s/.test(ch)) {
      prevNonWsChar = ch;
      if (/[A-Za-z0-9_$]/.test(ch)) {
        prevIdent += ch;
      } else {
        prevIdent = '';
      }
    } else if (ch === '\n' && prevNonWsChar !== ')') {
      prevIdent = '';
    }
    i += 1;
  }

  // 仅对 TSX 文件提取 JSX 文本片段（如 `<span>Worktree</span>`、`>读取 Worktree 列表…<`）
  if (isTsx) {
    const jsxTextRegex = /(?<![=-])>([^<>{}=;`'"]+)</g;
    let match;
    while ((match = jsxTextRegex.exec(strippedSource)) !== null) {
      const rawText = match[1];
      const trimmed = rawText.trim();
      if (!trimmed) continue;
      // 跳过包含常见 TypeScript / JS 表达式关键字的片段（如泛型 `>` 与后续 `<` 之间）
      if (/\b(?:const|let|var|return|import|export|interface|type|function)\b|&&|\|\|/.test(trimmed)) {
        continue;
      }
      const prefix = strippedSource.slice(0, match.index + 1);
      const startLineNo = prefix.split('\n').length;
      const leadingNewlines = rawText.slice(0, rawText.indexOf(trimmed)).split('\n').length - 1;
      pushMap(jsxTextsByLine, startLineNo + leadingNewlines, trimmed);
    }
  }

  return { stringsByLine, jsxTextsByLine };
}

// ==============================
// 四项规则扫描实现
// ==============================

const HAN_CHAR_REGEX = /[\u4e00-\u9fff]/;

function scanRuleA(tsFiles) {
  const violations = [];

  for (const absPath of tsFiles) {
    const relPath = toPosixRelative(absPath);
    if (RULE_A_EXEMPT_FILES.has(relPath)) continue;

    const raw = fs.readFileSync(absPath, 'utf8');
    const stripped = stripCommentsPreservingLines(raw, false);
    const declLines = computeDeclarationLines(stripped);
    const lines = stripped.split('\n');
    const isTsx = path.extname(absPath) === '.tsx';
    const { stringsByLine, jsxTextsByLine } = extractUiTextFragments(stripped, isTsx);

    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineNo = idx + 1;
      if (declLines.has(lineNo)) continue;

      const lineText = lines[idx];
      const matchedTerms = [];

      // 1. 直接禁用词（跳过已经被更长词覆盖的重复子串）
      for (const term of RULE_A_LITERAL_TERMS) {
        if (!lineText.includes(term)) continue;
        if (term === '--ephemeral' && !/(?<![a-zA-Z0-9_-])--ephemeral(?![a-zA-Z0-9_-])/.test(lineText)) {
          continue;
        }
        // 特殊豁免：ElicitationRequest 等纯英文代码标识符（不含中文语境的 PascalCase 标识符）
        if (term === 'Elicitation') {
          const cleaned = lineText.replace(/\bElicitation[A-Z]\w*\b/g, '').replace(/\b[a-z]+Elicitation\w*\b/g, '');
          if (!/\bElicitation\b/.test(cleaned)) continue;
        }
        if (matchedTerms.some((existing) => existing.includes(term))) continue;
        matchedTerms.push(term);
      }

      // 2. 上下文敏感：`--foreground`（仅拦截 CLI 参数语义，放行 CSS 变量 `'--foreground'` / `var(--foreground)`）
      if (lineText.includes('--foreground')) {
        const withoutCssVar = lineText
          .replace(/var\(\s*--foreground(?:\s*,[^)]+)?\)/g, '')
          .replace(/['"]--foreground['"]/g, '')
          .replace(/--foreground\s*:/g, '');
        if (/(?<![a-zA-Z0-9_-])--foreground(?![a-zA-Z0-9_-])/.test(withoutCssVar)) {
          matchedTerms.push('--foreground');
        }
      }

      // 3. 上下文敏感：内部代号（ephemeral-sidecar / sheet-on-select / locked-compact / local_uds / local-uds）
      //    仅在 JSX 文本节点、面向用户的可见属性（aria-label/title/placeholder）或含中文的 UI 文案串中拦截，
      //    避免误报纯 TS 逻辑变量赋值与枚举比较。
      const lineStrings = stringsByLine.get(lineNo) ?? [];
      const lineJsxTexts = jsxTextsByLine.get(lineNo) ?? [];
      const visibleAttrMatches = [
        ...lineText.matchAll(/\b(?:aria-label|title|placeholder)\s*=\s*(?:["']([^"']+)["']|\{\s*['"`]([^'"`]+)['"`]\s*\})/g),
      ].map((m) => m[1] ?? m[2] ?? '');

      for (const code of RULE_A_UI_VISIBLE_CODES) {
        const lowerCode = code.toLowerCase();
        if (matchedTerms.some((t) => t.toLowerCase().includes(lowerCode))) continue;
        const inJsx = lineJsxTexts.some((frag) => frag.toLowerCase().includes(lowerCode));
        const inVisibleAttr = visibleAttrMatches.some((attr) =>
          attr.toLowerCase().includes(lowerCode),
        );
        const inChineseStr = lineStrings.some(
          (frag) => frag.toLowerCase().includes(lowerCode) && HAN_CHAR_REGEX.test(frag),
        );
        if (inJsx || inVisibleAttr || inChineseStr) {
          matchedTerms.push(`${code} (UI 文案)`);
        }
      }

      // 4. 上下文敏感：`Worktree`（在面向用户的中文 UI 字符串、JSX 文本节点或可见属性中命中）
      const worktreeInChineseStr = lineStrings.some(
        (s) => HAN_CHAR_REGEX.test(s) && /\bWorktrees?\b/.test(s),
      );
      const worktreeInJsx = lineJsxTexts.some((t) => /\bWorktrees?\b/.test(t));
      const worktreeInVisibleAttr = visibleAttrMatches.some((attr) => /\bWorktrees?\b/.test(attr));
      if (worktreeInChineseStr || worktreeInJsx || worktreeInVisibleAttr) {
        matchedTerms.push('Worktree (UI 文案)');
      }

      if (matchedTerms.length > 0) {
        violations.push({
          rule: 'A',
          file: relPath,
          line: lineNo,
          detail: `命中 L0–L2 禁用工程词 [${matchedTerms.join(', ')}]`,
          snippet: lineText.trim(),
        });
      }
    }
  }

  // 额外检查 `src/main/connection-manager.ts` 中的 `transportLabel` 赋值语句
  if (fs.existsSync(MAIN_CONNECTION_MANAGER)) {
    const relMain = toPosixRelative(MAIN_CONNECTION_MANAGER);
    const rawMain = fs.readFileSync(MAIN_CONNECTION_MANAGER, 'utf8');
    const strippedMain = stripCommentsPreservingLines(rawMain, false);
    const mainLines = strippedMain.split('\n');

    let inTransportAssignment = false;
    for (let idx = 0; idx < mainLines.length; idx += 1) {
      const lineNo = idx + 1;
      const lineText = mainLines[idx];

      if (/\btransportLabel\s*=/.test(lineText)) {
        inTransportAssignment = true;
      }

      if (inTransportAssignment) {
        const hitTerms = RULE_A_LITERAL_TERMS.filter((term) => lineText.includes(term));
        if (/\bUDS\b/.test(lineText)) hitTerms.push('UDS');
        if (/\bDirect TLS\b/.test(lineText) && lineText.includes('Pin')) hitTerms.push('Direct TLS + Pin');
        if (lineText.includes('纯远控')) hitTerms.push('纯远控');

        if (hitTerms.length > 0) {
          violations.push({
            rule: 'A',
            file: relMain,
            line: lineNo,
            detail: `main transportLabel 含底层协议/工程黑话 [${hitTerms.join(', ')}]`,
            snippet: lineText.trim(),
          });
        }

        if (lineText.includes(';')) {
          inTransportAssignment = false;
        }
      }
    }
  }

  // 额外检查双语 JSON 词典（JSON.parse 仅扫描非豁免叶子 Value，严禁正则误杀 JSON 键名；
  // diagnostics.json 为 L3 诊断隔离命名空间享受豁免；en-US 移除 HAN_CHAR_REGEX 前置门控防内部代号漏检）
  if (fs.existsSync(I18N_LOCALES_DIR)) {
    const jsonFiles = walkFiles(I18N_LOCALES_DIR, new Set(['.json']));
    for (const absJson of jsonFiles) {
      const fileName = path.basename(absJson);
      if (RULE_A_EXEMPT_I18N_NAMESPACES.has(fileName)) continue;

      const relJson = toPosixRelative(absJson);
      const isZhLocale = relJson.includes('/zh-CN/');
      let parsed;
      try {
        parsed = JSON.parse(fs.readFileSync(absJson, 'utf8'));
      } catch {
        continue;
      }

      const stack = [[parsed, '']];
      while (stack.length > 0) {
        const [node, keyPath] = stack.pop();
        if (typeof node === 'string') {
          const matchedTerms = [];
          const lowerNode = node.toLowerCase();
          for (const term of RULE_A_LITERAL_TERMS) {
            if (!node.includes(term)) continue;
            if (term === '--ephemeral' && !/(?<![a-zA-Z0-9_-])--ephemeral(?![a-zA-Z0-9_-])/.test(node)) {
              continue;
            }
            if (matchedTerms.some((existing) => existing.includes(term))) continue;
            matchedTerms.push(term);
          }
          if (lowerNode.includes('--foreground')) {
            const withoutCssVar = node
              .replace(/var\(\s*--foreground(?:\s*,[^)]+)?\)/gi, '')
              .replace(/--foreground\s*:/gi, '');
            if (/(?<![a-zA-Z0-9_-])--foreground(?![a-zA-Z0-9_-])/i.test(withoutCssVar)) {
              matchedTerms.push('--foreground (i18n 文案)');
            }
          }
          for (const code of RULE_A_UI_VISIBLE_CODES) {
            const lowerCode = code.toLowerCase();
            if (
              lowerNode.includes(lowerCode) &&
              !matchedTerms.some((t) => t.toLowerCase().includes(lowerCode))
            ) {
              matchedTerms.push(`${code} (i18n 文案)`);
            }
          }
          for (const enTerm of RULE_A_ENGLISH_JARGON) {
            const lowerEnTerm = enTerm.toLowerCase();
            if (
              lowerNode.includes(lowerEnTerm) &&
              !matchedTerms.some((t) => t.toLowerCase().includes(lowerEnTerm))
            ) {
              matchedTerms.push(`${enTerm} (en-US 黑话)`);
            }
          }
          if (/\bhydration\b/i.test(node)) {
            matchedTerms.push('hydration (en-US 黑话)');
          }
          if (isZhLocale && /\bWorktrees?\b/.test(node)) {
            matchedTerms.push('Worktree (zh-CN UI 文案)');
          }
          if (matchedTerms.length > 0) {
            violations.push({
              rule: 'A',
              file: relJson,
              line: 1,
              detail: `i18n 键 "${keyPath}" 命中 L0–L2 禁用工程词 [${matchedTerms.join(', ')}]`,
              snippet: `${keyPath}: ${node.slice(0, 120)}`,
            });
          }
        } else if (Array.isArray(node)) {
          for (let i = node.length - 1; i >= 0; i -= 1) {
            stack.push([node[i], `${keyPath}[${i}]`]);
          }
        } else if (node && typeof node === 'object') {
          const entries = Object.entries(node);
          for (let i = entries.length - 1; i >= 0; i -= 1) {
            const [k, v] = entries[i];
            stack.push([v, keyPath ? `${keyPath}.${k}` : k]);
          }
        }
      }
    }
  }

  return violations;
}

function scanRuleB(allFiles) {
  const violations = [];
  const zNamedRegex = /(?<![a-zA-Z0-9_-])z-(?:40|50)(?![a-zA-Z0-9_-])/g;
  const zArbitraryRegex = /(?<![a-zA-Z0-9_-])z-\[(\d+)\]/g;
  const zCssPropRegex = /\bz-index\s*:\s*(\d+)\b/g;
  const zInlineStyleRegex = /\bzIndex\s*:\s*(\d+)\b/g;

  for (const absPath of allFiles) {
    const relPath = toPosixRelative(absPath);
    if (RULE_B_EXEMPT_FILES.has(relPath)) continue;

    const isCss = path.extname(absPath) === '.css';
    const raw = fs.readFileSync(absPath, 'utf8');
    const stripped = stripCommentsPreservingLines(raw, isCss);
    const lines = stripped.split('\n');

    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineNo = idx + 1;
      const lineText = lines[idx];
      const hits = [];

      zNamedRegex.lastIndex = 0;
      let m;
      while ((m = zNamedRegex.exec(lineText)) !== null) {
        hits.push(m[0]);
      }

      zArbitraryRegex.lastIndex = 0;
      while ((m = zArbitraryRegex.exec(lineText)) !== null) {
        if (Number(m[1]) >= 10) {
          hits.push(m[0]);
        }
      }

      zCssPropRegex.lastIndex = 0;
      while ((m = zCssPropRegex.exec(lineText)) !== null) {
        if (Number(m[1]) >= 10) {
          hits.push(m[0]);
        }
      }

      zInlineStyleRegex.lastIndex = 0;
      while ((m = zInlineStyleRegex.exec(lineText)) !== null) {
        if (Number(m[1]) >= 10) {
          hits.push(m[0]);
        }
      }

      if (hits.length > 0) {
        violations.push({
          rule: 'B',
          file: relPath,
          line: lineNo,
          detail: `硬编码越界 Z-Index [${hits.join(', ')}]，应绑定 6 级 --z-* 变量`,
          snippet: lineText.trim(),
        });
      }
    }
  }

  return violations;
}

function scanRuleC(allFiles) {
  const violations = [];
  const hexRegex = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;

  for (const absPath of allFiles) {
    const relPath = toPosixRelative(absPath);
    if (
      RULE_C_EXEMPT_FILES.has(relPath) ||
      RULE_C_EXEMPT_PREFIXES.some((prefix) => relPath.startsWith(prefix))
    ) {
      continue;
    }

    const isCss = path.extname(absPath) === '.css';
    const isCodeEditorRendererCss =
      isCss && relPath.startsWith('src/renderer/components/code-editor/renderers/');
    const raw = fs.readFileSync(absPath, 'utf8');
    let exemptLines = new Set();
    if (RULE_C_EXEMPT_REGION_FILES.has(relPath)) {
      const regionRes = computeExemptHexLines(raw, relPath);
      exemptLines = regionRes.exemptLines;
      violations.push(...regionRes.markerErrors);
    }
    const stripped = stripCommentsPreservingLines(raw, isCss);
    const lines = stripped.split('\n');
    const staticColorFnRegex = /\b(?:rgba?|hsla?)\s*\(/gi;

    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineNo = idx + 1;
      if (exemptLines.has(lineNo)) continue;

      const lineText = lines[idx];
      hexRegex.lastIndex = 0;
      const hits = [];
      let m;
      while ((m = hexRegex.exec(lineText)) !== null) {
        hits.push(m[0]);
      }

      if (hits.length > 0) {
        violations.push({
          rule: 'C',
          file: relPath,
          line: lineNo,
          detail: `业务硬编码 Hex [${hits.join(', ')}]，应迁移为语义 CSS 变量`,
          snippet: lineText.trim(),
        });
      }

      if (isCodeEditorRendererCss) {
        staticColorFnRegex.lastIndex = 0;
        const fnHits = [];
        let fm;
        while ((fm = staticColorFnRegex.exec(lineText)) !== null) {
          fnHits.push(fm[0].trim());
        }
        if (fnHits.length > 0) {
          violations.push({
            rule: 'C',
            file: relPath,
            line: lineNo,
            detail: `代码渲染器 CSS 严禁硬编码色值函数 [${fnHits.join(', ')}]，请消费 --syn-* 与 color-mix(in oklch, ...)`,
            snippet: lineText.trim(),
          });
        }
      }
    }
  }

  return violations;
}

function scanRuleD(allFiles) {
  const violations = [];
  const transitionAllClassRegex = /(?<![a-zA-Z0-9-])transition-all(?![a-zA-Z0-9-])/;
  const transitionAllCssRegex = /\btransition\s*:\s*all\b/;
  const easeInRegex = /(?<![a-zA-Z0-9-])ease-in(?![a-zA-Z0-9-])/;

  for (const absPath of allFiles) {
    const relPath = toPosixRelative(absPath);
    const isCss = path.extname(absPath) === '.css';
    const raw = fs.readFileSync(absPath, 'utf8');
    const stripped = stripCommentsPreservingLines(raw, isCss);
    const lines = stripped.split('\n');

    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineNo = idx + 1;
      const lineText = lines[idx];
      const hits = [];

      if (transitionAllClassRegex.test(lineText) || transitionAllCssRegex.test(lineText)) {
        hits.push('transition-all');
      }
      if (easeInRegex.test(lineText)) {
        hits.push('ease-in');
      }

      if (hits.length > 0) {
        violations.push({
          rule: 'D',
          file: relPath,
          line: lineNo,
          detail: `违反动效红线 [${hits.join(', ')}]（禁止 transition-all 与入场 ease-in）`,
          snippet: lineText.trim(),
        });
      }
    }
  }

  return violations;
}

const AI_BRAND_REGISTRY_FILE = 'src/renderer/components/icons/aiBrandRegistry.ts';
const FILE_TYPE_ICON_REGISTRY_FILE = 'src/renderer/components/icons/fileTypeIconRegistry.ts';
const CODE_EDITOR_DIR_PREFIX = 'src/renderer/components/code-editor/';
const PIERRE_DIFF_CONFIG_FILE = 'src/renderer/components/common/pierreDiffConfig.tsx';
const VERDOR_CHART_PRIMITIVE_FILE = 'src/renderer/components/ui/chart.tsx';

function scanRuleE(allSrcTsFiles) {
  const violations = [];
  const importPatterns = [
    /(?:^|[\s;{}])(?:import|export)\s*(?:type\s+)?(?:[\s\S]*?\s*from\s*)?['"`]([^'"`${}\n]+)['"`]/g,
    /\bimport\s*\(\s*['"`]([^'"`${}\n]+)['"`]\s*\)/g,
    /\brequire\s*\(\s*['"`]([^'"`${}\n]+)['"`]\s*\)/g,
  ];
  const unclippedMotionImportPattern =
    /(?:^|[\s;])import\s+(?!type\b)\{([^}]*)\}\s*from\s*['"`]motion\/react['"`]/g;

  for (const absPath of allSrcTsFiles) {
    const relPath = toPosixRelative(absPath);
    const raw = fs.readFileSync(absPath, 'utf8');
    const stripped = stripCommentsPreservingLines(raw, false);
    const lines = stripped.split('\n');
    const seenHits = new Set();

    for (const pattern of importPatterns) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(stripped)) !== null) {
        const specifier = match[1];
        const isFramerMotion =
          specifier === 'framer-motion' || specifier.startsWith('framer-motion/');
        const isRadix = specifier.startsWith('@radix-ui/');
        const isLobeIconsMain =
          specifier === '@lobehub/icons' || specifier.startsWith('@lobehub/icons/');
        const isLobeUi = specifier === '@lobehub/ui' || specifier.startsWith('@lobehub/ui/');
        const isLobeStaticSvgOutOfBounds =
          (specifier === '@lobehub/icons-static-svg' ||
            specifier.startsWith('@lobehub/icons-static-svg/')) &&
          relPath !== AI_BRAND_REGISTRY_FILE;
        const isReactSymbolsUtils =
          specifier === '@react-symbols/icons/utils' ||
          specifier.startsWith('@react-symbols/icons/utils/');
        const isReactSymbolsOutOfBounds =
          (specifier === '@react-symbols/icons' ||
            specifier.startsWith('@react-symbols/icons/')) &&
          relPath !== FILE_TYPE_ICON_REGISTRY_FILE;
        const isForbiddenEditorPkg =
          specifier === '@uiw/react-codemirror' ||
          specifier.startsWith('@uiw/react-codemirror/') ||
          specifier === 'monaco-editor' ||
          specifier.startsWith('monaco-editor/');
        const isPierreDiffsOutOfBounds =
          (specifier === '@pierre/diffs' || specifier.startsWith('@pierre/diffs/')) &&
          relPath !== PIERRE_DIFF_CONFIG_FILE;
        const isCodeMirrorOutOfBounds =
          (specifier.startsWith('@codemirror/') || specifier.startsWith('@lezer/')) &&
          !relPath.startsWith(CODE_EDITOR_DIR_PREFIX);
        const isReactI18nextOutOfBounds =
          (specifier === 'react-i18next' || specifier.startsWith('react-i18next/')) &&
          !relPath.startsWith('src/renderer/');
        const isForbiddenChartPkg =
          specifier === 'recharts' ||
          specifier.startsWith('recharts/') ||
          specifier === 'echarts-for-react' ||
          specifier.startsWith('echarts-for-react/') ||
          specifier === 'echarts';
        const isEchartsOutOfBounds =
          specifier.startsWith('echarts/') && relPath !== VERDOR_CHART_PRIMITIVE_FILE;

        if (
          !isFramerMotion &&
          !isRadix &&
          !isLobeIconsMain &&
          !isLobeUi &&
          !isLobeStaticSvgOutOfBounds &&
          !isReactSymbolsUtils &&
          !isReactSymbolsOutOfBounds &&
          !isForbiddenEditorPkg &&
          !isPierreDiffsOutOfBounds &&
          !isCodeMirrorOutOfBounds &&
          !isReactI18nextOutOfBounds &&
          !isForbiddenChartPkg &&
          !isEchartsOutOfBounds
        ) {
          continue;
        }

        const matchOffset = match.index + match[0].lastIndexOf(specifier);
        const lineNo = stripped.slice(0, matchOffset).split('\n').length;
        const dedupeKey = `${lineNo}:${specifier}`;
        if (seenHits.has(dedupeKey)) continue;
        seenHits.add(dedupeKey);

        const snippet = (lines[lineNo - 1] ?? '').trim();

        if (isFramerMotion) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁导入旧包名 [${specifier}]，请统一使用 motion/react`,
            snippet,
          });
          continue;
        }

        if (isRadix) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁导入 @radix-ui/* [${specifier}]，请使用 @base-ui/react`,
            snippet,
          });
          continue;
        }

        if (isLobeIconsMain || isLobeUi) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁导入 [${specifier}]（违反 spec/0011 重型依赖禁区），请经 @/components/icons 的 AiBrandIcon 使用`,
            snippet,
          });
          continue;
        }

        if (isLobeStaticSvgOutOfBounds) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁在 ${AI_BRAND_REGISTRY_FILE} 之外直接导入 [${specifier}]，请使用 @/components/icons 的 AiBrandIcon`,
            snippet,
          });
          continue;
        }

        if (isReactSymbolsUtils) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁导入全量映射子包 [${specifier}]（会破坏 Tier 1/Tier 2 分包），请经 ${FILE_TYPE_ICON_REGISTRY_FILE} 按需加载`,
            snippet,
          });
          continue;
        }

        if (isReactSymbolsOutOfBounds) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁在 ${FILE_TYPE_ICON_REGISTRY_FILE} 之外直接导入 [${specifier}]，请使用 @/components/icons 的 FileTypeColorIcon / FolderTypeColorIcon`,
            snippet,
          });
          continue;
        }

        if (isForbiddenEditorPkg) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁导入 [${specifier}]（违反 spec/0011 编辑器锁定基线），请使用 @/components/code-editor 原生 CodeMirror 6 封装`,
            snippet,
          });
          continue;
        }

        if (isPierreDiffsOutOfBounds) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁在 ${PIERRE_DIFF_CONFIG_FILE} 之外直接导入 [${specifier}]（spec/0011 仅限 Diff 视图单点懒加载收口，源码预览与代码块统一走 CodeMirror 6）`,
            snippet,
          });
          continue;
        }

        if (isCodeMirrorOutOfBounds) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁在 ${CODE_EDITOR_DIR_PREFIX} 之外直接导入 [${specifier}]，请经 React.lazy 异步入口消费`,
            snippet,
          });
          continue;
        }

        if (isReactI18nextOutOfBounds) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁在 src/renderer/ 之外导入 [${specifier}]（违反 spec/0011 进程隔离红线），主进程请使用 src/main/i18n`,
            snippet,
          });
          continue;
        }

        if (isForbiddenChartPkg) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail:
              specifier === 'echarts'
                ? '严禁整包导入根入口 [echarts]（会导致全量打包），请在 chart.tsx 中按需使用 echarts/core 模块化导入'
                : `严禁导入已淘汰或未登记的图表包 [${specifier}]（违反 spec/0011），请统一使用 @/components/ui/chart`,
            snippet,
          });
          continue;
        }

        if (isEchartsOutOfBounds) {
          violations.push({
            rule: 'E',
            file: relPath,
            line: lineNo,
            detail: `严禁在 ${VERDOR_CHART_PRIMITIVE_FILE} 之外直接导入 [${specifier}]，请经 @/components/ui/chart 统一消费`,
            snippet,
          });
        }
      }
    }

    if (relPath.startsWith('src/renderer/')) {
      unclippedMotionImportPattern.lastIndex = 0;
      let motionMatch;
      while ((motionMatch = unclippedMotionImportPattern.exec(stripped)) !== null) {
        const specifiers = motionMatch[1]
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);
        const hasRawMotion = specifiers.some(
          (item) => !item.startsWith('type ') && /^motion(?:\s+as\b|$)/.test(item),
        );
        if (!hasRawMotion) continue;
        const lineNo = stripped.slice(0, motionMatch.index).split('\n').length;
        const dedupeKey = `${lineNo}:motion-unclipped`;
        if (seenHits.has(dedupeKey)) continue;
        seenHits.add(dedupeKey);
        violations.push({
          rule: 'E',
          file: relPath,
          line: lineNo,
          detail: '严禁在渲染层导入未裁剪的 motion 组件，请改用 m 配合 <LazyMotion strict>',
          snippet: (lines[lineNo - 1] ?? '').trim(),
        });
      }
    }
  }

  return violations;
}

// ==============================
// 规则 F：桌面原生文本选择基线守护（spec/0008）
// ==============================

function scanRuleF() {
  const violations = [];
  const globalsPath = path.join(RENDERER_DIR, 'styles/globals.css');
  const relPath = toPosixRelative(globalsPath);

  if (!fs.existsSync(globalsPath)) {
    violations.push({
      rule: 'F',
      file: relPath,
      line: 1,
      detail: '缺少全局样式表 src/renderer/styles/globals.css，无法确认桌面原生 user-select 基线',
      snippet: '(file missing)',
    });
    return violations;
  }

  const raw = fs.readFileSync(globalsPath, 'utf8');
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '');

  const rootSelectNonePattern = /html\s*,\s*body\s*\{[^}]*\buser-select\s*:\s*none\b/m;
  if (!rootSelectNonePattern.test(stripped)) {
    violations.push({
      rule: 'F',
      file: relPath,
      line: 1,
      detail: '根层 html, body 必须默认声明 user-select: none（spec/0008 去网页感铁律）',
      snippet: 'html, body { user-select: none; }',
    });
  }

  const inputSelectTextPattern =
    /(?:^|[,\s])(?:input|textarea|\[contenteditable)[^}]*\{[^}]*\buser-select\s*:\s*text\b/m;
  if (!inputSelectTextPattern.test(stripped)) {
    violations.push({
      rule: 'F',
      file: relPath,
      line: 1,
      detail: '输入编辑域（input/textarea/[contenteditable]）必须显式放行 user-select: text',
      snippet: 'input, textarea, [contenteditable="true"] { user-select: text; }',
    });
  }

  return violations;
}

// ==============================
// 规则 G：圆角尺度阶梯守护（spec/0015 条款 20 · research/0021）
// ==============================

/** 规则 G 允许的裸值圆角白名单（独立导引条 / 继承） */
const RULE_G_ALLOWED_ARBITRARY = new Set(['1px', 'inherit']);

function scanRuleG(allFiles) {
  const violations = [];
  const oversizedClassRegex = /(?<![a-zA-Z0-9-])rounded-(?:3xl|4xl)(?![a-zA-Z0-9-])/;
  const arbitraryRadiusRegex = /(?<![a-zA-Z0-9-])rounded(?:-[trblse])?-\[([^\]\n]+)\]/g;
  const localRadiusOverrideRegex = /\[--radius(?:-[a-z0-9]+)?\s*:/;
  const legacyRadiusVarRegex = /\bvar\(\s*--radius(?:\s*\)|-(?:xs|sm|md|lg|xl|2xl|3xl|4xl)\s*\))/;

  for (const absPath of allFiles) {
    const relPath = toPosixRelative(absPath);
    const isCss = path.extname(absPath) === '.css';
    const raw = fs.readFileSync(absPath, 'utf8');
    const stripped = stripCommentsPreservingLines(raw, isCss);
    const lines = stripped.split('\n');

    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineNo = idx + 1;
      const lineText = lines[idx];

      if (oversizedClassRegex.test(lineText)) {
        violations.push({
          rule: 'G',
          file: relPath,
          line: lineNo,
          detail: '圆角超出七档阶梯上限（禁止 rounded-3xl / rounded-4xl，spec/0015 条款 1）',
          snippet: lineText.trim(),
        });
      }

      arbitraryRadiusRegex.lastIndex = 0;
      let match;
      while ((match = arbitraryRadiusRegex.exec(lineText)) !== null) {
        const value = match[1].trim();
        const isAllowed = RULE_G_ALLOWED_ARBITRARY.has(value) || value.endsWith('%');
        if (!isAllowed) {
          violations.push({
            rule: 'G',
            file: relPath,
            line: lineNo,
            detail: `禁止裸值圆角 [${match[0]}]，请改用 rounded-xs/sm/md/lg/xl/2xl 阶梯（白名单：rounded-[1px]、rounded-[inherit]、rounded-[N%]）`,
            snippet: lineText.trim(),
          });
        }
      }

      if (localRadiusOverrideRegex.test(lineText)) {
        violations.push({
          rule: 'G',
          file: relPath,
          line: lineNo,
          detail: '禁止在组件内局部覆写 --radius / --radius-*（圆角阶梯必须全局唯一源）',
          snippet: lineText.trim(),
        });
      }

      if (legacyRadiusVarRegex.test(lineText)) {
        violations.push({
          rule: 'G',
          file: relPath,
          line: lineNo,
          detail: '渲染层禁止直接消费 var(--radius) / var(--radius-*)（--radius 仅作插件兼容锚点），请改用 var(--verdor-radius-*)',
          snippet: lineText.trim(),
        });
      }
    }
  }

  return violations;
}

// ==============================
// 规则 H：无头悬浮卡片防回退守护（spec/0008 条款 2 · design/0057）
// ==============================

function scanRuleH(allFiles) {
  const violations = [];
  const legacyPopoverTokenRegex =
    /--popover-(?:footer|rail|hairline|subsurface)\b/;

  for (const absPath of allFiles) {
    const relPath = toPosixRelative(absPath);
    const isCss = path.extname(absPath) === '.css';
    const raw = fs.readFileSync(absPath, 'utf8');
    const stripped = stripCommentsPreservingLines(raw, isCss);
    const lines = stripped.split('\n');

    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineNo = idx + 1;
      const lineText = lines[idx];
      const match = lineText.match(legacyPopoverTokenRegex);
      if (match) {
        violations.push({
          rule: 'H',
          file: relPath,
          line: lineNo,
          detail: `禁止使用已废止的三段式浮层结构令牌 [${match[0]}]（spec/0008 无头浮层纪律：请改用 PopoverSearchRow / PopoverSectionLabel / PopoverActionRow 与无边框柔底 bg-muted/45）`,
          snippet: lineText.trim(),
        });
      }
    }
  }

  return violations;
}

// ==============================
// 规则 I：唯一弹簧真源守护（spec/0020 条款 2–3）
// ==============================

/** 规则 I 白名单：仅允许唯一中心动效真源与底层环境画布声明物理弹簧参数 */
const RULE_I_SPRING_SOURCE_WHITELIST = new Set([
  'src/renderer/lib/motion.ts',
  'src/renderer/app/layout/WorkbenchAmbientCanvas.tsx',
]);

function scanRuleI(tsFiles) {
  const violations = [];
  const springParamRegex = /\b(?:stiffness|damping)\s*:/;

  for (const absPath of tsFiles) {
    const relPath = toPosixRelative(absPath);
    if (RULE_I_SPRING_SOURCE_WHITELIST.has(relPath)) continue;

    const raw = fs.readFileSync(absPath, 'utf8');
    const stripped = stripCommentsPreservingLines(raw, false);
    const lines = stripped.split('\n');

    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineNo = idx + 1;
      const lineText = lines[idx];
      const match = lineText.match(springParamRegex);
      if (match) {
        violations.push({
          rule: 'I',
          file: relPath,
          line: lineNo,
          detail: `禁止在业务组件内硬编码物理弹簧参数 [${match[0].trim()}]（spec/0020 条款 2：请统一从 @/lib/motion 导入 SPRING_VELVET_* 与 resolveVelvetTransition）`,
          snippet: lineText.trim(),
        });
      }
    }
  }

  return violations;
}

// ==============================
// 主巡检执行与分组报告输出
// ==============================

// 保留 --strict-radix 参数读取以向后兼容命令行调用（默认即全仓零容忍模式）
void process.argv.includes('--strict-radix');
const allSrcTsFiles = walkFiles(SRC_DIR, new Set(['.ts', '.tsx']));
const tsFiles = walkFiles(RENDERER_DIR, new Set(['.ts', '.tsx']));
const allRendererFiles = walkFiles(RENDERER_DIR, new Set(['.ts', '.tsx', '.css']));
const ruleEViolations = scanRuleE(allSrcTsFiles);
const ruleFViolations = scanRuleF();

const ruleGroups = [
  {
    id: 'A',
    title: '规则 A · L0–L2 禁用工程词与 Spec-Speak',
    items: scanRuleA(tsFiles),
  },
  {
    id: 'B',
    title: '规则 B · 6 级 --z-* 守护（禁止 z-40 / z-50 / z-[>=10]）',
    items: scanRuleB(allRendererFiles),
  },
  {
    id: 'C',
    title: '规则 C · 业务硬编码 Hex 守护',
    items: scanRuleC(allRendererFiles),
  },
  {
    id: 'D',
    title: '规则 D · 动效红线守护（禁止 transition-all 与独立 ease-in）',
    items: scanRuleD(allRendererFiles),
  },
  {
    id: 'E',
    title: '规则 E · 依赖原语防回退守护（全仓零容忍禁止 framer-motion 与 @radix-ui/*）',
    items: ruleEViolations,
  },
  {
    id: 'F',
    title: '规则 F · 桌面原生文本选择基线守护（全局 user-select: none + 输入域放行）',
    items: ruleFViolations,
  },
  {
    id: 'G',
    title: '规则 G · 圆角尺度阶梯守护（禁止 rounded-3xl/4xl、裸像素圆角与局部 --radius 覆写）',
    items: scanRuleG(allRendererFiles),
  },
  {
    id: 'H',
    title: '规则 H · 无头悬浮卡片防回退守护（全仓零容忍禁止 --popover-footer/rail/hairline/subsurface）',
    items: scanRuleH(allRendererFiles),
  },
  {
    id: 'I',
    title: '规则 I · 唯一弹簧真源守护（spec/0020：禁止业务组件硬编码 stiffness / damping）',
    items: scanRuleI(tsFiles),
  },
];

let totalViolations = 0;

console.log('============================================================');
console.log('VerdorDesktop SOP-4 静态巡检报告');
console.log(
  `扫描范围: ${tsFiles.length} 个 TS/TSX 文件, ${allRendererFiles.length} 个渲染层文件 (+ main/connection-manager.ts)`,
);
console.log('============================================================');

for (const group of ruleGroups) {
  totalViolations += group.items.length;
  console.log(`\n[${group.title}] -> ${group.items.length} 处命中`);
  for (const item of group.items) {
    console.log(`  - ${item.file}:${item.line} | ${item.detail}`);
    console.log(`    ${item.snippet}`);
  }
}

console.log('\n============================================================');
console.log(
  `汇总: A=${ruleGroups[0].items.length}, B=${ruleGroups[1].items.length}, C=${ruleGroups[2].items.length}, D=${ruleGroups[3].items.length}, E=${ruleGroups[4].items.length}, F=${ruleGroups[5].items.length}, G=${ruleGroups[6].items.length}, H=${ruleGroups[7].items.length}, I=${ruleGroups[8].items.length}, 总计=${totalViolations}`,
);

if (totalViolations > 0) {
  console.error('SOP-4 静态巡检未通过：存在待治理违规项。');
  process.exitCode = 1;
} else {
  console.log('SOP-4 静态巡检通过：0 违规。');
}
