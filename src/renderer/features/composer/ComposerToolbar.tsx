import * as React from 'react';
import {
  AlertTriangle,
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  CornerDownRight,
  Slash,
  Square,
  Zap,
} from 'lucide-react';
import type { HarnessInfo__Output, HarnessKind } from '@shared/types/index';
import { HarnessBrandIcon } from '@/components/icons/index';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PromptInputAction, PromptInputActions } from '@/components/ui/prompt-input';
import type { HarnessCapabilitySummary } from '@/entities/harness/capabilities';
import { cn } from '@/lib/utils';
import { toHarnessIconKind, type RunningSubmitMode } from './composerTriggers';

// ==============================
// 导出属性契约与底部工具栏组件
// ==============================

/**
 * {@link ComposerToolbar} 组件的输入属性。
 *
 * @internal
 */
export interface ComposerToolbarProps {
  /** 是否处于断连状态；断连时禁用触发按钮并阻断提交。 */
  isDisconnected: boolean;
  /** `@mention` 弹窗当前是否展开，用于高亮左侧 `@` 触发按钮。 */
  mentionOpen: boolean;
  /** `/slash` 弹窗当前是否展开，用于高亮左侧 `/` 触发按钮。 */
  slashOpen: boolean;
  /** 活跃对话轮次是否正在执行，用于显隐 Steer/FollowUp 切换器与中断停止按钮。 */
  isTurnRunning: boolean;
  /** 当前选择的运行态提交模式（`'steer'` 插队或 `'follow_up'` 排队）。 */
  runningMode: RunningSubmitMode;
  /** 当前运行态模式下是否允许发送指令（支持目标模式或输入为 `/` 命令时为 `true`）。 */
  canSendRunning: boolean;
  /** 当前节点/会话解析出的 Harness 能力汇总与降级提示。 */
  capabilitySummary: HarnessCapabilitySummary;
  /** 点击左侧 `@` 或 `/` 快捷按钮时触发，由外层 `ComposerBar` 控制输入文本与光标焦点。 */
  onTriggerButton: (kind: 'mention' | 'slash') => void;
  /** 点击运行态 `Steer` / `FollowUp` 切换胶囊时触发。 */
  onToggleRunningMode: () => void;
  /** 是否允许切换 Harness 引擎（仅未创建正式会话且节点存在可用列表时为 `true`）。 */
  canSwitchHarness: boolean;
  /** 当前已探测到的节点 Harness 列表。 */
  harnesses: readonly HarnessInfo__Output[];
  /** 当前选定或会话绑定的 Harness 类型标识。 */
  effectiveHarnessKind: HarnessKind;
  /** 在草稿模式下从弹出菜单选中某个可用 Harness 时的回调。 */
  onSelectHarness: (kind: HarnessKind) => void;
  /** 是否正处于中断请求发送中（用于锁定中断按钮防止连点）。 */
  interrupting: boolean;
  /** 点击红色停止/中断按钮时的回调。 */
  onInterrupt: () => void;
  /** 主发送按钮是否禁用（如输入为空、发送中、断连或能力受限）。 */
  submitDisabled: boolean;
  /** 点击主发送按钮提交提示词时的回调。 */
  onSubmit: () => void;
}

/**
 * `[Renderer]` 渲染输入容器底部的左右工具控制栏与 Harness 能力边界弹出菜单。
 *
 * @remarks
 * 内部托管 Harness 弹出面板开关状态 `harnessMenuOpen` 以减少外层状态噪点；
 * 所有操作按钮均通过 `PromptInputAction` 封装悬停提示，且所有高风险/异步按钮在发送中
 * 或能力不支持时遵循诚实置灰与理由提示契约。
 *
 * @param props - 组件属性，参见 {@link ComposerToolbarProps}
 * @returns 底部动作条组件节点
 * @internal
 */
export function ComposerToolbar({
  isDisconnected,
  mentionOpen,
  slashOpen,
  isTurnRunning,
  runningMode,
  canSendRunning,
  capabilitySummary,
  onTriggerButton,
  onToggleRunningMode,
  canSwitchHarness,
  harnesses,
  effectiveHarnessKind,
  onSelectHarness,
  interrupting,
  onInterrupt,
  submitDisabled,
  onSubmit,
}: ComposerToolbarProps) {
  const [harnessMenuOpen, setHarnessMenuOpen] = React.useState(false);

  return (
    <PromptInputActions>
      {/* 左侧控制组：@mention、/slash 快捷触发与运行态 Steer/FollowUp 切换 */}
      <div className="flex min-w-0 items-center gap-1">
        <PromptInputAction tooltip="引用工作区文件 (@)">
          <button
            type="button"
            onClick={() => onTriggerButton('mention')}
            disabled={isDisconnected}
            aria-label="引用文件"
            className={cn(
              'flex size-8 items-center justify-center rounded-lg text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45',
              mentionOpen && 'bg-accent text-foreground',
            )}
          >
            <AtSign className="size-4" strokeWidth={1.75} />
          </button>
        </PromptInputAction>

        <PromptInputAction tooltip="Slash 命令 (/)">
          <button
            type="button"
            onClick={() => onTriggerButton('slash')}
            disabled={isDisconnected}
            aria-label="Slash 命令"
            className={cn(
              'flex size-8 items-center justify-center rounded-lg text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45',
              slashOpen && 'bg-accent text-foreground',
            )}
          >
            <Slash className="size-3.5" strokeWidth={1.75} />
          </button>
        </PromptInputAction>

        {isTurnRunning ? (
          <PromptInputAction
            tooltip={
              runningMode === 'steer'
                ? capabilitySummary.features.steer.reason ??
                  '点击切换为 FollowUp 追问排队'
                : capabilitySummary.features.followUp.reason ??
                  '点击切换为 Steer 实时插队'
            }
          >
            <button
              type="button"
              onClick={onToggleRunningMode}
              data-slot="composer-steer-toggle"
              className={cn(
                'ml-1 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] tx-fast cursor-pointer',
                canSendRunning
                  ? 'bg-secondary/80 text-foreground hover:bg-accent'
                  : 'bg-muted/60 text-muted-foreground opacity-65',
              )}
            >
              {runningMode === 'steer' ? (
                <>
                  <Zap className="size-3 text-primary" strokeWidth={1.75} />
                  <span>Steer 插队</span>
                </>
              ) : (
                <>
                  <CornerDownRight className="size-3 text-primary" strokeWidth={1.75} />
                  <span>FollowUp 排队</span>
                </>
              )}
              {!canSendRunning ? (
                <span className="text-[11px] text-amber">不支持</span>
              ) : null}
            </button>
          </PromptInputAction>
        ) : null}
      </div>

      {/* 右侧控制组：Harness 指示/切换、中断停止按钮与主发送按钮 */}
      <div className="flex shrink-0 items-center gap-2">
        <Popover open={harnessMenuOpen} onOpenChange={setHarnessMenuOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-slot="composer-harness-trigger"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              title={
                capabilitySummary.degradedNotices.length > 0
                  ? `存在 ${capabilitySummary.degradedNotices.length} 项能力降级，点击查看`
                  : capabilitySummary.displayName
              }
            >
              <HarnessBrandIcon kind={toHarnessIconKind(effectiveHarnessKind)} size={15} />
              <span className="max-w-[130px] truncate">{capabilitySummary.displayName}</span>
              {capabilitySummary.degradedNotices.length > 0 ? (
                <span
                  className="size-1.5 rounded-full bg-amber"
                  aria-label="存在能力降级提示"
                />
              ) : null}
              <ChevronDown className="size-3.5 opacity-75" strokeWidth={1.75} />
            </button>
          </PopoverTrigger>

          <PopoverContent align="end" side="top" className="w-76 p-2">
            <div className="px-2 py-1 text-[11.5px] font-medium text-muted-foreground">
              {canSwitchHarness ? '选择会话 Harness' : '当前会话 Harness 与能力边界'}
            </div>

            {harnesses.length > 0 ? (
              <div className="mt-1 space-y-0.5">
                {harnesses.map((h) => {
                  const isSelected = h.kind === effectiveHarnessKind;
                  const disabled = !canSwitchHarness || !h.available;
                  return (
                    <button
                      key={h.id || String(h.kind)}
                      type="button"
                      disabled={disabled && !isSelected}
                      onClick={() => {
                        if (!canSwitchHarness || !h.available) return;
                        onSelectHarness(h.kind as HarnessKind);
                        setHarnessMenuOpen(false);
                      }}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] tx-fast',
                        isSelected
                          ? 'bg-accent text-foreground'
                          : canSwitchHarness && h.available
                            ? 'cursor-pointer text-foreground hover:bg-accent/70'
                            : 'cursor-default opacity-55',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <HarnessBrandIcon kind={h.kind} size={16} />
                        <span className="truncate font-medium">
                          {h.displayName || h.id}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                        {!h.available ? '不可用' : h.version || ''}
                        {isSelected ? (
                          <Check className="size-3.5 text-primary" strokeWidth={1.75} />
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {capabilitySummary.degradedNotices.length > 0 ? (
              <div className="mt-2 border-t border-border/80 pt-2">
                <div className="mb-1 flex items-center gap-1.5 px-1 text-[11.5px] font-medium text-amber">
                  <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
                  <span>能力降级说明</span>
                </div>
                <ul className="space-y-1 px-1 text-[11.5px] leading-relaxed text-muted-foreground">
                  {capabilitySummary.degradedNotices.slice(0, 4).map((notice, i) => (
                    <li key={i}>· {notice}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="mt-2 border-t border-border/80 px-1 pt-2 text-[11.5px] text-muted-foreground">
                已支持全套幽篁原生能力（检查点、Steer/FollowUp、跨端审批）。
              </div>
            )}
          </PopoverContent>
        </Popover>

        {isTurnRunning ? (
          <PromptInputAction tooltip="中断当前轮次 (Esc)">
            <button
              type="button"
              onClick={onInterrupt}
              disabled={interrupting}
              aria-label="中断当前轮次"
              data-slot="composer-interrupt-btn"
              className="flex size-8 items-center justify-center rounded-xl border border-border bg-secondary text-foreground tx-fast cursor-pointer hover:bg-destructive/15 hover:text-destructive disabled:opacity-50"
            >
              <Square className="size-3.5 fill-current" strokeWidth={1.75} />
            </button>
          </PromptInputAction>
        ) : null}

        <PromptInputAction
          tooltip={
            isTurnRunning
              ? runningMode === 'steer'
                ? '发送 Steer 插队指令 (Enter)'
                : '加入 FollowUp 队列 (Enter)'
              : '发送消息 (Enter)'
          }
        >
          <button
            type="button"
            onClick={onSubmit}
            disabled={submitDisabled}
            aria-label="发送"
            data-slot="composer-send-btn"
            className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground tx-fast cursor-pointer hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
          >
            <ArrowUp className="size-4" strokeWidth={1.75} />
          </button>
        </PromptInputAction>
      </div>
    </PromptInputActions>
  );
}
