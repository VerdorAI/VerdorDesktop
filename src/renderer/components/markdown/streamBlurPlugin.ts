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
 * - **结构化富块豁免**：自动跳过 `<pre>`、`<table>`、`<svg>`、`<math>`、`<verdor-alert>` 等富块子树，
 *   交由 {@link MarkdownBlockReveal} 执行独立的快速自下而上入场动画，避免双层叠放模糊。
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
 * 为单个流式 Markdown 块创建带「在途动画保护」的 Rehype 插件函数。
 *
 * @remarks
 * 插件函数引用在块生命周期内保持稳定，确保已完成历史块 100% 命中 `Block` 的 `React.memo` 缓存。
 */
export function createBlockStreamBlurPlugin(
  getConfig: () => StreamBlurConfig | null,
  timeline: StreamBlurTimeline,
): () => (tree: HastNode) => void {
  const seenTokens = new Map<number, SeenTokenRecord>();
  let lastBlockCharCount = 0;

  return () => (tree: HastNode) => {
    const config = getConfig();
    if (!config) return;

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

/** 结构化富块与非正文容器标签：由独立组件入场动效承接，不叠加逐词模糊 span。 */
const SKIP_BLUR_ANCESTOR_TAGS = new Set([
  'pre',
  'table',
  'svg',
  'math',
  'annotation',
  'verdor-alert',
  'verdor-ref',
]);

function defaultNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isElementNode(node: HastNode): boolean {
  return node.type === 'element' && typeof node.tagName === 'string';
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
): void {
  if (skipSubtree) return;
  if (isElementNode(node) && SKIP_BLUR_ANCESTOR_TAGS.has(node.tagName!)) {
    return;
  }
  if (!Array.isArray(node.children) || node.children.length === 0) {
    return;
  }

  const nextChildren: HastNode[] = [];
  let mutated = false;

  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string') {
      const raw = child.value;
      if (!raw.trim()) {
        state.charOffset += raw.length;
        nextChildren.push(child);
        continue;
      }

      const tokens = splitStreamTokens(raw);
      for (const token of tokens) {
        const tokenStart = state.charOffset;
        state.charOffset += token.length;
        if (ONLY_WHITESPACE_RE.test(token)) {
          nextChildren.push({ type: 'text', value: token });
          continue;
        }

        const existing = seenTokens.get(tokenStart);
        let durationMs = config.durationMs;
        let delayMs = 0;

        if (!existing) {
          delayMs = Math.round(slot.baseDelayMs + state.newIndex * slot.stepMs);
          state.newIndex += 1;
          seenTokens.set(tokenStart, { bornAtMs: nowMs, delayMs });
        } else {
          const elapsedMs = nowMs - existing.bornAtMs;
          const finishWindowMs = existing.delayMs + config.durationMs + SETTLE_GUARD_MS;
          if (elapsedMs < finishWindowMs) {
            // 仍在途：原样维持初始时长与延迟，防止 60Hz/120Hz 后续帧中断正在播放的 CSS 高斯模糊动画
            durationMs = config.durationMs;
            delayMs = existing.delayMs;
          } else {
            // 已完整落定：转为 0ms 静默态，避免后续标签闭合重挂时重播
            durationMs = 0;
            delayMs = 0;
          }
        }

        const style: Record<string, string> = {
          '--sd-animation': `sd-${config.animation}`,
          '--sd-duration': `${durationMs}ms`,
          '--sd-easing': config.easing,
        };
        if (delayMs > 0 && durationMs > 0) {
          style['--sd-delay'] = `${delayMs}ms`;
        }

        nextChildren.push({
          type: 'element',
          tagName: 'span',
          properties: {
            'data-sd-animate': true,
            style,
          },
          children: [{ type: 'text', value: token }],
        });
        mutated = true;
      }
      continue;
    }

    applyBlurTokens(child, false, config, seenTokens, slot, nowMs, state);
    nextChildren.push(child);
  }

  if (mutated) {
    node.children = nextChildren;
  }
}
