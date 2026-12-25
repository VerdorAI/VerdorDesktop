/**
 * `[Shared]` 守护进程推送通知帧中的插件 UI 副作用与宿主面板跳转契约（`design/0078`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，仅包含纯类型重导出与无副作用的协议归一化函数，
 * 不引入 Node、Electron 或 DOM 运行时依赖。
 *
 * @packageDocumentation
 */

import type { PluginUiEffectNoticeDto, PluginUiNavigateTargetDto } from './plugin/view';

// ==============================
// 导出通知 DTO 与协议归一化函数
// ==============================

/** 守护进程推送的插件 UI 副作用通知 DTO 类型别名。 */
export type PluginUiEffectNotice = PluginUiEffectNoticeDto;

export type { PluginUiEffectNoticeDto, PluginUiNavigateTargetDto };

export {
  normalizePluginUiEffectNotice,
  normalizePluginUiNavigateTarget,
} from './plugin/normalizers';
