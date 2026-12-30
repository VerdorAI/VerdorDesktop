/**
 * `[Renderer]` 设置悬浮大卡片「快捷键」独立可编辑分页。
 *
 * @remarks
 * - 按「工作台导航 / 对话与编辑 / 系统控制」三组组织全部快捷键；
 * - 支持顶部中英双语关键字筛选、点击任意键帽实时录制自定义组合键（接入 {@link useSettingsInnerEscape}
 *   确保录键期间按 `Escape` 优先退出录键而非误关设置模态窗）、冲突检测微标、单条还原与一键恢复全部默认；
 * - 自定义键位通过 `useUiStore.setCustomKeybinding` 实时持久化至本地并同步生效于 `WorkbenchShell`。
 */

import * as React from 'react';
import { RotateCcw, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  ASK_QUESTION_SKIP_SHORTCUT_ID,
  DEFAULT_ASK_QUESTION_SKIP_COMBO,
  DEFAULT_OPEN_TASK_MANAGER_COMBO,
  formatKeybindingTokens,
  isMacPlatform,
  OPEN_TASK_MANAGER_SHORTCUT_ID,
  serializeKeyboardEventCombo,
} from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';
import { SettingsGroupCard, SettingsSectionDivider } from '../components/SettingRow';
import { defaultSettingsT, type SettingsTranslator } from '../searchIndex';

// ==============================
// 导出属性契约与动态快捷键清单工厂
// ==============================

/** {@link ShortcutsSection} 组件属性。 */
export interface ShortcutsSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

/** 快捷键语义分组标识。 */
export type ShortcutGroupId = 'navigation' | 'editing' | 'system';

/** 单组快捷键元数据。 */
export interface ShortcutGroupMeta {
  readonly id: ShortcutGroupId;
  readonly title: string;
}

/** 单条可配置快捷键条目元数据。 */
export interface EditableShortcutItem {
  readonly id: string;
  readonly group: ShortcutGroupId;
  readonly label: string;
  readonly description: string;
  readonly defaultCombo: string;
  /** 是否允许用户重新录制（例如全局 `Escape` 退栈固定为系统级默认键）。 */
  readonly editable: boolean;
  /** 中英双语检索关键词，支持在任意语言界面下跨语种筛选。 */
  readonly keywords?: readonly string[];
}

interface ShortcutBlueprint {
  readonly id: string;
  readonly group: ShortcutGroupId;
  readonly defaultCombo: string;
  readonly editable: boolean;
}

const SHORTCUT_GROUP_IDS: readonly ShortcutGroupId[] = Object.freeze([
  'navigation',
  'editing',
  'system',
]);

const SHORTCUT_BLUEPRINTS: readonly ShortcutBlueprint[] = Object.freeze([
  { id: 'command-palette', group: 'navigation', defaultCombo: 'mod+k', editable: true },
  { id: 'open-settings', group: 'navigation', defaultCombo: 'mod+,', editable: true },
  { id: 'toggle-sidebar', group: 'navigation', defaultCombo: 'mod+\\', editable: true },
  { id: 'toggle-right-panel', group: 'navigation', defaultCombo: 'mod+.', editable: true },
  { id: 'new-session', group: 'editing', defaultCombo: 'mod+n', editable: true },
  { id: 'archive-session', group: 'editing', defaultCombo: 'mod+shift+a', editable: true },
  {
    id: ASK_QUESTION_SKIP_SHORTCUT_ID,
    group: 'editing',
    defaultCombo: DEFAULT_ASK_QUESTION_SKIP_COMBO,
    editable: true,
  },
  { id: 'send-message', group: 'editing', defaultCombo: 'mod+enter', editable: false },
  { id: 'dismiss-overlay', group: 'system', defaultCombo: 'escape', editable: false },
  {
    id: OPEN_TASK_MANAGER_SHORTCUT_ID,
    group: 'system',
    defaultCombo: DEFAULT_OPEN_TASK_MANAGER_COMBO,
    editable: true,
  },
  { id: 'quit-app', group: 'system', defaultCombo: 'mod+q', editable: false },
]);

/**
 * 动态生成快捷键语义分组元数据清单。
 */
export function getShortcutGroups(
  t: SettingsTranslator = defaultSettingsT,
): readonly ShortcutGroupMeta[] {
  return SHORTCUT_GROUP_IDS.map((id) => ({
    id,
    title: t(`sections.shortcuts.groups.${id}`),
  }));
}

/**
 * 动态生成全工作台可配置快捷键定义清单（附带中英双语检索关键词）。
 */
export function getEditableShortcuts(
  t: SettingsTranslator = defaultSettingsT,
): readonly EditableShortcutItem[] {
  return SHORTCUT_BLUEPRINTS.map((item) => {
    const rawKeywords = t(`sections.shortcuts.items.${item.id}.keywords`);
    return {
      id: item.id,
      group: item.group,
      label: t(`sections.shortcuts.items.${item.id}.label`),
      description: t(`sections.shortcuts.items.${item.id}.description`),
      defaultCombo: item.defaultCombo,
      editable: item.editable,
      keywords: rawKeywords.split(/\s+/).filter(Boolean),
    };
  });
}

/** 向后兼容的全工作台默认快捷键静态快照（组件渲染请优先使用 {@link getEditableShortcuts}）。 */
export const DEFAULT_EDITABLE_SHORTCUTS: readonly EditableShortcutItem[] = getEditableShortcuts();

// ==============================
// 导出独立快捷键设置分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「快捷键」独立可编辑分页。
 */
export const ShortcutsSection: React.FC<ShortcutsSectionProps> = ({ focusRowId }) => {
  const { t } = useAppTranslation('settings');
  const customKeybindings = useUiStore((s) => s.customKeybindings);
  const setCustomKeybinding = useUiStore((s) => s.setCustomKeybinding);
  const resetCustomKeybinding = useUiStore((s) => s.resetCustomKeybinding);
  const resetAllCustomKeybindings = useUiStore((s) => s.resetAllCustomKeybindings);
  const pushToast = useUiStore((s) => s.pushToast);

  const [filterQuery, setFilterQuery] = React.useState('');
  const [recordingId, setRecordingId] = React.useState<string | null>(null);

  const mac = isMacPlatform();
  const shortcutGroups = React.useMemo(() => getShortcutGroups(t), [t]);
  const editableShortcuts = React.useMemo(() => getEditableShortcuts(t), [t]);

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

      const target = editableShortcuts.find((item) => item.id === recordingId);
      if (target && combo === target.defaultCombo) {
        resetCustomKeybinding(recordingId);
      } else {
        setCustomKeybinding(recordingId, combo);
      }
      setRecordingId(null);
      pushToast(
        t('sections.shortcuts.updatedToast', {
          label: target?.label ?? t('sections.shortcuts.fallbackLabel'),
        }),
      );
    };

    window.addEventListener('keydown', handleRecordKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleRecordKeyDown, true);
    };
  }, [editableShortcuts, mac, pushToast, recordingId, resetCustomKeybinding, setCustomKeybinding, t]);

  const resolvedCombos = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const item of editableShortcuts) {
      map.set(item.id, customKeybindings[item.id] || item.defaultCombo);
    }
    return map;
  }, [customKeybindings, editableShortcuts]);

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
      editableShortcuts.filter(
        (item) =>
          Boolean(customKeybindings[item.id]) &&
          customKeybindings[item.id] !== item.defaultCombo,
      ).length,
    [customKeybindings, editableShortcuts],
  );

  const keywordTokens = filterQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);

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
            placeholder={t('sections.shortcuts.filterPlaceholder')}
            aria-label={t('sections.shortcuts.filterAriaLabel')}
            data-slot="settings-shortcuts-filter"
            className="h-8 w-full rounded-lg border border-input/85 bg-background/75 pr-7 pl-8 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 select-text tx-fast hover:border-input focus:border-primary/65 focus:bg-background focus:outline-none"
          />
          {filterQuery ? (
            <button
              type="button"
              aria-label={t('sections.shortcuts.clearFilterAriaLabel')}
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
              {t('sections.shortcuts.modifiedCount', { count: modifiedCount })}
            </StatusMicroBadge>
          ) : (
            <StatusMicroBadge tone="muted">
              {mac
                ? t('sections.shortcuts.macDefaultScheme')
                : t('sections.shortcuts.systemDefaultScheme')}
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
              pushToast(t('sections.shortcuts.resetAllToast'));
            }}
            className="h-7 shrink-0 gap-1.5 px-2.5 text-[12px]"
          >
            <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('sections.shortcuts.resetAllButton')}</span>
          </Button>
        </div>
      </div>

      {/* 按三组渲染快捷键卡片，组间以纸墨细线分隔 */}
      {shortcutGroups
        .map((group) => {
          const items = editableShortcuts.filter((item) => {
            if (item.group !== group.id) return false;
            if (keywordTokens.length === 0) return true;
            const combo = resolvedCombos.get(item.id) ?? item.defaultCombo;
            const tokens = formatKeybindingTokens(combo, mac).join(' ');
            const haystack = [
              item.label,
              item.description,
              combo,
              tokens,
              group.title,
              ...(item.keywords ?? []),
            ]
              .join(' ')
              .toLowerCase();
            return keywordTokens.every((tok) => haystack.includes(tok));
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
                  {t('sections.shortcuts.groupCount', { count: items.length })}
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
                          <span className="truncate">{item.label}</span>
                          {isConflict ? (
                            <StatusMicroBadge tone="amber" data-slot="settings-shortcut-conflict">
                              {t('sections.shortcuts.conflictBadge')}
                            </StatusMicroBadge>
                          ) : isModified ? (
                            <StatusMicroBadge tone="primary" data-slot="settings-shortcut-modified">
                              {t('sections.shortcuts.modifiedBadge')}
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
                            aria-label={t('sections.shortcuts.resetItemAriaLabel', {
                              label: item.label,
                            })}
                            title={t('sections.shortcuts.resetItemTitle')}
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
                            aria-label={t('sections.shortcuts.recordItemAriaLabel', {
                              label: item.label,
                            })}
                            title={t('sections.shortcuts.recordItemTitle')}
                            onClick={() => setRecordingId(isRecording ? null : item.id)}
                            className={cn(
                              'inline-flex h-7 items-center gap-1 rounded-md border px-2 tx-fast cursor-pointer',
                              isRecording
                                ? 'border-emphasis bg-emphasis/12 text-emphasis ring-2 ring-emphasis/20'
                                : isConflict
                                  ? 'border-[var(--verdor-amber)]/50 bg-[var(--verdor-amber)]/10'
                                  : 'border-border bg-background hover:border-input hover:bg-accent/70',
                            )}
                          >
                            {isRecording ? (
                              <span className="px-1 text-[11.5px] font-medium text-emphasis">
                                {t('sections.shortcuts.recordingPrompt')}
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
                            aria-label={t('sections.shortcuts.fixedAriaLabel', {
                              label: item.label,
                            })}
                            title={t('sections.shortcuts.fixedTitle')}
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
