/**
 * `[Renderer]` 幽篁流式正文连续高斯模糊揭示 Rehype 插件（`spec/0020` 条款 6）。
 *
 * @remarks
 * 解决底层流式 Markdown 渲染器在 60Hz/120Hz 高频增量更新下，新帧到达后立即把上一帧仍在途（in-flight）
 * 词元的 `--sd-duration` 覆写为 `0ms` 导致整段文字瞬间闪现、失去柔和模糊波纹的问题：
 * - **CJK 逐字 / 拉丁逐词细粒度切分**：中文/日文/全角符号按单字切分，英文与数字按词切分，
 *   绝不把一整段正文合并成单一块整体弹出；
 * - **在途词元保护窗口**：为每个词元记录首次出现时间戳 `bornAtMs` 与调度延迟 `delayMs`；
 *   只要 `now - bornAtMs < delayMs + durationMs + SETTLE_GUARD_MS`，后续帧原样保留该词元的
 *   `--sd-duration` 与 `--sd-delay`，确保 DOM 上正在执行的 CSS 高斯模糊动画不被腰斩；
 *   超过完整揭示窗口后再转为 `0ms` 静默态，防止后续语法闭合（如 `**...**`）重挂时误重播；
 * - **结构化富块豁免与行内胶囊同步**：自动跳过 `<pre>`、`<table>`、`<svg>`、`<math>`、`<verdor-alert>` 等富块子树
 *   （交由 {@link MarkdownBlockReveal} 承接），同时将行内原子外观容器（`<code>`、`<a>`、`<verdor-ref>`、
 *   `<kbd>`、`<mark>`）与列表项 `<li>::marker` 纳入同一条 {@link StreamBlurTimeline} 节拍统一调度，
 *   彻底消除「空胶囊外壳/图标/列表圆点先于正文抢跑」的视觉割裂（`BUG 0122`）。
 */

// ==============================
// 导出流式高斯模糊配置、时间线与插件工厂
// ==============================

/** 流式逐字/逐词高斯模糊揭示参数。 */
export interface StreamBlurConfig {
  /** 对应的 CSS `@keyframes` 名称后缀（`'blurIn'` 对应 `sd-blurIn`，`'fadeIn'` 对应 `sd-fadeIn`）。 */
  readonly animation: 'blurIn' | 'fadeIn';
  /** 单词元完整渐入时长（毫秒，严守 `<= 300ms`）。 */
  readonly durationMs: number;
  /** CSS 缓动函数表达式（严禁入场 `ease-in`）。 */
  readonly easing: string;
  /** 相邻新词元之间的错拍递增间隔（毫秒）。 */
  readonly staggerMs: number;
  /** 调度队列相对当前墙钟的最大前瞻积压上限（毫秒），防止突发长段拖沓。 */
  readonly maxBacklogMs: number;
}

/** 跨段落共享的流式模糊时间线调度器，保证换行新起一段时波纹无缝续接。 */
export interface StreamBlurTimeline {
  /** 为当前新到词元批申请起始延迟与有效错拍步长。 */
  take: (
    newTokenCount: number,
    staggerMs: number,
    maxBacklogMs: number,
    nowMs?: number,
  ) => { readonly baseDelayMs: number; readonly stepMs: number };
  /** 读取时间线当前单调时钟（毫秒）。 */
  now: () => number;
  /** 重置时间线游标（切换会话或重启动画时调用）。 */
  reset: () => void;
}

/**
 * 创建跨 Markdown 块共享的流式波纹时间线调度器。
 */
export function createStreamBlurTimeline(
  clock: () => number = defaultNowMs,
): StreamBlurTimeline {
  let cursorMs = 0;

  return {
    now: clock,
    take(newTokenCount, staggerMs, maxBacklogMs, explicitNowMs) {
      const safeStagger = Math.max(0, staggerMs);
      if (newTokenCount <= 0) {
        return { baseDelayMs: 0, stepMs: safeStagger };
      }

      const now = explicitNowMs ?? clock();
      const safeBacklog = Math.max(0, maxBacklogMs);
      const minStep = safeStagger === 0 ? 0 : Math.min(safeStagger, MIN_COMPRESSED_STAGGER_MS);
      const startMs = Math.min(Math.max(cursorMs, now), now + safeBacklog);
      const ceilingMs = now + safeBacklog;

      let stepMs = safeStagger;
      const projectedEnd = startMs + Math.max(0, newTokenCount - 1) * safeStagger;
      if (projectedEnd > ceilingMs && newTokenCount > 1) {
        if (startMs < ceilingMs) {
          stepMs = Math.max(minStep, (ceilingMs - startMs) / (newTokenCount - 1));
        } else {
          stepMs = minStep;
        }
      }

      const baseDelayMs = Math.max(0, Math.round(startMs - now));
      cursorMs = Math.min(ceilingMs + minStep, startMs + newTokenCount * stepMs);
      return { baseDelayMs, stepMs };
    },
    reset() {
      cursorMs = 0;
    },
  };
}

/**
 * 将正文切分为细粒度流式揭示词元：
 * - CJK 汉字/假名/全角标点逐字切分（避免中文整句作为一个词同时闪入）；
 * - 拉丁字母/数字按词切分并附带尾随空格（保持英文连字与断行自然）；
 * - 纯空白片段原样保留。
 */
export function splitStreamTokens(text: string): string[] {
  const tokens: string[] = [];
  let buffer = '';
  let inWhitespace = false;
  let prevWasCjk = false;

  for (const ch of text) {
    const isWs = WHITESPACE_RE.test(ch);
    const isCjk = !isWs && CJK_CHAR_RE.test(ch);

    if (!isWs && buffer !== '' && (isCjk || prevWasCjk)) {
      tokens.push(buffer);
      buffer = '';
      inWhitespace = false;
    } else if (isWs !== inWhitespace && buffer !== '') {
      if (isWs) {
        buffer += ch;
        inWhitespace = true;
        prevWasCjk = false;
        continue;
      }
      tokens.push(buffer);
      buffer = '';
    }

    buffer += ch;
    inWhitespace = isWs;
    prevWasCjk = isCjk;
  }

  if (buffer !== '') {
    tokens.push(buffer);
  }
  return tokens;
}

/**
 * 为单个流式 Markdown 块创建带「在途动画保护」与「预水合基线静默播种」的 Rehype 插件函数。
 *
 * @remarks
 * - 插件函数引用在块生命周期内保持稳定，确保已完成历史块 100% 命中 `Block` 的 `React.memo` 缓存；
 * - 当 `shouldSeedExistingAsSettled?.()` 返回 `true`（如切换至运行中会话的首帧快照水合、静态转流式翻态
 *   或断流快照刷新）时，仅将当前 HAST 树中的全部已有词元按相同偏移规则录入 `seenTokens` 为永久已落定
 *   （`bornAtMs = -Infinity`）且零节点改写直出；随后实时流式新追加的词元仍按统一波纹节拍柔和模糊揭示。
 */
export function createBlockStreamBlurPlugin(
  getConfig: () => StreamBlurConfig | null,
  timeline: StreamBlurTimeline,
  shouldSeedExistingAsSettled?: () => boolean,
): () => (tree: HastNode) => void {
  const seenTokens = new Map<number, SeenTokenRecord>();
  let lastBlockCharCount = 0;

  return () => (tree: HastNode) => {
    const config = getConfig();
    if (!config) return;

    if (shouldSeedExistingAsSettled?.()) {
      const seedState = { charOffset: 0 };
      seedExistingTokens(tree, false, seenTokens, seedState);
      if (seedState.charOffset < lastBlockCharCount) {
        for (const offset of seenTokens.keys()) {
          if (offset >= seedState.charOffset) {
            seenTokens.delete(offset);
          }
        }
      }
      lastBlockCharCount = seedState.charOffset;
      return;
    }

    const nowMs = timeline.now();

    // 第一遍扫描：统计本帧新增词元数量及总字符长度，以便按统一波纹节拍申请延迟槽位
    const scanState = { charOffset: 0, newTokenCount: 0 };
    countNewTokens(tree, false, seenTokens, scanState);

    // 若块文本被快照重置缩短，清理越界的旧词元记录
    if (scanState.charOffset < lastBlockCharCount) {
      for (const offset of seenTokens.keys()) {
        if (offset >= scanState.charOffset) {
          seenTokens.delete(offset);
        }
      }
    }
    lastBlockCharCount = scanState.charOffset;

    const slot = timeline.take(
      scanState.newTokenCount,
      config.staggerMs,
      config.maxBacklogMs,
      nowMs,
    );

    // 第二遍变换：将文本节点按词元包裹为 `<span data-sd-animate="true">`，在途词元保持参数稳定不断帧
    const applyState = { charOffset: 0, newIndex: 0 };
    applyBlurTokens(tree, false, config, seenTokens, slot, nowMs, applyState);
  };
}

// ==============================
// 私有 HAST 遍历与词元状态记录
// ==============================

interface SeenTokenRecord {
  readonly bornAtMs: number;
  readonly delayMs: number;
}

interface HastNode {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const WHITESPACE_RE = /\s/;
const ONLY_WHITESPACE_RE = /^\s+$/;
const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303F\uFF00-\uFFEF]/u;

/** 在途词元结算额外安全余量（ms），防止最后一帧提前将仍在收尾的模糊动画归零。 */
const SETTLE_GUARD_MS = 60;

/** 突发大段文本时的最小错拍步长（ms），确保肉眼仍可见柔和波纹而非整段齐刷刷弹出。 */
const MIN_COMPRESSED_STAGGER_MS = 6;

/** 结构化富块容器标签：由独立组件入场动效承接，不叠加逐词模糊 span。 */
const SKIP_BLUR_ANCESTOR_TAGS = new Set([
  'pre',
  'table',
  'svg',
  'math',
  'annotation',
  'verdor-alert',
]);

/** 带视觉外壳（底色、边框、图标或胶囊样式）的行内容器标签：须与正文波纹同步显现，避免空壳抢跑。 */
const INLINE_SURFACE_TAGS = new Set(['code', 'a', 'verdor-ref', 'verdor-skill', 'kbd', 'mark']);

/** 视为整体原子胶囊的行内元素最大文本长度（超长链接/代码改为外层随首词元淡入 + 内部逐词柔焦）。 */
const ATOMIC_INLINE_MAX_CHARS = 48;

/** 列表容器标签（收集 `<li>` 首词元节拍时跳过嵌套子列表，避免子列表干扰父项标点时序）。 */
const LIST_CONTAINER_TAGS = new Set(['ul', 'ol']);

interface TokenTiming {
  readonly durationMs: number;
  readonly delayMs: number;
}

function defaultNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isElementNode(node: HastNode): boolean {
  return node.type === 'element' && typeof node.tagName === 'string';
}

function measureSubtreeTextLength(node: HastNode): number {
  if (node.type === 'text' && typeof node.value === 'string') {
    return node.value.length;
  }
  if (!Array.isArray(node.children)) return 0;
  let total = 0;
  for (const child of node.children) {
    total += measureSubtreeTextLength(child);
  }
  return total;
}

function hasSkippedDescendant(node: HastNode): boolean {
  if (!Array.isArray(node.children)) return false;
  for (const child of node.children) {
    if (isElementNode(child) && SKIP_BLUR_ANCESTOR_TAGS.has(child.tagName!)) {
      return true;
    }
    if (hasSkippedDescendant(child)) {
      return true;
    }
  }
  return false;
}

function isAtomicInlineSurfaceElement(node: HastNode): boolean {
  if (!isElementNode(node)) return false;
  const tag = node.tagName!;
  if (!INLINE_SURFACE_TAGS.has(tag)) return false;
  if (tag === 'verdor-ref' || tag === 'verdor-skill') return true;
  if (hasSkippedDescendant(node)) return false;
  return measureSubtreeTextLength(node) <= ATOMIC_INLINE_MAX_CHARS;
}

function isLongInlineSurfaceElement(node: HastNode): boolean {
  if (!isElementNode(node)) return false;
  const tag = node.tagName!;
  if (!INLINE_SURFACE_TAGS.has(tag) || tag === 'verdor-ref' || tag === 'verdor-skill') {
    return false;
  }
  if (hasSkippedDescendant(node)) return false;
  return measureSubtreeTextLength(node) > ATOMIC_INLINE_MAX_CHARS;
}

function mergeElementStyle(
  node: HastNode,
  patch: Record<string, string>,
): Record<string, string> {
  const existing = node.properties?.style;
  const merged: Record<string, string> = {};
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    for (const [k, v] of Object.entries(existing as Record<string, unknown>)) {
      if (typeof v === 'string') merged[k] = v;
    }
  } else if (typeof existing === 'string') {
    for (const part of existing.split(';')) {
      const idx = part.indexOf(':');
      if (idx > 0) {
        const key = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        if (key && val) merged[key] = val;
      }
    }
  }
  for (const [k, v] of Object.entries(patch)) {
    merged[k] = v;
  }
  return merged;
}

function resolveTokenTiming(
  tokenStart: number,
  config: StreamBlurConfig,
  seenTokens: Map<number, SeenTokenRecord>,
  slot: { readonly baseDelayMs: number; readonly stepMs: number },
  nowMs: number,
  state: { charOffset: number; newIndex: number },
): TokenTiming {
  const existing = seenTokens.get(tokenStart);
  if (!existing) {
    const delayMs = Math.round(slot.baseDelayMs + state.newIndex * slot.stepMs);
    state.newIndex += 1;
    seenTokens.set(tokenStart, { bornAtMs: nowMs, delayMs });
    return { durationMs: config.durationMs, delayMs };
  }
  const elapsedMs = nowMs - existing.bornAtMs;
  const finishWindowMs = existing.delayMs + config.durationMs + SETTLE_GUARD_MS;
  if (elapsedMs < finishWindowMs) {
    // 仍在途：原样维持初始时长与延迟，防止 60Hz/120Hz 后续帧中断正在播放的 CSS 高斯模糊动画
    return { durationMs: config.durationMs, delayMs: existing.delayMs };
  }
  // 已完整落定：转为 0ms 静默态，避免后续标签闭合重挂时重播
  return { durationMs: 0, delayMs: 0 };
}

function buildAnimateStylePatch(
  animation: 'blurIn' | 'fadeIn',
  timing: TokenTiming,
  easing: string,
): Record<string, string> {
  const style: Record<string, string> = {
    '--sd-animation': `sd-${animation}`,
    '--sd-duration': `${timing.durationMs}ms`,
    '--sd-easing': easing,
  };
  if (timing.delayMs > 0 && timing.durationMs > 0) {
    style['--sd-delay'] = `${timing.delayMs}ms`;
  }
  return style;
}

function isTaskCheckboxInput(node: HastNode): boolean {
  return (
    isElementNode(node) &&
    node.tagName === 'input' &&
    node.properties?.type === 'checkbox'
  );
}

function attachDirectTaskCheckboxTiming(
  liNode: HastNode,
  timing: TokenTiming,
  easing: string,
): void {
  if (!Array.isArray(liNode.children)) return;
  for (const child of liNode.children) {
    if (isTaskCheckboxInput(child)) {
      child.properties = {
        ...(child.properties ?? {}),
        'data-sd-animate': true,
        style: mergeElementStyle(child, buildAnimateStylePatch('fadeIn', timing, easing)),
      };
      return;
    }
    if (isElementNode(child) && child.tagName === 'p' && Array.isArray(child.children)) {
      const first = child.children[0];
      if (first && isTaskCheckboxInput(first)) {
        first.properties = {
          ...(first.properties ?? {}),
          'data-sd-animate': true,
          style: mergeElementStyle(first, buildAnimateStylePatch('fadeIn', timing, easing)),
        };
        return;
      }
    }
  }
}

function seedExistingTokens(
  node: HastNode,
  skipSubtree: boolean,
  seenTokens: Map<number, SeenTokenRecord>,
  state: { charOffset: number },
): void {
  if (skipSubtree) return;
  if (isElementNode(node) && SKIP_BLUR_ANCESTOR_TAGS.has(node.tagName!)) {
    return;
  }

  if (isAtomicInlineSurfaceElement(node)) {
    const tokenStart = state.charOffset;
    const textLen = measureSubtreeTextLength(node);
    state.charOffset += Math.max(1, textLen);
    if (!seenTokens.has(tokenStart)) {
      seenTokens.set(tokenStart, { bornAtMs: Number.NEGATIVE_INFINITY, delayMs: 0 });
    }
    return;
  }

  if (node.type === 'text' && typeof node.value === 'string') {
    const raw = node.value;
    if (!raw.trim()) {
      state.charOffset += raw.length;
      return;
    }
    const tokens = splitStreamTokens(raw);
    for (const token of tokens) {
      const tokenStart = state.charOffset;
      state.charOffset += token.length;
      if (!ONLY_WHITESPACE_RE.test(token) && !seenTokens.has(tokenStart)) {
        seenTokens.set(tokenStart, { bornAtMs: Number.NEGATIVE_INFINITY, delayMs: 0 });
      }
    }
    return;
  }

  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      seedExistingTokens(child, false, seenTokens, state);
    }
  }
}

function countNewTokens(
  node: HastNode,
  skipSubtree: boolean,
  seenTokens: ReadonlyMap<number, SeenTokenRecord>,
  state: { charOffset: number; newTokenCount: number },
): void {
  if (skipSubtree) return;
  if (isElementNode(node) && SKIP_BLUR_ANCESTOR_TAGS.has(node.tagName!)) {
    return;
  }

  // 行内原子外观容器（如短 `<code>`、`<a>`、`<verdor-ref>`、`<kbd>`）整体计为 1 个波纹槽位，
  // 推进 charOffset >= 1 防止空子节点的自闭合标签（如 <verdor-ref>）与后继正文首字撞 key。
  if (isAtomicInlineSurfaceElement(node)) {
    const tokenStart = state.charOffset;
    const textLen = measureSubtreeTextLength(node);
    state.charOffset += Math.max(1, textLen);
    if (!seenTokens.has(tokenStart)) {
      state.newTokenCount += 1;
    }
    return;
  }

  if (node.type === 'text' && typeof node.value === 'string') {
    const raw = node.value;
    if (!raw.trim()) {
      state.charOffset += raw.length;
      return;
    }
    const tokens = splitStreamTokens(raw);
    for (const token of tokens) {
      const tokenStart = state.charOffset;
      state.charOffset += token.length;
      if (!ONLY_WHITESPACE_RE.test(token) && !seenTokens.has(tokenStart)) {
        state.newTokenCount += 1;
      }
    }
    return;
  }

  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      countNewTokens(child, false, seenTokens, state);
    }
  }
}

function applyBlurTokens(
  node: HastNode,
  skipSubtree: boolean,
  config: StreamBlurConfig,
  seenTokens: Map<number, SeenTokenRecord>,
  slot: { readonly baseDelayMs: number; readonly stepMs: number },
  nowMs: number,
  state: { charOffset: number; newIndex: number },
): TokenTiming | null {
  if (skipSubtree) return null;
  if (isElementNode(node) && SKIP_BLUR_ANCESTOR_TAGS.has(node.tagName!)) {
    return null;
  }

  // 行内原子胶囊：外壳、图标与文字在同一节拍整体 blurIn，彻底消除空壳抢跑
  if (isAtomicInlineSurfaceElement(node)) {
    const tokenStart = state.charOffset;
    const textLen = measureSubtreeTextLength(node);
    state.charOffset += Math.max(1, textLen);
    const timing = resolveTokenTiming(tokenStart, config, seenTokens, slot, nowMs, state);
    node.properties = {
      ...(node.properties ?? {}),
      'data-sd-animate': true,
      style: mergeElementStyle(node, buildAnimateStylePatch(config.animation, timing, config.easing)),
    };
    return timing;
  }

  if (!Array.isArray(node.children) || node.children.length === 0) {
    return null;
  }

  const nextChildren: HastNode[] = [];
  let mutated = false;
  let firstTiming: TokenTiming | null = null;
  const isListItem = isElementNode(node) && node.tagName === 'li';

  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string') {
      const raw = child.value;
      if (!raw.trim()) {
        state.charOffset += raw.length;
        nextChildren.push(child);
        continue;
      }

      const tokens = splitStreamTokens(raw);
      const tokenNodes: HastNode[] = [];
      let hasActiveToken = false;

      for (const token of tokens) {
        const tokenStart = state.charOffset;
        state.charOffset += token.length;
        if (ONLY_WHITESPACE_RE.test(token)) {
          tokenNodes.push({ type: 'text', value: token });
          continue;
        }

        const timing = resolveTokenTiming(tokenStart, config, seenTokens, slot, nowMs, state);
        if (firstTiming === null) {
          firstTiming = timing;
        }
        if (timing.durationMs > 0) {
          hasActiveToken = true;
        }

        tokenNodes.push({
          type: 'element',
          tagName: 'span',
          properties: {
            'data-sd-animate': true,
            style: buildAnimateStylePatch(config.animation, timing, config.easing),
          },
          children: [{ type: 'text', value: token }],
        });
      }

      // BUG 0198: 仅当该文本节点内全部词元均已落定（!hasActiveToken）时整体坍缩为单一纯文本节点，
      // 消除前序已结束段落与行内元素前缀的数千个 0ms <span>；当尾段仍有在途动画词元时保持原 <span>
      // 位置序号不左移，确保在途 240ms 模糊动画零硬切、新到达词元不跳过揭示。
      if (!hasActiveToken) {
        nextChildren.push({ type: 'text', value: raw });
      } else {
        nextChildren.push(...tokenNodes);
        mutated = true;
      }
      continue;
    }

    const childTiming = applyBlurTokens(child, false, config, seenTokens, slot, nowMs, state);
    const isNestedListInLi =
      isListItem && isElementNode(child) && LIST_CONTAINER_TAGS.has(child.tagName!);
    if (firstTiming === null && childTiming !== null && !isNestedListInLi) {
      firstTiming = childTiming;
    }
    nextChildren.push(child);
  }

  if (mutated) {
    node.children = nextChildren;
  }

  // 超长行内容器（>48 字）：外层随首词元同步 fadeIn 显现（不提前显壳，也不叠加双倍 blur），内部继续逐词柔焦
  if (isLongInlineSurfaceElement(node) && firstTiming !== null) {
    node.properties = {
      ...(node.properties ?? {}),
      'data-sd-animate': true,
      style: mergeElementStyle(node, buildAnimateStylePatch('fadeIn', firstTiming, config.easing)),
    };
  }

  // 列表项 `<li>`：将首词元/首原子胶囊节拍同步绑定至 `::marker` 与任务复选框，消除孤立圆点先行
  if (isListItem && firstTiming !== null) {
    const markerStyle: Record<string, string> = {
      '--sd-marker-duration': `${firstTiming.durationMs}ms`,
      '--sd-marker-easing': config.easing,
      '--sd-marker-delay':
        firstTiming.delayMs > 0 && firstTiming.durationMs > 0 ? `${firstTiming.delayMs}ms` : '0ms',
    };
    node.properties = {
      ...(node.properties ?? {}),
      'data-sd-animate-marker': true,
      style: mergeElementStyle(node, markerStyle),
    };
    attachDirectTaskCheckboxTiming(node, firstTiming, config.easing);
  }

  return firstTiming;
}
