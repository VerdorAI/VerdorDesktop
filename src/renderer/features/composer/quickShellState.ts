/**
 * `[Renderer]` 输入舱 `!` / `！` 终端直跑模式（`design/0104`）纯内存态草稿、50 条命令历史、
 * 自动接续偏好与高危命令前置识别纯逻辑模块。
 *
 * @remarks
 * 严格遵循 `plan/0109` P0-14 红线：
 * - 所有快捷终端草稿与历史命令均**仅驻留进程内存 `Map`**，绝不写入 SQLite `session_drafts`
 *   （`upsertComposerDraft`）或跨会话污染普通对话草稿；
 * - 全部集合受有界 LRU 上限保护（`incidents/0017`），避免长时间多会话切换造成内存无界增长。
 */

// ==============================
// 导出常量、数据类型与风险分类契约
// ==============================

/** 单会话内存命令历史最大保留条数（`↑`/`↓` 回溯上限）。 */
export const MAX_QUICK_SHELL_HISTORY = 50;

/** 内存草稿与偏好缓存最大保留会话槽位数（有界 LRU）。 */
const MAX_QUICK_SHELL_SESSIONS = 64;

/** 快捷终端工作目录候选条目。 */
export interface QuickShellCwdOption {
  /** 稳定选项标识。 */
  readonly id: string;
  /** 面向用户展示的紧凑目录名称（挂载别名、仓库名或主目录标记）。 */
  readonly label: string;
  /** 传给 Daemon 的实际 `workingDir` 绝对路径。 */
  readonly path: string;
  /** 所属顶层 `workspaceRoot` 绝对路径（用于右侧终端分组归属）。 */
  readonly workspaceRoot: string;
  /** 是否为宿主机主目录（Home）兜底项。 */
  readonly isHome?: boolean;
}

/** 高危命令前置拦截风险类型。 */
export type QuickShellRiskKind = 'danger' | 'bidi';

/** 高危命令识别结果。 */
export interface QuickShellRiskCheckResult {
  /** 是否需要弹出前置确认浮层。 */
  readonly risky: boolean;
  /** 命中的风险类别（高危破坏性指令或隐藏双向/零宽控制字符）。 */
  readonly kind?: QuickShellRiskKind;
  /** 命中的规则标识（便于测试断言，不直接暴露至界面）。 */
  readonly rule?: string;
}

// ==============================
// 私有内存有界 Map 存储
// ==============================

const quickShellDraftBySessionKey = new Map<string, string>();
const quickShellHistoryBySessionKey = new Map<string, string[]>();
const quickShellAutoContinueBySessionKey = new Map<string, boolean>();

function setBoundedMapEntry<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > MAX_QUICK_SHELL_SESSIONS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

// ==============================
// 导出纯内存草稿、历史与开关读写接口
// ==============================

/** 读取指定会话键在内存中的快捷终端未发命令草稿（绝不读取或写入 `session_drafts`）。 */
export function getQuickShellDraft(sessionKey: string): string {
  const key = sessionKey.trim();
  if (!key) return '';
  return quickShellDraftBySessionKey.get(key) ?? '';
}

/** 更新指定会话键在内存中的快捷终端命令草稿；空串自动清理键位。 */
export function setQuickShellDraft(sessionKey: string, value: string): void {
  const key = sessionKey.trim();
  if (!key) return;
  if (!value) {
    quickShellDraftBySessionKey.delete(key);
    return;
  }
  setBoundedMapEntry(quickShellDraftBySessionKey, key, value);
}

/** 清空指定会话键在内存中的快捷终端命令草稿。 */
export function clearQuickShellDraft(sessionKey: string): void {
  const key = sessionKey.trim();
  if (!key) return;
  quickShellDraftBySessionKey.delete(key);
}

/** 读取指定会话键的 50 条内存命令历史（新近命令位于索引 `0`）。 */
export function getQuickShellHistory(sessionKey: string): readonly string[] {
  const key = sessionKey.trim();
  if (!key) return [];
  return quickShellHistoryBySessionKey.get(key) ?? [];
}

/** 向指定会话键追加一条已执行命令至 50 条内存历史（自动去重相邻重复项）。 */
export function pushQuickShellHistory(sessionKey: string, command: string): void {
  const key = sessionKey.trim();
  const trimmed = command.trim();
  if (!key || !trimmed) return;
  const prev = quickShellHistoryBySessionKey.get(key) ?? [];
  const next = prev[0] === trimmed ? prev : [trimmed, ...prev.slice(0, MAX_QUICK_SHELL_HISTORY - 1)];
  setBoundedMapEntry(quickShellHistoryBySessionKey, key, next);
}

/** 读取指定会话键的「运行后让助手继续回答」开关状态（默认 `true`）。 */
export function getQuickShellAutoContinue(sessionKey: string): boolean {
  const key = sessionKey.trim();
  if (!key) return true;
  return quickShellAutoContinueBySessionKey.get(key) ?? true;
}

/** 更新指定会话键的「运行后让助手继续回答」开关状态（仅驻留内存）。 */
export function setQuickShellAutoContinue(sessionKey: string, value: boolean): void {
  const key = sessionKey.trim();
  if (!key) return;
  setBoundedMapEntry(quickShellAutoContinueBySessionKey, key, value);
}

/** 清空全部内存态快捷终端草稿、历史与开关缓存（仅供单测隔离环境调用）。 */
export function resetQuickShellMemoryForTests(): void {
  quickShellDraftBySessionKey.clear();
  quickShellHistoryBySessionKey.clear();
  quickShellAutoContinueBySessionKey.clear();
}

// ==============================
// 导出高危命令识别、Shell 名称与触发判定辅助
// ==============================

const BIDI_OR_ZERO_WIDTH_RE = /[\u202A-\u202E\u2066-\u2069\u200B-\u200D\uFEFF]/;

const HIGH_RISK_SHELL_PATTERNS: readonly { readonly rule: string; readonly pattern: RegExp }[] = [
  { rule: 'rm-rf', pattern: /(?:^|[;&|(\s])rm\s+(?:-[A-Za-z]*r[A-Za-z]*f|-[A-Za-z]*f[A-Za-z]*r|--recursive\s+--force|--force\s+--recursive|-r\s+-f|-f\s+-r)\b/i },
  { rule: 'rm-outside', pattern: /(?:^|[;&|(\s])rm\s+[^\n;|&]*(?:\s\/|\s~\/|\s\.\.\/)/ },
  { rule: 'git-push-force', pattern: /(?:^|[;&|(\s])git\s+push\b[^\n;|&]*(?:\s--force\b|\s-f\b)/ },
  { rule: 'git-reset-hard', pattern: /(?:^|[;&|(\s])git\s+reset\b[^\n;|&]*\s--hard\b/ },
  { rule: 'mkfs', pattern: /(?:^|[;&|(\s])mkfs(?:\.[A-Za-z0-9_-]+)?\b/ },
  { rule: 'dd-if', pattern: /(?:^|[;&|(\s])dd\s+[^\n;|&]*\bif=/ },
  { rule: 'sudo', pattern: /(?:^|[;&|(\s])sudo\s+/ },
  { rule: 'chmod-777', pattern: /(?:^|[;&|(\s])chmod\s+[^\n;|&]*-R\b[^\n;|&]*\b0?777\b/ },
  { rule: 'pipe-to-shell', pattern: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|fish|pwsh)\b/i },
];

/**
 * 检测快捷终端命令是否包含 BiDi / 零宽隐藏字符或高危破坏性指令（对齐 `design/0104` 防误跑护栏）。
 */
export function detectQuickShellCommandRisk(command: string): QuickShellRiskCheckResult {
  if (!command) return { risky: false };
  if (BIDI_OR_ZERO_WIDTH_RE.test(command)) {
    return { risky: true, kind: 'bidi', rule: 'bidi-invisible' };
  }
  for (const item of HIGH_RISK_SHELL_PATTERNS) {
    if (item.pattern.test(command)) {
      return { risky: true, kind: 'danger', rule: item.rule };
    }
  }
  return { risky: false };
}

/**
 * 根据目标节点操作系统标识推导占位提示用的简短默认 Shell 名称。
 */
export function resolveQuickShellPlaceholderShellName(daemonOs?: string | null): string {
  const normalized = (daemonOs ?? '').trim().toLowerCase();
  if (normalized === 'darwin' || normalized === 'macos') return 'zsh';
  if (normalized === 'windows' || normalized === 'win32') return 'pwsh';
  if (normalized === 'linux') return 'bash';
  return '';
}

/**
 * 判断单次交互式输入是否满足从空对话编辑器切入「终端直跑」模式的条件（支持英文 `!` 与中文全角 `！`）。
 */
export function isQuickShellBangChar(text: string): boolean {
  return text === '!' || text === '\uFF01';
}
