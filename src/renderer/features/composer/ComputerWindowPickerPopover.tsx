/**
 * `[Renderer]` 对话输入栏「本轮使用电脑」单窗口手动授权选择浮层（`spec/0007` · `spec/0008`）。
 *
 * @remarks
 * 采用无头一体式浮层（`p-1.5` 单表面、内嵌 `PopoverSearchRow`、零机械分隔线），
 * 仅列出本地非最小化应用窗口并清晰告知读取范围，必须由用户主动选中窗口并点击确认后才锁定至本轮发送。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { Check, Laptop, RefreshCw, X } from 'lucide-react';
import type {
  ComputerArmedWindowSelection,
  ComputerEligibleWindow,
} from '@shared/types/computer';
import {
  PopoverEmptyState,
  PopoverSearchRow,
} from '@/components/ui/headless-popover';
import { cn } from '@/lib/utils';

// ==============================
// 导出单窗口授权选择器属性、展开门控与组件
// ==============================

const MIN_ELIGIBLE_EXPANDED_WIDTH = 120;
const MIN_ELIGIBLE_EXPANDED_HEIGHT = 80;

/** 判断候选应用窗口是否已完全展开，未展开或最小化窗口禁止选择与触发控制。 */
export function isEligibleWindowExpanded(win: ComputerEligibleWindow): boolean {
  if (win.isMinimized) return false;
  if (!win.bounds) return true;
  return (
    Number.isFinite(win.bounds.width) &&
    Number.isFinite(win.bounds.height) &&
    win.bounds.width >= MIN_ELIGIBLE_EXPANDED_WIDTH &&
    win.bounds.height >= MIN_ELIGIBLE_EXPANDED_HEIGHT
  );
}

export interface ComputerWindowPickerPopoverProps {
  /** 输入栏当前模式：欢迎态向下弹出，对话态向上弹出。 */
  readonly mode: 'welcome' | 'chat';
  /** 是否禁用交互（断连或提交中）。 */
  readonly disabled?: boolean;
  /** 可选应用窗口列表。 */
  readonly windows: readonly ComputerEligibleWindow[];
  /** 是否正在刷新窗口列表。 */
  readonly loadingWindows?: boolean;
  /** 读取窗口列表失败提示。 */
  readonly windowsError?: string | null;
  /** 当前会话已预先锁定的目标窗口（如有）。 */
  readonly armedSelection: ComputerArmedWindowSelection | null;
  /** 主动刷新窗口列表回调。 */
  readonly onRefreshWindows: () => void;
  /** 确认在本轮授权读取/操作指定窗口。 */
  readonly onArmWindow: (window: ComputerEligibleWindow) => void | Promise<void>;
  /** 清除已预先锁定的目标窗口。 */
  readonly onClearArmedWindow: () => void | Promise<void>;
}

/**
 * `[Renderer]` 对话输入栏「本轮使用电脑」浮层内部列表与授权声明内容体。
 */
export interface ComputerWindowPickerContentProps {
  readonly query: string;
  readonly onQueryChange: (nextQuery: string) => void;
  readonly windows: readonly ComputerEligibleWindow[];
  readonly filteredWindows: readonly ComputerEligibleWindow[];
  readonly loadingWindows?: boolean;
  readonly windowsError?: string | null;
  readonly selectedTargetId: string | null;
  readonly confirming?: boolean;
  readonly onSelectTargetId: (targetId: string) => void;
  readonly onRefreshWindows: () => void;
  readonly onCancel: () => void;
  readonly onConfirmArm: () => void;
}

export const ComputerWindowPickerContent: React.FC<ComputerWindowPickerContentProps> = ({
  query,
  onQueryChange,
  windows,
  filteredWindows,
  loadingWindows = false,
  windowsError = null,
  selectedTargetId,
  confirming = false,
  onSelectTargetId,
  onRefreshWindows,
  onCancel,
  onConfirmArm,
}) => (
  <>
    <PopoverSearchRow
      value={query}
      onChange={onQueryChange}
      placeholder="筛选应用或窗口标题"
      ariaLabel="筛选可用应用窗口"
      inputDataSlot="computer-window-search-input"
      trailingSlot={
        <button
          type="button"
          data-slot="computer-window-refresh"
          disabled={loadingWindows}
          onClick={onRefreshWindows}
          aria-label="刷新窗口列表"
          title="刷新当前打开的应用窗口"
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw
            className={cn('size-3.5', loadingWindows && 'spin-slow')}
            strokeWidth={1.75}
          />
        </button>
      }
    />

    <div
      role="listbox"
      aria-label="可选应用窗口"
      className="mt-1 max-h-52 space-y-0.5 overflow-y-auto"
    >
      {loadingWindows && windows.length === 0 ? (
        <PopoverEmptyState
          dataSlot="computer-window-loading"
          title="正在读取当前打开的窗口…"
          description="仅展示本机处于显示状态的应用窗口"
        />
      ) : filteredWindows.length === 0 ? (
        <PopoverEmptyState
          dataSlot="computer-window-empty"
          title={
            windowsError
              ? '无法读取应用窗口'
              : query.trim()
                ? '未找到匹配的应用窗口'
                : '暂无可授权的应用窗口'
          }
          description={
            windowsError ||
            '请先打开并展开需要协助的应用窗口，再点击右上角刷新'
          }
        />
      ) : (
        filteredWindows.map((win) => {
          const expanded = isEligibleWindowExpanded(win);
          const selected = expanded && selectedTargetId === win.targetId;
          return (
            <button
              key={win.targetId}
              type="button"
              role="option"
              aria-selected={selected}
              disabled={!expanded}
              data-slot="computer-window-option"
              data-target-id={win.targetId}
              data-expanded={expanded ? 'true' : 'false'}
              onClick={() => {
                if (expanded) onSelectTargetId(win.targetId);
              }}
              className={cn(
                'flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left tx-fast focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/45',
                !expanded
                  ? 'cursor-not-allowed opacity-50'
                  : selected
                    ? 'cursor-pointer bg-primary/10 text-foreground'
                    : 'cursor-pointer text-foreground/90 hover:bg-accent/70',
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate font-medium text-foreground">
                    {win.appName}
                  </span>
                  {win.disambiguatorLabel ? (
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                      {win.disambiguatorLabel}
                    </span>
                  ) : null}
                  {!expanded ? (
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                      未展开
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                  {!expanded
                    ? `${win.windowTitle || '无标题窗口'} · 请先展开此窗口`
                    : win.windowTitle || '无标题窗口'}
                </span>
              </span>
              {selected ? (
                <Check
                  className="mt-0.5 size-3.5 shrink-0 text-primary"
                  strokeWidth={2}
                />
              ) : null}
            </button>
          );
        })
      )}
    </div>

    <div
      data-slot="computer-window-read-disclosure"
      className="mt-1.5 rounded-lg bg-muted/45 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground"
    >
      窗口内可读的文字会发给当前模型，可能进入会话记录
    </div>

    <div className="mt-1.5 flex items-center justify-end gap-1.5 px-0.5 pb-0.5">
      <button
        type="button"
        data-slot="computer-picker-cancel"
        onClick={onCancel}
        className="inline-flex h-7 items-center rounded-md px-2.5 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
      >
        取消
      </button>
      <button
        type="button"
        data-slot="computer-picker-confirm"
        disabled={!selectedTargetId || confirming}
        onClick={onConfirmArm}
        className="inline-flex h-7 items-center rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
      >
        允许本轮读取此窗口
      </button>
    </div>
  </>
);

/**
 * `[Renderer]` 对话输入栏「本轮使用电脑」触发按钮、已选窗口胶囊与无头选择浮层。
 */
export const ComputerWindowPickerPopover: React.FC<ComputerWindowPickerPopoverProps> = ({
  mode,
  disabled = false,
  windows,
  loadingWindows = false,
  windowsError = null,
  armedSelection,
  onRefreshWindows,
  onArmWindow,
  onClearArmedWindow,
}) => {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [candidateId, setCandidateId] = React.useState<string | null>(
    armedSelection?.targetId ?? null,
  );
  const [confirming, setConfirming] = React.useState(false);

  const popSide = mode === 'welcome' ? 'bottom' : 'top';

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      if (nextOpen) {
        setQuery('');
        setCandidateId(armedSelection?.targetId ?? null);
        onRefreshWindows();
      }
    },
    [armedSelection?.targetId, onRefreshWindows],
  );

  const filteredWindows = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return windows;
    return windows.filter(
      (item) =>
        item.appName.toLowerCase().includes(q) ||
        item.windowTitle.toLowerCase().includes(q) ||
        item.disambiguatorLabel.toLowerCase().includes(q),
    );
  }, [query, windows]);

  const selectedCandidate = React.useMemo(() => {
    const found =
      filteredWindows.find((item) => item.targetId === candidateId) ??
      windows.find((item) => item.targetId === candidateId) ??
      null;
    return found && isEligibleWindowExpanded(found) ? found : null;
  }, [candidateId, filteredWindows, windows]);

  const handleConfirmArm = React.useCallback(async () => {
    if (!selectedCandidate || confirming) return;
    setConfirming(true);
    try {
      await onArmWindow(selectedCandidate);
      setOpen(false);
    } finally {
      setConfirming(false);
    }
  }, [confirming, onArmWindow, selectedCandidate]);

  return (
    <div className="inline-flex items-center gap-1">
      <Popover.Root open={open} onOpenChange={handleOpenChange}>
        <Popover.Trigger
          type="button"
          disabled={disabled}
          data-slot="composer-computer-trigger"
          data-armed={armedSelection ? 'true' : 'false'}
          aria-label={
            armedSelection
              ? `本轮已指定电脑窗口：${armedSelection.appName}`
              : '本轮使用电脑'
          }
          title="在本轮手动指定一个已打开的应用窗口协助读取或操作"
          className={cn(
            'inline-flex h-7 max-w-[180px] items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-[11.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
            armedSelection
              ? 'border-primary/40 bg-primary/10 font-medium text-foreground hover:bg-primary/15'
              : 'border-border/80 bg-muted/40 text-foreground/85 hover:bg-accent hover:text-foreground',
            open && !armedSelection && 'border-primary/45 bg-accent text-foreground',
          )}
        >
          <Laptop
            className={cn(
              'size-3.5 shrink-0',
              armedSelection ? 'text-primary' : 'text-muted-foreground',
            )}
            strokeWidth={1.75}
          />
          <span className="truncate">
            {armedSelection ? armedSelection.appName : '本轮使用电脑'}
          </span>
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Positioner
            side={popSide}
            align="start"
            sideOffset={8}
            collisionPadding={12}
            className="z-[var(--z-popover)]"
          >
            <Popover.Popup
              data-slot="composer-computer-window-popover"
              className="composer-baseui-popup popover-glass w-[min(352px,calc(100vw-24px))] rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground outline-none select-none"
            >
              <ComputerWindowPickerContent
                query={query}
                onQueryChange={setQuery}
                windows={windows}
                filteredWindows={filteredWindows}
                loadingWindows={loadingWindows}
                windowsError={windowsError}
                selectedTargetId={selectedCandidate?.targetId ?? null}
                confirming={confirming}
                onSelectTargetId={setCandidateId}
                onRefreshWindows={onRefreshWindows}
                onCancel={() => setOpen(false)}
                onConfirmArm={() => void handleConfirmArm()}
              />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>

      {armedSelection ? (
        <span
          data-slot="composer-computer-armed-chip"
          className="inline-flex h-7 max-w-[190px] items-center gap-1 rounded-md bg-primary/10 px-2 text-[11px] font-medium text-foreground select-none"
        >
          <span className="truncate">
            {armedSelection.windowTitle || armedSelection.disambiguatorLabel}
          </span>
          <button
            type="button"
            disabled={disabled}
            data-slot="composer-computer-armed-clear"
            aria-label="取消本轮窗口授权"
            onClick={() => void onClearArmedWindow()}
            className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-primary/15 hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
          >
            <X className="size-3" strokeWidth={1.85} />
          </button>
        </span>
      ) : null}
    </div>
  );
};
ComputerWindowPickerPopover.displayName = 'ComputerWindowPickerPopover';
