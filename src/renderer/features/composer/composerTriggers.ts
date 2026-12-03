import type { HarnessKind } from '@shared/types/index';
import type { HarnessIconKind } from '@/components/icons/index';
import type { ComposerQuote } from '@/stores/workspace.store';

// ==============================
// 导出触发器类型与解析辅助函数
// ==============================

/** 对话轮次仍在运行中时，主输入栏的指令投递模式：即时插队纠偏（`'steer'`）或排入下轮追问（`'follow_up'`）。 */
export type RunningSubmitMode = 'steer' | 'follow_up';

/**
 * 输入框光标前方识别出的命令/引用触发器状态。
 *
 * @remarks
 * 通过 `kind` 判别触发类型：`'mention'` 对应 `@file` 工作区文件引用，
 * `'slash'` 对应行首 `/command` 会话命令，`null` 表示当前光标不处于任何补全上下文。
 *
 * @internal
 */
export type ActiveTrigger =
  | {
      /** 触发器类别：工作区文件引用。 */
      readonly kind: 'mention';
      /** `@` 符号在输入字符串中的起始索引（闭区间起点）。 */
      readonly start: number;
      /** 当前光标位置索引（开区间终点）。 */
      readonly end: number;
      /** 不含 `@` 的检索关键词文本。 */
      readonly query: string;
    }
  | {
      /** 触发器类别：行首斜杠命令。 */
      readonly kind: 'slash';
      /** `/` 符号固定位于行首索引 `0`。 */
      readonly start: number;
      /** 当前光标位置索引（开区间终点）。 */
      readonly end: number;
      /** 不含前导 `/` 的命令名称前缀。 */
      readonly query: string;
    }
  | null;

/**
 * 基于输入全文与当前光标索引，识别是否命中 `/slash` 或 `@mention` 补全触发条件。
 *
 * @remarks
 * 匹配优先级为行首 `/` 斜杠命令优先，其次匹配位于字符串开头或空白字符之后的 `@` 引用；
 * 词中 `@`（如邮箱地址）或含空白后的文本不会错误激活补全弹窗。
 *
 * @param text - 输入框完整文本内容
 * @param caret - 当前光标所处字符索引（0 基）
 * @returns 命中的触发器描述对象；未处于触发上下文时返回 `null`
 * @internal
 */
export function detectTrigger(text: string, caret: number): ActiveTrigger {
  const before = text.slice(0, caret);

  // 仅当光标前整段为行首 `/` 且不含空白或二次 `/` 时触发斜杠命令补全。
  const slashMatch = before.match(/^\/([^\s/]*)$/);
  if (slashMatch) {
    return {
      kind: 'slash',
      start: 0,
      end: caret,
      query: slashMatch[1] ?? '',
    };
  }

  // 仅匹配位于行首或空白字符之后的 `@mention` 片段，防止误命中邮箱等包含 `@` 的文本。
  const mentionMatch = before.match(/(?:^|\s)@([^\s@]*)$/);
  if (mentionMatch) {
    const query = mentionMatch[1] ?? '';
    const start = caret - query.length - 1;
    return {
      kind: 'mention',
      start,
      end: caret,
      query,
    };
  }

  return null;
}

/**
 * 从用户输入的提示词文本中抽取全部显式 `@path` 文件引用并去重。
 *
 * @param text - 待发送的提示词正文
 * @returns 去重后的引用路径列表（不含前导 `@`）
 * @internal
 */
export function extractMentionsFromPrompt(text: string): string[] {
  const found = new Set<string>();
  const regex = /(?:^|\s)@([^\s@]+)/g;
  let match: RegExpExecArray | null = regex.exec(text);
  while (match) {
    const candidate = match[1]?.trim();
    if (candidate) {
      found.add(candidate);
    }
    match = regex.exec(text);
  }
  return Array.from(found);
}

/**
 * 将 Proto 返回的数值或字符串形式 `HarnessKind` 规范化为品牌图标组件可识别的枚举字符串。
 *
 * @param kind - Harness 类型枚举（字符串、数值枚举或 `undefined`）
 * @returns 对应的 {@link HarnessIconKind} 字符串标识符
 * @internal
 */
export function toHarnessIconKind(kind: HarnessKind | string | undefined): HarnessIconKind {
  if (typeof kind === 'string') return kind;
  switch (kind) {
    case 1:
      return 'HARNESS_KIND_BAMBOO';
    case 2:
      return 'HARNESS_KIND_CLAUDE_CODE';
    case 3:
      return 'HARNESS_KIND_CODEX';
    case 4:
      return 'HARNESS_KIND_PI';
    case 5:
      return 'HARNESS_KIND_ACP';
    case 6:
      return 'HARNESS_KIND_ANTIGRAVITY';
    default:
      return 'HARNESS_KIND_UNSPECIFIED';
  }
}

/**
 * 解析以 `/` 开头的斜杠命令输入文本，拆分为命令名与空白分隔的参数数组。
 *
 * @param raw - 输入框文本
 * @returns 若属于合法非空斜杠命令则返回 `{ name, args }`，否则返回 `null`
 * @internal
 */
export function parseSlashCommandInput(raw: string): { name: string; args: string[] } | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return null;
  const body = trimmed.slice(1).trim();
  if (!body) return null;
  const parts = body.split(/\s+/);
  const name = parts[0] ?? '';
  if (!name) return null;
  return { name, args: parts.slice(1) };
}

/**
 * 将已挂载的代码或文件引用片段注入最终提交提示词头部，并构造去重 `mentions` 合并器。
 *
 * @param trimmedPrompt - 去除首尾空白后的用户输入正文
 * @param quotes - 当前附着于输入区顶部的引用条目列表
 * @returns 包含拼接后 `finalPrompt` 与文件路径合并函数 `mergeMentions` 的结果对象
 * @internal
 */
export function buildPromptWithQuotes(
  trimmedPrompt: string,
  quotes: readonly ComposerQuote[],
): {
  finalPrompt: string;
  mergeMentions: (base: string[]) => string[];
} {
  const quotePrefix =
    quotes.length > 0
      ? `${quotes
          .map((q) => {
            const loc =
              q.startLine !== undefined
                ? `${q.filePath}:L${q.startLine}${q.endLine && q.endLine !== q.startLine ? `-${q.endLine}` : ''}`
                : q.filePath;
            return q.snippet ? `> [${loc}]\n\`\`\`\n${q.snippet}\n\`\`\`` : `@${loc}`;
          })
          .join('\n')}\n\n`
      : '';

  const finalPrompt = `${quotePrefix}${trimmedPrompt}`;
  const mergeMentions = (base: string[]): string[] => {
    const merged = new Set(base);
    for (const q of quotes) {
      if (q.filePath && !/^https?:\/\//i.test(q.filePath)) merged.add(q.filePath);
    }
    return Array.from(merged);
  };

  return { finalPrompt, mergeMentions };
}
