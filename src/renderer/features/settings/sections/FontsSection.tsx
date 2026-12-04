/**
 * `[Renderer]` 设置悬浮大卡片「字体设置」分区面板（承接 `design/0024` 与 `design/0025`）。
 */

import * as React from 'react';
import { RotateCcw } from 'lucide-react';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import { FontFamilyCombobox } from '@/features/harness-config/FontFamilyCombobox';
import { isDefaultFontPreferences } from '@/lib/fonts';
import { useUiStore, type CodeFontScale } from '@/stores/ui.store';
import {
  SettingsGroupCard,
  SettingsRow,
  SettingsSegmentedControl,
  SettingsSwitch,
  type SettingsSegmentOption,
} from '../components/SettingRow';
import { LiveAtelierDeskPreview } from '../LiveAtelierDeskPreview';

// ==============================
// 导出属性契约与字体设置分区组件
// ==============================

/** {@link FontsSection} 组件属性。 */
export interface FontsSectionProps {
  /** 从跨分组搜索或深链跳转过来时需要脉冲高亮的目标行标识。 */
  readonly focusRowId?: string | null;
}

const CODE_SCALE_OPTIONS: readonly SettingsSegmentOption<CodeFontScale>[] = Object.freeze([
  { value: 'sm', label: '紧凑 (11px)', dataSlot: 'settings-font-code-scale-sm' },
  { value: 'md', label: '标准 (12px)', dataSlot: 'settings-font-code-scale-md' },
  { value: 'lg', label: '舒展 (13px)', dataSlot: 'settings-font-code-scale-lg' },
]);

/**
 * `[Renderer]` 设置大卡片「字体设置」独立分区。
 *
 * @remarks
 * - 完整承接 `plan/0015` 三域字体配置能力，复用 {@link FontFamilyCombobox} 与 `useUiStore` 字体动作，
 *   并保留全部既有 `data-slot` 稳定定位标记；
 * - 顶部挂载共享的 {@link LiveAtelierDeskPreview}，实时联动三域字形、代码字号与编程连字；
 * - 当渲染于设置模态层内部且字体下拉 Popover 打开时，自动将对应 `Positioner` 抬升至
 *   `calc(var(--z-modal) + 1)`，避免被模态遮罩覆盖并保持低于全局 `--z-toast`。
 */
export const FontsSection: React.FC<FontsSectionProps> = ({ focusRowId }) => {
  const insideModal = useIsInsideModal();

  const fontPreferences = useUiStore((s) => s.fontPreferences);
  const setFontPreference = useUiStore((s) => s.setFontPreference);
  const setCodeFontScale = useUiStore((s) => s.setCodeFontScale);
  const setCodeLigatures = useUiStore((s) => s.setCodeLigatures);
  const resetFontPreferences = useUiStore((s) => s.resetFontPreferences);
  const popoverOpenCount = useUiStore((s) => s.popoverOpenCount);

  const isAllDefault = isDefaultFontPreferences(fontPreferences);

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
      aria-label="字体设置"
      data-slot="settings-fonts-section"
      className="flex flex-col gap-5"
    >
      {/* 顶部共享活态微缩幽篁书案 */}
      <div className="flex flex-col gap-2">
        <div className="px-0.5 text-[12.5px] font-semibold text-foreground">实时效果预览</div>
        <LiveAtelierDeskPreview host="fonts" />
      </div>

      {/* 三域字体配置 */}
      <SettingsGroupCard
        title="三域字体配置"
        description="分别为软件界面、对话内容与代码区域定制字形，修改后立即生效"
        rowId="settings-row-font-reset"
        focused={focusRowId === 'settings-row-font-reset'}
        headerRight={
          !isAllDefault ? (
            <button
              type="button"
              data-slot="settings-font-reset"
              onClick={() => resetFontPreferences()}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] border border-border bg-background px-2.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>恢复全部默认</span>
            </button>
          ) : null
        }
      >
        <SettingsRow
          rowId="settings-row-font-ui"
          focused={focusRowId === 'settings-row-font-ui'}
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
          focused={focusRowId === 'settings-row-font-prose'}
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
          focused={focusRowId === 'settings-row-font-code'}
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

      {/* 代码排版细节 */}
      <SettingsGroupCard
        title="代码排版细节"
        description="统一校准代码块、差异对比、终端与右侧文件列表的字号尺度与连字显示"
      >
        <SettingsRow
          rowId="settings-row-code-scale"
          focused={focusRowId === 'settings-row-code-scale'}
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
          focused={focusRowId === 'settings-row-code-ligatures'}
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
FontsSection.displayName = 'FontsSection';
