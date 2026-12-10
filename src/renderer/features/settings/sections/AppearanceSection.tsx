/**
 * `[Renderer]` 设置悬浮大卡片「通用与外观」分区面板（对应 `design/0025`）。
 */

import * as React from 'react';
import { ArrowRight } from 'lucide-react';
import { notifyBrowserInternalCookiesChanged } from '@/app/Providers';
import { getVerdorClient } from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import {
  useUiStore,
  type BoardPlacement,
  type ChatStageStyle,
  type MarkdownReadingScale,
  type MarkdownStreamingStyle,
  type MarkdownTypographyPreset,
  type MotionMode,
  type ThemeMode,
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
// 导出属性契约与通用外观设置分区
// ==============================

/** {@link AppearanceSection} 组件属性。 */
export interface AppearanceSectionProps {
  /** 从跨分组搜索或深链跳转过来时需要脉冲高亮的目标行标识。 */
  readonly focusRowId?: string | null;
}

const THEME_OPTIONS: readonly SettingsSegmentOption<ThemeMode>[] = Object.freeze([
  { value: 'light', label: '日和浅色', dataSlot: 'settings-theme-light' },
  { value: 'dark', label: '墨竹暗色', dataSlot: 'settings-theme-dark' },
  { value: 'system', label: '跟随系统', dataSlot: 'settings-theme-system' },
]);

const MOTION_OPTIONS: readonly SettingsSegmentOption<MotionMode>[] = Object.freeze([
  { value: 'full', label: '标准', dataSlot: 'settings-motion-full' },
  { value: 'reduced', label: '精简', dataSlot: 'settings-motion-reduced' },
  { value: 'off', label: '关闭', dataSlot: 'settings-motion-off' },
  { value: 'system', label: '跟随系统', dataSlot: 'settings-motion-system' },
]);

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

const CHAT_STAGE_STYLE_OPTIONS: readonly SettingsSegmentOption<ChatStageStyle>[] = Object.freeze([
  { value: 'quiet-tactile', label: '静谧裱框', dataSlot: 'settings-chat-stage-style-quiet-tactile' },
  {
    value: 'editorial-study',
    label: '书斋宣纸',
    dataSlot: 'settings-chat-stage-style-editorial-study',
  },
  {
    value: 'precision-workbench',
    label: '精密手账',
    dataSlot: 'settings-chat-stage-style-precision-workbench',
  },
]);

const BOARD_PLACEMENT_OPTIONS: readonly SettingsSegmentOption<BoardPlacement>[] = Object.freeze([
  { value: 'embedded', label: '内部看板', dataSlot: 'settings-board-embedded-option' },
  { value: 'floating', label: '悬浮看板', dataSlot: 'settings-board-floating-option' },
]);

/**
 * `[Renderer]` 设置大卡片「通用与外观」分区。
 *
 * @remarks
 * 顶部嵌入 {@link LiveAtelierDeskPreview}，下方依次收敛「视觉与交互节奏」与「对话阅读与排版」
 * 两大同心圆角分组卡片。
 */
export const AppearanceSection: React.FC<AppearanceSectionProps> = ({ focusRowId }) => {
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const motionMode = useUiStore((s) => s.motionMode);
  const setMotionMode = useUiStore((s) => s.setMotionMode);
  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);
  const setWebPreviewEnabled = useUiStore((s) => s.setWebPreviewEnabled);
  const markdownPreset = useUiStore((s) => s.markdownPreset);
  const setMarkdownPreset = useUiStore((s) => s.setMarkdownPreset);
  const markdownScale = useUiStore((s) => s.markdownScale);
  const setMarkdownScale = useUiStore((s) => s.setMarkdownScale);
  const markdownStreamingStyle = useUiStore((s) => s.markdownStreamingStyle);
  const setMarkdownStreamingStyle = useUiStore((s) => s.setMarkdownStreamingStyle);
  const chatStageStyle = useUiStore((s) => s.chatStageStyle);
  const setChatStageStyle = useUiStore((s) => s.setChatStageStyle);
  const boardPlacement = useUiStore((s) => s.boardPlacement);
  const setBoardPlacement = useUiStore((s) => s.setBoardPlacement);
  const floatingOverlayHeightPct = useUiStore((s) => s.floatingOverlayHeightPct);
  const setFloatingOverlayHeightPct = useUiStore((s) => s.setFloatingOverlayHeightPct);
  const floatingBoardWidthPx = useUiStore((s) => s.floatingBoardWidthPx);
  const setFloatingBoardWidthPx = useUiStore((s) => s.setFloatingBoardWidthPx);
  const pushToast = useUiStore((s) => s.pushToast);

  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const activeNodeKey = useConnectionStore(
    (s) =>
      s.activeNodeId ||
      s.connection.handshake?.daemonId ||
      s.connection.endpointAddress ||
      s.connection.mode ||
      '',
  );
  const isConnected = connectionStatus === 'connected';

  const [allowInternalCookies, setAllowInternalCookies] = React.useState(false);
  const [browserSupported, setBrowserSupported] = React.useState(false);
  const [browserSaving, setBrowserSaving] = React.useState(false);
  const requestGenRef = React.useRef(0);

  const syncDaemonBrowserConfig = React.useCallback(async () => {
    if (!isConnected) {
      setBrowserSupported(false);
      return;
    }
    const gen = ++requestGenRef.current;
    const client = getVerdorClient();
    try {
      const summary = await client.getConfigSummary();
      if (gen !== requestGenRef.current) return;
      setBrowserSupported(typeof summary.allowBrowserInternalCookies === 'boolean');
      setAllowInternalCookies(Boolean(summary.allowBrowserInternalCookies));
    } catch {
      if (gen !== requestGenRef.current) return;
      setBrowserSupported(false);
    }
  }, [isConnected]);

  React.useEffect(() => {
    void syncDaemonBrowserConfig();
  }, [activeNodeKey, syncDaemonBrowserConfig]);

  const handleToggleInternalCookies = async (next: boolean) => {
    if (!isConnected || browserSaving) return;
    const prev = allowInternalCookies;
    setAllowInternalCookies(next);
    setBrowserSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({
        allowBrowserInternalCookies: next,
      });
      const resolved = Boolean(updated.allowBrowserInternalCookies);
      setAllowInternalCookies(resolved);
      notifyBrowserInternalCookiesChanged(resolved);
    } catch (error) {
      setAllowInternalCookies(prev);
      pushToast(
        `更新内置浏览器 Cookie 授权失败：${error instanceof Error ? error.message : String(error)}`,
        'error',
      );
    } finally {
      setBrowserSaving(false);
    }
  };

  return (
    <div
      data-slot="settings-appearance-section"
      aria-label="通用与外观"
      className="flex flex-col gap-5"
    >
      {/* 顶部共享活态微缩幽篁书案 */}
      <div className="flex flex-col gap-2">
        <div className="px-0.5 text-[12.5px] font-semibold text-foreground">实时效果预览</div>
        <LiveAtelierDeskPreview host="appearance" />
      </div>

      {/* 视觉与交互节奏 */}
      <SettingsGroupCard
        title="视觉与交互节奏"
        description="即时联动工作台明暗主题、动效舒适度与实况看板形态"
        dataSlot="settings-appearance-visual-card"
      >
        <SettingsRow
          rowId="settings-row-theme"
          focused={focusRowId === 'settings-row-theme'}
          dataSlot="settings-theme"
          title="界面主题"
          description="「日和竹影」暖米纸浅色 或「墨竹夜露」暖炭暗色"
        >
          <SettingsSegmentedControl
            value={theme}
            options={THEME_OPTIONS}
            onChange={setTheme}
            ariaLabel="界面主题"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-motion"
          focused={focusRowId === 'settings-row-motion'}
          dataSlot="settings-motion"
          title="动效档位"
          description="按需选择标准动效、精简过渡、关闭或跟随系统无障碍设置"
        >
          <SettingsSegmentedControl
            value={motionMode}
            options={MOTION_OPTIONS}
            onChange={setMotionMode}
            ariaLabel="动效档位"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-board-placement"
          focused={focusRowId === 'settings-row-board-placement'}
          dataSlot="settings-board-placement"
          title="实况看板形态"
          description="可停靠于右侧面板（纯净平铺）或以悬浮卡片组呈现在对话区；悬浮尺寸与高度均在此统一调节"
        >
          <SettingsSegmentedControl
            value={boardPlacement}
            options={BOARD_PLACEMENT_OPTIONS}
            onChange={setBoardPlacement}
            ariaLabel="实况看板形态"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-board-floating-sizing"
          focused={focusRowId === 'settings-row-board-floating-sizing'}
          dataSlot="settings-board-floating-sizing"
          title="悬浮看板尺寸"
          description={
            boardPlacement === 'floating'
              ? '调节窄屏覆盖悬浮高度与卡片列宽；悬浮态也可直接左右拖拽首张「项目」卡片调宽'
              : '切换为悬浮看板后生效；调节窄屏覆盖悬浮高度与卡片列宽，也可拖动首张「项目」卡片调宽'
          }
        >
          <div
            className={`flex flex-wrap items-center justify-end gap-2 transition-opacity duration-150 ${
              boardPlacement === 'floating' ? 'opacity-100' : 'opacity-65'
            }`}
          >
            <div className="flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-2 py-1">
              <span className="text-[11px] text-muted-foreground">覆盖高度</span>
              <input
                type="range"
                min={20}
                max={85}
                step={5}
                value={floatingOverlayHeightPct}
                aria-label="悬浮看板覆盖高度"
                data-slot="settings-board-height-range"
                onChange={(event) => setFloatingOverlayHeightPct(Number(event.target.value))}
                className="h-1.5 w-20 cursor-pointer accent-primary"
              />
              <span className="w-8 text-right font-mono text-[11px] tabular-nums text-primary">
                {floatingOverlayHeightPct}%
              </span>
            </div>

            <div className="flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-2 py-1">
              <span className="text-[11px] text-muted-foreground">列宽</span>
              <span
                data-slot="settings-board-width-value"
                className="font-mono text-[11px] tabular-nums text-foreground"
              >
                {floatingBoardWidthPx}px
              </span>
              {floatingBoardWidthPx !== 356 ? (
                <button
                  type="button"
                  data-slot="settings-board-width-reset"
                  onClick={() => setFloatingBoardWidthPx(356)}
                  className="rounded px-1 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  复位
                </button>
              ) : null}
            </div>
          </div>
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-web-preview"
          focused={focusRowId === 'settings-row-web-preview'}
          dataSlot="settings-web-preview"
          title="公网链接自动预览"
          description="悬停或展示对话中的公网链接时自动获取网页摘要卡片，关闭后仅显示轻量域名提示"
        >
          <SettingsSwitch
            checked={webPreviewEnabled}
            onCheckedChange={setWebPreviewEnabled}
            ariaLabel="公网链接自动预览"
            dataSlot="settings-web-preview-switch"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-browser-internal-cookies"
          focused={focusRowId === 'settings-row-browser-internal-cookies'}
          dataSlot="settings-browser-internal-cookies"
          title="允许使用内置浏览器 Cookie"
          description={
            !isConnected || !browserSupported
              ? '当前设备服务暂不支持此项，连接新版服务后即可开启'
              : !webPreviewEnabled
                ? '需先开启「公网链接自动预览」后生效；开启后可复用内置浏览器同域登录态，跨站跳转自动清除凭据'
                : '开启后，公网链接摘要预览访问需登录的同域页面时，可使用内置浏览器已保存的 Cookie；默认关闭，跨站跳转自动清除凭据'
          }
        >
          <SettingsSwitch
            checked={allowInternalCookies}
            disabled={!isConnected || !browserSupported || !webPreviewEnabled || browserSaving}
            onCheckedChange={(checked) => void handleToggleInternalCookies(checked)}
            ariaLabel="允许使用内置浏览器 Cookie"
            dataSlot="settings-browser-internal-cookies-switch"
          />
        </SettingsRow>
      </SettingsGroupCard>

      {/* 对话阅读与排版 */}
      <SettingsGroupCard
        title="对话阅读与排版"
        description="统一调节对话主区视觉风格、文档精读与长文流式输出节奏"
        dataSlot="settings-appearance-reading-card"
      >
        <SettingsRow
          rowId="settings-row-chat-stage-style"
          focused={focusRowId === 'settings-row-chat-stage-style'}
          dataSlot="settings-chat-stage-style"
          title="对话主区样式"
          description="静谧裱框突出输入舱脉搏条，书斋宣纸注重长文阅读与 12 格心跳卡，精密手账提供顶部遥测仪与时间码列"
        >
          <SettingsSegmentedControl
            value={chatStageStyle}
            options={CHAT_STAGE_STYLE_OPTIONS}
            onChange={setChatStageStyle}
            ariaLabel="对话主区样式"
          />
        </SettingsRow>

        <SettingsRow
          rowId="settings-row-markdown-preset"
          focused={focusRowId === 'settings-row-markdown-preset'}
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
          focused={focusRowId === 'settings-row-markdown-scale'}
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
          focused={focusRowId === 'settings-row-markdown-streaming'}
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

        <SettingsRow
          title="字体与代码字形"
          description="分别为软件界面、对话内容与代码区域定制字体、代码字号及编程连字"
        >
          <button
            type="button"
            data-slot="settings-go-fonts-btn"
            onClick={() => useUiStore.getState().setSettingsSection('fonts')}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            <span>前往字体设置</span>
            <ArrowRight className="size-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </SettingsRow>
      </SettingsGroupCard>
    </div>
  );
};
AppearanceSection.displayName = 'AppearanceSection';
