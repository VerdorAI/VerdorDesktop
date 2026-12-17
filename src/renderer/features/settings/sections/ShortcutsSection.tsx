/**
 * `[Renderer]` 设置悬浮大卡片「快捷键」独立可编辑分页。
 *
 * @remarks
 * - 按「工作台导航 / 对话与编辑 / 系统控制」三组组织全部快捷键；
 * - 支持顶部关键字筛选、点击任意键帽实时录制自定义组合键（接入 {@link useSettingsInnerEscape}
 *   确保录键期间按 `Escape` 优先退出录键而非误关设置模态窗）、冲突检测微标、单条还原与一键恢复全部默认；
 * - 自定义键位通过 `useUiStore.setCustomKeybinding` 实时持久化至本地并同步生效于 `WorkbenchShell`。
 */

import * as React from 'react';
import { RotateCcw, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import {
  formatKeybindingTokens,
  isMacPlatform,
  serializeKeyboardEventCombo,
} from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';
import { SettingsGroupCard, SettingsSectionDivider } from '../components/SettingRow';

// ==============================
// 导出属性契约与默认快捷键清单
// ==============================

/** {@link ShortcutsSection} 组件属性。 */
export interface ShortcutsSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

/** 快捷键语义分组标识。 */
export type ShortcutGroupId = 'navigation' | 'editing' | 'system';

/** 单条可配置快捷键条目元数据。 */
export interface EditableShortcutItem {
  readonly id: string;
  readonly group: ShortcutGroupId;
  readonly label: string;
  readonly description: string;
  readonly defaultCombo: string;
  /** 是否允许用户重新录制（例如全局 `Escape` 退栈固定为系统级默认键）。 */
  readonly editable: boolean;
}

const SHORTCUT_GROUPS: ReadonlyArray<{
  readonly id: ShortcutGroupId;
  readonly title: string;
}> = Object.freeze([
  { id: 'navigation', title: '工作台导航' },
  { id: 'editing', title: '对话与编辑' },
  { id: 'system', title: '系统控制' },
]);

/** 全工作台默认快捷键定义清单。 */
export const DEFAULT_EDITABLE_SHORTCUTS: readonly EditableShortcutItem[] = Object.freeze([
  {
    id: 'command-palette',
    group: 'navigation',
    label: '打开全局命令面板',
    description: '快速检索指令、切换会话或按需呼出系统诊断',
    defaultCombo: 'mod+k',
    editable: true,
  },
  {
    id: 'open-settings',
    group: 'navigation',
    label: '打开设置',
    description: '随时切入幽篁全页设置，保留当前对话现场',
    defaultCombo: 'mod+,',
    editable: true,
  },
  {
    id: 'toggle-sidebar',
    group: 'navigation',
    label: '切换左侧边栏',
    description: '展开或收起左侧对话导航栏，专注主阅读区',
    defaultCombo: 'mod+\\',
    editable: true,
  },
  {
    id: 'toggle-right-panel',
    group: 'navigation',
    label: '切换右侧协作面板',
    description: '展开或收起右侧文件、Git、终端与浏览器协作区',
    defaultCombo: 'mod+.',
    editable: true,
  },
  {
    id: 'new-session',
    group: 'editing',
    label: '新建对话',
    description: '进入新对话草稿并选择关联项目文件夹',
    defaultCombo: 'mod+n',
    editable: true,
  },
  {
    id: 'archive-session',
    group: 'editing',
    label: '归档当前对话',
    description: '将当前对话收纳至已归档清单，随时可从「对话与隐私」恢复',
    defaultCombo: 'mod+shift+a',
    editable: true,
  },
  {
    id: 'send-message',
    group: 'editing',
    label: '发送消息',
    description: '在输入舱提交当前对话草稿与行内引用',
    defaultCombo: 'mod+enter',
    editable: false,
  },
  {
    id: 'dismiss-overlay',
    group: 'system',
    label: '逐层关闭浮层',
    description: '按优先级依次关闭弹窗、确认框、设置页与侧滑层',
    defaultCombo: 'escape',
    editable: false,
  },
  {
    id: 'quit-app',
    group: 'system',
    label: '安全退出应用',
    description: '连按两次或持续长按确认退出，防止编码时误触关闭',
    defaultCombo: 'mod+q',
    editable: false,
  },
]);

// ==============================
// 导出独立快捷键设置分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「快捷键」独立可编辑分页。
 */
export const ShortcutsSection: React.FC<ShortcutsSectionProps> = ({ focusRowId }) => {
  const customKeybindings = useUiStore((s) => s.customKeybindings);
  const setCustomKeybinding = useUiStore((s) => s.setCustomKeybinding);
  const resetCustomKeybinding = useUiStore((s) => s.resetCustomKeybinding);
  const resetAllCustomKeybindings = useUiStore((s) => s.resetAllCustomKeybindings);
  const pushToast = useUiStore((s) => s.pushToast);

  const [filterQuery, setFilterQuery] = React.useState('');
  const [recordingId, setRecordingId] = React.useState<string | null>(null);

  const mac = isMacPlatform();

  // 录键期间注册高优先级内层 Escape 拦截，按 Esc 仅退出录键而不关闭设置弹窗
  useSettingsInnerEscape(recordingId !== null, () => {
    setRecordingId(null);
  });

  // 录键期间监听全局 keydown 捕获新组合键
  React.useEffect(() => {
    if (!recordingId || typeof window === 'undefined') return;

    const handleRecordKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setRecordingId(null);
        return;
      }
      const combo = serializeKeyboardEventCombo(event, mac);
      if (!combo) return;

      const target = DEFAULT_EDITABLE_SHORTCUTS.find((item) => item.id === recordingId);
      if (target && combo === target.defaultCombo) {
        resetCustomKeybinding(recordingId);
      } else {
        setCustomKeybinding(recordingId, combo);
      }
      setRecordingId(null);
      pushToast(`已更新「${target?.label ?? '快捷键'}」键位`);
    };

    window.addEventListener('keydown', handleRecordKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleRecordKeyDown, true);
    };
  }, [mac, pushToast, recordingId, resetCustomKeybinding, setCustomKeybinding]);

  const resolvedCombos = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const item of DEFAULT_EDITABLE_SHORTCUTS) {
      map.set(item.id, customKeybindings[item.id] || item.defaultCombo);
    }
    return map;
  }, [customKeybindings]);

  const comboFrequency = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const combo of resolvedCombos.values()) {
      const normalized = combo.toLowerCase();
      if (!normalized || normalized === 'escape') continue;
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    }
    return counts;
  }, [resolvedCombos]);

  const modifiedCount = React.useMemo(
    () =>
      DEFAULT_EDITABLE_SHORTCUTS.filter(
        (item) =>
          Boolean(customKeybindings[item.id]) &&
          customKeybindings[item.id] !== item.defaultCombo,
      ).length,
    [customKeybindings],
  );

  const keyword = filterQuery.trim().toLowerCase();

  return (
    <div
      data-slot="settings-section-shortcuts"
      data-settings-row-id="settings-row-shortcuts"
      className={cn(
        'flex flex-col gap-6 select-none',
        focusRowId === 'settings-row-shortcuts' && 'settings-row-focus-pulse rounded-lg',
      )}
    >
      {/* 顶部筛选与批量还原栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative flex min-w-[200px] max-w-[320px] flex-1 items-center">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="筛选操作或按键…"
            aria-label="筛选快捷键"
            data-slot="settings-shortcuts-filter"
            className="h-8 w-full rounded-lg border border-input/85 bg-background/75 pr-7 pl-8 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 select-text tx-fast hover:border-input focus:border-primary/65 focus:bg-background focus:outline-none"
          />
          {filterQuery ? (
            <button
              type="button"
              aria-label="清空快捷键筛选"
              onClick={() => setFilterQuery('')}
              className="absolute right-1.5 inline-flex size-5 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {modifiedCount > 0 ? (
            <StatusMicroBadge tone="primary" data-slot="settings-shortcuts-modified-count">
              已自定义 {modifiedCount} 项
            </StatusMicroBadge>
          ) : (
            <StatusMicroBadge tone="muted">
              {mac ? 'macOS 默认方案' : '系统默认方案'}
            </StatusMicroBadge>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={modifiedCount === 0}
            data-slot="settings-shortcuts-reset-all"
            onClick={() => {
              resetAllCustomKeybindings();
              setRecordingId(null);
              pushToast('已恢复全部默认快捷键');
            }}
            className="h-7 gap-1.5 px-2.5 text-[12px]"
          >
            <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>恢复全部默认</span>
          </Button>
        </div>
      </div>

      {/* 按三组渲染快捷键卡片，组间以纸墨细线分隔 */}
      {SHORTCUT_GROUPS.map((group) => {
        const items = DEFAULT_EDITABLE_SHORTCUTS.filter((item) => {
          if (item.group !== group.id) return false;
          if (!keyword) return true;
          const combo = resolvedCombos.get(item.id) ?? item.defaultCombo;
          const tokens = formatKeybindingTokens(combo, mac).join(' ');
          return `${item.label} ${item.description} ${combo} ${tokens}`
            .toLowerCase()
            .includes(keyword);
        });
        return { group, items };
      })
        .filter(({ items }) => items.length > 0)
        .map(({ group, items }, groupIndex) => (
          <React.Fragment key={group.id}>
            {groupIndex > 0 ? <SettingsSectionDivider /> : null}
            <SettingsGroupCard
              dataSlot={group.id === 'navigation' ? 'settings-shortcuts-card' : undefined}
              title={group.title}
              headerRight={
                <StatusMicroBadge tone="muted" className="tabular">
                  {items.length} 项
                </StatusMicroBadge>
              }
            >
            <div className="space-y-0.5">
              {items.map((item) => {
                const combo = resolvedCombos.get(item.id) ?? item.defaultCombo;
                const tokens = formatKeybindingTokens(combo, mac);
                const isModified =
                  Boolean(customKeybindings[item.id]) &&
                  customKeybindings[item.id] !== item.defaultCombo;
                const isRecording = recordingId === item.id;
                const isConflict =
                  combo.toLowerCase() !== 'escape' &&
                  (comboFrequency.get(combo.toLowerCase()) ?? 0) > 1;

                return (
                  <div
                    key={item.id}
                    data-slot={`settings-shortcut-${item.id}`}
                    data-recording={isRecording ? 'true' : undefined}
                    data-settings-inner-escape={isRecording ? 'true' : undefined}
                    className="-mx-3 flex min-h-[60px] flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-lg px-3 py-2.5 tx-fast hover:bg-accent/40"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[14px] font-medium leading-5 text-foreground">
                        <span>{item.label}</span>
                        {isConflict ? (
                          <StatusMicroBadge tone="amber" data-slot="settings-shortcut-conflict">
                            键位冲突
                          </StatusMicroBadge>
                        ) : isModified ? (
                          <StatusMicroBadge tone="primary" data-slot="settings-shortcut-modified">
                            已修改
                          </StatusMicroBadge>
                        ) : null}
                      </div>
                      <div className="mt-1 text-[13px] leading-5 text-muted-foreground">
                        {item.description}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {isModified ? (
                        <button
                          type="button"
                          data-slot={`settings-shortcut-reset-${item.id}`}
                          aria-label={`恢复「${item.label}」默认键位`}
                          title="恢复默认键位"
                          onClick={() => {
                            resetCustomKeybinding(item.id);
                            if (isRecording) setRecordingId(null);
                          }}
                          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                        >
                          <RotateCcw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      ) : null}

                      {item.editable ? (
                        <button
                          type="button"
                          data-slot={`settings-shortcut-record-${item.id}`}
                          aria-label={`修改「${item.label}」快捷键`}
                          title="点击后按下新组合键（Esc 取消）"
                          onClick={() => setRecordingId(isRecording ? null : item.id)}
                          className={cn(
                            'inline-flex h-7 items-center gap-1 rounded-md border px-2 tx-fast cursor-pointer',
                            isRecording
                              ? 'border-primary bg-primary/12 text-primary ring-2 ring-primary/20'
                              : isConflict
                                ? 'border-[var(--verdor-amber)]/50 bg-[var(--verdor-amber)]/10'
                                : 'border-border bg-background hover:border-input hover:bg-accent/70',
                          )}
                        >
                          {isRecording ? (
                            <span className="px-1 text-[11.5px] font-medium text-primary">
                              按下新组合键…
                            </span>
                          ) : (
                            tokens.map((tok, idx) => (
                              <kbd
                                key={`${item.id}-${idx}`}
                                className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-sm border border-border bg-card px-1.5 font-mono text-[11px] font-medium text-foreground shadow-2xs"
                              >
                                {tok}
                              </kbd>
                            ))
                          )}
                        </button>
                      ) : (
                        <span
                          aria-label={`${item.label}：系统固定快捷键`}
                          title="系统内置快捷键"
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-border/70 bg-muted/40 px-2 opacity-85"
                        >
                          {tokens.map((tok, idx) => (
                            <kbd
                              key={`${item.id}-${idx}`}
                              className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-sm border border-border/80 bg-card/85 px-1.5 font-mono text-[11px] font-medium text-muted-foreground"
                            >
                              {tok}
                            </kbd>
                          ))}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </SettingsGroupCard>
          </React.Fragment>
        ))}
    </div>
  );
};
ShortcutsSection.displayName = 'ShortcutsSection';
