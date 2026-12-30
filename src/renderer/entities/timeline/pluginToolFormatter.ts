/**
 * `[Renderer]` 平台中立的开放插件工具时间线步骤语义美化器（`design/0097`）。
 *
 * @remarks
 * 将无强类型 `toolMeta` 兜底场景下的 `plugin__<plugin_id>__<tool_name>`、
 * `mcp__verdor-core__plugin__...` 与 `call_mcp_tool(ToolName: "plugin__...")` 等工具名
 * 统一收敛为自然双语动词、简洁实体摘要与中性 `puzzle` 图标；
 * 严格保持 100% 客户端平台中立（严禁出现任何特定插件 ID 的硬编码特判，所有插件均消费同一开放协议，
 * 对应 `spec/0007`、`design/0052` 与 `design/0097`）。
 */

import { readStringField, safeParseJson, type JsonRecord } from './diff-parser';
import { tChat, type ActivityStepMeta, type PluginToolIconKind } from './types';

// ==============================
// 导出插件工具步骤识别与格式化入口
// ==============================

interface ParsedPluginToolInvocation {
  readonly pluginId: string;
  readonly toolName: string;
  readonly args: JsonRecord | null;
}

const DIRECT_PLUGIN_TOOL_RE =
  /^(?:(?:default_api|functions):)?(?:mcp__[^_]+(?:-[^_]+)*__|mcp_verdor-core(?:-[a-z0-9-]+)?_(?:[0-9a-f]{6,}_)?)?plugin__([a-z0-9][a-z0-9._-]*)__([a-z0-9][a-z0-9._-]*)$/i;
const MCP_WRAPPER_TOOLS = new Set(['call_mcp_tool', 'use_mcp_tool', 'mcp_call']);

function extractNestedArgsRecord(input: JsonRecord | null): JsonRecord | null {
  if (!input) return null;
  for (const key of ['Arguments', 'arguments', 'args', 'params', 'input']) {
    const raw = input[key];
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as JsonRecord;
    }
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = safeParseJson(raw);
      if (parsed) return parsed;
    }
  }
  return input;
}

/**
 * 识别工具调用是否归属扩展插件工具，并解包出 `(pluginId, toolName, args)`。
 */
export function parsePluginToolInvocation(
  rawToolName: string,
  input: JsonRecord | null,
): ParsedPluginToolInvocation | null {
  const cleaned = (rawToolName || '').trim();
  if (!cleaned) return null;

  const direct = DIRECT_PLUGIN_TOOL_RE.exec(cleaned);
  if (direct) {
    return {
      pluginId: direct[1]!.toLowerCase(),
      toolName: direct[2]!.toLowerCase(),
      args: input,
    };
  }

  const baseName = cleaned.toLowerCase().replace(/^.*__/, '');
  if (MCP_WRAPPER_TOOLS.has(baseName) && input) {
    const wrappedName = readStringField(input, ['ToolName', 'tool_name', 'toolName', 'name']);
    const wrappedMatch = DIRECT_PLUGIN_TOOL_RE.exec(wrappedName.trim());
    if (wrappedMatch) {
      return {
        pluginId: wrappedMatch[1]!.toLowerCase(),
        toolName: wrappedMatch[2]!.toLowerCase(),
        args: extractNestedArgsRecord(input),
      };
    }
  }

  return null;
}

/**
 * 将插件工具调用归类为平台中立的双语动词、简洁目标与中性图标的 {@link ActivityStepMeta}；非插件工具返回 `null`。
 */
export function classifyPluginToolStep(
  rawToolName: string,
  input: JsonRecord | null,
): ActivityStepMeta | null {
  const parsed = parsePluginToolInvocation(rawToolName, input);
  if (!parsed) return null;

  return formatGenericPluginTool(parsed.pluginId, parsed.toolName, parsed.args);
}

// ==============================
// 私有平台中立通用格式化辅助
// ==============================

function buildPluginVerbMeta(
  verbI18nKey: string,
  target: string,
  pluginToolIcon: PluginToolIconKind,
): ActivityStepMeta {
  return {
    verb: 'tool',
    verbI18nKey,
    verbLabel: {
      active: tChat(`${verbI18nKey}.active`),
      done: tChat(`${verbI18nKey}.done`),
    },
    pluginToolIcon,
    target,
  };
}

function compactText(raw: string, maxLen = 56): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function joinParts(parts: readonly (string | undefined | null)[]): string {
  return parts
    .map((p) => (p ?? '').trim())
    .filter(Boolean)
    .join(' · ');
}

function humanizePluginName(pluginId: string): string {
  const cleaned = pluginId.replace(/^verdor[-_]/i, '').trim() || pluginId;
  return cleaned
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function humanizeToolAction(toolName: string): string {
  return toolName.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function formatGenericPluginTool(
  pluginId: string,
  toolName: string,
  input: JsonRecord | null,
): ActivityStepMeta {
  const displayPlugin = humanizePluginName(pluginId);
  const actionLabel = humanizeToolAction(toolName);
  const hint = compactText(
    readStringField(input, ['title', 'query', 'name', 'id', 'path', 'repo', 'url']),
    40,
  );
  const target = joinParts([displayPlugin, actionLabel, hint]);
  return buildPluginVerbMeta('activity.pluginVerbs.generic', target || displayPlugin, 'puzzle');
}
