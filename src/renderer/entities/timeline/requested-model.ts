/**
 * `[Renderer]` 回合请求模型解析与 Bamboo 复合模型标识拆分辅助模块（`design/0053`、`design/0069`）。
 */

import type { TimelineTurn } from './types';

/** 兼容 Web 的原始 JSON 与 Electron 的协议对象，不从会话补齐半组值。 */
export function readRequestedModel(source: object): TimelineTurn['requestedModel'] {
  const fields = source as Record<string, unknown>;
  const value = fields.requestedModel ?? fields.requested_model;
  if (!value || typeof value !== 'object') return undefined;
  const pair = value as Record<string, unknown>;
  const modelProvider = pair.modelProvider ?? pair.model_provider;
  const modelId = pair.modelId ?? pair.model_id;
  if (typeof modelProvider !== 'string' || !modelProvider.trim()) return undefined;
  if (typeof modelId !== 'string' || !modelId.trim()) return undefined;
  return { modelProvider, modelId };
}

/** Bamboo 的配置项使用复合值，会话摘要则分别保存服务商和原始模型 ID。 */
export function sessionModelPatch(providerId: string, value: string) {
  const separator = value.indexOf('::');
  if (providerId === 'bamboo' && separator > 0) {
    return { modelProvider: value.slice(0, separator), modelId: value.slice(separator + 2) };
  }
  return { modelId: value };
}
