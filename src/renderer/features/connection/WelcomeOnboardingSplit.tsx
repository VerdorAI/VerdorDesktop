/**
 * `[Renderer]` 幽篁首次启动双栏欢迎引导组件（宣纸手卷 · 青花墨竹）。
 *
 * @remarks
 * 对应设计与规范见 `design/0034`、`design/0007`、`spec/0007` 与 `spec/0008`。
 */

import * as React from 'react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { connectionDiagnostic } from '@/lib/presentError';
import { ArrowRight, Check, ChevronDown, Copy } from 'lucide-react';
import type { DaemonBootstrapState } from '@shared/contracts/desktop-api';
import type { LocalDaemonProbeResult, LocalRuntimeLaunchMode } from '@shared/types/index';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { DaemonBootstrapBanner } from './DaemonBootstrapBanner';

// ==============================
// 导出属性契约与宣纸手卷欢迎分栏组件
// ==============================

/**
 * {@link WelcomeOnboardingSplit} 组件输入属性。
 */
export interface WelcomeOnboardingSplitProps {
  /** 当前选中的本机默认启动方式（`'ephemeral'` 随应用启动与退出 / `'persistent'` 后台常驻运行）。 */
  selectedLaunchMode: LocalRuntimeLaunchMode;
  /** 切换选中的本机默认启动方式回调。 */
  onSelectLaunchMode: (mode: LocalRuntimeLaunchMode) => void;
  /** 本机后台服务探活结果。 */
  probeResult: LocalDaemonProbeResult | null;
  /** 是否正在执行本机服务探活。 */
  probingLocal: boolean;
  /** 引导接入过程中的错误提示；无错误时为 `null`。 */
  error: string | null;
  /** 点击「保存并进入工作台」主按钮时的异步回调。 */
  onSaveAndEnter: () => Promise<void>;
  /** 点击「连接其他设备」时滚动展开下方全部接入卡片的回调。 */
  onExploreManualNodes: () => void;
  /** 可选：首次启动缺少本机服务程序时的自动下载准备状态。 */
  bootstrapState?: DaemonBootstrapState | null;
  /** 可选：手动选择本地程序失败时的提示。 */
  selectBinaryError?: string | null;
  /** 可选：触发或重试下载本地服务程序的回调。 */
  onRetryBootstrap?: () => void;
  /** 可选：在启动失败时强制重新下载并覆盖托管本地服务程序的回调。 */
  onReinstallBootstrap?: () => void;
  /** 可选：打开系统选择器手动指定本地服务程序的回调。 */
  onSelectLocalBinary?: () => void;
}

/**
 * `[Renderer]` 幽篁首次启动欢迎引导双栏视图（宣纸手卷 · 青花墨竹画屏）。
 *
 * @remarks
 * - 左侧（44%）：衬线标题、本机服务探测状态条、「随应用启动与退出」与「后台常驻运行」
 *   双行法则单选卡片，以及「保存并进入工作台」与「连接其他设备」入口；全部使用语义 CSS 变量原生适配双主题；
 * - 右侧（56%）：日和障子门暖阳竹影工笔画屏，随左侧所选运行模式实时更新左下角状态浮笺。
 */
export const WelcomeOnboardingSplit: React.FC<WelcomeOnboardingSplitProps> = ({
  selectedLaunchMode,
  onSelectLaunchMode,
  probeResult,
  probingLocal,
  error,
  onSaveAndEnter,
  onExploreManualNodes,
  bootstrapState,
  selectBinaryError,
  onRetryBootstrap,
  onReinstallBootstrap,
  onSelectLocalBinary,
}) => {
  const { t } = useAppTranslation('nav');
  const [copyState, setCopyState] = React.useState<'idle' | 'copied' | 'failed'>('idle');

  const isBootstrapPreparing =
    bootstrapState?.status === 'checking' ||
    bootstrapState?.status === 'downloading' ||
    bootstrapState?.status === 'verifying';

  const probeAlive = Boolean(probeResult?.alive);

  const probeStatusText = probingLocal
    ? t('connection.onboarding.probing')
    : probeAlive
      ? t('connection.onboarding.probeAlive')
      : t('connection.onboarding.probeIdle');

  const runtimeTitle = probeAlive
    ? t('connection.onboarding.runtimeAliveTitle')
    : selectedLaunchMode === 'persistent'
      ? t('connection.onboarding.runtimePersistentTitle')
      : t('connection.onboarding.runtimeEphemeralTitle');

  const runtimeMeta = probeAlive
    ? t('connection.onboarding.runtimeAliveMeta')
    : selectedLaunchMode === 'persistent'
      ? t('connection.onboarding.runtimePersistentMeta')
      : t('connection.onboarding.runtimeEphemeralMeta');

  const runtimeBadge = probeAlive
    ? t('connection.onboarding.badgeDirect')
    : selectedLaunchMode === 'persistent'
      ? t('connection.onboarding.badgeBackground')
      : t('connection.onboarding.badgeRecommended');

  const handleRadioKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.key === 'ArrowDown' ||
      event.key === 'ArrowRight' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowLeft'
    ) {
      event.preventDefault();
      onSelectLaunchMode(selectedLaunchMode === 'ephemeral' ? 'persistent' : 'ephemeral');
    }
  };

  const diagnostic = connectionDiagnostic(error);
  const handleCopyError = () => {
    if (!error || typeof navigator === 'undefined' || !navigator.clipboard) {
      setCopyState('failed');
      return;
    }
    void navigator.clipboard
      .writeText(diagnostic)
      .then(() => {
        setCopyState('copied');
        window.setTimeout(() => setCopyState('idle'), 1800);
      })
      .catch(() => {
        setCopyState('failed');
      });
  };

  return (
    <section
      data-slot="welcome-onboarding-card"
      aria-label={t('connection.onboarding.sectionAria')}
      className="grid min-h-[calc(100vh-48px)] w-full grid-cols-1 bg-background lg:grid-cols-[44%_56%]"
    >
      {/* 左侧 44%：语义 Token 驱动的交互控件区（原生适配 Light / Dark 双主题） */}
      <div className="flex flex-col justify-between px-7 py-8 sm:px-11 lg:py-9 lg:pr-10 lg:pl-[52px]">
        <div className="my-auto max-w-[468px] space-y-5">
          <div>
            <div className="mb-3 inline-flex items-center gap-2 font-serif text-[13px] tracking-[0.14em] text-emphasis">
              <span aria-hidden="true" className="h-[1px] w-5 bg-primary/55" />
              <span>{t('connection.onboarding.eyebrow')}</span>
            </div>
            <h1 className="font-serif text-[32px] leading-[1.24] font-semibold tracking-[-0.01em] text-foreground sm:text-[37px]">
              {t('connection.onboarding.heroLine1')}
              <br />
              {t('connection.onboarding.heroLine2')}
            </h1>
            <p className="mt-3.5 text-[13.5px] leading-[1.72] text-muted-foreground">
              {t('connection.onboarding.heroDesc')}
            </p>
          </div>

          {/* 本机服务检测状态条 */}
          <div
            data-slot="onboarding-probe-status"
            className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/65 px-3.5 py-2.5 text-[12.5px] text-foreground"
          >
            <StatusIndicator
              status={probeAlive ? 'connected' : probingLocal ? 'connecting' : 'idle'}
            />
            <span className="min-w-0 flex-1 leading-snug">{probeStatusText}</span>
          </div>

          {/* 首次启动缺少本机运行服务时的按需下载与三路出口引导卡片 */}
          {bootstrapState && onRetryBootstrap && onSelectLocalBinary ? (
            <DaemonBootstrapBanner
              bootstrap={bootstrapState}
              selectError={selectBinaryError}
              onRetryDownload={onRetryBootstrap}
              onSelectLocalBinary={onSelectLocalBinary}
              onSkipToRemote={onExploreManualNodes}
            />
          ) : null}

          {/* 双行法则单选卡片 */}
          <div
            role="radiogroup"
            aria-label={t('connection.onboarding.radioGroupAria')}
            onKeyDown={handleRadioKeyDown}
            className="space-y-3 pt-0.5"
          >
            <LaunchModePaperOption
              slot="onboarding-mode-ephemeral"
              modeKey="startup-mode-ephemeral"
              active={selectedLaunchMode === 'ephemeral'}
              title={t('connection.onboarding.runtimeEphemeralTitle')}
              badge={t('connection.onboarding.badgeRecommended')}
              description={t('connection.onboarding.ephemeralDesc')}
              onClick={() => onSelectLaunchMode('ephemeral')}
            />
            <LaunchModePaperOption
              slot="onboarding-mode-persistent"
              modeKey="startup-mode-persistent"
              active={selectedLaunchMode === 'persistent'}
              title={t('connection.onboarding.runtimePersistentTitle')}
              description={t('connection.onboarding.persistentDesc')}
              onClick={() => onSelectLaunchMode('persistent')}
            />
          </div>

          {/* 三段式启动失败反馈：人话结果 + 恢复动作 + 默认折叠详情 */}
          {error ? (
            <div
              role="alert"
              data-slot="onboarding-error-banner"
              className="space-y-2.5 rounded-lg border border-destructive/35 bg-destructive/8 px-3.5 py-3 text-[12.5px] text-foreground"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-destructive">
                  {t('connection.onboarding.errorTitle')}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isBootstrapPreparing}
                    onClick={() => void onSaveAndEnter()}
                    className="h-7 px-2.5 text-[12px]"
                  >
                    {t('connection.onboarding.retryConnect')}
                  </Button>
                  {onReinstallBootstrap ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-slot="onboarding-reinstall-daemon-btn"
                      disabled={isBootstrapPreparing}
                      onClick={onReinstallBootstrap}
                      className="h-7 px-2.5 text-[12px]"
                    >
                      {isBootstrapPreparing
                        ? t('connection.onboarding.downloadingService')
                        : t('connection.onboarding.redownloadService')}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onExploreManualNodes}
                    className="h-7 px-2.5 text-[12px]"
                  >
                    {t('connection.onboarding.switchOtherDevice')}
                  </Button>
                </div>
              </div>
              <details className="text-[12px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  {t('connection.onboarding.viewDetails')}
                </summary>
                <div className="mt-2 space-y-2 rounded-lg border border-border bg-background/80 p-2.5">
                  <pre className="max-h-28 select-all overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-muted-foreground">
                    {diagnostic}
                  </pre>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyError}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] text-foreground tx-fast cursor-pointer hover:bg-accent"
                    >
                      {copyState === 'copied' ? (
                        <>
                          <Check className="size-3 text-emphasis" strokeWidth={1.75} />
                          <span>{t('connection.onboarding.copiedDiagnostics')}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="size-3" strokeWidth={1.75} />
                          <span>{t('connection.onboarding.copyDiagnostics')}</span>
                        </>
                      )}
                    </button>
                    {copyState === 'failed' ? (
                      <span className="text-[11px] text-muted-foreground">
                        {t('connection.onboarding.manualCopyHint')}
                      </span>
                    ) : null}
                  </div>
                </div>
              </details>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3.5 pt-1.5">
            <AsyncActionButton
              variant="default"
              size="default"
              data-slot="onboarding-save-enter-btn"
              data-action="onboarding-start-btn"
              loadingText={t('connection.onboarding.connecting')}
              onClick={onSaveAndEnter}
              className="h-11 rounded-lg bg-primary px-6 text-[14px] font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 active:scale-[0.988]"
            >
              <span>{t('connection.onboarding.saveAndEnter')}</span>
              <ArrowRight className="size-4" strokeWidth={1.8} />
            </AsyncActionButton>

            <button
              type="button"
              data-slot="onboarding-other-nodes-btn"
              onClick={onExploreManualNodes}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-2 text-[13px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-emphasis"
            >
              <span>{t('connection.onboarding.connectOtherDevices')}</span>
              <ChevronDown className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 pt-6 text-[12px] text-muted-foreground">
          <span aria-hidden="true" className="inline-block size-1 rounded-full bg-primary/45" />
          <span>{t('connection.onboarding.footerHint')}</span>
        </div>
      </div>

      {/* 右侧 56%：青花墨竹障子门画屏 */}
      <aside
        aria-label={t('connection.onboarding.shojiAsideAria')}
        className="relative m-1.5 mb-5 mr-5 hidden min-h-[560px] flex-col justify-between overflow-hidden rounded-2xl border border-border p-7 shadow-[var(--shadow-float-panel)] md:mx-7 md:mb-6 md:flex lg:m-1 lg:mb-5 lg:mr-5"
        style={{
          background: [
            'linear-gradient(132deg, rgba(255, 253, 244, 0.76) 0%, rgba(250, 246, 233, 0.34) 40%, rgba(226, 220, 204, 0.46) 78%, rgba(213, 207, 190, 0.68) 100%)',
            'radial-gradient(ellipse 84% 70% at 78% 14%, rgba(255, 252, 238, 0.99) 0%, rgba(241, 237, 223, 0.92) 58%, rgba(218, 212, 195, 1) 100%)',
          ].join(', '),
        }}
      >
        {/* 障子木格、斜阳晨光与多层次工笔水墨修竹画布 */}
        <ShojiBambooScrollSvg />

        {/* @sop-exempt-hex: shoji-illustration-start */}
        {/* 右上竖排题字与金石篆刻「幽篁」朱砂印章（隶属宣纸插画画屏） */}
        <div className="relative z-[2] flex items-start justify-end gap-3.5 pt-1 pr-1 select-none">
          <div
            className="font-serif text-[14px] leading-[1.85] tracking-[0.28em] text-[#4d4a42]"
            style={{ writingMode: 'vertical-rl' }}
          >
            {t('connection.onboarding.shojiPoem')}
          </div>
          <CinnabarSeal label={t('connection.onboarding.sealText')} />
        </div>
        {/* @sop-exempt-hex: shoji-illustration-end */}

        {/* 左下角实时启动方式状态浮笺（采用语义变量，双主题下均保持清晰对比度） */}
        <div className="relative z-[2] flex max-w-[390px] items-stretch gap-3 self-start rounded-xl border border-border bg-card/96 px-3.5 py-2.5 shadow-[var(--shadow-popover)]">
          <span
            aria-hidden="true"
            className={cn(
              'my-0.5 w-[3px] shrink-0 rounded-full tx-fast',
              probeAlive
                ? 'bg-primary'
                : selectedLaunchMode === 'persistent'
                  ? 'bg-lapis'
                  : 'bg-primary',
            )}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2.5">
              <span className="truncate text-[12.5px] font-semibold text-card-foreground">
                {runtimeTitle}
              </span>
              <span className="shrink-0 rounded-sm border border-emphasis/20 bg-emphasis/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis">
                {runtimeBadge}
              </span>
            </div>
            <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
              {runtimeMeta}
            </div>
          </div>
        </div>
      </aside>
    </section>
  );
};
WelcomeOnboardingSplit.displayName = 'WelcomeOnboardingSplit';

// ==============================
// 内部纸感单选卡片组件
// ==============================

interface LaunchModePaperOptionProps {
  slot: string;
  modeKey: string;
  active: boolean;
  title: string;
  badge?: string;
  description: string;
  onClick: () => void;
}

function LaunchModePaperOption({
  slot,
  modeKey,
  active,
  title,
  badge,
  description,
  onClick,
}: LaunchModePaperOptionProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      data-slot={slot}
      data-mode-option={modeKey}
      onClick={onClick}
      className={cn(
        'group relative flex w-full items-start justify-between gap-3.5 rounded-lg border px-4.5 py-4 text-left tx-fast cursor-pointer',
        active
          ? 'border-emphasis bg-card ring-1 ring-emphasis/60'
          : 'border-border bg-card/85 hover:-translate-y-[1px] hover:border-emphasis/45 hover:bg-card hover:shadow-sm',
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-[14.5px] font-semibold text-card-foreground">
          <span>{title}</span>
          {badge ? (
            <span className="rounded-full border border-emphasis/20 bg-emphasis/10 px-2 py-0.5 text-[11px] font-medium text-emphasis">
              {badge}
            </span>
          ) : null}
        </div>
        <p className="mt-1.5 text-[12.5px] leading-[1.58] text-muted-foreground">{description}</p>
      </div>
      <span
        aria-hidden="true"
        className={cn(
          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px] tx-fast',
          active
            ? 'border-primary bg-primary'
            : 'border-input bg-background group-hover:border-muted-foreground',
        )}
      >
        {active ? <span className="size-1.5 rounded-full bg-primary-foreground" /> : null}
      </span>
    </button>
  );
}

/* @sop-exempt-hex: shoji-illustration-start */
/**
 * 右上角「幽篁」朱砂金石篆刻印章（带手作残边刀意与宣纸微渗肌理）。
 */
function CinnabarSeal({ label }: { label: string }) {
  return (
    <div
      className="relative inline-flex items-center justify-center px-[7px] py-[8px] shadow-[0_3px_10px_-3px_rgba(154,48,38,0.38)]"
      style={{ writingMode: 'vertical-rl' }}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 28 52"
        fill="none"
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        <rect x="0.75" y="0.75" width="26.5" height="50.5" rx="3.2" fill="#a5382e" />
        <path d="M1 14 C9 11, 19 16, 27 12 L27 51 L1 51 Z" fill="#952f26" fillOpacity="0.38" />
        <path
          d="M3.2 7.5 V3.5 H24.8 V21.5 M24.8 25.2 V48.5 H11.5 M7.8 48.5 H3.2 V12.2"
          stroke="#f6efe4"
          strokeOpacity="0.64"
          strokeWidth="0.9"
          strokeLinecap="round"
        />
        <circle cx="5.5" cy="18.5" r="0.7" fill="#ebdfc9" fillOpacity="0.32" />
        <circle cx="22.5" cy="39.5" r="0.8" fill="#ebdfc9" fillOpacity="0.28" />
      </svg>
      <span className="relative z-[1] font-serif text-[12px] leading-[1.22] font-bold tracking-[0.16em] text-[#faf7f0]">
        {label}
      </span>
    </div>
  );
}

// ==============================
// 工笔水墨竹影障子门矢量构图与几何算法
// ==============================

interface CulmNodePoint {
  x: number;
  y: number;
  r: number;
}

interface CulmSegmentGeometry {
  key: string;
  bodyPath: string;
  highlightPath: string;
  nodeLowerArc?: string;
  nodeFrostArc?: string;
  nodeUpperArc?: string;
}

interface LeafSpec {
  /** 叶基锚点 X（严格生发于细枝梢头或节位）。 */
  x: number;
  /** 叶基锚点 Y。 */
  y: number;
  /** 主舒展角度（度，0 向右，90 向下，180 向左，-90 向上）。 */
  angle: number;
  /** 叶片总长（px）。 */
  length: number;
  /** 叶片最大饱满宽度（px）。 */
  width: number;
  /** 叶尖受重力或微风产生的弧线垂弯量（正数顺时针垂弧，负数逆时针轻扬）。 */
  arch: number;
  /** 黛墨浓淡色阶。 */
  tone: 'deep' | 'ink' | 'mid' | 'fresh' | 'mist' | 'shadow';
  /** 透明度（营造水墨层叠通透感）。 */
  opacity?: number;
  /** 是否勾勒前景细叶脉。 */
  vein?: boolean;
}

interface ComputedLeafGeometry {
  key: string;
  fill: string;
  opacity: number;
  stemPath: string;
  bodyPath: string;
  veinPath?: string;
}

const LEAF_TONE_PALETTE: Record<LeafSpec['tone'], string> = {
  deep: '#172639',
  ink: '#20334b',
  mid: '#2e4664',
  fresh: '#3f5978',
  mist: '#546b88',
  shadow: '#5c6167',
};

function fmt(n: number): string {
  return Number(n.toFixed(1)).toString();
}

/**
 * 根据竹节控制点序列生成「节口微扩、节间收腰、由下至上自然渐细且带微弓风骨」的分节竹竿与双线白霜竹节环。
 */
function buildSegmentedCulm(
  idPrefix: string,
  nodes: readonly CulmNodePoint[],
  openTopTip = false,
): CulmSegmentGeometry[] {
  const segments: CulmSegmentGeometry[] = [];
  for (let i = 0; i < nodes.length - 1; i += 1) {
    const p0 = nodes[i]!;
    const p1 = nodes[i + 1]!;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = dy / len;
    const ny = -dx / len;

    const isFirst = i === 0;
    const isLast = i === nodes.length - 2;

    const gap0 = isFirst ? 0 : 1.15;
    const gap1 = isLast && !openTopTip ? 0 : 1.15;
    const sx = p0.x + (dx / len) * gap0;
    const sy = p0.y + (dy / len) * gap0;
    const ex = p1.x - (dx / len) * gap1;
    const ey = p1.y - (dy / len) * gap1;

    const r0 = p0.r * (isFirst ? 1.0 : 1.05);
    const r1 = p1.r * (isLast && !openTopTip ? 1.0 : 1.04);
    const rMid = ((p0.r + p1.r) / 2) * 0.89;

    const curveBias = i % 2 === 0 ? -0.55 : 0.4;
    const mx = (sx + ex) / 2 + nx * curveBias;
    const my = (sy + ey) / 2 + ny * curveBias;

    const l0x = sx + nx * r0;
    const l0y = sy + ny * r0;
    const l1x = ex + nx * r1;
    const l1y = ey + ny * r1;
    const lmx = mx + nx * rMid;
    const lmy = my + ny * rMid;

    const r0x = sx - nx * r0;
    const r0y = sy - ny * r0;
    const r1x = ex - nx * r1;
    const r1y = ey - ny * r1;
    const rmx = mx - nx * rMid;
    const rmy = my - ny * rMid;

    const bodyPath = [
      `M ${fmt(l0x)} ${fmt(l0y)}`,
      `Q ${fmt(lmx)} ${fmt(lmy)} ${fmt(l1x)} ${fmt(l1y)}`,
      `L ${fmt(r1x)} ${fmt(r1y)}`,
      `Q ${fmt(rmx)} ${fmt(rmy)} ${fmt(r0x)} ${fmt(r0y)}`,
      'Z',
    ].join(' ');

    const h0x = sx - nx * (r0 * 0.34);
    const h0y = sy - ny * (r0 * 0.34);
    const hmx = mx - nx * (rMid * 0.34);
    const hmy = my - ny * (rMid * 0.34);
    const h1x = ex - nx * (r1 * 0.34);
    const h1y = ey - ny * (r1 * 0.34);
    const highlightPath = `M ${fmt(h0x)} ${fmt(h0y)} Q ${fmt(hmx)} ${fmt(hmy)} ${fmt(h1x)} ${fmt(h1y)}`;

    let nodeLowerArc: string | undefined;
    let nodeFrostArc: string | undefined;
    let nodeUpperArc: string | undefined;

    if (!isLast || openTopTip) {
      const nr = p1.r * 1.15;
      const nlx = p1.x + nx * nr;
      const nly = p1.y + ny * nr;
      const nrx = p1.x - nx * nr;
      const nry = p1.y - ny * nr;
      const dipX = p1.x - (dx / len) * (2.1 + p1.r * 0.16);
      const dipY = p1.y - (dy / len) * (2.1 + p1.r * 0.16);

      nodeLowerArc = `M ${fmt(nlx)} ${fmt(nly + 1.2)} Q ${fmt(dipX)} ${fmt(dipY + 1.5)} ${fmt(nrx)} ${fmt(nry + 1.2)}`;
      nodeFrostArc = `M ${fmt(nlx + 0.3)} ${fmt(nly)} Q ${fmt(dipX)} ${fmt(dipY)} ${fmt(nrx - 0.3)} ${fmt(nry)}`;
      nodeUpperArc = `M ${fmt(nlx + 0.5)} ${fmt(nly - 1.5)} Q ${fmt(dipX)} ${fmt(dipY - 1.6)} ${fmt(nrx - 0.5)} ${fmt(nry - 1.5)}`;
    }

    segments.push({
      key: `${idPrefix}-seg-${i}`,
      bodyPath,
      highlightPath,
      nodeLowerArc,
      nodeFrostArc,
      nodeUpperArc,
    });
  }
  return segments;
}

/**
 * 生成具有国画兰竹撇叶「柔韧叶蒂、饱满叶腹、微弯垂露燕尾尖锋」气韵的单片竹叶路径。
 */
function buildBrushLeaf(key: string, spec: LeafSpec): ComputedLeafGeometry {
  const rad = (spec.angle * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const px = -uy;
  const py = ux;

  const L = spec.length;
  const W = spec.width;
  const arch = spec.arch;

  // 纤细微弧叶蒂连接细枝与叶身基部，消除硬折角
  const bx = spec.x + ux * 3.4 + px * (arch * 0.02);
  const by = spec.y + uy * 3.4 + py * (arch * 0.02);
  const stemPath = `M ${fmt(spec.x)} ${fmt(spec.y)} L ${fmt(bx + ux * 1.4)} ${fmt(by + uy * 1.4)}`;

  // 叶尖点（自然垂弯或迎风轻扬）
  const tipX = spec.x + ux * L + px * arch;
  const tipY = spec.y + uy * L + py * arch;

  // 上叶缘：24% 处圆润鼓腹，66% 处柔弧渐收至细长锋尖
  const c1UpperX = bx + ux * (L * 0.24) + px * (W * 0.98 + arch * 0.12);
  const c1UpperY = by + uy * (L * 0.24) + py * (W * 0.98 + arch * 0.12);
  const c2UpperX = bx + ux * (L * 0.66) + px * (W * 0.34 + arch * 0.56);
  const c2UpperY = by + uy * (L * 0.66) + py * (W * 0.34 + arch * 0.56);

  // 下叶缘：带微妙兰竹反曲柔弧，收束回叶蒂
  const c2LowerX = bx + ux * (L * 0.64) + px * (-W * 0.24 + arch * 0.64);
  const c2LowerY = by + uy * (L * 0.64) + py * (-W * 0.24 + arch * 0.64);
  const c1LowerX = bx + ux * (L * 0.22) + px * (-W * 0.82 + arch * 0.1);
  const c1LowerY = by + uy * (L * 0.22) + py * (-W * 0.82 + arch * 0.1);

  const bodyPath = [
    `M ${fmt(bx)} ${fmt(by)}`,
    `C ${fmt(c1UpperX)} ${fmt(c1UpperY)}, ${fmt(c2UpperX)} ${fmt(c2UpperY)}, ${fmt(tipX)} ${fmt(tipY)}`,
    `C ${fmt(c2LowerX)} ${fmt(c2LowerY)}, ${fmt(c1LowerX)} ${fmt(c1LowerY)}, ${fmt(bx)} ${fmt(by)}`,
    'Z',
  ].join(' ');

  let veinPath: string | undefined;
  if (spec.vein) {
    const vMidX = bx + ux * (L * 0.44) + px * (arch * 0.3 + W * 0.06);
    const vMidY = by + uy * (L * 0.44) + py * (arch * 0.3 + W * 0.06);
    const vEndX = bx + ux * (L * 0.78) + px * (arch * 0.76);
    const vEndY = by + uy * (L * 0.78) + py * (arch * 0.76);
    veinPath = `M ${fmt(bx)} ${fmt(by)} Q ${fmt(vMidX)} ${fmt(vMidY)} ${fmt(vEndX)} ${fmt(vEndY)}`;
  }

  return {
    key,
    fill: LEAF_TONE_PALETTE[spec.tone],
    opacity: spec.opacity ?? 0.9,
    stemPath,
    bodyPath,
    veinPath,
  };
}

function buildLeafGroup(prefix: string, specs: readonly LeafSpec[]): ComputedLeafGeometry[] {
  return specs.map((spec, idx) => buildBrushLeaf(`${prefix}-${idx}`, spec));
}

// --- 预计算静态竹林几何路径（模块加载期执行一次，渲染零开销） ---

// 1. 远景障子纸背投射淡墨竹影（2 竿微曲清影）
const DISTANT_CULM_LEFT = buildSegmentedCulm('shadow-left', [
  { x: 222, y: 768, r: 7.2 },
  { x: 234, y: 594, r: 6.4 },
  { x: 252, y: 422, r: 5.6 },
  { x: 276, y: 252, r: 4.8 },
  { x: 304, y: 86, r: 4.0 },
  { x: 324, y: -18, r: 3.5 },
]);

const DISTANT_CULM_MID = buildSegmentedCulm('shadow-mid', [
  { x: 334, y: 768, r: 4.3 },
  { x: 340, y: 572, r: 3.8 },
  { x: 350, y: 378, r: 3.3 },
  { x: 364, y: 186, r: 2.8 },
  { x: 378, y: -16, r: 2.3 },
]);

const DISTANT_SHADOW_LEAVES = buildLeafGroup('dist-leaf', [
  // 远竹中腰淡影簇
  { x: 274, y: 404, angle: -20, length: 94, width: 10.2, arch: 15, tone: 'shadow', opacity: 0.92 },
  { x: 274, y: 404, angle: 14, length: 108, width: 11.4, arch: 20, tone: 'shadow', opacity: 0.8 },
  { x: 274, y: 404, angle: 44, length: 78, width: 9.2, arch: 13, tone: 'shadow', opacity: 0.68 },
  // 远竹下腰左垂影簇
  { x: 210, y: 570, angle: 198, length: 98, width: 10.6, arch: -16, tone: 'shadow', opacity: 0.88 },
  { x: 210, y: 570, angle: 164, length: 112, width: 11.8, arch: -22, tone: 'shadow', opacity: 0.76 },
  { x: 210, y: 570, angle: 136, length: 78, width: 8.8, arch: -12, tone: 'shadow', opacity: 0.62 },
  // 远竹高处疏影
  { x: 254, y: 230, angle: 192, length: 86, width: 9.2, arch: -14, tone: 'shadow', opacity: 0.75 },
  { x: 254, y: 230, angle: 158, length: 72, width: 8.2, arch: -11, tone: 'shadow', opacity: 0.6 },
]);

// 2. 中景清翠副竹竿（自右下微弧升至中上 y=176 收出纤秀新梢，彻底留白右上题跋与朱砂印区）
const MID_CULM_B = buildSegmentedCulm(
  'mid-culm-b',
  [
    { x: 548, y: 768, r: 5.5 },
    { x: 538, y: 638, r: 4.9 },
    { x: 526, y: 510, r: 4.3 },
    { x: 514, y: 386, r: 3.6 },
    { x: 505, y: 272, r: 2.9 },
    { x: 500, y: 176, r: 2.0 },
  ],
  true,
);

// 3. 前景主君子竿（柔中带刚微弓曲线：446 -> 424 -> 407 -> 397 -> 394 -> 399 -> 408）
const MAIN_CULM_A = buildSegmentedCulm('main-culm-a', [
  { x: 446, y: 768, r: 8.4 },
  { x: 424, y: 632, r: 7.6 },
  { x: 407, y: 496, r: 6.9 },
  { x: 397, y: 362, r: 6.2 },
  { x: 394, y: 228, r: 5.5 },
  { x: 399, y: 98, r: 4.9 },
  { x: 408, y: -18, r: 4.3 },
]);

// 4. 前景右下压角幼篁（稳托画面右下角重心）
const FORE_YOUNG_CULM = buildSegmentedCulm(
  'young-culm-c',
  [
    { x: 662, y: 768, r: 4.3 },
    { x: 632, y: 660, r: 3.7 },
    { x: 604, y: 556, r: 3.0 },
  ],
  true,
);

// 中景副竿与右下幼篁叶簇（清墨与新翠分层，严守右上角 x>540,y<225 题诗净空）
const MID_BAMBOO_LEAVES = buildLeafGroup('mid-leaf', [
  // 副竿顶梢新叶（梢头 484, 118 与次梢 462, 138 —— 扶疏向上，烘托右侧暖阳留白）
  { x: 484, y: 118, angle: -118, length: 74, width: 7.8, arch: -10, tone: 'fresh', opacity: 0.78 },
  { x: 484, y: 118, angle: -152, length: 88, width: 9.0, arch: -15, tone: 'mid', opacity: 0.84, vein: true },
  { x: 484, y: 118, angle: -78, length: 64, width: 7.2, arch: 9, tone: 'mist', opacity: 0.64 },
  { x: 462, y: 138, angle: 194, length: 82, width: 8.6, arch: -13, tone: 'mid', opacity: 0.8 },
  { x: 462, y: 138, angle: 162, length: 70, width: 7.8, arch: -11, tone: 'fresh', opacity: 0.7 },

  // 副竿 y=272 右下清润「个」字叶（梢头 548, 246，位于 y>235 题字正下方，遥相承托）
  { x: 548, y: 246, angle: -8, length: 86, width: 9.0, arch: 14, tone: 'fresh', opacity: 0.76 },
  { x: 548, y: 246, angle: 22, length: 98, width: 10.2, arch: 19, tone: 'mid', opacity: 0.86, vein: true },
  { x: 548, y: 246, angle: 50, length: 76, width: 8.4, arch: 14, tone: 'mist', opacity: 0.65 },

  // 副竿 y=510 左向穿插叶簇（梢头 482, 480）
  { x: 482, y: 480, angle: 198, length: 78, width: 8.4, arch: -12, tone: 'mist', opacity: 0.58 },
  { x: 482, y: 480, angle: 164, length: 96, width: 9.8, arch: -18, tone: 'fresh', opacity: 0.78 },
  { x: 482, y: 480, angle: 132, length: 74, width: 8.2, arch: -13, tone: 'mid', opacity: 0.72 },

  // 右下幼篁斜逸新叶（梢头 572, 508 与 626, 518）
  { x: 572, y: 508, angle: 204, length: 84, width: 9.0, arch: -13, tone: 'mid', opacity: 0.84, vein: true },
  { x: 572, y: 508, angle: 170, length: 104, width: 10.6, arch: -20, tone: 'ink', opacity: 0.88, vein: true },
  { x: 572, y: 508, angle: 138, length: 80, width: 8.6, arch: -14, tone: 'fresh', opacity: 0.74 },
  { x: 626, y: 518, angle: -24, length: 76, width: 8.2, arch: 12, tone: 'fresh', opacity: 0.76 },
  { x: 626, y: 518, angle: 12, length: 90, width: 9.6, arch: 17, tone: 'mid', opacity: 0.84, vein: true },
  { x: 626, y: 518, angle: 44, length: 70, width: 7.8, arch: 12, tone: 'mist', opacity: 0.62 },
]);

// 前景主竿浓淡工笔「个字 / 介字」核心叶簇
const FORE_BAMBOO_LEAVES = buildLeafGroup('fore-leaf', [
  // A1. 主竿中腰左长枝（y=496 出枝 -> 336, 470 与 284, 490）——「竹影扫阶」视觉主簇
  { x: 336, y: 470, angle: 214, length: 90, width: 9.6, arch: -12, tone: 'mist', opacity: 0.56 },
  { x: 284, y: 490, angle: 198, length: 98, width: 10.2, arch: -16, tone: 'fresh', opacity: 0.68 },
  { x: 336, y: 470, angle: 186, length: 114, width: 11.6, arch: -20, tone: 'ink', opacity: 0.92, vein: true },
  { x: 336, y: 470, angle: 154, length: 126, width: 12.4, arch: -25, tone: 'deep', opacity: 0.96, vein: true },
  { x: 336, y: 470, angle: 122, length: 94, width: 10.0, arch: -17, tone: 'mid', opacity: 0.84, vein: true },
  { x: 284, y: 490, angle: 172, length: 120, width: 11.8, arch: -23, tone: 'deep', opacity: 0.94, vein: true },
  { x: 284, y: 490, angle: 140, length: 104, width: 10.6, arch: -19, tone: 'ink', opacity: 0.88, vein: true },
  { x: 284, y: 490, angle: 108, length: 78, width: 8.6, arch: -13, tone: 'mid', opacity: 0.76 },

  // A2. 主竿中段右挑枝（y=362 出枝 -> 464, 322 与 508, 306）——迎阳舒展「介」字簇
  { x: 464, y: 322, angle: -38, length: 80, width: 8.4, arch: 11, tone: 'mist', opacity: 0.58 },
  { x: 464, y: 322, angle: -10, length: 110, width: 11.2, arch: 18, tone: 'ink', opacity: 0.92, vein: true },
  { x: 464, y: 322, angle: 20, length: 122, width: 12.2, arch: 24, tone: 'deep', opacity: 0.95, vein: true },
  { x: 464, y: 322, angle: 50, length: 88, width: 9.4, arch: 16, tone: 'mid', opacity: 0.82 },
  { x: 508, y: 306, angle: -20, length: 96, width: 9.8, arch: 15, tone: 'mid', opacity: 0.85, vein: true },
  { x: 508, y: 306, angle: 10, length: 108, width: 10.8, arch: 20, tone: 'ink', opacity: 0.9, vein: true },
  { x: 508, y: 306, angle: 40, length: 80, width: 8.6, arch: 14, tone: 'fresh', opacity: 0.72 },

  // A3. 主竿高处左清枝（y=228 出枝 -> 328, 192 与 276, 178）——疏朗清举簇
  { x: 328, y: 192, angle: 220, length: 78, width: 8.2, arch: -10, tone: 'mist', opacity: 0.56 },
  { x: 328, y: 192, angle: 190, length: 108, width: 10.8, arch: -18, tone: 'ink', opacity: 0.92, vein: true },
  { x: 328, y: 192, angle: 158, length: 118, width: 11.8, arch: -22, tone: 'deep', opacity: 0.95, vein: true },
  { x: 328, y: 192, angle: 126, length: 86, width: 9.0, arch: -15, tone: 'mid', opacity: 0.8 },
  { x: 276, y: 178, angle: 178, length: 102, width: 10.2, arch: -19, tone: 'ink', opacity: 0.88, vein: true },
  { x: 276, y: 178, angle: 146, length: 90, width: 9.4, arch: -15, tone: 'mid', opacity: 0.8 },
  { x: 276, y: 178, angle: 208, length: 72, width: 7.8, arch: -11, tone: 'fresh', opacity: 0.66 },

  // A4. 主竿顶段左上轻梢（y=98 向左上方 344, 66 出枝，彻底让出右上题字留白）
  { x: 344, y: 66, angle: 206, length: 84, width: 8.8, arch: -13, tone: 'mid', opacity: 0.84, vein: true },
  { x: 344, y: 66, angle: 172, length: 98, width: 10.2, arch: -18, tone: 'deep', opacity: 0.92, vein: true },
  { x: 344, y: 66, angle: 140, length: 76, width: 8.2, arch: -13, tone: 'fresh', opacity: 0.74 },

  // A5. 主竿低位右旁逸小簇（y=632 出枝 -> 472, 600）
  { x: 472, y: 600, angle: -18, length: 80, width: 8.6, arch: 13, tone: 'mid', opacity: 0.82 },
  { x: 472, y: 600, angle: 14, length: 96, width: 10.0, arch: 18, tone: 'ink', opacity: 0.9, vein: true },
  { x: 472, y: 600, angle: 44, length: 74, width: 8.2, arch: 13, tone: 'fresh', opacity: 0.68 },
]);

const SHOJI_VERTICAL_BARS = [180, 360, 540] as const;
const SHOJI_HORIZONTAL_BARS = [124, 248, 372, 496, 620] as const;

/**
 * 日和障子门木格、晨曦斜光束与多层次东方工笔水墨竹林 SVG 画卷。
 */
function ShojiBambooScrollSvg() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 720 760"
      preserveAspectRatio="xMidYMax slice"
      fill="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
    >
      <defs>
        {/* 暖阳斜照晨曦光束渐变 */}
        <linearGradient id="shoji-sunbeam-primary" x1="660" y1="0" x2="170" y2="690" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fffef4" stopOpacity="0.72" />
          <stop offset="48%" stopColor="#fbf5df" stopOpacity="0.3" />
          <stop offset="100%" stopColor="#efe8d2" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="shoji-sunbeam-secondary" x1="510" y1="0" x2="40" y2="560" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fffef5" stopOpacity="0.48" />
          <stop offset="55%" stopColor="#f8f1da" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#ebe4ce" stopOpacity="0" />
        </linearGradient>

        {/* 前景主竹竿立体柱面明暗渐变（右上暖阳受光 -> 黛墨 -> 背光浓黛） */}
        <linearGradient id="culm-grad-main" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#162436" />
          <stop offset="42%" stopColor="#20334b" />
          <stop offset="78%" stopColor="#354e6c" />
          <stop offset="100%" stopColor="#1d2e42" />
        </linearGradient>

        {/* 中景副竹竿清墨渐变 */}
        <linearGradient id="culm-grad-mid" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#233750" />
          <stop offset="55%" stopColor="#324b69" />
          <stop offset="85%" stopColor="#466181" />
          <stop offset="100%" stopColor="#2a3f59" />
        </linearGradient>

        {/* 障子底部腰板温润托底暗影 */}
        <linearGradient id="shoji-bottom-vignette" x1="360" y1="620" x2="360" y2="760" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#d4cdba" stopOpacity="0" />
          <stop offset="100%" stopColor="#c7bfaa" stopOpacity="0.36" />
        </linearGradient>
      </defs>

      {/* 层次 1：障子纸背投射的远景淡墨竹影（隔纸散射水墨意境） */}
      <g opacity="0.15">
        {DISTANT_CULM_MID.map((seg) => (
          <path key={seg.key} d={seg.bodyPath} fill="#6c7076" fillOpacity="0.58" />
        ))}
        {DISTANT_CULM_LEFT.map((seg) => (
          <g key={seg.key}>
            <path d={seg.bodyPath} fill="#575c62" />
            {seg.nodeFrostArc ? (
              <path d={seg.nodeFrostArc} stroke="#dcdfe2" strokeWidth="1.2" strokeOpacity="0.65" />
            ) : null}
          </g>
        ))}
        <path
          d="M252 422 Q264 412 276 404 M234 594 Q222 582 208 570 M276 252 Q266 240 252 230"
          stroke="#575c62"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        {DISTANT_SHADOW_LEAVES.map((leaf) => (
          <path key={leaf.key} d={leaf.bodyPath} fill={leaf.fill} fillOpacity={leaf.opacity} />
        ))}
      </g>

      {/* 层次 2：精细和式障子木格（桧木细棂 + 淡淡木格阴影，克制退后不抢前景） */}
      <g>
        {SHOJI_VERTICAL_BARS.map((x) => (
          <g key={`v-${x}`}>
            <line
              x1={x}
              y1="10"
              x2={x}
              y2="750"
              stroke="#a39780"
              strokeOpacity="0.21"
              strokeWidth="1.5"
            />
            <line
              x1={x + 1.5}
              y1="10"
              x2={x + 1.5}
              y2="750"
              stroke="#fffdf7"
              strokeOpacity="0.38"
              strokeWidth="0.9"
            />
          </g>
        ))}
        {SHOJI_HORIZONTAL_BARS.map((y) => (
          <g key={`h-${y}`}>
            <line
              x1="10"
              y1={y}
              x2="710"
              y2={y}
              stroke="#a39780"
              strokeOpacity="0.17"
              strokeWidth="1.2"
            />
            <line
              x1="10"
              y1={y + 1.2}
              x2="710"
              y2={y + 1.2}
              stroke="#7d725d"
              strokeOpacity="0.065"
              strokeWidth="1"
            />
          </g>
        ))}
        <rect
          x="10"
          y="10"
          width="700"
          height="740"
          rx="12"
          stroke="#9e927b"
          strokeOpacity="0.22"
          strokeWidth="1.4"
        />
      </g>

      {/* 层次 3：右上斜洒而下的暖阳晨曦光束 */}
      <polygon points="480,-20 740,-20 310,760 80,760" fill="url(#shoji-sunbeam-primary)" />
      <polygon points="310,-20 450,-20 60,640 -40,560" fill="url(#shoji-sunbeam-secondary)" />
      <rect x="0" y="620" width="720" height="140" fill="url(#shoji-bottom-vignette)" />

      {/* 层次 4：中景副竹竿与右下幼篁（微错峰轻拂动效 .bamboo-sway-subtle） */}
      <g className="bamboo-sway-subtle">
        {/* 中景副竹竿（548,768 -> 500,176 收出纤细顶梢） */}
        {MID_CULM_B.map((seg) => (
          <g key={seg.key}>
            <path d={seg.bodyPath} fill="url(#culm-grad-mid)" fillOpacity="0.88" />
            <path d={seg.highlightPath} stroke="#ccd5df" strokeOpacity="0.26" strokeWidth="1" />
            {seg.nodeLowerArc ? (
              <path d={seg.nodeLowerArc} stroke="#1c2d42" strokeOpacity="0.72" strokeWidth="1.2" strokeLinecap="round" />
            ) : null}
            {seg.nodeFrostArc ? (
              <path d={seg.nodeFrostArc} stroke="#dde1e7" strokeOpacity="0.82" strokeWidth="1.4" strokeLinecap="round" />
            ) : null}
            {seg.nodeUpperArc ? (
              <path d={seg.nodeUpperArc} stroke="#273b54" strokeOpacity="0.58" strokeWidth="0.9" strokeLinecap="round" />
            ) : null}
          </g>
        ))}

        {/* 右下斜逸幼篁（662,768 -> 604,556） */}
        {FORE_YOUNG_CULM.map((seg) => (
          <g key={seg.key}>
            <path d={seg.bodyPath} fill="url(#culm-grad-mid)" fillOpacity="0.92" />
            <path d={seg.highlightPath} stroke="#d5dce5" strokeOpacity="0.28" strokeWidth="0.9" />
            {seg.nodeFrostArc ? (
              <path d={seg.nodeFrostArc} stroke="#dde1e7" strokeOpacity="0.82" strokeWidth="1.3" strokeLinecap="round" />
            ) : null}
          </g>
        ))}

        {/* 副竿纤秀顶梢与幼篁雀爪细枝 */}
        <g stroke="#2c425e" strokeLinecap="round" strokeLinejoin="round">
          {/* 副竿 y=176 顶梢扶疏分叉 */}
          <path d="M500 176 Q494 146 484 118" strokeWidth="2.4" />
          <path d="M495 156 Q478 146 462 138" strokeWidth="1.5" />
          {/* 副竿 y=272 右下细枝 */}
          <path d="M507 271 Q528 258 548 246" strokeWidth="1.7" />
          {/* 副竿 y=510 左向细枝 */}
          <path d="M523 509 Q502 494 482 480" strokeWidth="1.65" />
          {/* 右下幼篁顶梢分叉小枝 */}
          <path d="M604 556 Q588 532 572 508" strokeWidth="2.1" />
          <path d="M594 540 Q611 528 626 518" strokeWidth="1.45" />
        </g>

        {/* 中景与幼篁竹叶簇 */}
        {MID_BAMBOO_LEAVES.map((leaf) => (
          <g key={leaf.key}>
            <path d={leaf.stemPath} stroke={leaf.fill} strokeOpacity={leaf.opacity} strokeWidth="1.15" strokeLinecap="round" />
            <path d={leaf.bodyPath} fill={leaf.fill} fillOpacity={leaf.opacity} />
            {leaf.veinPath ? (
              <path d={leaf.veinPath} stroke="#90a5be" strokeOpacity="0.28" strokeWidth="0.65" strokeLinecap="round" />
            ) : null}
          </g>
        ))}
      </g>

      {/* 层次 5：前景主君子竹竿、双线霜节、劲挺细枝与「个/介」重墨叶簇（.bamboo-sway） */}
      <g className="bamboo-sway">
        {MAIN_CULM_A.map((seg) => (
          <g key={seg.key}>
            <path d={seg.bodyPath} fill="url(#culm-grad-main)" fillOpacity="0.96" />
            <path d={seg.highlightPath} stroke="#d8dee6" strokeOpacity="0.32" strokeWidth="1.35" />
            {seg.nodeLowerArc ? (
              <path d={seg.nodeLowerArc} stroke="#101c2b" strokeOpacity="0.88" strokeWidth="1.6" strokeLinecap="round" />
            ) : null}
            {seg.nodeFrostArc ? (
              <path d={seg.nodeFrostArc} stroke="#e0e4e9" strokeOpacity="0.9" strokeWidth="1.8" strokeLinecap="round" />
            ) : null}
            {seg.nodeUpperArc ? (
              <path d={seg.nodeUpperArc} stroke="#192a3f" strokeOpacity="0.76" strokeWidth="1.15" strokeLinecap="round" />
            ) : null}
          </g>
        ))}

        {/* 从主竿各竹节左右互生抽出的多级雀爪细枝 */}
        <g stroke="#1d2f44" strokeLinecap="round" strokeLinejoin="round">
          {/* y=496 左向长枝（二级分梢至 336,470 与 284,490） */}
          <path d="M401 495 C380 481, 358 473, 336 470" strokeWidth="2.4" />
          <path d="M364 476 C338 480, 310 484, 284 490" strokeWidth="1.6" />
          <circle cx="364" cy="476" r="1.45" fill="#19293c" />

          {/* y=362 右上斜挑枝（二级分梢至 464,322 与 508,306） */}
          <path d="M402 361 C424 345, 444 332, 464 322" strokeWidth="2.3" />
          <path d="M444 332 C466 320, 488 312, 508 306" strokeWidth="1.55" />
          <circle cx="444" cy="332" r="1.4" fill="#19293c" />

          {/* y=228 左上清枝（二级分梢至 328,192 与 276,178） */}
          <path d="M389 227 C368 212, 348 200, 328 192" strokeWidth="2.2" />
          <path d="M348 200 C324 190, 300 183, 276 178" strokeWidth="1.45" />
          <circle cx="348" cy="200" r="1.35" fill="#19293c" />

          {/* y=98 高处左上轻梢（至 344,66，让出右上题字暖阳净空） */}
          <path d="M395 97 C378 84, 360 73, 344 66" strokeWidth="1.9" />

          {/* y=632 低位右旁逸小枝（至 472,600） */}
          <path d="M430 631 Q452 614 472 600" strokeWidth="1.85" />
        </g>

        {/* 前景浓淡交叠「个字 / 介字」竹叶簇与细叶脉 */}
        {FORE_BAMBOO_LEAVES.map((leaf) => (
          <g key={leaf.key}>
            <path d={leaf.stemPath} stroke={leaf.fill} strokeOpacity={leaf.opacity} strokeWidth="1.25" strokeLinecap="round" />
            <path d={leaf.bodyPath} fill={leaf.fill} fillOpacity={leaf.opacity} />
            {leaf.veinPath ? (
              <path
                d={leaf.veinPath}
                stroke="#899eb7"
                strokeOpacity="0.3"
                strokeWidth="0.7"
                strokeLinecap="round"
              />
            ) : null}
          </g>
        ))}
      </g>
    </svg>
  );
}
/* @sop-exempt-hex: shoji-illustration-end */
