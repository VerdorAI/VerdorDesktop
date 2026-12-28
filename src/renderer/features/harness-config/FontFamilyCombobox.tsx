/**
 * `[Renderer]` 设置页三域可搜索单滚动字体选择器组件（`design/0024`）。
 *
 * @remarks
 * - 基于 `@base-ui/react/popover` + `z-[var(--z-popover)]`，弹层开关同步维护
 *   `useUiStore.adjustPopoverOpenCount`，防止遮挡原生嵌入式浏览视图；
 * - 整个下拉面板仅保留唯一外层滚动容器，推荐预设与本机字体在同流内自然平铺，
 *   禁止嵌套双滚动条；超过 40 款本机字体时通过挂载在唯一滚动容器上的
 *   `@tanstack/react-virtual`（配合 `scrollMargin` 与 `initialRect`）按需虚拟渲染；
 * - 纯浏览器环境自动展示手势授权入口或手动输入字体名 + 实时可用性核验。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { useVirtualizer } from '@tanstack/react-virtual';
import { AlertCircle, Check, ChevronDown } from 'lucide-react';
import { sanitizeSystemFontFamily } from '@shared/font-sanitize';
import type { FontPreferenceValue } from '@shared/types/preferences';
import { PopoverSearchRow } from '@/components/ui/headless-popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  checkFontAvailability,
  discoverSystemFonts,
  findFontPreset,
  formatFontFamilyToken,
  getCachedSystemFonts,
  getPresetsForDomain,
  type FontDomain,
  type SystemFontEntry,
} from '@/lib/fonts';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出 Props 类型与字体选择器组件
// ==============================

/** {@link FontFamilyCombobox} 组件输入属性。 */
export interface FontFamilyComboboxProps {
  /** 所属字体语义域。 */
  readonly domain: FontDomain;
  /** 当前选中的持久化字体槽位值。 */
  readonly value: FontPreferenceValue;
  /** 选中新字体值时的回调。 */
  readonly onChange: (value: FontPreferenceValue) => void;
  /** 无障碍按钮标签。 */
  readonly ariaLabel: string;
  /** 稳定测试定位属性。 */
  readonly dataSlot?: string;
}

const VIRTUALIZE_THRESHOLD = 40;
const SYSTEM_ROW_HEIGHT = 34;

/**
 * `[Renderer]` 三域字体可搜索单滚动下拉选择器，按需虚拟化大批量本机字体并兼容纯浏览器环境授权探测。
 */
export function FontFamilyCombobox({
  domain,
  value,
  onChange,
  ariaLabel,
  dataSlot,
}: FontFamilyComboboxProps) {
  const { t, locale } = useAppTranslation('common');
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [systemFonts, setSystemFonts] = React.useState<readonly SystemFontEntry[]>(
    () => getCachedSystemFonts() ?? [],
  );
  const [loadingFonts, setLoadingFonts] = React.useState(false);
  const [discoveryState, setDiscoveryState] = React.useState<{
    readonly attempted: boolean;
    readonly supported: boolean;
    readonly permissionDenied: boolean;
  }>(() => ({
    attempted: Boolean(getCachedSystemFonts()),
    supported: true,
    permissionDenied: false,
  }));
  const [showOtherSystemFonts, setShowOtherSystemFonts] = React.useState(false);
  const [manualInput, setManualInput] = React.useState('');

  const countedRef = React.useRef(false);
  const mountedRef = React.useRef(true);
  const [scrollElement, setScrollElement] = React.useState<HTMLDivElement | null>(null);

  const canAutoEnumerate = getPlatformCapabilities().canAutoEnumerateLocalFonts;
  const presets = React.useMemo(() => getPresetsForDomain(domain), [domain]);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (countedRef.current) {
        countedRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  const syncPopoverCount = React.useCallback((nextOpen: boolean) => {
    if (nextOpen && !countedRef.current) {
      countedRef.current = true;
      useUiStore.getState().adjustPopoverOpenCount(1);
    } else if (!nextOpen && countedRef.current) {
      countedRef.current = false;
      useUiStore.getState().adjustPopoverOpenCount(-1);
    }
  }, []);

  const runDiscovery = React.useCallback(async (interactive: boolean) => {
    setLoadingFonts(true);
    try {
      const result = await discoverSystemFonts({ interactive });
      if (!mountedRef.current) return;
      setSystemFonts(result.fonts);
      setDiscoveryState({
        attempted: true,
        supported: result.supported,
        permissionDenied: result.permissionDenied,
      });
    } finally {
      if (mountedRef.current) {
        setLoadingFonts(false);
      }
    }
  }, []);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      syncPopoverCount(nextOpen);
      if (nextOpen) {
        setQuery('');
        const cached = getCachedSystemFonts();
        if (cached) {
          setSystemFonts(cached);
          setDiscoveryState({ attempted: true, supported: true, permissionDenied: false });
        } else if (canAutoEnumerate && !loadingFonts) {
          void runDiscovery(false);
        } else if (!canAutoEnumerate && !discoveryState.attempted) {
          // 纯浏览器环境先非侵入探测能力是否存在，不弹权限条
          void runDiscovery(false);
        }
      }
    },
    [canAutoEnumerate, discoveryState.attempted, loadingFonts, runDiscovery, syncPopoverCount],
  );

  const handleSelect = React.useCallback(
    (nextValue: FontPreferenceValue) => {
      onChange(nextValue);
      handleOpenChange(false);
    },
    [handleOpenChange, onChange],
  );

  const normalizedQuery = query.trim().toLowerCase();

  const defaultOption = React.useMemo<{
    readonly value: FontPreferenceValue;
    readonly label: string;
    readonly hint: string;
  }>(() => {
    if (domain === 'prose') {
      return {
        value: 'inherit-ui',
        label: t('fonts.followUi'),
        hint: t('fonts.followUiHint'),
      };
    }
    if (domain === 'code') {
      return {
        value: 'default',
        label: t('fonts.bundledJetBrains'),
        hint: t('fonts.bundledJetBrainsHint'),
      };
    }
    return {
      value: 'default',
      label: t('fonts.systemDefault'),
      hint: t('fonts.systemDefaultHint'),
    };
  }, [domain, t]);

  const showDefaultOption =
    !normalizedQuery ||
    defaultOption.label.toLowerCase().includes(normalizedQuery) ||
    defaultOption.hint.toLowerCase().includes(normalizedQuery);

  const filteredPresets = React.useMemo(() => {
    if (!normalizedQuery) return presets;
    return presets.filter(
      (item) =>
        item.label.toLowerCase().includes(normalizedQuery) ||
        item.hint.toLowerCase().includes(normalizedQuery) ||
        item.families.some((family) => family.toLowerCase().includes(normalizedQuery)),
    );
  }, [normalizedQuery, presets]);

  const { primarySystemFonts, secondarySystemFonts } = React.useMemo(() => {
    const matched = normalizedQuery
      ? systemFonts.filter((entry) => entry.family.toLowerCase().includes(normalizedQuery))
      : systemFonts;
    if (domain !== 'code') {
      return {
        primarySystemFonts: matched,
        secondarySystemFonts: [] as readonly SystemFontEntry[],
      };
    }
    const mono: SystemFontEntry[] = [];
    const nonMono: SystemFontEntry[] = [];
    for (const entry of matched) {
      if (entry.isMonospace) mono.push(entry);
      else nonMono.push(entry);
    }
    return {
      primarySystemFonts: mono,
      secondarySystemFonts: nonMono,
    };
  }, [domain, normalizedQuery, systemFonts]);

  const displayedSystemFonts = React.useMemo(() => {
    if (domain !== 'code') return primarySystemFonts;
    if (normalizedQuery || showOtherSystemFonts || primarySystemFonts.length === 0) {
      return [...primarySystemFonts, ...secondarySystemFonts];
    }
    return primarySystemFonts;
  }, [domain, normalizedQuery, primarySystemFonts, secondarySystemFonts, showOtherSystemFonts]);

  const shouldVirtualize = displayedSystemFonts.length > VIRTUALIZE_THRESHOLD;

  // 搜索词变更时将唯一列表容器滚回顶部，避免过滤结果停留在旧滚动偏移处
  React.useEffect(() => {
    if (scrollElement) {
      scrollElement.scrollTop = 0;
    }
  }, [normalizedQuery, scrollElement]);

  // 检测当前选中的本机字体在当前设备是否缺失
  const selectedSystemFamily = value.startsWith('system:') ? value.slice('system:'.length) : null;
  const isSelectedSystemMissing = React.useMemo(() => {
    if (!selectedSystemFamily) return false;
    if (systemFonts.length > 0) {
      return !systemFonts.some(
        (item) => item.family.toLowerCase() === selectedSystemFamily.toLowerCase(),
      );
    }
    return !checkFontAvailability(selectedSystemFamily);
  }, [selectedSystemFamily, systemFonts]);

  const triggerLabel = React.useMemo(
    () => formatCurrentFontLabel(domain, value, t),
    [domain, locale, t, value],
  );

  // 手动输入本机字体校验状态
  const trimmedManual = manualInput.trim();
  const sanitizedManual = trimmedManual ? sanitizeSystemFontFamily(trimmedManual) : null;
  const manualAvailable = React.useMemo(() => {
    if (!sanitizedManual) return false;
    if (systemFonts.length > 0) {
      return systemFonts.some(
        (item) => item.family.toLowerCase() === sanitizedManual.toLowerCase(),
      );
    }
    return checkFontAvailability(sanitizedManual);
  }, [sanitizedManual, systemFonts]);

  const showManualEntry =
    !discoveryState.supported ||
    discoveryState.permissionDenied ||
    (discoveryState.attempted && !loadingFonts && systemFonts.length === 0) ||
    (!canAutoEnumerate && systemFonts.length === 0);

  const systemSectionTitle =
    domain === 'code' &&
    !normalizedQuery &&
    !showOtherSystemFonts &&
    primarySystemFonts.length > 0
      ? t('fonts.systemMonoSection')
      : t('fonts.systemFontsSection');

  const renderSystemFontRow = (entry: SystemFontEntry) => {
    const optionValue = `system:${entry.family}` as FontPreferenceValue;
    const isActive = value === optionValue;
    const previewFamily = formatFontFamilyToken(entry.family);
    return (
      <button
        key={entry.family}
        type="button"
        role="option"
        aria-selected={isActive}
        data-slot="font-combobox-system-option"
        onClick={() => handleSelect(optionValue)}
        className={cn(
          'flex h-[34px] w-full items-center justify-between gap-2 rounded-md px-2.5 text-left text-[12.5px] tx-fast cursor-pointer',
          isActive
            ? 'bg-accent font-medium text-foreground'
            : 'text-foreground hover:bg-accent/65',
        )}
      >
        <span
          className="min-w-0 flex-1 truncate"
          style={previewFamily ? { fontFamily: `${previewFamily}, var(--font-ui)` } : undefined}
        >
          {entry.family}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {domain === 'code' && entry.isMonospace ? (
            <span className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
              {t('fonts.monoBadge')}
            </span>
          ) : null}
          {isActive ? <Check className="size-3.5 text-emphasis" strokeWidth={2} /> : null}
        </span>
      </button>
    );
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Popover.Root open={open} onOpenChange={handleOpenChange}>
        <Popover.Trigger
          type="button"
          aria-label={ariaLabel}
          data-slot={dataSlot ? `${dataSlot}-trigger` : undefined}
          className={cn(
            'inline-flex h-8 w-[216px] items-center justify-between gap-2 rounded-md border border-input bg-background/80 px-2.5 text-[12.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent/55 focus-visible:border-primary/65 focus-visible:outline-none',
            open && 'border-emphasis/60 bg-accent/40',
          )}
        >
          <span className="min-w-0 flex-1 truncate text-left">{triggerLabel}</span>
          <ChevronDown
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
              open && 'rotate-180',
            )}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Positioner
            side="bottom"
            align="end"
            sideOffset={6}
            className="z-[var(--z-popover)]"
          >
            <Popover.Popup
              data-slot={dataSlot ? `${dataSlot}-popover` : 'font-combobox-popover'}
              className="popover-glass verdor-baseui-popup w-[312px] overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-popover-foreground outline-none select-none"
            >
              {/* 顶部内嵌柔底搜索行（零全宽横线） */}
              <PopoverSearchRow
                value={query}
                onChange={setQuery}
                placeholder={t('fonts.searchPlaceholder')}
                ariaLabel={t('fonts.searchAria')}
                clearAriaLabel={t('fonts.clearSearchAria')}
                inputDataSlot="font-combobox-search"
              />

              <div
                ref={setScrollElement}
                data-slot="font-combobox-list"
                className="relative mt-1 max-h-[340px] overflow-y-auto"
                role="listbox"
                aria-label={ariaLabel}
              >
                {/* 推荐预设分组 */}
                {showDefaultOption || filteredPresets.length > 0 ? (
                  <div className="space-y-0.5 pb-1.5">
                    <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                      {t('fonts.presetsSection')}
                    </div>

                    {showDefaultOption ? (
                      <button
                        type="button"
                        role="option"
                        aria-selected={value === defaultOption.value}
                        data-slot="font-combobox-default-option"
                        onClick={() => handleSelect(defaultOption.value)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left tx-fast cursor-pointer',
                          value === defaultOption.value
                            ? 'bg-accent text-foreground'
                            : 'text-foreground hover:bg-accent/65',
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-medium">
                            {defaultOption.label}
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {defaultOption.hint}
                          </span>
                        </span>
                        {value === defaultOption.value ? (
                          <Check className="size-3.5 shrink-0 text-emphasis" strokeWidth={2} />
                        ) : null}
                      </button>
                    ) : null}

                    {filteredPresets.map((preset) => {
                      const presetValue = `preset:${preset.id}` as FontPreferenceValue;
                      const isActive = value === presetValue;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          data-slot={`font-combobox-preset-${preset.id}`}
                          onClick={() => handleSelect(presetValue)}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left tx-fast cursor-pointer',
                            isActive
                              ? 'bg-accent text-foreground'
                              : 'text-foreground hover:bg-accent/65',
                          )}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] font-medium">
                              {preset.label}
                            </span>
                            <span className="block truncate text-[11px] text-muted-foreground">
                              {preset.hint}
                            </span>
                          </span>
                          {isActive ? (
                            <Check className="size-3.5 shrink-0 text-emphasis" strokeWidth={2} />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {/* 本机字体分组 */}
                <div className="border-t border-border/75 pt-1.5">
                  <div className="flex items-center justify-between px-2 py-1">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {systemSectionTitle}
                    </span>
                    {!canAutoEnumerate &&
                    discoveryState.supported &&
                    !discoveryState.permissionDenied &&
                    systemFonts.length === 0 ? (
                      <button
                        type="button"
                        disabled={loadingFonts}
                        data-slot="font-combobox-load-local"
                        onClick={() => void runDiscovery(true)}
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/10 disabled:opacity-50"
                      >
                        {loadingFonts ? t('fonts.loadingLocalShort') : t('fonts.loadLocalBtn')}
                      </button>
                    ) : null}
                  </div>

                  {loadingFonts ? (
                    <div className="px-2.5 py-3 text-[12px] text-muted-foreground">
                      {t('fonts.loadingLocal')}
                    </div>
                  ) : displayedSystemFonts.length > 0 ? (
                    <>
                      {shouldVirtualize && scrollElement ? (
                        <VirtualSystemFontRows
                          scrollElement={scrollElement}
                          entries={displayedSystemFonts}
                          layoutKey={`${showDefaultOption ? 1 : 0}:${filteredPresets.length}:${normalizedQuery}`}
                          renderRow={renderSystemFontRow}
                        />
                      ) : (
                        <div className="space-y-0.5" data-slot="font-combobox-flat-list">
                          {(shouldVirtualize
                            ? displayedSystemFonts.slice(0, 16)
                            : displayedSystemFonts
                          ).map((entry) => renderSystemFontRow(entry))}
                        </div>
                      )}

                      {domain === 'code' &&
                      !normalizedQuery &&
                      primarySystemFonts.length > 0 &&
                      secondarySystemFonts.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setShowOtherSystemFonts((prev) => !prev)}
                          className="mt-1 w-full rounded-md px-2.5 py-1 text-left text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/55 hover:text-foreground"
                        >
                          {showOtherSystemFonts
                            ? t('fonts.collapseOtherFonts')
                            : t('fonts.showOtherFonts', { count: secondarySystemFonts.length })}
                        </button>
                      ) : null}
                    </>
                  ) : normalizedQuery ? (
                    <div className="px-2.5 py-2.5 text-[12px] text-muted-foreground">
                      {t('fonts.noMatchQuery', { query: query.trim() })}
                    </div>
                  ) : discoveryState.permissionDenied ? (
                    <div className="px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
                      {t('fonts.permissionDeniedHint')}
                    </div>
                  ) : !discoveryState.supported ? (
                    <div className="px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
                      {t('fonts.unsupportedHint')}
                    </div>
                  ) : !canAutoEnumerate ? (
                    <div className="px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
                      {t('fonts.clickToLoadHint')}
                    </div>
                  ) : null}
                </div>

                {/* 手动输入本机字体降级入口（纯 Web 或不支持自动枚举时展示） */}
                {showManualEntry ? (
                  <div
                    data-slot="font-combobox-manual-entry"
                    className="mt-1.5 space-y-1.5 border-t border-border/75 px-2 pt-2 pb-1"
                  >
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {t('fonts.manualEntryTitle')}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={manualInput}
                        onChange={(event) => setManualInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && sanitizedManual) {
                            event.preventDefault();
                            handleSelect(`system:${sanitizedManual}`);
                            setManualInput('');
                          }
                        }}
                        placeholder={t('fonts.manualEntryPlaceholder')}
                        aria-label={t('fonts.manualEntryTitle')}
                        data-slot="font-combobox-manual-input"
                        className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-[12px] text-foreground placeholder:text-muted-foreground outline-none focus:border-primary"
                      />
                      <button
                        type="button"
                        disabled={!sanitizedManual}
                        data-slot="font-combobox-manual-apply"
                        onClick={() => {
                          if (!sanitizedManual) return;
                          handleSelect(`system:${sanitizedManual}`);
                          setManualInput('');
                        }}
                        className="h-7 shrink-0 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
                      >
                        {t('fonts.apply')}
                      </button>
                    </div>
                    {trimmedManual ? (
                      <div className="text-[11px]">
                        {!sanitizedManual ? (
                          <span className="text-destructive">{t('fonts.manualInvalidChars')}</span>
                        ) : manualAvailable ? (
                          <span className="text-emphasis">{t('fonts.manualAvailable')}</span>
                        ) : (
                          <span className="text-muted-foreground">
                            {t('fonts.manualFallbackHint')}
                          </span>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>

      {isSelectedSystemMissing ? (
        <div
          data-slot="font-missing-hint"
          className="inline-flex items-center gap-1 text-[11px] text-amber"
        >
          <AlertCircle className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('fonts.selectedMissingHint')}</span>
        </div>
      ) : null}
    </div>
  );
}

// ==============================
// 私有单滚动容器虚拟平铺列表与展示标签辅助
// ==============================

interface VirtualSystemFontRowsProps {
  /** 外层唯一已挂载的滚动容器。 */
  readonly scrollElement: HTMLDivElement;
  /** 待平铺展示的本机字体条目列表。 */
  readonly entries: readonly SystemFontEntry[];
  /** 上方同级内容结构指纹，变化时即时重测相对偏移。 */
  readonly layoutKey: string;
  /** 单行渲染函数。 */
  readonly renderRow: (entry: SystemFontEntry) => React.ReactNode;
}

/**
 * 挂载于外层唯一滚动容器内的本机字体虚拟平铺子列表（零内嵌滚动条）。
 */
function VirtualSystemFontRows({
  scrollElement,
  entries,
  layoutKey,
  renderRow,
}: VirtualSystemFontRowsProps) {
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = React.useState(0);

  const measureOffset = React.useCallback(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const nextMargin = computeOffsetWithinAncestor(wrapper, scrollElement);
    setScrollMargin((prev) => (Math.abs(prev - nextMargin) > 0.5 ? nextMargin : prev));
  }, [scrollElement]);

  React.useLayoutEffect(() => {
    measureOffset();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      measureOffset();
    });
    observer.observe(scrollElement);
    // 同步观测上方同级分组（如推荐预设区），字号或搜索变化导致高度变化时立即更新 scrollMargin
    const systemSection = wrapperRef.current?.parentElement;
    const prevSibling = systemSection?.previousElementSibling;
    if (prevSibling) {
      observer.observe(prevSibling);
    }
    return () => {
      observer.disconnect();
    };
  }, [layoutKey, measureOffset, scrollElement]);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => SYSTEM_ROW_HEIGHT,
    scrollMargin,
    overscan: 8,
    initialRect: { width: 300, height: 340 },
  });

  React.useLayoutEffect(() => {
    virtualizer.measure();
  }, [entries.length, scrollMargin, virtualizer]);

  return (
    <div
      ref={wrapperRef}
      data-slot="font-combobox-virtual-list"
      style={{
        height: virtualizer.getTotalSize(),
        position: 'relative',
        width: '100%',
      }}
    >
      {virtualizer.getVirtualItems().map((virtualRow) => {
        const entry = entries[virtualRow.index];
        if (!entry) return null;
        return (
          <div
            key={entry.family}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: virtualRow.size,
              transform: `translateY(${virtualRow.start - virtualizer.options.scrollMargin}px)`,
            }}
          >
            {renderRow(entry)}
          </div>
        );
      })}
    </div>
  );
}

/** 沿 `offsetParent` 链计算元素相对目标滚动祖先的纯布局垂直偏移（不受弹窗缩放动画失真影响）。 */
function computeOffsetWithinAncestor(element: HTMLElement, ancestor: HTMLElement): number {
  let offset = 0;
  let current: HTMLElement | null = element;
  while (current && current !== ancestor) {
    offset += current.offsetTop;
    current = current.offsetParent as HTMLElement | null;
  }
  return offset;
}

function formatCurrentFontLabel(
  domain: FontDomain,
  value: FontPreferenceValue,
  t: (key: string) => string,
): string {
  if (value === 'inherit-ui') {
    return t('fonts.followUi');
  }
  if (value === 'default') {
    return domain === 'code' ? t('fonts.bundledJetBrains') : t('fonts.systemDefault');
  }
  if (value.startsWith('preset:')) {
    const preset = findFontPreset(domain, value.slice('preset:'.length));
    return preset ? preset.label : t('fonts.systemDefault');
  }
  if (value.startsWith('system:')) {
    return value.slice('system:'.length);
  }
  return t('fonts.systemDefault');
}
