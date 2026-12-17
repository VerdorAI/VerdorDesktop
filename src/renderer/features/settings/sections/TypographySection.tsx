/**
 * `[Renderer]` 设置页面「字体与排版」分区面板（对应 `design/0024` 与 `design/0045`）。
 *
 * @remarks
 * 本分区为纯应用级偏好（`scope: 'app'`），是 {@link LiveAtelierDeskPreview} 实时互动书案沙盒的
 * 唯一宿主页面，合并承载：
 * 1. 顶部实时微缩幽篁书案（支持点击界面/正文/代码任意区域双向定位并高亮下方对应设置行）；
 * 2. 「字号设置」分组（软件界面字号、阅读字号、代码字号三域像素级自由步进调节与一键恢复默认字号）；
 * 3. 「三域字体配置」分组（软件界面、对话内容、代码三域字形选择器、代码连字开关与一键恢复全部默认）。
 */

import * as React from 'react';
import { RotateCcw } from 'lucide-react';
import {
  CODE_FONT_SIZE_DEFAULT,
  CODE_FONT_SIZE_MAX,
  CODE_FONT_SIZE_MIN,
  PROSE_FONT_SIZE_DEFAULT,
  PROSE_FONT_SIZE_MAX,
  PROSE_FONT_SIZE_MIN,
  UI_FONT_SIZE_DEFAULT,
  UI_FONT_SIZE_MAX,
  UI_FONT_SIZE_MIN,
} from '@shared/font-sanitize';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import { FontFamilyCombobox } from '@/features/harness-config/FontFamilyCombobox';
import { isDefaultFontPreferences } from '@/lib/fonts';
import { useUiStore } from '@/stores/ui.store';
import {
  SettingsGroupCard,
  SettingsNumberStepper,
  SettingsRow,
  SettingsSectionDivider,
  SettingsSwitch,
} from '../components/SettingRow';
import { LiveAtelierDeskPreview } from '../LiveAtelierDeskPreview';

// ==============================
// 导出属性契约与选项常量
// ==============================

/** {@link TypographySection} 组件属性。 */
export interface TypographySectionProps {
  /** 从跨分组搜索或深链跳转过来时需要脉冲高亮的目标行标识。 */
  readonly focusRowId?: string | null;
}

const INSPECT_PULSE_DURATION_MS = 900;

// ==============================
// 导出阅读与字体独立分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「字体与排版」独立分区。
 */
export const TypographySection: React.FC<TypographySectionProps> = ({ focusRowId }) => {
  const insideModal = useIsInsideModal();

  const fontPreferences = useUiStore((s) => s.fontPreferences);
  const setFontPreference = useUiStore((s) => s.setFontPreference);
  const setUiFontSizePx = useUiStore((s) => s.setUiFontSizePx);
  const setProseFontSizePx = useUiStore((s) => s.setProseFontSizePx);
  const setCodeFontSizePx = useUiStore((s) => s.setCodeFontSizePx);
  const resetFontSizes = useUiStore((s) => s.resetFontSizes);
  const setCodeLigatures = useUiStore((s) => s.setCodeLigatures);
  const resetFontPreferences = useUiStore((s) => s.resetFontPreferences);
  const popoverOpenCount = useUiStore((s) => s.popoverOpenCount);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);

  const sectionRef = React.useRef<HTMLElement | null>(null);
  const [inspectedRowId, setInspectedRowId] = React.useState<string | null>(null);
  const inspectTimerRef = React.useRef<number | null>(null);

  const effectiveFocusedRowId = inspectedRowId ?? focusRowId ?? null;
  const isAllDefault = isDefaultFontPreferences(fontPreferences);
  const isSizesDefault =
    fontPreferences.uiFontSizePx === UI_FONT_SIZE_DEFAULT &&
    fontPreferences.proseFontSizePx === PROSE_FONT_SIZE_DEFAULT &&
    fontPreferences.codeFontSizePx === CODE_FONT_SIZE_DEFAULT;

  React.useEffect(
    () => () => {
      if (inspectTimerRef.current !== null) {
        window.clearTimeout(inspectTimerRef.current);
      }
    },
    [],
  );

  // 点击顶部书案区域后，平滑滚动并触发 900ms 温和高亮脉冲
  const handleInspectRow = React.useCallback(
    (rowId: string) => {
      setInspectedRowId(rowId);
      if (inspectTimerRef.current !== null) {
        window.clearTimeout(inspectTimerRef.current);
      }
      const root = sectionRef.current;
      if (root) {
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(rowId)
            : rowId.replace(/["\\]/g, '\\$&');
        const target = root.querySelector<HTMLElement>(`[data-settings-row-id="${escaped}"]`);
        if (target && typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({
            block: 'center',
            behavior: resolvedMotionMode === 'off' ? 'instant' : 'smooth',
          });
        }
      }
      inspectTimerRef.current = window.setTimeout(() => {
        setInspectedRowId((cur) => (cur === rowId ? null : cur));
        inspectTimerRef.current = null;
      }, INSPECT_PULSE_DURATION_MS);
    },
    [resolvedMotionMode],
  );

  // 协调模态层内嵌的字体下拉 Popover 层级至 calc(var(--z-modal) + 1)
  React.useEffect(() => {
    if (!insideModal || popoverOpenCount <= 0 || typeof document === 'undefined') {
      return;
    }

    const elevated: HTMLElement[] = [];
    const elevateFontPopovers = () => {
      const popups = document.querySelectorAll<HTMLElement>(
        '[data-slot^="settings-font-"][data-slot$="-popover"]',
      );
      popups.forEach((popup) => {
        const positioner = popup.parentElement;
        if (!positioner) return;
        if (positioner.style.zIndex !== 'calc(var(--z-modal) + 1)') {
          positioner.style.zIndex = 'calc(var(--z-modal) + 1)';
          elevated.push(positioner);
        }
      });
    };

    elevateFontPopovers();
    const rafId = window.requestAnimationFrame(elevateFontPopovers);
    return () => {
      window.cancelAnimationFrame(rafId);
      for (const el of elevated) {
        if (el.isConnected && el.style.zIndex === 'calc(var(--z-modal) + 1)') {
          el.style.zIndex = '';
        }
      }
    };
  }, [insideModal, popoverOpenCount]);

  return (
    <section
      ref={sectionRef}
      aria-label="字体与排版"
      data-slot="settings-typography-section"
      className="flex flex-col gap-6"
    >
      {/* 顶部独家实时互动书案沙盒 */}
      <div className="flex flex-col gap-3">
        <h2 className="text-[15.5px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
          实时排版与字形预览
        </h2>
        <LiveAtelierDeskPreview host="typography" onInspectRow={handleInspectRow} />
      </div>

      <SettingsSectionDivider />

      {/* 章节 1：三域字号（软件界面字号 / 阅读字号 / 代码字号统一收拢调节） */}
      <SettingsGroupCard
        title="字号设置"
        description="按像素独立微调软件界面、对话阅读正文与代码区域的文字大小，修改后立即生效"
        dataSlot="settings-typography-reading-card"
        headerRight={
          !isSizesDefault ? (
            <button
              type="button"
              data-slot="settings-font-sizes-reset"
              onClick={() => resetFontSizes()}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>恢复默认字号</span>
            </button>
          ) : null
        }
      >
        <SettingsRow
          rowId="settings-row-ui-font-size"
          focused={effectiveFocusedRowId === 'settings-row-ui-font-size'}
          dataSlot="settings-ui-font-size"
          title="软件界面字号"
          description={`调整侧栏、标题栏、按钮、菜单与设置界面的文字大小（${UI_FONT_SIZE_MIN}–${UI_FONT_SIZE_MAX} px）`}
        >
          <SettingsNumberStepper
            value={fontPreferences.uiFontSizePx}
            min={UI_FONT_SIZE_MIN}
            max={UI_FONT_SIZE_MAX}
            unit="px"
            ariaLabel="软件界面字号"
            inputId="settings-ui-font-size-input"
            dataSlot="settings-ui-font-size-stepper"
            inputDataSlot="settings-ui-font-size-input"
            decrementDataSlot="settings-ui-font-size-dec"
            incrementDataSlot="settings-ui-font-size-inc"
            onChange={setUiFontSizePx}
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-markdown-scale"
          focused={effectiveFocusedRowId === 'settings-row-markdown-scale'}
          dataSlot="settings-markdown-scale"
          title="阅读字号"
          description={`调整对话正文与文档阅读区域的基准字号与行高比例（${PROSE_FONT_SIZE_MIN}–${PROSE_FONT_SIZE_MAX} px）`}
        >
          <SettingsNumberStepper
            value={fontPreferences.proseFontSizePx}
            min={PROSE_FONT_SIZE_MIN}
            max={PROSE_FONT_SIZE_MAX}
            unit="px"
            ariaLabel="阅读字号"
            inputId="settings-prose-font-size-input"
            dataSlot="settings-prose-font-size-stepper"
            inputDataSlot="settings-prose-font-size-input"
            decrementDataSlot="settings-prose-font-size-dec"
            incrementDataSlot="settings-prose-font-size-inc"
            onChange={setProseFontSizePx}
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-code-scale"
          focused={effectiveFocusedRowId === 'settings-row-code-scale'}
          dataSlot="settings-font-code-scale"
          title="代码字号"
          description={`同步调整代码块、差异对比、终端及右侧文件列表字号（${CODE_FONT_SIZE_MIN}–${CODE_FONT_SIZE_MAX} px）`}
        >
          <SettingsNumberStepper
            value={fontPreferences.codeFontSizePx}
            min={CODE_FONT_SIZE_MIN}
            max={CODE_FONT_SIZE_MAX}
            unit="px"
            ariaLabel="代码字号"
            inputId="settings-code-font-size-input"
            dataSlot="settings-code-font-size-stepper"
            inputDataSlot="settings-code-font-size-input"
            decrementDataSlot="settings-code-font-size-dec"
            incrementDataSlot="settings-code-font-size-inc"
            onChange={setCodeFontSizePx}
          />
        </SettingsRow>
      </SettingsGroupCard>

      <SettingsSectionDivider />

      {/* 章节 2：三域字体与连字 */}
      <SettingsGroupCard
        title="三域字体配置"
        description="分别为软件界面、对话内容与代码区域定制字形，修改后立即生效"
        rowId="settings-row-font-reset"
        focused={effectiveFocusedRowId === 'settings-row-font-reset'}
        dataSlot="settings-fonts-section"
        headerRight={
          !isAllDefault ? (
            <button
              type="button"
              data-slot="settings-font-reset"
              onClick={() => resetFontPreferences()}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>恢复全部默认</span>
            </button>
          ) : null
        }
      >
        <SettingsRow
          rowId="settings-row-font-ui"
          focused={effectiveFocusedRowId === 'settings-row-font-ui'}
          dataSlot="settings-font-ui"
          title="软件界面字体"
          description="应用于侧栏、标题栏、按钮、菜单与设置界面"
        >
          <FontFamilyCombobox
            domain="ui"
            value={fontPreferences.ui}
            onChange={(next) => setFontPreference('ui', next)}
            ariaLabel="选择软件界面字体"
            dataSlot="settings-font-ui"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-font-prose"
          focused={effectiveFocusedRowId === 'settings-row-font-prose'}
          dataSlot="settings-font-prose"
          title="对话输出内容字体"
          description="应用于助手回复正文、思考过程、输入框与文档阅读内容"
        >
          <FontFamilyCombobox
            domain="prose"
            value={fontPreferences.prose}
            onChange={(next) => setFontPreference('prose', next)}
            ariaLabel="选择对话输出内容字体"
            dataSlot="settings-font-prose"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-font-code"
          focused={effectiveFocusedRowId === 'settings-row-font-code'}
          dataSlot="settings-font-code"
          title="代码字体"
          description="应用于代码块、差异对比、终端，以及右侧 Git 与文件系统中的名称和路径"
        >
          <FontFamilyCombobox
            domain="code"
            value={fontPreferences.code}
            onChange={(next) => setFontPreference('code', next)}
            ariaLabel="选择代码字体"
            dataSlot="settings-font-code"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-code-ligatures"
          focused={effectiveFocusedRowId === 'settings-row-code-ligatures'}
          dataSlot="settings-font-code-ligatures"
          title="代码连字"
          description="将 =>、!==、>= 等编程运算符组合为更易辨识的连字符号（需所选字体支持）"
        >
          <SettingsSwitch
            checked={fontPreferences.codeLigatures}
            onCheckedChange={setCodeLigatures}
            ariaLabel="代码连字"
            dataSlot="settings-font-code-ligatures-switch"
          />
        </SettingsRow>
      </SettingsGroupCard>
    </section>
  );
};
TypographySection.displayName = 'TypographySection';
