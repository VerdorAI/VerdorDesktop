/**
 * `[Renderer]` 共用无头标准模型目录选配浮层（`design/0057` + `design/0069`）。
 *
 * @remarks
 * 复用于以下三大场景：
 * 1. 设置 → 智能体引擎 → 单引擎详情页（Codex / Claude Code / Pi 模型行）；
 * 2. 设置 → 模型与服务商 → `ProviderEditorPanel` 具体模型行；
 * 3. 对话底栏 `SessionContextStrip` 上下文浮卡原地快捷绑定。
 *
 * 严格遵循 `design/0057`（零重页眉、零横线、零独立脚栏，内嵌柔底搜索行 + 末行融入动作）、
 * `spec/0007`（自然中文、零黑话）与 `spec/0008`（100% 语义 Token、无 `transition-all`）；
 * 打开期间同步调用 `useUiStore.getState().setPopoverOpen(true/false)` 防止设置弹窗内按 `Escape`
 * 误关闭外层设置大窗并避免 Electron `WebContentsView` 原生穿透。
 */

import * as React from 'react';
import { Check, Pencil, Sparkles, Trash2 } from 'lucide-react';
import type { ModelCatalogCandidate__Output } from '@shared/types/index';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui';
import {
  PopoverActionRow,
  PopoverEmptyState,
  PopoverSearchRow,
  PopoverSectionLabel,
} from '@/components/ui/headless-popover';
import { formatContextBadgeText } from '@/features/composer/providerCatalog';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient } from '../settingsTargetNode';
import { isConfigRpcUnimplemented } from './modelProviderUtils';

// ==============================
// 导出属性契约与组件
// ==============================

/** {@link ModelCatalogMatchPopover} 组件输入属性。 */
export interface ModelCatalogMatchPopoverProps {
  /** 触发元素（透过 `asChild` 直接绑定至触发按钮，避免嵌套 `<button>`）。 */
  readonly trigger: React.ReactElement;
  /** 目标模型 ID（用于计算智能推荐候选）。 */
  readonly modelId: string;
  /** 可选所属引擎或服务商 ID（用于优先排序同厂商标准模型）。 */
  readonly providerId?: string;
  /** 当前已绑定的标准目录引用（`<provider>/<id>`），用于高亮已选态。 */
  readonly currentCatalogRef?: string;
  /** 服务端已预计算的推荐候选（首屏零延迟渲染，同时后台实时搜索全目录）。 */
  readonly initialCandidates?: readonly ModelCatalogCandidate__Output[];
  /** 是否存在已有绑定/上限（控制是否显示「清除关联」融入式动作行）。 */
  readonly canClear?: boolean;
  /** 浮层展开方向，默认 `'bottom'`。 */
  readonly side?: 'top' | 'bottom' | 'left' | 'right';
  /** 浮层对齐方式，默认 `'end'`。 */
  readonly align?: 'start' | 'center' | 'end';
  /** 是否禁用触发。 */
  readonly disabled?: boolean;
  /** 选定标准目录候选后的回调。 */
  readonly onSelectCandidate: (candidate: ModelCatalogCandidate__Output) => void | Promise<void>;
  /** 可选：点击底部「手动填写上下文长度」后的回调。 */
  readonly onRequestManualFill?: () => void;
  /** 可选：点击底部「清除关联」后的回调。 */
  readonly onClearBinding?: () => void | Promise<void>;
}

const DEBOUNCE_MS = 140;

/**
 * `[Renderer]` 基于 `@base-ui/react/popover` 与无头原语构建的标准模型目录选配浮层。
 */
export const ModelCatalogMatchPopover: React.FC<ModelCatalogMatchPopoverProps> = ({
  trigger,
  modelId,
  providerId = '',
  currentCatalogRef = '',
  initialCandidates = [],
  canClear = false,
  side = 'bottom',
  align = 'end',
  disabled = false,
  onSelectCandidate,
  onRequestManualFill,
  onClearBinding,
}) => {
  const { t } = useAppTranslation('settings');
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [recommended, setRecommended] = React.useState<readonly ModelCatalogCandidate__Output[]>(
    () => initialCandidates,
  );
  const [items, setItems] = React.useState<readonly ModelCatalogCandidate__Output[]>([]);
  const [catalogReady, setCatalogReady] = React.useState(true);
  const [unsupported, setUnsupported] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);

  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const reqGenRef = React.useRef(0);

  // 打开期间向全局 UI Store 登记活跃浮层计数，防 Escape 误关设置大窗与原生浏览器穿透。
  React.useEffect(() => {
    if (!open) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
      return;
    }
    setRecommended(initialCandidates);
    const frame = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [initialCandidates, open]);

  React.useEffect(() => {
    if (!open) return;
    const client = getSettingsScopedClient();
    if (typeof client?.searchModelCatalog !== 'function') {
      setUnsupported(true);
      setCatalogReady(false);
      return;
    }
    const boundSearchModelCatalog = client.searchModelCatalog.bind(client);

    const gen = ++reqGenRef.current;
    const timer = setTimeout(() => {
      setLoading(true);
      void boundSearchModelCatalog({
          query: query.trim(),
          hintProviderId: providerId,
          hintModelId: modelId,
          limit: 60,
        })
        .then((res) => {
          if (reqGenRef.current !== gen) return;
          setUnsupported(false);
          setCatalogReady(Boolean(res.catalogReady));
          setRecommended(res.recommended ?? []);
          setItems(res.items ?? []);
          setActiveIndex(0);
        })
        .catch((err) => {
          if (reqGenRef.current !== gen) return;
          if (isConfigRpcUnimplemented(err)) {
            setUnsupported(true);
          }
          setCatalogReady(false);
        })
        .finally(() => {
          if (reqGenRef.current === gen) {
            setLoading(false);
          }
        });
    }, query.trim() ? DEBOUNCE_MS : 0);

    return () => {
      clearTimeout(timer);
    };
  }, [modelId, open, providerId, query]);

  const { visibleRecommended, visibleRest, flatList } = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const rec = q
      ? recommended.filter((item) =>
          `${item.displayName} ${item.modelId} ${item.providerId} ${item.catalogRef}`
            .toLowerCase()
            .includes(q),
        )
      : recommended;
    const recRefs = new Set(rec.map((r) => r.catalogRef));
    const rest = q ? items.filter((it) => !recRefs.has(it.catalogRef)) : items.filter((it) => !recRefs.has(it.catalogRef));
    return {
      visibleRecommended: rec,
      visibleRest: rest,
      flatList: [...rec, ...rest],
    };
  }, [items, query, recommended]);

  const handleSelect = React.useCallback(
    (candidate: ModelCatalogCandidate__Output) => {
      setOpen(false);
      void onSelectCandidate(candidate);
    },
    [onSelectCandidate],
  );

  const handleSearchKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (flatList.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % flatList.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + flatList.length) % flatList.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const picked = flatList[activeIndex];
        if (picked) {
          handleSelect(picked);
        }
      }
    },
    [activeIndex, flatList, handleSelect],
  );

  const renderCandidateRow = (candidate: ModelCatalogCandidate__Output, index: number) => {
    const ctxNum = Number(candidate.contextWindow || '0') || 0;
    const ctxLabel = ctxNum > 0 ? formatContextBadgeText(ctxNum) : '';
    const isSelected =
      currentCatalogRef.trim() !== '' &&
      currentCatalogRef.trim().toLowerCase() === candidate.catalogRef.trim().toLowerCase();
    const isActive = index === activeIndex;

    return (
      <button
        key={candidate.catalogRef || `${candidate.providerId}/${candidate.modelId}`}
        type="button"
        data-slot={`model-catalog-option-${candidate.catalogRef}`}
        onMouseEnter={() => setActiveIndex(index)}
        onClick={() => handleSelect(candidate)}
        className={cn(
          'flex w-full items-center justify-between gap-2.5 rounded-lg px-2 py-1.5 text-left cursor-pointer tx-fast',
          isSelected
            ? 'bg-emphasis/10 text-foreground'
            : isActive
              ? 'bg-accent text-foreground'
              : 'text-foreground hover:bg-accent',
        )}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[12.5px] font-medium text-foreground">
              {candidate.displayName || candidate.modelId}
            </span>
            {candidate.reasoning ? (
              <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {t('components.modelCatalog.badgeReasoning')}
              </span>
            ) : null}
            {candidate.attachment ? (
              <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {t('components.modelCatalog.badgeVision')}
              </span>
            ) : null}
          </div>
          <div className="truncate font-mono text-[11px] text-muted-foreground">
            {candidate.providerId} · {candidate.modelId}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {ctxLabel ? (
            <span
              className={cn(
                'rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium tabular',
                isSelected ? 'bg-emphasis/15 text-emphasis' : 'bg-secondary text-foreground',
              )}
            >
              {ctxLabel}
            </span>
          ) : null}
          {isSelected ? <Check className="size-3.5 text-emphasis" strokeWidth={2} /> : null}
        </div>
      </button>
    );
  };

  return (
    <Popover open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild disabled={disabled}>
        {trigger}
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align={align}
        sideOffset={6}
        data-slot="model-catalog-match-popover"
        className="w-[348px] max-w-[calc(100vw-24px)] p-2"
      >
        <div className="flex flex-col gap-1.5">
          <PopoverSearchRow
            inputRef={searchInputRef}
            value={query}
            onChange={setQuery}
            onKeyDown={handleSearchKeyDown}
            placeholder={t('components.modelCatalog.searchPlaceholder')}
            ariaLabel={t('components.modelCatalog.searchAria')}
            inputDataSlot="model-catalog-search-input"
            trailingSlot={
              <span className="font-mono text-[10.5px] text-muted-foreground tabular">
                {loading
                  ? t('components.modelCatalog.statusSearching')
                  : unsupported
                    ? t('components.modelCatalog.statusUpgrade')
                    : !catalogReady
                      ? t('components.modelCatalog.statusOffline')
                      : `${flatList.length}`}
              </span>
            }
          />

          <div className="max-h-[268px] space-y-0.5 overflow-y-auto pr-0.5">
            {unsupported ? (
              <PopoverEmptyState
                title={t('components.modelCatalog.unsupportedTitle')}
                description={t('components.modelCatalog.unsupportedDesc')}
              />
            ) : !catalogReady && flatList.length === 0 && !loading ? (
              <PopoverEmptyState
                title={t('components.modelCatalog.notReadyTitle')}
                description={t('components.modelCatalog.notReadyDesc')}
              />
            ) : flatList.length === 0 && !loading ? (
              <PopoverEmptyState
                title={t('components.modelCatalog.emptyTitle')}
                description={t('components.modelCatalog.emptyDesc')}
              />
            ) : (
              <>
                {visibleRecommended.length > 0 ? (
                  <>
                    <PopoverSectionLabel
                      title={
                        <span className="inline-flex items-center gap-1">
                          <Sparkles className="size-3 text-emphasis" strokeWidth={1.8} />
                          <span>{t('components.modelCatalog.recommendedSection')}</span>
                        </span>
                      }
                      trailing={<span className="truncate font-mono">{modelId}</span>}
                    />
                    {visibleRecommended.map((c, idx) => renderCandidateRow(c, idx))}
                  </>
                ) : null}

                {visibleRest.length > 0 ? (
                  <>
                    <PopoverSectionLabel
                      title={t('components.modelCatalog.allSection')}
                      trailing={t('components.modelCatalog.pressEnter')}
                    />
                    {visibleRest.map((c, idx) =>
                      renderCandidateRow(c, visibleRecommended.length + idx),
                    )}
                  </>
                ) : null}
              </>
            )}
          </div>

          {onRequestManualFill || (canClear && onClearBinding) ? (
            <div className="space-y-0.5 pt-0.5">
              {onRequestManualFill ? (
                <PopoverActionRow
                  data-slot="model-catalog-manual-fill-action"
                  icon={<Pencil className="size-3.5" strokeWidth={1.8} />}
                  trailing={
                    <span className="text-[11px] text-muted-foreground">
                      {t('components.modelCatalog.manualFillHint')}
                    </span>
                  }
                  onClick={() => {
                    setOpen(false);
                    onRequestManualFill();
                  }}
                >
                  {t('components.modelCatalog.manualFill')}
                </PopoverActionRow>
              ) : null}
              {canClear && onClearBinding ? (
                <PopoverActionRow
                  data-slot="model-catalog-clear-binding-action"
                  icon={<Trash2 className="size-3.5 text-destructive" strokeWidth={1.8} />}
                  className="text-destructive hover:text-destructive"
                  onClick={() => {
                    setOpen(false);
                    void onClearBinding();
                  }}
                >
                  {t('components.modelCatalog.clearBinding')}
                </PopoverActionRow>
              ) : null}
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
};
ModelCatalogMatchPopover.displayName = 'ModelCatalogMatchPopover';
