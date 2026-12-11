/**
 * `[Renderer]` 设置悬浮大卡片「阅读与字体」分区面板（对应 `design/0024` 与 `design/0045`）。
 *
 * @remarks
 * 本分区为纯应用级偏好（`scope: 'app'`），是 {@link LiveAtelierDeskPreview} 实时互动书案沙盒的
 * 唯一宿主页面，合并承载：
 * 1. 顶部实时微缩幽篁书案（支持点击界面/正文/代码任意区域双向定位并高亮下方对应设置行）；
 * 2. 「对话阅读排版」分组卡（排版风格、阅读字号、流式呈现）；
 * 3. 「三域字体」分组卡（软件界面、对话内容、代码三域字形选择器与一键恢复默认）；
 * 4. 「代码排版细节」分组卡（代码字号三档与编程连字开关）。
 */

import * as React from 'react';
import { RotateCcw } from 'lucide-react';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import { FontFamilyCombobox } from '@/features/harness-config/FontFamilyCombobox';
import { isDefaultFontPreferences } from '@/lib/fonts';
import {
  useUiStore,
  type CodeFontScale,
  type MarkdownReadingScale,
  type MarkdownStreamingStyle,
  type MarkdownTypographyPreset,
} from '@/stores/ui.store';
import {
  SettingsGroupCard,
  SettingsRow,
  SettingsSegmentedControl,
  SettingsSwitch,
  type SettingsSegmentOption,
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

const MARKDOWN_PRESET_OPTIONS: readonly SettingsSegmentOption<MarkdownTypographyPreset>[] =
  Object.freeze([
    { value: 'crisp', label: '清朗现代', dataSlot: 'settings-markdown-preset-crisp' },
    { value: 'editorial', label: '纸墨书卷', dataSlot: 'settings-markdown-preset-editorial' },
    { value: 'compact', label: '紧凑工程', dataSlot: 'settings-markdown-preset-compact' },
  ]);

const MARKDOWN_SCALE_OPTIONS: readonly SettingsSegmentOption<MarkdownReadingScale>[] =
  Object.freeze([
    { value: 'sm', label: '紧凑', dataSlot: 'settings-markdown-scale-sm' },
    { value: 'md', label: '标准', dataSlot: 'settings-markdown-scale-md' },
    { value: 'lg', label: '舒展', dataSlot: 'settings-markdown-scale-lg' },
  ]);

const MARKDOWN_STREAMING_OPTIONS: readonly SettingsSegmentOption<MarkdownStreamingStyle>[] =
  Object.freeze([
    { value: 'smooth', label: '柔和流式', dataSlot: 'settings-markdown-streaming-smooth' },
    { value: 'instant', label: '即时直出', dataSlot: 'settings-markdown-streaming-instant' },
  ]);

const CODE_SCALE_OPTIONS: readonly SettingsSegmentOption<CodeFontScale>[] = Object.freeze([
  { value: 'sm', label: '紧凑 (11px)', dataSlot: 'settings-font-code-scale-sm' },
  { value: 'md', label: '标准 (12px)', dataSlot: 'settings-font-code-scale-md' },
  { value: 'lg', label: '舒展 (13px)', dataSlot: 'settings-font-code-scale-lg' },
]);

const INSPECT_PULSE_DURATION_MS = 900;

// ==============================
// 导出阅读与字体独立分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「阅读与字体」独立分区。
 */
export const TypographySection: React.FC<TypographySectionProps> = ({ focusRowId }) => {
  const insideModal = useIsInsideModal();

  const markdownPreset = useUiStore((s) => s.markdownPreset);
  const setMarkdownPreset = useUiStore((s) => s.setMarkdownPreset);
  const markdownScale = useUiStore((s) => s.markdownScale);
  const setMarkdownScale = useUiStore((s) => s.setMarkdownScale);
  const markdownStreamingStyle = useUiStore((s) => s.markdownStreamingStyle);
  const setMarkdownStreamingStyle = useUiStore((s) => s.setMarkdownStreamingStyle);
  const fontPreferences = useUiStore((s) => s.fontPreferences);
  const setFontPreference = useUiStore((s) => s.setFontPreference);
  const setCodeFontScale = useUiStore((s) => s.setCodeFontScale);
  const setCodeLigatures = useUiStore((s) => s.setCodeLigatures);
  const resetFontPreferences = useUiStore((s) => s.resetFontPreferences);
  const popoverOpenCount = useUiStore((s) => s.popoverOpenCount);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);

  const sectionRef = React.useRef<HTMLElement | null>(null);
  const [inspectedRowId, setInspectedRowId] = React.useState<string | null>(null);
  const inspectTimerRef = React.useRef<number | null>(null);

  const effectiveFocusedRowId = inspectedRowId ?? focusRowId ?? null;
  const isAllDefault = isDefaultFontPreferences(fontPreferences);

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
      aria-label="阅读与字体"
      data-slot="settings-typography-section"
      className="flex flex-col gap-5"
    >
      {/* 顶部独家实时互动书案沙盒 */}
      <div className="flex flex-col gap-2">
        <div className="px-0.5 text-[12.5px] font-semibold text-foreground">实时排版与字形预览</div>
        <LiveAtelierDeskPreview host="typography" onInspectRow={handleInspectRow} />
      </div>

      {/* 卡片 1：对话阅读排版 */}
      <SettingsGroupCard
        title="对话阅读排版"
        description="统一调节长文阅读风格、基准字号比例与回答流式呈现节奏"
        dataSlot="settings-typography-reading-card"
      >
        <SettingsRow
          rowId="settings-row-markdown-preset"
          focused={effectiveFocusedRowId === 'settings-row-markdown-preset'}
          dataSlot="settings-markdown-preset"
          title="排版风格"
          description="清朗现代兼顾效率，纸墨书卷舒展优雅，紧凑工程适合高密度审阅"
        >
          <SettingsSegmentedControl
            value={markdownPreset}
            options={MARKDOWN_PRESET_OPTIONS}
            onChange={setMarkdownPreset}
            ariaLabel="排版风格"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-markdown-scale"
          focused={effectiveFocusedRowId === 'settings-row-markdown-scale'}
          dataSlot="settings-markdown-scale"
          title="阅读字号"
          description="按需缩放对话正文基准字号与行高比例"
        >
          <SettingsSegmentedControl
            value={markdownScale}
            options={MARKDOWN_SCALE_OPTIONS}
            onChange={setMarkdownScale}
            ariaLabel="阅读字号"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-markdown-streaming"
          focused={effectiveFocusedRowId === 'settings-row-markdown-streaming'}
          dataSlot="settings-markdown-streaming"
          title="流式呈现"
          description="柔和流式以自然节奏渐显新字，即时直出则随生成结果立即呈现"
        >
          <SettingsSegmentedControl
            value={markdownStreamingStyle}
            options={MARKDOWN_STREAMING_OPTIONS}
            onChange={setMarkdownStreamingStyle}
            ariaLabel="流式呈现"
          />
        </SettingsRow>
      </SettingsGroupCard>

      {/* 卡片 2：三域字体 */}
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
      </SettingsGroupCard>

      {/* 卡片 3：代码排版细节 */}
      <SettingsGroupCard
        title="代码排版细节"
        description="统一校准代码块、差异对比、终端与右侧文件列表的字号尺度与连字显示"
      >
        <SettingsRow
          rowId="settings-row-code-scale"
          focused={effectiveFocusedRowId === 'settings-row-code-scale'}
          dataSlot="settings-font-code-scale"
          title="代码字号"
          description="同步调整代码块、差异对比、终端及右侧文件列表字号"
        >
          <SettingsSegmentedControl
            value={fontPreferences.codeScale}
            options={CODE_SCALE_OPTIONS}
            onChange={setCodeFontScale}
            ariaLabel="代码字号"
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
