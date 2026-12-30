/**
 * `[Renderer]` 跨平台键盘快捷键解析、全局监听注册与 Escape 分层退出栈工具。
 *
 * @remarks
 * 本模块运行于渲染进程，支持注入监听目标以便在无 DOM 测试环境中执行纯逻辑验证；
 * 自动处理 macOS (`Meta`/`⌘`) 与 Windows/Linux (`Control`) 的 `mod` 修饰键映射、
 * 输入法合成态（`isComposing`）防护以及可编辑控件焦点过滤。
 */

// ==============================
// 导出常量与接口类型定义
// ==============================

/** 交互问答浮层「跳过当前题目」快捷键在 `customKeybindings` 中的稳定动作标识。 */
export const ASK_QUESTION_SKIP_SHORTCUT_ID = 'ask-question-skip';

/** 交互问答浮层「跳过当前题目」默认快捷键组合（与 `Enter` 前进同键区，输入框内同样可用）。 */
export const DEFAULT_ASK_QUESTION_SKIP_COMBO = 'shift+enter';

/** 原生任务管理器「打开任务管理器」快捷键在 `customKeybindings` 中的稳定动作标识（`design/0101`）。 */
export const OPEN_TASK_MANAGER_SHORTCUT_ID = 'open-task-manager';

/** 原生任务管理器默认全局快捷键组合（macOS `⇧⌘M` / Windows·Linux `Ctrl+Shift+M`）。 */
export const DEFAULT_OPEN_TASK_MANAGER_COMBO = 'mod+shift+m';

/**
 * 单条全局快捷键绑定定义。
 */
export interface KeybindingDefinition {
  /** 快捷键唯一标识，用于调试或快捷键帮助列表索引。 */
  readonly id: string;
  /**
   * 组合键表达字符串（如 `mod+k`、`mod+b`、`mod+shift+i`、`escape`）。
   * 其中 `mod` 在 macOS 自动解析为 `Meta`（`⌘`），在 Windows/Linux 解析为 `Control`。
   */
  readonly combo: string;
  /** 可选的人类可读功能描述，用于命令面板或快捷键帮助菜单展示。 */
  readonly description?: string;
  /**
   * 焦点位于 `<input>`、`<textarea>`、`<select>` 或 `contentEditable` 元素内时是否仍触发回调。
   * @defaultValue false
   */
  readonly allowInInput?: boolean;
  /**
   * 匹配成功时是否调用 `event.preventDefault()` 阻止浏览器/系统默认行为。
   * @defaultValue true
   */
  readonly preventDefault?: boolean;
  /** 命中组合键后触发的事件处理回调。 */
  readonly handler: (event: KeyboardEvent) => void;
}

/**
 * 组合键字符串解析后的标准化修饰键与主键结构。
 */
export interface ParsedCombo {
  /** 规范化后的小写目标主键名（如 `'k'`、`'escape'`、`'/'`）；无法解析时为空串 `''`。 */
  readonly key: string;
  /** 是否包含平台自适应主键修饰符 `mod` / `cmdorctrl`。 */
  readonly mod: boolean;
  /** 是否显式要求 `Control` 修饰键。 */
  readonly ctrl: boolean;
  /** 是否显式要求 `Meta`（`Command` / `Win`）修饰键。 */
  readonly meta: boolean;
  /** 是否要求 `Alt`（`Option`）修饰键。 */
  readonly alt: boolean;
  /** 是否要求 `Shift` 修饰键。 */
  readonly shift: boolean;
}

/**
 * 全局 `Escape` 优先级关闭栈中的单个可关闭层（对应 `design/0007 §2`）。
 *
 * @remarks
 * 栈按从高到低优先级顺序求值，每次按下 `Escape` 仅关闭最顶层处于激活状态的面板或弹层。
 */
export interface EscapeLayer {
  /** 层的唯一标识，便于调试追踪本次消费 `Escape` 的层来源。 */
  readonly id: string;
  /** 判断当前层是否处于展开/激活状态。 */
  readonly isActive: () => boolean;
  /** 关闭或收起当前层的命令式回调。 */
  readonly dismiss: () => void;
}

// ==============================
// 平台检测与组合键匹配
// ==============================

/**
 * 判断当前渲染器是否运行在 Apple（macOS / iOS / iPadOS）平台。
 *
 * @remarks
 * 优先读取 `navigator.userAgentData.platform`，回退到 `navigator.platform` 与 `navigator.userAgent`；
 * 在无 `navigator` 全局对象的 Node 测试或 SSR 环境返回 `false`。
 *
 * @returns 是否命中 Apple 平台键位语义
 */
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/**
 * 判断键盘事件目标元素是否为可文本编辑控件。
 *
 * @remarks
 * 识别标准表单控件（`INPUT`、`TEXTAREA`、`SELECT`）、`isContentEditable` 富文本区域以及
 * ARIA `role="textbox"` / `role="combobox"` 语义组件。
 *
 * @param target - `KeyboardEvent.target` 事件目标
 * @returns 若为可编辑输入焦点则返回 `true`，否则返回 `false`
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  };

  if (el.isContentEditable) return true;
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  const role = typeof el.getAttribute === 'function' ? el.getAttribute('role') : null;
  if (role === 'textbox' || role === 'combobox') {
    return true;
  }
  return false;
}

/**
 * 将快捷键组合字符串解析为标准化的 {@link ParsedCombo} 结构。
 *
 * @remarks
 * 大小写不敏感；支持 `mod`/`cmdorctrl`、`ctrl`/`control`、`meta`/`cmd`/`command`、
 * `alt`/`option`、`shift` 以及 `esc`（归一化为 `'escape'`）别名。
 *
 * @param combo - 组合键字符串，如 `'mod+shift+p'`
 * @returns 解析得到的 {@link ParsedCombo} 对象
 */
export function parseKeyCombo(combo: string): ParsedCombo {
  const parts = combo
    .toLowerCase()
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);

  let mod = false;
  let ctrl = false;
  let meta = false;
  let alt = false;
  let shift = false;
  let key = '';

  for (const part of parts) {
    switch (part) {
      case 'mod':
      case 'cmdorctrl':
        mod = true;
        break;
      case 'ctrl':
      case 'control':
        ctrl = true;
        break;
      case 'meta':
      case 'cmd':
      case 'command':
        meta = true;
        break;
      case 'alt':
      case 'option':
        alt = true;
        break;
      case 'shift':
        shift = true;
        break;
      case 'esc':
        key = 'escape';
        break;
      default:
        key = part;
        break;
    }
  }

  return { key, mod, ctrl, meta, alt, shift };
}

/**
 * 判断一次键盘事件是否精确匹配给定的快捷键组合字符串。
 *
 * @remarks
 * 对所有 4 个修饰键（`metaKey`、`ctrlKey`、`altKey`、`shiftKey`）均执行严格相等校验，
 * 避免如按下 `Cmd+Shift+K` 时误匹配仅声明 `mod+k` 的绑定。
 *
 * @param event - 键盘事件或其包含键位与修饰键的最小投影对象
 * @param combo - 组合键表达字符串
 * @param mac - 是否按 macOS 键位解析 `mod` 修饰键
 * @defaultValue `mac` 默认取 {@link isMacPlatform} 的返回值
 * @returns 完全匹配时返回 `true`
 */
export function matchesKeybinding(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  combo: string,
  mac = isMacPlatform(),
): boolean {
  const parsed = parseKeyCombo(combo);
  if (!parsed.key) return false;

  const rawEventKey = (event.key || '').toLowerCase();
  const eventKey =
    rawEventKey === ' ' ? 'space' : rawEventKey === 'esc' ? 'escape' : rawEventKey;
  if (eventKey !== parsed.key) return false;

  const expectMeta = parsed.meta || (parsed.mod && mac);
  const expectCtrl = parsed.ctrl || (parsed.mod && !mac);

  return (
    Boolean(event.metaKey) === expectMeta &&
    Boolean(event.ctrlKey) === expectCtrl &&
    Boolean(event.altKey) === parsed.alt &&
    Boolean(event.shiftKey) === parsed.shift
  );
}

// ==============================
// 全局注册、Escape 栈与提示格式化
// ==============================

/**
 * 在指定目标（默认 `window`）上注册一组全局快捷键监听并返回幂等注销函数。
 *
 * @remarks
 * - 若事件已被 `preventDefault()` 或处于输入法 IME 合成中（`event.isComposing`），将自动忽略；
 * - 默认按数组顺序匹配并在首个命中绑定后立即短路返回；
 * - 若焦点位于可编辑控件内且绑定的 `allowInInput` 不为 `true`，该绑定将被跳过；
 * - 当 `target` 为 `null` 或 `bindings` 为空数组时安全空转，返回无副作用的空清理函数；
 * - 在 React `useEffect` 中使用时，必须在清理回调内执行返回值以防止重复挂载泄漏监听器。
 *
 * @param bindings - 有序快捷键绑定定义数组
 * @param target - 注册 `keydown` 监听的宿主目标
 * @defaultValue `target` 在浏览器环境默认为 `window`，非浏览器环境默认为 `null`
 * @returns 幂等的取消注册清理函数；重复调用安全
 *
 * @example
 * ```tsx
 * useEffect(() => {
 *   return registerKeybindings([
 *     { id: 'palette', combo: 'mod+k', handler: () => openPalette() },
 *   ]);
 * }, []);
 * ```
 */
export function registerKeybindings(
  bindings: readonly KeybindingDefinition[],
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> | null =
    typeof window !== 'undefined' ? window : null,
): () => void {
  if (!target || bindings.length === 0) {
    return () => {};
  }

  const mac = isMacPlatform();

  const onKeyDown = (rawEvent: Event): void => {
    const event = rawEvent as KeyboardEvent;
    if (event.defaultPrevented || event.isComposing) return;

    const inInput = isEditableTarget(event.target);

    for (const binding of bindings) {
      if (inInput && !binding.allowInInput) {
        continue;
      }
      if (!matchesKeybinding(event, binding.combo, mac)) {
        continue;
      }
      if (binding.preventDefault !== false) {
        event.preventDefault();
      }
      binding.handler(event);
      return;
    }
  };

  target.addEventListener('keydown', onKeyDown);
  return () => {
    target.removeEventListener('keydown', onKeyDown);
  };
}

/**
 * 从按优先级排列的 `Escape` 栈中关闭至多一个最顶层激活面板。
 *
 * @param layers - 按优先级从高到低排序的 {@link EscapeLayer} 列表
 * @returns 实际被关闭的层 `id`；当所有层均未激活时返回 `null`
 */
export function dismissTopmostEscapeLayer(layers: readonly EscapeLayer[]): string | null {
  for (const layer of layers) {
    if (layer.isActive()) {
      layer.dismiss();
      return layer.id;
    }
  }
  return null;
}

/**
 * 将组合键字符串拆分为适配当前操作系统的分立键帽符号数组（如 `['⌘', 'K']` 或 `['Ctrl', 'K']`）。
 */
export function formatKeybindingTokens(combo: string, mac = isMacPlatform()): string[] {
  const parsed = parseKeyCombo(combo);
  if (!parsed.key) return [];

  const tokens: string[] = [];
  if (parsed.ctrl || (parsed.mod && !mac)) {
    tokens.push(mac ? '⌃' : 'Ctrl');
  }
  if (parsed.alt) {
    tokens.push(mac ? '⌥' : 'Alt');
  }
  if (parsed.shift) {
    tokens.push(mac ? '⇧' : 'Shift');
  }
  if (parsed.meta || (parsed.mod && mac)) {
    tokens.push('⌘');
  }

  const keyLabel =
    parsed.key === 'escape'
      ? 'Esc'
      : parsed.key === 'enter' || parsed.key === 'return'
        ? '↵'
        : parsed.key === 'tab'
          ? '⇥'
          : parsed.key === 'arrowright'
            ? '→'
            : parsed.key === 'arrowleft'
              ? '←'
              : parsed.key === 'arrowup'
                ? '↑'
                : parsed.key === 'arrowdown'
                  ? '↓'
                  : parsed.key === ' ' || parsed.key === 'space'
                    ? 'Space'
                    : parsed.key.length === 1
                      ? parsed.key.toUpperCase()
                      : parsed.key;
  tokens.push(keyLabel);

  return tokens;
}

/**
 * 将一次实时键盘按下事件序列化为跨平台标准组合键字符串（如 `'mod+shift+p'`）；纯修饰键返回 `null`。
 */
export function serializeKeyboardEventCombo(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  mac = isMacPlatform(),
): string | null {
  const rawKey = (event.key || '').trim();
  const lower = rawKey.toLowerCase();
  if (!lower || lower === 'meta' || lower === 'control' || lower === 'alt' || lower === 'shift') {
    return null;
  }

  const parts: string[] = [];
  const hasMod = mac ? Boolean(event.metaKey) : Boolean(event.ctrlKey);
  if (hasMod) {
    parts.push('mod');
  }
  if (mac && event.ctrlKey) {
    parts.push('ctrl');
  }
  if (!mac && event.metaKey) {
    parts.push('meta');
  }
  if (event.altKey) {
    parts.push('alt');
  }
  if (event.shiftKey) {
    parts.push('shift');
  }

  const normalizedKey = lower === 'esc' ? 'escape' : lower === ' ' ? 'space' : lower;
  parts.push(normalizedKey);
  return parts.join('+');
}

/**
 * 将组合键字符串格式化为适配当前操作系统的紧凑提示标签。
 *
 * @param combo - 组合键字符串，如 `'mod+\\'`、`'mod+.'`、`'mod+k'`
 * @param mac - 是否使用 macOS 符号风格（`⌘`/`⌥`/`⇧`/`⌃`）
 * @defaultValue `mac` 默认取 {@link isMacPlatform} 的返回值
 * @returns macOS 下形如 `'⌘\\'`、Windows/Linux 下形如 `'Ctrl+\\'` 的标签；无效组合键返回 `''`
 *
 * @example
 * ```ts
 * formatKeybindingHint('mod+k', true);  // '⌘K'
 * formatKeybindingHint('mod+k', false); // 'Ctrl+K'
 * ```
 */
export function formatKeybindingHint(combo: string, mac = isMacPlatform()): string {
  const tokens = formatKeybindingTokens(combo, mac);
  if (tokens.length === 0) return '';
  return mac ? tokens.join('') : tokens.join('+');
}
