import type { PendingApproval__Output } from '@shared/types/index';

// ==============================
// 导出类型与参数预览辅助
// ==============================

/**
 * 待审批工具调用的摘要与格式化参数载荷。
 */
export interface ApprovalPreview {
  /** 单行标题摘要，优先提取命令、文件路径或 URL，缺失时回退至工具名。 */
  readonly commandOrTarget: string;
  /** 格式化后的参数预览文本（截断上限 600 字符）；当输入为空或短纯文本时为 `null`。 */
  readonly prettyInput: string | null;
}

/**
 * 从待审批请求的原始 JSON 参数中提取单行命令/路径摘要及折叠预览文本。
 *
 * @remarks
 * 解析 `approval.inputJson` 时按常见字段优先级（`command` / `cmd` / `CommandLine` /
 * `file_path` / `filePath` / `path` / `url`）提取可读摘要；若载荷非合法 JSON 对象，
 * 则降级为压缩空白后的单行原始文本，并将长于 96 字符的原始片段保留于 `prettyInput`。
 * 格式化结果与原始截断文本均限制在 600 字符以内，防止超大参数阻塞面板排版。
 *
 * @param approval - 待审批请求条目快照
 * @returns 包含单行操作目标摘要与可选展开参数文本的预览对象
 */
export function extractApprovalPreview(approval: PendingApproval__Output): ApprovalPreview {
  const raw = (approval.inputJson || '').trim();
  if (!raw) {
    return { commandOrTarget: approval.toolName || '敏感操作', prettyInput: null };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      const direct =
        (typeof rec.command === 'string' && rec.command) ||
        (typeof rec.cmd === 'string' && rec.cmd) ||
        (typeof rec.CommandLine === 'string' && rec.CommandLine) ||
        (typeof rec.file_path === 'string' && rec.file_path) ||
        (typeof rec.filePath === 'string' && rec.filePath) ||
        (typeof rec.path === 'string' && rec.path) ||
        (typeof rec.url === 'string' && rec.url) ||
        '';
      const pretty = JSON.stringify(rec, null, 2);
      return {
        commandOrTarget: direct.trim() || approval.toolName || '敏感操作',
        prettyInput: pretty.length <= 600 ? pretty : `${pretty.slice(0, 600)}\n…`,
      };
    }
  } catch {
    // 非 JSON 对象载荷：静默回退至单行纯文本展示，不抛出解析异常。
  }
  const singleLine = raw.replace(/\s+/g, ' ');
  return {
    commandOrTarget: singleLine.length > 96 ? `${singleLine.slice(0, 96)}…` : singleLine,
    prettyInput: raw.length > 96 ? raw.slice(0, 600) : null,
  };
}
