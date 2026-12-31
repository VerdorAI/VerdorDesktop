/**
 * `[Renderer]` 幽篁统一 Markdown 引擎的 Streamdown 插件链、安全白名单、Lucide 图标与组件映射工厂（`design/0023`）。
 */

import * as React from 'react';
import { PreviewCard as PreviewCardPrimitive } from '@base-ui/react/preview-card';
import { cjk } from '@streamdown/cjk';
import { createMathPlugin } from '@streamdown/math';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Maximize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  Streamdown,
  defaultRehypePlugins,
  type AllowedTags,
  type Components as StreamdownComponents,
  type ControlsConfig,
  type IconMap,
  type PluginConfig,
  type StreamdownTranslations,
} from 'streamdown';
import {
  formatFileLineRangeLabel,
  hasExplicitLineRangeInText,
} from '@shared/types/index';
import {
  resolveInlineChipPresentation,
  resolveSlashSkillTarget,
} from '@/features/composer/composerTriggers';
import { emitJumpToQuickShellTask } from '@/features/composer/quickShellBridge';
import { useBrowserStore } from '@/stores/browser.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import {
  BareRepoRefChip,
  InlineLabel,
  LinkHoverCard,
  PluginLinkRulesContext,
  SkillRefHoverCard,
  SmartThreadLink,
  classifyLinkTarget,
  resolveLabelPresentation,
  resolveSkillChipInfo,
} from '@/features/link-preview';
import {
  buildPluginLinkRulesFromPlugins,
  findBareRefLookupPluginId,
  parseBareIssueOrPrNumber,
  resolveInlineCodePluginLink,
} from '@/features/link-preview/linkPatterns';
import { useResolvedWorkspaceLink } from '@/features/link-preview/useResolvedWorkspaceLink';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isImageFilePath } from '@/components/common/mediaAssetLoader';
import { openMediaLightbox } from '@/components/common/mediaLightbox.store';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { AdaptiveMarkdownTable } from './blocks/AdaptiveMarkdownTable';
import { AlertBlock } from './blocks/AlertBlock';
import { FencedCodeRouter } from './blocks/FencedCodeRouter';
import { SafeMarkdownImage } from './blocks/SafeMarkdownImage';
import { MarkdownEntityRefChip, MarkdownEntityRefContext } from './blocks/entityRefContext';
import {
  parseGitHubEntityUrlWithAnchor,
  scheduleSduiThreadJump,
} from '@/features/plugins/sdui/primitives/threadJumpCoordinator';
import { MarkdownBlockReveal } from './MarkdownBlockReveal';
import { slugifyHeading } from './preprocessor';
import type { MarkdownAlertKind, MarkdownProfileConfig, TocHeading } from './types';

// ==============================
// 导出 Streamdown 基础常量与分场景安全白名单
// ==============================

/** 基础语义 HTML 扩展标签白名单（不含具备宿主交互能力的 `<verdor-ref>`）。 */
const BASE_ALLOWED_TAGS: AllowedTags = {
  details: ['open'],
  summary: [],
  kbd: [],
  mark: [],
  sub: [],
  sup: [],
  abbr: ['title'],
};

/** 完整自定义扩展标签白名单（供兼容重导出与全量测试引用）。 */
export const VERDOR_ALLOWED_TAGS: AllowedTags = {
  ...BASE_ALLOWED_TAGS,
  'verdor-ref': ['data-key', 'data-label'],
  'verdor-skill': ['data-key', 'data-label'],
  'verdor-alert': ['data-kind', 'data-title'],
  'verdor-entity-ref': ['data-kind', 'data-target', 'data-label'],
};

/**
 * 按业务场景 Profile 最小权限原则派生 `allowedTags`：
 * 仅 `parseInlineRefs === true` 放行 `<verdor-ref>`，仅 `parseSkillRefs === true` 放行 `<verdor-skill>`，
 * 仅 `parseAlerts === true` 放行 `<verdor-alert>`，仅 `parseEntityRefs === true` 放行 `<verdor-entity-ref>`，
 * 彻底阻断 `plugin-sdui` 等非信任场景通过手写自定义标签触达宿主文件预览。
 */
export function getVerdorAllowedTags(profile: MarkdownProfileConfig): AllowedTags {
  return {
    ...BASE_ALLOWED_TAGS,
    ...(profile.parseInlineRefs ? { 'verdor-ref': ['data-key', 'data-label'] } : {}),
    ...(profile.parseSkillRefs ? { 'verdor-skill': ['data-key', 'data-label'] } : {}),
    ...(profile.parseAlerts ? { 'verdor-alert': ['data-kind', 'data-title'] } : {}),
    ...(profile.parseEntityRefs
      ? { 'verdor-entity-ref': ['data-kind', 'data-target', 'data-label'] }
      : {}),
  };
}

/** 内部文本不进行二级 Markdown 解析的自定义白名单标签。 */
export const VERDOR_LITERAL_TAG_CONTENT: string[] = [
  'verdor-ref',
  'verdor-skill',
  'verdor-entity-ref',
];

/** 原样等宽展示、不做语法高亮与行号破坏对齐的语言标识列表。 */
export const VERDOR_RAW_CODE_LANGUAGES: string[] = [
  'text',
  'txt',
  'ascii',
  'plaintext',
  'diagram',
];

/** 幽篁 Streamdown 全量 Rehype 插件链（向后兼容导出）。 */
export const VERDOR_REHYPE_PLUGINS = buildVerdorRehypePlugins({
  allowInlineRef: true,
  allowSkillRef: true,
  allowAlert: true,
  allowEntityRef: true,
});

const REHYPE_PLUGINS_CACHE = new Map<
  string,
  NonNullable<React.ComponentProps<typeof Streamdown>['rehypePlugins']>
>();

/** 按 Profile 能力位返回最小权限缓存 Rehype 插件链（引用稳定不触发 Streamdown 重建）。 */
export function getVerdorRehypePlugins(
  profile: MarkdownProfileConfig,
): NonNullable<React.ComponentProps<typeof Streamdown>['rehypePlugins']> {
  const key = `${profile.parseInlineRefs ? '1' : '0'}:${profile.parseSkillRefs ? '1' : '0'}:${profile.parseAlerts ? '1' : '0'}:${profile.parseEntityRefs ? '1' : '0'}`;
  const cached = REHYPE_PLUGINS_CACHE.get(key);
  if (cached) return cached;
  const built = buildVerdorRehypePlugins({
    allowInlineRef: profile.parseInlineRefs,
    allowSkillRef: Boolean(profile.parseSkillRefs),
    allowAlert: profile.parseAlerts,
    allowEntityRef: Boolean(profile.parseEntityRefs),
  });
  REHYPE_PLUGINS_CACHE.set(key, built);
  return built;
}

/** 启用单 `$` 行内公式的 KaTeX 插件实例（与预处理器 `$100` / `$HOME` 防护协同工作）。 */
const VERDOR_MATH_PLUGIN = createMathPlugin({ singleDollarTextMath: true });

/** 幽篁 Streamdown 能力插件集（全功能含 CJK + 单/双 `$` KaTeX 数学公式）。 */
export const VERDOR_PLUGINS_WITH_MATH: PluginConfig = {
  cjk,
  math: VERDOR_MATH_PLUGIN,
};

/** 幽篁 Streamdown 轻量插件集（仅 CJK 混排边界，不含数学公式）。 */
export const VERDOR_PLUGINS_CJK_ONLY: PluginConfig = {
  cjk,
};

/** 幽篁 Streamdown 控件配置（表格/代码/图表/图片均由幽篁自有无顶栏容器统一承接）。 */
export const VERDOR_CONTROLS_WITH_TABLE: ControlsConfig = {
  table: false,
  code: false,
  mermaid: false,
  image: false,
};

/** 精简场景 Streamdown 控件配置（隐藏表格重工具栏，保持气泡/思考流轻盈）。 */
export const VERDOR_CONTROLS_MINIMAL: ControlsConfig = {
  table: false,
  code: false,
  mermaid: false,
  image: false,
};

function tStreamdown(key: string): string {
  return String(
    rendererI18n.t(`streamdown.${key}`, {
      ns: 'common',
      lng: getActiveRendererLocale(),
    }),
  );
}

/** 幽篁 Streamdown 双语界面文案映射（按当前界面语言动态求值）。 */
export const VERDOR_STREAMDOWN_TRANSLATIONS: Partial<StreamdownTranslations> = {
  get close() {
    return tStreamdown('close');
  },
  get copied() {
    return tStreamdown('copied');
  },
  get copyCode() {
    return tStreamdown('copyCode');
  },
  get copyLink() {
    return tStreamdown('copyLink');
  },
  get copyTable() {
    return tStreamdown('copyTable');
  },
  get copyTableAsCsv() {
    return tStreamdown('copyTableAsCsv');
  },
  get copyTableAsMarkdown() {
    return tStreamdown('copyTableAsMarkdown');
  },
  get copyTableAsTsv() {
    return tStreamdown('copyTableAsTsv');
  },
  get downloadFile() {
    return tStreamdown('downloadFile');
  },
  get downloadImage() {
    return tStreamdown('downloadImage');
  },
  get downloadTable() {
    return tStreamdown('downloadTable');
  },
  get downloadTableAsCsv() {
    return tStreamdown('downloadTableAsCsv');
  },
  get downloadTableAsMarkdown() {
    return tStreamdown('downloadTableAsMarkdown');
  },
  get exitFullscreen() {
    return tStreamdown('exitFullscreen');
  },
  get externalLinkWarning() {
    return tStreamdown('externalLinkWarning');
  },
  get imageNotAvailable() {
    return tStreamdown('imageNotAvailable');
  },
  get openExternalLink() {
    return tStreamdown('openExternalLink');
  },
  get openLink() {
    return tStreamdown('openLink');
  },
  tableFormatCsv: 'CSV',
  tableFormatMarkdown: 'Markdown',
  tableFormatTsv: 'TSV',
  get viewFullscreen() {
    return tStreamdown('viewFullscreen');
  },
};

/** 将 Streamdown 内置控件图标统一替换为 Lucide `1.75px` 线性图标，对齐幽篁全仓视觉秩序。 */
export const VERDOR_STREAMDOWN_ICONS: Partial<IconMap> = {
  CheckIcon: (props) => <Check strokeWidth={1.75} {...props} />,
  CopyIcon: (props) => <Copy strokeWidth={1.75} {...props} />,
  DownloadIcon: (props) => <Download strokeWidth={1.75} {...props} />,
  ExternalLinkIcon: (props) => <ExternalLink strokeWidth={1.75} {...props} />,
  Loader2Icon: (props) => <Loader2 strokeWidth={1.75} {...props} />,
  Maximize2Icon: (props) => <Maximize2 strokeWidth={1.75} {...props} />,
  RotateCcwIcon: (props) => <RotateCcw strokeWidth={1.75} {...props} />,
  XIcon: (props) => <X strokeWidth={1.75} {...props} />,
  ZoomInIcon: (props) => <ZoomIn strokeWidth={1.75} {...props} />,
  ZoomOutIcon: (props) => <ZoomOut strokeWidth={1.75} {...props} />,
};

// ==============================
// 导出标题序列与渲染上下文（解耦 components 依赖，保证流式期间零重建）
// ==============================

/** 供 `file-reader` 标题组件按序消费唯一去重锚点 ID 的只读分配器。 */
export interface HeadingIdAllocator {
  readonly nextId: (level: 1 | 2 | 3 | 4, plainText: string) => string;
}

/** 标题锚点分配器 Context，使 `ReaderHeading` 引用恒定且精准区分同级同名标题。 */
export const HeadingIdAllocatorContext = React.createContext<HeadingIdAllocator | null>(null);

/** 根据预处理器提取的 `headings` 列表创建确定性按序 ID 分配器。 */
export function createHeadingIdAllocator(headings: readonly TocHeading[]): HeadingIdAllocator {
  const queues = new Map<string, string[]>();
  for (const h of headings) {
    const key = `${h.level}:${h.text}`;
    const list = queues.get(key);
    if (list) {
      list.push(h.id);
    } else {
      queues.set(key, [h.id]);
    }
  }
  const fallbackCounts = new Map<string, number>();

  return {
    nextId(level, plainText) {
      const normalized = plainText.trim();
      const key = `${level}:${normalized}`;
      const list = queues.get(key);
      if (list && list.length > 0) {
        return list.shift()!;
      }
      const base = slugifyHeading(normalized);
      const count = fallbackCounts.get(base) ?? 0;
      fallbackCounts.set(base, count + 1);
      return count === 0 ? base : `${base}-${count + 1}`;
    },
  };
}

// ==============================
// 导出行内引用芯片与动态组件映射工厂
// ==============================

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

/**
 * 渲染 `{{ref:...}}` 芯片为可悬停的 {@link InlineLabel} + {@link LinkHoverCard}。
 */
export function InlineRefChipLink({
  targetKey,
  displayName,
  baseDir,
  workspaceRoot,
  style,
  'data-sd-animate': sdAnimate,
}: {
  readonly targetKey: string;
  readonly displayName?: string;
  readonly baseDir?: string;
  readonly workspaceRoot?: string;
  readonly style?: React.CSSProperties;
  readonly 'data-sd-animate'?: boolean | string;
}) {
  const trimmedKey = targetKey.trim();
  const isShellRefChip = trimmedKey.startsWith('shell:');
  const shellTaskId = isShellRefChip ? trimmedKey.slice(6).trim() : '';
  const isExplicitFolderChip =
    trimmedKey.startsWith('folder:') || trimmedKey.startsWith('dir:');
  const href = React.useMemo(() => resolveChipHref(targetKey), [targetKey]);
  const storePlugins = usePluginStore((s) => s.plugins);
  const storePluginsEnabled = usePluginStore((s) => s.pluginsEnabled);
  const pluginLinkRules = React.useMemo(
    () => buildPluginLinkRulesFromPlugins(storePlugins, storePluginsEnabled),
    [storePlugins, storePluginsEnabled],
  );
  const initialRoute = React.useMemo(
    () => classifyLinkTarget(href, { pluginLinkRules }),
    [href, pluginLinkRules],
  );
  const resolved = useResolvedWorkspaceLink({
    route: initialRoute,
    baseDir,
    workspaceRoot,
    forceFolder: isExplicitFolderChip,
  });
  const basePresentation = React.useMemo(
    () => resolveInlineChipPresentation(targetKey, displayName),
    [targetKey, displayName],
  );
  const presentation = React.useMemo(() => {
    if (resolved.route.kind === 'folder') {
      return resolveLabelPresentation({
        route: resolved.route,
        markdownText: displayName,
      });
    }
    return basePresentation;
  }, [basePresentation, displayName, resolved.route]);

  const handleOpenInRightSide = React.useCallback(() => {
    if (resolved.route.kind === 'folder') {
      useWorkspaceStore
        .getState()
        .openRightSideForFolder(resolved.rawTargetPath ?? resolved.route.folder.folderPath, 0, {
          baseDir,
          workspaceRoot: resolved.originWorkspaceRoot,
        });
      return;
    }
    if (resolved.route.kind === 'file') {
      const targetPath = resolved.rawTargetPath ?? resolved.route.file.filePath;
      if (isImageFilePath(targetPath)) {
        const name = targetPath.split(/[\\/]/).pop() || targetPath;
        openMediaLightbox([
          {
            id: `md-chip-img:${targetPath}`,
            kind: 'image',
            name,
            localPath: targetPath,
            baseDir,
            workspaceRoot: resolved.originWorkspaceRoot,
          },
        ]);
        return;
      }
      useWorkspaceStore
        .getState()
        .openRightSideForFile(targetPath, 0, {
          baseDir,
          workspaceRoot: resolved.originWorkspaceRoot,
          startLine: resolved.route.file.startLine,
        });
    }
  }, [baseDir, resolved]);

  const handleClick = React.useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (resolved.route.kind === 'folder' || resolved.route.kind === 'file') {
        e.preventDefault();
        handleOpenInRightSide();
      } else if (
        resolved.route.kind === 'builtin' &&
        (resolved.route.builtin.kind === 'session' || resolved.route.builtin.kind === 'artifact')
      ) {
        e.preventDefault();
      } else if (
        /^https?:\/\//i.test(resolved.route.href) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey &&
        e.button === 0
      ) {
        e.preventDefault();
        useBrowserStore.getState().openUrlInRightBrowser(resolved.route.href, undefined, {
          openSheet: true,
          title: presentation.displayName || undefined,
        });
      }
    },
    [handleOpenInRightSide, presentation.displayName, resolved.route],
  );

  const draggablePayload = React.useMemo(
    () => ({
      targetKey: presentation.targetKey,
      displayName: presentation.displayName,
    }),
    [presentation.displayName, presentation.targetKey],
  );

  const committedNonPluginKeyRef = React.useRef<string | null>(null);
  const isPluginRoute = resolved.route.kind === 'plugin';

  useIsomorphicLayoutEffect(() => {
    if (!isPluginRoute) {
      committedNonPluginKeyRef.current = trimmedKey;
    } else if (
      committedNonPluginKeyRef.current &&
      committedNonPluginKeyRef.current !== trimmedKey
    ) {
      committedNonPluginKeyRef.current = null;
    }
  }, [isPluginRoute, trimmedKey]);

  const isSkillRefChip = trimmedKey.startsWith('skill:');
  if (isSkillRefChip) {
    return (
      <InlineSkillChip
        targetKey={trimmedKey}
        displayName={displayName}
        style={style}
        data-sd-animate={sdAnimate}
      />
    );
  }

  if (isShellRefChip && shellTaskId) {
    const shellPresentation = {
      kind: 'shell' as const,
      leadingIcon: 'square-terminal',
      displayName: displayName?.trim() || shellTaskId,
      trailing: null,
      tone: 'session' as const,
      targetKey: trimmedKey,
    };
    return (
      <button
        type="button"
        data-slot="inline-shell-ref-chip"
        data-task-id={shellTaskId}
        onClick={(e) => {
          e.preventDefault();
          emitJumpToQuickShellTask(shellTaskId);
        }}
        className="inline-flex cursor-pointer align-baseline bg-transparent p-0"
      >
        <InlineLabel
          presentation={shellPresentation}
          draggablePayload={draggablePayload}
          style={style}
          data-sd-animate={sdAnimate}
        />
      </button>
    );
  }

  if (resolved.route.kind === 'plugin') {
    const upgradedFromNonPlugin = committedNonPluginKeyRef.current === trimmedKey;
    return (
      <SmartThreadLink
        href={resolved.route.href}
        pluginLinkRules={pluginLinkRules}
        baseDir={baseDir}
        workspaceRoot={workspaceRoot}
        style={upgradedFromNonPlugin ? undefined : style}
        data-sd-animate={upgradedFromNonPlugin ? undefined : sdAnimate}
        morphOnMount={upgradedFromNonPlugin}
      >
        {displayName?.trim() || resolved.route.href}
      </SmartThreadLink>
    );
  }

  if (resolved.route.kind === 'incomplete') {
    return (
      <InlineLabel
        presentation={presentation}
        draggablePayload={draggablePayload}
        style={style}
        data-sd-animate={sdAnimate}
      />
    );
  }

  return (
    <LinkHoverCard
      href={resolved.route.href}
      route={resolved.route}
      linkText={presentation.displayName}
      workspaceRoot={resolved.workspaceRoot}
      baseDir={resolved.isResolvedInWorkspace || resolved.isExternalTarget ? undefined : baseDir}
      isExternalFolder={
        !resolved.isResolvedInWorkspace &&
        Boolean(resolved.isExternalTarget) &&
        resolved.route.kind === 'folder'
      }
      bareTrigger
      disableNativeDrag
      style={style}
      data-sd-animate={sdAnimate}
      onLinkClick={handleClick}
      onOpenInRightSide={handleOpenInRightSide}
    >
      <InlineLabel
        presentation={presentation}
        draggablePayload={draggablePayload}
      />
    </LinkHoverCard>
  );
}

/**
 * `[Renderer]` 对话行内工作流技能 Label 胶囊（支持悬停预览 `SkillRefHoverCard`、点击打开 `SKILL.md` 及物理拖拽回输入框）。
 */
const InlineSkillChip = React.memo(function InlineSkillChip({
  targetKey,
  displayName,
  style,
  'data-sd-animate': sdAnimate,
}: {
  readonly targetKey: string;
  readonly displayName?: string;
  readonly style?: React.CSSProperties;
  readonly 'data-sd-animate'?: boolean | string;
}) {
  const trimmedKey = targetKey.trim();
  const [open, setOpen] = React.useState(false);

  const presentation = React.useMemo(
    () => resolveInlineChipPresentation(trimmedKey, displayName),
    [displayName, trimmedKey],
  );
  const draggablePayload = React.useMemo(
    () => ({
      targetKey: presentation.targetKey,
      displayName: presentation.displayName,
    }),
    [presentation.displayName, presentation.targetKey],
  );

  const handleClick = React.useCallback(
    (event: React.MouseEvent<HTMLSpanElement>) => {
      const ws = useWorkspaceStore.getState();
      const availableCommands = useSessionStore.getState().view.availableCommands;
      const info = resolveSkillChipInfo(
        trimmedKey,
        ws.skills,
        ws.slashCommands,
        availableCommands,
      );
      if (info.path) {
        event.preventDefault();
        setOpen(false);
        ws.openRightSideForFile(info.path);
      }
    },
    [trimmedKey],
  );

  const triggerEl = (
    <span
      data-slot="inline-skill-ref-chip"
      data-skill-key={trimmedKey}
      onClick={handleClick}
      className="inline-flex cursor-pointer align-baseline"
    >
      <InlineLabel
        presentation={presentation}
        draggablePayload={draggablePayload}
        onDragActivate={() => setOpen(false)}
        style={style}
        data-sd-animate={sdAnimate}
      />
    </span>
  );

  return (
    <PreviewCardPrimitive.Root open={open} onOpenChange={setOpen}>
      <PreviewCardPrimitive.Trigger delay={240} closeDelay={140} render={triggerEl} />
      <PreviewCardPrimitive.Portal>
        <PreviewCardPrimitive.Positioner
          side="top"
          align="start"
          sideOffset={6}
          className="z-[var(--z-popover)] outline-none"
        >
          <PreviewCardPrimitive.Popup
            data-slot="inline-skill-hovercard"
            className="verdor-baseui-popup outline-none"
          >
            <SkillRefHoverCard
              targetKey={trimmedKey}
              label={presentation.displayName}
              onOpenSkillDoc={(skillPath) => {
                setOpen(false);
                useWorkspaceStore.getState().openRightSideForFile(skillPath);
              }}
            />
          </PreviewCardPrimitive.Popup>
        </PreviewCardPrimitive.Positioner>
      </PreviewCardPrimitive.Portal>
    </PreviewCardPrimitive.Root>
  );
});

/** 标记当前子树是否位于 Markdown `<a>` 链接内部，防止行内短代码二次嵌套 `<a>`。 */
export const InsideMarkdownLinkContext = React.createContext(false);

/** 标记当前子树是否位于 `<pre>` 围栏代码块内部，确保无语言围栏块中的代码不被当作行内短代码升级。 */
export const InsideMarkdownPreContext = React.createContext(false);

const EMPTY_PLUGIN_RULES: readonly import('@shared/types/index').PluginLinkPatternRule[] = Object.freeze([]);

function MarkdownInlineCode({
  className,
  children,
  enableShorthandLink,
  enableSkillChip = false,
  knownSkillNames,
  baseDir,
  workspaceRoot,
  style,
  'data-sd-animate': sdAnimate,
  ...rest
}: React.HTMLAttributes<HTMLElement> & {
  readonly enableShorthandLink: boolean;
  readonly enableSkillChip?: boolean;
  readonly knownSkillNames?: ReadonlySet<string>;
  readonly baseDir?: string;
  readonly workspaceRoot?: string;
  readonly 'data-sd-animate'?: boolean | string;
}) {
  const insideLink = React.useContext(InsideMarkdownLinkContext);
  const insidePre = React.useContext(InsideMarkdownPreContext);
  const contextRules = React.useContext(PluginLinkRulesContext);
  const storePlugins = usePluginStore((s) => s.plugins);
  const storePluginsEnabled = usePluginStore((s) => s.pluginsEnabled);

  const isBlockCode = typeof className === 'string' && /language-/.test(className);
  const rawInlineText =
    !isBlockCode && !insidePre && !insideLink && typeof children === 'string' ? children : '';
  const plainText = enableShorthandLink ? rawInlineText : '';

  const skillInlineMatch = React.useMemo(() => {
    if (!enableSkillChip || !rawInlineText) return null;
    const trimmed = rawInlineText.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
    return resolveSlashSkillTarget(trimmed, knownSkillNames);
  }, [enableSkillChip, knownSkillNames, rawInlineText]);

  const effectiveRules = React.useMemo(() => {
    if (!plainText) return EMPTY_PLUGIN_RULES;
    if (contextRules.length > 0) return contextRules;
    return buildPluginLinkRulesFromPlugins(storePlugins, storePluginsEnabled);
  }, [contextRules, plainText, storePlugins, storePluginsEnabled]);

  const shorthandMatch = React.useMemo(
    () => (plainText ? resolveInlineCodePluginLink(plainText, effectiveRules) : null),
    [effectiveRules, plainText],
  );
  const bareRefNumber = React.useMemo(
    () => (plainText && !shorthandMatch ? parseBareIssueOrPrNumber(plainText) : null),
    [plainText, shorthandMatch],
  );
  const bareRefPluginId = React.useMemo(
    () =>
      bareRefNumber !== null
        ? findBareRefLookupPluginId(storePlugins, storePluginsEnabled, effectiveRules)
        : null,
    [bareRefNumber, effectiveRules, storePlugins, storePluginsEnabled],
  );

  // 仅当同一完整文本曾因插件规则尚未就绪而提交为普通 `<code>` 时，后续升格才启用 `morphOnMount`；
  // 正常流式逐字生长期间（规则已就绪且文本不断变化）保留 `streamBlurPlugin` 的 `--sd-delay` 波浪揭示。
  const committedMissingRulesTextRef = React.useRef<string | null>(null);
  const isWaitingPluginRules =
    !isBlockCode &&
    Boolean(plainText) &&
    !shorthandMatch &&
    !(bareRefNumber !== null && Boolean(bareRefPluginId)) &&
    (effectiveRules.length === 0 || (bareRefNumber !== null && !bareRefPluginId));

  useIsomorphicLayoutEffect(() => {
    if (isWaitingPluginRules) {
      committedMissingRulesTextRef.current = plainText;
    } else if (
      committedMissingRulesTextRef.current &&
      committedMissingRulesTextRef.current !== plainText
    ) {
      committedMissingRulesTextRef.current = null;
    }
  }, [isWaitingPluginRules, plainText]);

  if (isBlockCode) {
    return (
      <code className={className} style={style} {...rest}>
        {children}
      </code>
    );
  }

  if (skillInlineMatch) {
    return (
      <InlineSkillChip
        targetKey={skillInlineMatch.targetKey}
        displayName={skillInlineMatch.displayName}
        style={style}
        data-sd-animate={sdAnimate}
      />
    );
  }

  if (shorthandMatch) {
    const upgradedFromPlainCode = committedMissingRulesTextRef.current === plainText;
    return (
      <SmartThreadLink
        href={shorthandMatch.href}
        pluginLinkRules={effectiveRules}
        baseDir={baseDir}
        workspaceRoot={workspaceRoot}
        style={upgradedFromPlainCode ? undefined : style}
        data-sd-animate={upgradedFromPlainCode ? undefined : sdAnimate}
        morphOnMount={upgradedFromPlainCode}
      >
        {shorthandMatch.displayText}
      </SmartThreadLink>
    );
  }

  if (bareRefNumber !== null && bareRefPluginId) {
    const upgradedFromPlainCode = committedMissingRulesTextRef.current === plainText;
    return (
      <BareRepoRefChip
        number={bareRefNumber}
        pluginId={bareRefPluginId}
        pluginLinkRules={effectiveRules}
        baseDir={baseDir}
        workspaceRoot={workspaceRoot}
        className={className}
        style={upgradedFromPlainCode ? undefined : style}
        data-sd-animate={upgradedFromPlainCode ? undefined : sdAnimate}
        morphOnMount={upgradedFromPlainCode}
      >
        {children}
      </BareRepoRefChip>
    );
  }

  return (
    <code
      data-streamdown="inline-code"
      className={cn('font-mono', className)}
      style={style}
      data-sd-animate={sdAnimate}
      {...rest}
    >
      {children}
    </code>
  );
}

function MarkdownImageWithLinkContext(
  props: Omit<React.ComponentProps<typeof SafeMarkdownImage>, 'insideLink'>,
) {
  const insideLink = React.useContext(InsideMarkdownLinkContext);
  return <SafeMarkdownImage {...props} insideLink={insideLink} />;
}

/** 创建组件映射所需的上下文参数（不依赖易变 `headings`，流式期保持引用稳定）。 */
export interface BuildMarkdownComponentsOptions {
  readonly profile: MarkdownProfileConfig;
  readonly baseDir?: string;
  readonly workspaceRoot?: string;
  readonly knownSkillNames?: ReadonlySet<string>;
  readonly onQuoteCodeLines?: (startLine: number, endLine: number, snippet: string) => void;
  readonly nodeId?: string;
  readonly sessionId?: string;
  readonly sourceMessageId?: string;
  readonly workingDir?: string;
  readonly scopeDocKey?: string;
  readonly isSessionWritable?: boolean;
  readonly supportsQuickShell?: boolean;
  readonly isStreamingBlock?: boolean;
  readonly onBlockLayoutSettled?: () => void;
  readonly resolveFenceIndex?: (language: string | undefined, code: string) => number;
}

/**
 * 供模块级稳定 Markdown 组件读取当前 Profile 与工作区参数的只读上下文（BUG 0207 · P0-Perf-1）。
 *
 * @remarks
 * 借助 Context 传递易变的 `workspaceRoot` / `baseDir` / `onQuoteCodeLines`，
 * 使 `Streamdown` 收到的 `components` 映射及其内部每个组件构造器身份保持 100% 恒定，
 * 杜绝工作区切换或会话延迟同步时触发整树 Shiki 代码块、表格与图片的卸载重挂。
 */
export const MarkdownRenderRuntimeContext =
  React.createContext<BuildMarkdownComponentsOptions | null>(null);

const FALLBACK_MARKDOWN_PROFILE: MarkdownProfileConfig = {
  id: 'chat-prose',
  allowStreaming: false,
  enablePacer: false,
  animationMode: 'none',
  enableMath: false,
  enableMermaid: false,
  parseFrontmatter: false,
  parseAlerts: false,
  parseInlineRefs: false,
  parseEntityRefs: false,
  extractToc: false,
  routeDiffFences: false,
  repairNestedCodeFences: false,
  codeBlockMode: 'full',
  linkPolicy: 'external-safe-only',
  imagePolicy: 'guarded-remote',
  allowUserPresetOverride: false,
};

function useMarkdownRenderRuntime(): BuildMarkdownComponentsOptions {
  return (
    React.useContext(MarkdownRenderRuntimeContext) ?? {
      profile: FALLBACK_MARKDOWN_PROFILE,
    }
  );
}

function StableMarkdownLink(props: AnchorWithExtraProps) {
  const { profile, baseDir, workspaceRoot } = useMarkdownRenderRuntime();
  if (isDocumentInternalAnchor(props)) {
    return (
      <InsideMarkdownLinkContext.Provider value={true}>
        <DocumentInternalAnchor {...props} />
      </InsideMarkdownLinkContext.Provider>
    );
  }
  if (profile.linkPolicy === 'smart-hover') {
    return (
      <InsideMarkdownLinkContext.Provider value={true}>
        <SmartThreadLink {...props} baseDir={baseDir} workspaceRoot={workspaceRoot} />
      </InsideMarkdownLinkContext.Provider>
    );
  }
  if (profile.linkPolicy === 'smart-no-prefetch') {
    return (
      <InsideMarkdownLinkContext.Provider value={true}>
        <NoPrefetchSmartLink {...props} baseDir={baseDir} workspaceRoot={workspaceRoot} />
      </InsideMarkdownLinkContext.Provider>
    );
  }
  return (
    <InsideMarkdownLinkContext.Provider value={true}>
      <ExternalSafeOnlyLink {...props} />
    </InsideMarkdownLinkContext.Provider>
  );
}

function StableMarkdownImage({
  src,
  alt,
  title,
  width,
}: React.ImgHTMLAttributes<HTMLImageElement> & { node?: unknown }) {
  const { profile, baseDir, workspaceRoot } = useMarkdownRenderRuntime();
  return (
    <MarkdownBlockReveal blockKind="image" as="span">
      <MarkdownImageWithLinkContext
        src={typeof src === 'string' ? src : undefined}
        alt={typeof alt === 'string' ? alt : undefined}
        title={typeof title === 'string' ? title : undefined}
        width={typeof width === 'number' || typeof width === 'string' ? width : undefined}
        imagePolicy={profile.imagePolicy}
        baseDir={baseDir}
        workspaceRoot={workspaceRoot}
      />
    </MarkdownBlockReveal>
  );
}

function StableMarkdownTable({
  children,
  className,
}: React.TableHTMLAttributes<HTMLTableElement> & { node?: unknown }) {
  const { profile } = useMarkdownRenderRuntime();
  return (
    <MarkdownBlockReveal blockKind="table">
      <AdaptiveMarkdownTable
        showControls={profile.id === 'chat-prose' || profile.id === 'file-reader'}
        className={className}
      >
        {children}
      </AdaptiveMarkdownTable>
    </MarkdownBlockReveal>
  );
}

function StableMarkdownPre({
  children,
}: React.HTMLAttributes<HTMLPreElement> & { node?: unknown }) {
  const {
    profile,
    onQuoteCodeLines,
    nodeId,
    sessionId,
    sourceMessageId,
    workingDir,
    workspaceRoot,
    scopeDocKey,
    isSessionWritable,
    supportsQuickShell,
    isStreamingBlock,
    onBlockLayoutSettled,
    resolveFenceIndex,
  } = useMarkdownRenderRuntime();
  return (
    <MarkdownBlockReveal blockKind="code">
      <InsideMarkdownPreContext.Provider value={true}>
        <FencedCodeRouter
          codeBlockMode={profile.codeBlockMode}
          profileId={profile.id}
          routeDiffFences={profile.routeDiffFences}
          enableMermaid={profile.enableMermaid}
          onQuoteCodeLines={onQuoteCodeLines}
          nodeId={nodeId}
          sessionId={sessionId}
          sourceMessageId={sourceMessageId}
          workingDir={workingDir}
          workspaceRoot={workspaceRoot}
          scopeDocKey={scopeDocKey}
          isSessionWritable={isSessionWritable}
          supportsQuickShell={supportsQuickShell}
          isStreamingBlock={isStreamingBlock}
          onBlockLayoutSettled={onBlockLayoutSettled}
          resolveFenceIndex={resolveFenceIndex}
        >
          {children}
        </FencedCodeRouter>
      </InsideMarkdownPreContext.Provider>
    </MarkdownBlockReveal>
  );
}

function StableMarkdownCode({
  className,
  children,
  node: _node,
  ...rest
}: React.HTMLAttributes<HTMLElement> & { node?: unknown }) {
  const { profile, baseDir, workspaceRoot, knownSkillNames } = useMarkdownRenderRuntime();
  return (
    <MarkdownInlineCode
      className={className}
      enableShorthandLink={profile.linkPolicy === 'smart-hover'}
      enableSkillChip={Boolean(profile.parseSkillRefs)}
      knownSkillNames={knownSkillNames}
      baseDir={baseDir}
      workspaceRoot={workspaceRoot}
      {...rest}
    >
      {children}
    </MarkdownInlineCode>
  );
}

function StableMarkdownVerdorSkill(rawProps: Record<string, unknown>) {
  const { profile } = useMarkdownRenderRuntime();
  if (!profile.parseSkillRefs) return null;
  const keyVal = readStringAttr(rawProps, 'data-key', 'dataKey');
  const labelVal = readStringAttr(rawProps, 'data-label', 'dataLabel');
  if (!keyVal || !keyVal.trim().toLowerCase().startsWith('skill:')) return null;
  const rawSdAnimate = rawProps['data-sd-animate'];
  const sdAnimate =
    typeof rawSdAnimate === 'boolean' || typeof rawSdAnimate === 'string'
      ? rawSdAnimate
      : undefined;
  const rawStyle = rawProps.style;
  const style =
    rawStyle && typeof rawStyle === 'object' && !Array.isArray(rawStyle)
      ? (rawStyle as React.CSSProperties)
      : undefined;
  return (
    <InlineSkillChip
      targetKey={keyVal}
      displayName={labelVal || undefined}
      style={style}
      data-sd-animate={sdAnimate}
    />
  );
}

function StableMarkdownVerdorRef(rawProps: Record<string, unknown>) {
  const { profile, baseDir, workspaceRoot } = useMarkdownRenderRuntime();
  // 安全边界：仅允许显式开启 parseInlineRefs 的场景（如 chat-user）渲染可交互宿主芯片
  if (!profile.parseInlineRefs) return null;
  const keyVal = readStringAttr(rawProps, 'data-key', 'dataKey');
  const labelVal = readStringAttr(rawProps, 'data-label', 'dataLabel');
  if (!keyVal) return null;
  const rawSdAnimate = rawProps['data-sd-animate'];
  const sdAnimate =
    typeof rawSdAnimate === 'boolean' || typeof rawSdAnimate === 'string'
      ? rawSdAnimate
      : undefined;
  const rawStyle = rawProps.style;
  const style =
    rawStyle && typeof rawStyle === 'object' && !Array.isArray(rawStyle)
      ? (rawStyle as React.CSSProperties)
      : undefined;
  return (
    <InlineRefChipLink
      targetKey={keyVal}
      displayName={labelVal || undefined}
      baseDir={baseDir}
      workspaceRoot={workspaceRoot}
      style={style}
      data-sd-animate={sdAnimate}
    />
  );
}

function StableMarkdownEntityRef(rawProps: Record<string, unknown>) {
  const { profile } = useMarkdownRenderRuntime();
  if (!profile.parseEntityRefs) return null;
  const rawKind = readStringAttr(rawProps, 'data-kind', 'dataKind').toLowerCase();
  const target = readStringAttr(rawProps, 'data-target', 'dataTarget');
  const label = readStringAttr(rawProps, 'data-label', 'dataLabel');
  if ((rawKind !== 'user' && rawKind !== 'entity') || !target) return null;
  return <MarkdownEntityRefChip kind={rawKind} target={target} label={label || target} />;
}

function StableMarkdownAlert(rawProps: Record<string, unknown>) {
  const { profile } = useMarkdownRenderRuntime();
  if (!profile.parseAlerts) {
    return <>{rawProps.children as React.ReactNode}</>;
  }
  const rawKind = readStringAttr(rawProps, 'data-kind', 'dataKind').toLowerCase();
  const kind: MarkdownAlertKind = VALID_ALERT_KINDS.has(rawKind as MarkdownAlertKind)
    ? (rawKind as MarkdownAlertKind)
    : 'note';
  const title = readStringAttr(rawProps, 'data-title', 'dataTitle') || undefined;
  return (
    <MarkdownBlockReveal blockKind="alert">
      <AlertBlock kind={kind} title={title}>
        {rawProps.children as React.ReactNode}
      </AlertBlock>
    </MarkdownBlockReveal>
  );
}

/**
 * 返回跨全生命周期引用恒定的 Streamdown `components` 映射表（需配合 {@link MarkdownRenderRuntimeContext} 使用）。
 *
 * @param extractToc - 是否注入 H1–H4 目录锚点标题组件
 */
export function getStableMarkdownComponents(extractToc: boolean): StreamdownComponents {
  return extractToc ? STABLE_MARKDOWN_COMPONENTS_WITH_TOC : STABLE_MARKDOWN_COMPONENTS_BASE;
}

/**
 * 按当前业务 Profile 与工作区上下文组装 Streamdown `components` 映射。
 */
export function buildMarkdownComponents({
  profile,
  baseDir,
  workspaceRoot,
  knownSkillNames,
  onQuoteCodeLines,
}: BuildMarkdownComponentsOptions): StreamdownComponents {
  const LinkRenderer = createProfileLinkRenderer(profile.linkPolicy, {
    baseDir,
    workspaceRoot,
  });

  const components: StreamdownComponents = {
    a: LinkRenderer,
    img: ({ src, alt, title, width }) => (
      <MarkdownBlockReveal blockKind="image" as="span">
        <MarkdownImageWithLinkContext
          src={typeof src === 'string' ? src : undefined}
          alt={typeof alt === 'string' ? alt : undefined}
          title={typeof title === 'string' ? title : undefined}
          width={typeof width === 'number' || typeof width === 'string' ? width : undefined}
          imagePolicy={profile.imagePolicy}
          baseDir={baseDir}
          workspaceRoot={workspaceRoot}
        />
      </MarkdownBlockReveal>
    ),
    table: ({ children, className }) => (
      <MarkdownBlockReveal blockKind="table">
        <AdaptiveMarkdownTable
          showControls={profile.id === 'chat-prose' || profile.id === 'file-reader'}
          className={className}
        >
          {children}
        </AdaptiveMarkdownTable>
      </MarkdownBlockReveal>
    ),
    pre: ({ children }) => (
      <MarkdownBlockReveal blockKind="code">
        <InsideMarkdownPreContext.Provider value={true}>
          <FencedCodeRouter
            codeBlockMode={profile.codeBlockMode}
            profileId={profile.id}
            routeDiffFences={profile.routeDiffFences}
            enableMermaid={profile.enableMermaid}
            onQuoteCodeLines={onQuoteCodeLines}
          >
            {children}
          </FencedCodeRouter>
        </InsideMarkdownPreContext.Provider>
      </MarkdownBlockReveal>
    ),
    code: ({ className, children, node: _node, ...rest }) => (
      <MarkdownInlineCode
        className={className}
        enableShorthandLink={profile.linkPolicy === 'smart-hover'}
        enableSkillChip={Boolean(profile.parseSkillRefs)}
        knownSkillNames={knownSkillNames}
        baseDir={baseDir}
        workspaceRoot={workspaceRoot}
        {...rest}
      >
        {children}
      </MarkdownInlineCode>
    ),
    'verdor-skill': (rawProps: Record<string, unknown>) => {
      if (!profile.parseSkillRefs) return null;
      const keyVal = readStringAttr(rawProps, 'data-key', 'dataKey');
      const labelVal = readStringAttr(rawProps, 'data-label', 'dataLabel');
      if (!keyVal || !keyVal.trim().toLowerCase().startsWith('skill:')) return null;
      const rawSdAnimate = rawProps['data-sd-animate'];
      const sdAnimate =
        typeof rawSdAnimate === 'boolean' || typeof rawSdAnimate === 'string'
          ? rawSdAnimate
          : undefined;
      const rawStyle = rawProps.style;
      const style =
        rawStyle && typeof rawStyle === 'object' && !Array.isArray(rawStyle)
          ? (rawStyle as React.CSSProperties)
          : undefined;
      return (
        <InlineSkillChip
          targetKey={keyVal}
          displayName={labelVal || undefined}
          style={style}
          data-sd-animate={sdAnimate}
        />
      );
    },
    'verdor-ref': (rawProps: Record<string, unknown>) => {
      // 安全边界：仅允许显式开启 parseInlineRefs 的场景（如 chat-user）渲染可交互宿主芯片
      if (!profile.parseInlineRefs) return null;
      const keyVal = readStringAttr(rawProps, 'data-key', 'dataKey');
      const labelVal = readStringAttr(rawProps, 'data-label', 'dataLabel');
      if (!keyVal) return null;
      const rawSdAnimate = rawProps['data-sd-animate'];
      const sdAnimate =
        typeof rawSdAnimate === 'boolean' || typeof rawSdAnimate === 'string'
          ? rawSdAnimate
          : undefined;
      const rawStyle = rawProps.style;
      const style =
        rawStyle && typeof rawStyle === 'object' && !Array.isArray(rawStyle)
          ? (rawStyle as React.CSSProperties)
          : undefined;
      return (
        <InlineRefChipLink
          targetKey={keyVal}
          displayName={labelVal || undefined}
          baseDir={baseDir}
          workspaceRoot={workspaceRoot}
          style={style}
          data-sd-animate={sdAnimate}
        />
      );
    },
    'verdor-entity-ref': (rawProps: Record<string, unknown>) => {
      if (!profile.parseEntityRefs) return null;
      const rawKind = readStringAttr(rawProps, 'data-kind', 'dataKind').toLowerCase();
      const target = readStringAttr(rawProps, 'data-target', 'dataTarget');
      const label = readStringAttr(rawProps, 'data-label', 'dataLabel');
      if ((rawKind !== 'user' && rawKind !== 'entity') || !target) return null;
      return <MarkdownEntityRefChip kind={rawKind} target={target} label={label || target} />;
    },
    'verdor-alert': (rawProps: Record<string, unknown>) => {
      if (!profile.parseAlerts) {
        return <>{rawProps.children as React.ReactNode}</>;
      }
      const rawKind = readStringAttr(rawProps, 'data-kind', 'dataKind').toLowerCase();
      const kind: MarkdownAlertKind = VALID_ALERT_KINDS.has(rawKind as MarkdownAlertKind)
        ? (rawKind as MarkdownAlertKind)
        : 'note';
      const title = readStringAttr(rawProps, 'data-title', 'dataTitle') || undefined;
      return (
        <MarkdownBlockReveal blockKind="alert">
          <AlertBlock kind={kind} title={title}>
            {rawProps.children as React.ReactNode}
          </AlertBlock>
        </MarkdownBlockReveal>
      );
    },
  };

  if (profile.extractToc) {
    components.h1 = ReaderH1;
    components.h2 = ReaderH2;
    components.h3 = ReaderH3;
    components.h4 = ReaderH4;
  }

  return components;
}

// ==============================
// 私有标题锚点、脚注保留链接与 Rehype 组装
// ==============================

const VALID_ALERT_KINDS = new Set<MarkdownAlertKind>([
  'note',
  'tip',
  'important',
  'warning',
  'caution',
]);

function makeStaticReaderHeading(Tag: 'h1' | 'h2' | 'h3' | 'h4', level: 1 | 2 | 3 | 4) {
  return function ReaderHeading({
    children,
    node: _node,
    ...rest
  }: React.HTMLAttributes<HTMLHeadingElement> & { node?: unknown }) {
    const { t } = useAppTranslation('common');
    const allocator = React.useContext(HeadingIdAllocatorContext);
    const plain = extractNodeText(children).trim();
    const headingId = rest.id || (allocator ? allocator.nextId(level, plain) : slugifyHeading(plain));
    const anchorLabel = t('streamdown.copyHeadingAnchor');

    return (
      <Tag id={headingId} {...rest}>
        <a
          href={`#${headingId}`}
          className="verdor-md-heading-anchor"
          aria-label={anchorLabel}
          title={anchorLabel}
          onClick={(e) => {
            e.preventDefault();
            void navigator.clipboard?.writeText(`#${headingId}`).catch(() => {});
            const el = document.getElementById(headingId);
            el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        >
          #
        </a>
        {children}
      </Tag>
    );
  };
}

const ReaderH1 = makeStaticReaderHeading('h1', 1);
const ReaderH2 = makeStaticReaderHeading('h2', 2);
const ReaderH3 = makeStaticReaderHeading('h3', 3);
const ReaderH4 = makeStaticReaderHeading('h4', 4);

const STABLE_MARKDOWN_COMPONENTS_BASE: StreamdownComponents = Object.freeze({
  a: StableMarkdownLink,
  img: StableMarkdownImage,
  table: StableMarkdownTable,
  pre: StableMarkdownPre,
  code: StableMarkdownCode,
  'verdor-ref': StableMarkdownVerdorRef,
  'verdor-skill': StableMarkdownVerdorSkill,
  'verdor-entity-ref': StableMarkdownEntityRef,
  'verdor-alert': StableMarkdownAlert,
}) as StreamdownComponents;

const STABLE_MARKDOWN_COMPONENTS_WITH_TOC: StreamdownComponents = Object.freeze({
  ...STABLE_MARKDOWN_COMPONENTS_BASE,
  h1: ReaderH1,
  h2: ReaderH2,
  h3: ReaderH3,
  h4: ReaderH4,
}) as StreamdownComponents;

type AnchorWithExtraProps = React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  node?: unknown;
  'data-footnote-ref'?: unknown;
  'data-footnote-backref'?: unknown;
};

function isDocumentInternalAnchor(props: AnchorWithExtraProps): boolean {
  if ('data-footnote-ref' in props || 'data-footnote-backref' in props) {
    return true;
  }
  return typeof props.href === 'string' && props.href.startsWith('#');
}

function DocumentInternalAnchor({
  href,
  children,
  onClick,
  node: _node,
  ...rest
}: AnchorWithExtraProps) {
  return (
    <a
      href={href}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || !href || !href.startsWith('#')) return;
        const targetId = href.slice(1);
        if (!targetId) return;
        const targetEl = document.getElementById(targetId);
        if (!targetEl) return;
        e.preventDefault();
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }}
    >
      {children}
    </a>
  );
}

function createProfileLinkRenderer(
  linkPolicy: MarkdownProfileConfig['linkPolicy'],
  context?: { readonly baseDir?: string; readonly workspaceRoot?: string },
) {
  return function ProfileMarkdownLink(props: AnchorWithExtraProps) {
    // 完整保留 GFM 脚注（data-footnote-ref / data-footnote-backref / id）及页内 # 锚点属性，避免被 HoverCard 覆盖
    if (isDocumentInternalAnchor(props)) {
      return (
        <InsideMarkdownLinkContext.Provider value={true}>
          <DocumentInternalAnchor {...props} />
        </InsideMarkdownLinkContext.Provider>
      );
    }
    if (linkPolicy === 'smart-hover') {
      return (
        <InsideMarkdownLinkContext.Provider value={true}>
          <SmartThreadLink
            {...props}
            baseDir={context?.baseDir}
            workspaceRoot={context?.workspaceRoot}
          />
        </InsideMarkdownLinkContext.Provider>
      );
    }
    if (linkPolicy === 'smart-no-prefetch') {
      return (
        <InsideMarkdownLinkContext.Provider value={true}>
          <NoPrefetchSmartLink
            {...props}
            baseDir={context?.baseDir}
            workspaceRoot={context?.workspaceRoot}
          />
        </InsideMarkdownLinkContext.Provider>
      );
    }
    return (
      <InsideMarkdownLinkContext.Provider value={true}>
        <ExternalSafeOnlyLink {...props} />
      </InsideMarkdownLinkContext.Provider>
    );
  };
}

function extractPlainLinkText(children: React.ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(extractPlainLinkText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(children)) {
    return extractPlainLinkText(children.props.children);
  }
  return '';
}

function NoPrefetchSmartLink({
  href,
  children,
  className,
  node: _node,
  onClick,
  baseDir,
  workspaceRoot,
  ...rest
}: AnchorWithExtraProps & { readonly baseDir?: string; readonly workspaceRoot?: string }) {
  const safeHref = typeof href === 'string' ? href : '';
  const isExternal = /^https?:\/\//i.test(safeHref);
  const localRoute = React.useMemo(
    () => (isExternal ? null : classifyLinkTarget(safeHref)),
    [isExternal, safeHref],
  );
  const resolvedLocal = useResolvedWorkspaceLink({
    route: localRoute ?? {
      kind: 'incomplete',
      href: safeHref,
      normalizedUrl: safeHref,
      displayHost: '',
    },
    baseDir,
    workspaceRoot,
  });
  const plainText = React.useMemo(() => extractPlainLinkText(children), [children]);
  const lineRange = React.useMemo(() => {
    if (resolvedLocal.route.kind !== 'file') return undefined;
    const formatted = formatFileLineRangeLabel(
      resolvedLocal.route.file.startLine,
      resolvedLocal.route.file.endLine,
    );
    if (!formatted || hasExplicitLineRangeInText(plainText, resolvedLocal.route.file.startLine)) {
      return undefined;
    }
    return formatted;
  }, [plainText, resolvedLocal.route]);
  return (
    <a
      href={isExternal ? safeHref : undefined}
      target={isExternal ? '_blank' : undefined}
      rel={isExternal ? 'noopener noreferrer' : undefined}
      data-open-browser={isExternal ? 'true' : undefined}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented) return;
        if (resolvedLocal.route.kind === 'folder') {
          e.preventDefault();
          useWorkspaceStore
            .getState()
            .openRightSideForFolder(
              resolvedLocal.rawTargetPath ?? resolvedLocal.route.folder.folderPath,
              0,
              {
                baseDir,
                workspaceRoot: resolvedLocal.originWorkspaceRoot,
              },
            );
          return;
        }
        if (resolvedLocal.route.kind === 'file') {
          e.preventDefault();
          const targetPath = resolvedLocal.rawTargetPath ?? resolvedLocal.route.file.filePath;
          if (isImageFilePath(targetPath)) {
            const name = targetPath.split(/[\\/]/).pop() || targetPath;
            openMediaLightbox([
              {
                id: `md-link-img:${targetPath}`,
                kind: 'image',
                name,
                localPath: targetPath,
                baseDir,
                workspaceRoot: resolvedLocal.originWorkspaceRoot,
              },
            ]);
            return;
          }
          useWorkspaceStore
            .getState()
            .openRightSideForFile(targetPath, 0, {
              baseDir,
              workspaceRoot: resolvedLocal.originWorkspaceRoot,
              startLine: resolvedLocal.route.file.startLine,
            });
          return;
        }
        if (
          isExternal &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.shiftKey &&
          !e.altKey &&
          e.button === 0
        ) {
          e.preventDefault();
          useBrowserStore.getState().openUrlInRightBrowser(safeHref, undefined, {
            openSheet: true,
          });
        }
      }}
      className={cn(
        'text-emphasis underline decoration-emphasis/40 underline-offset-2 tx-fast hover:decoration-emphasis cursor-pointer',
        className,
      )}
      {...rest}
    >
      {children}
      {lineRange ? (
        <span
          data-slot="inline-label-line-range"
          className="font-mono font-normal tabular text-muted-foreground no-underline"
        >
          :{lineRange}
        </span>
      ) : null}
    </a>
  );
}

function ExternalSafeOnlyLink({
  href,
  children,
  className,
  onClick,
  node: _node,
  ...rest
}: AnchorWithExtraProps) {
  const entityCtx = React.useContext(MarkdownEntityRefContext);
  const safeHref = typeof href === 'string' ? href.trim() : '';
  const isSafeExternal = /^https?:\/\//i.test(safeHref) || /^mailto:/i.test(safeHref);
  if (!isSafeExternal) {
    return (
      <span className={cn('text-muted-foreground', className)} {...rest}>
        {children}
      </span>
    );
  }
  const parsedEntityUrl = entityCtx?.onOpenEntity
    ? parseGitHubEntityUrlWithAnchor(safeHref)
    : null;
  const handleAnchorClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (
      e.defaultPrevented ||
      !parsedEntityUrl ||
      !entityCtx?.onOpenEntity ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      e.button !== 0
    ) {
      return;
    }
    e.preventDefault();
    entityCtx.onOpenEntity({
      repo: parsedEntityUrl.repo,
      number: parsedEntityUrl.number,
      entityKind: parsedEntityUrl.entityKind,
      openViewId: parsedEntityUrl.openViewId,
    });
    if (parsedEntityUrl.anchor) {
      scheduleSduiThreadJump({
        viewId: parsedEntityUrl.openViewId,
        anchorId: parsedEntityUrl.anchor.anchorId,
        rawFragment: parsedEntityUrl.anchor.rawFragment,
        kind: parsedEntityUrl.anchor.kind,
        ...(parsedEntityUrl.anchor.numericId ? { numericId: parsedEntityUrl.anchor.numericId } : {}),
      });
    }
  };
  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      onClick={parsedEntityUrl ? handleAnchorClick : onClick}
      className={cn(
        'text-emphasis underline decoration-emphasis/40 underline-offset-2 tx-fast hover:decoration-emphasis',
        className,
      )}
      {...rest}
    >
      {children}
    </a>
  );
}

function resolveChipHref(targetKey: string): string {
  const key = targetKey.trim();
  if (key.startsWith('folder:')) return key.slice(7);
  if (key.startsWith('dir:')) return key.slice(4);
  if (key.startsWith('file:')) return key.slice(5);
  if (key.startsWith('diff:')) return key.slice(5);
  if (key.startsWith('img:')) return key.slice(4);
  if (key.startsWith('image:')) return key.slice(6);
  if (key.startsWith('session:')) return `verdor://session/${key.slice(8)}`;
  if (key.startsWith('web:')) return key.slice(4);
  return key;
}

function readStringAttr(
  props: Record<string, unknown>,
  kebabKey: string,
  camelKey: string,
): string {
  const value = props[kebabKey] ?? props[camelKey];
  return typeof value === 'string' ? value : '';
}

function extractNodeText(children: React.ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map(extractNodeText).join('');
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(children)) {
    return extractNodeText(children.props.children);
  }
  return '';
}

function buildVerdorRehypePlugins({
  allowInlineRef,
  allowSkillRef,
  allowAlert,
  allowEntityRef,
}: {
  readonly allowInlineRef: boolean;
  readonly allowSkillRef: boolean;
  readonly allowAlert: boolean;
  readonly allowEntityRef: boolean;
}) {
  const plugins: NonNullable<React.ComponentProps<typeof Streamdown>['rehypePlugins']> = [];
  if (defaultRehypePlugins.raw) {
    plugins.push(defaultRehypePlugins.raw);
  }
  const sanitizeEntry = defaultRehypePlugins.sanitize;
  if (Array.isArray(sanitizeEntry) && sanitizeEntry.length >= 2) {
    const [sanitizeFn, rawOpts] = sanitizeEntry;
    const opts = (rawOpts ?? {}) as {
      tagNames?: string[];
      attributes?: Record<string, unknown[]>;
      protocols?: { href?: string[]; src?: string[]; [key: string]: unknown };
      [key: string]: unknown;
    };
    const existingHrefProtocols = Array.isArray(opts.protocols?.href)
      ? opts.protocols.href
      : ['http', 'https', 'mailto'];
    const mergedHrefProtocols = Array.from(
      new Set([...existingHrefProtocols, 'file', 'verdor', 'streamdown']),
    );
    const existingSrcProtocols = Array.isArray(opts.protocols?.src)
      ? opts.protocols.src
      : ['http', 'https'];
    const mergedSrcProtocols = Array.from(new Set([...existingSrcProtocols, 'file']));
    const existingTags = Array.isArray(opts.tagNames) ? opts.tagNames : [];
    const extraTags = [
      ...Object.keys(BASE_ALLOWED_TAGS),
      ...(allowInlineRef ? ['verdor-ref'] : []),
      ...(allowSkillRef ? ['verdor-skill'] : []),
      ...(allowAlert ? ['verdor-alert'] : []),
      ...(allowEntityRef ? ['verdor-entity-ref'] : []),
    ];
    const mergedTagNames = Array.from(new Set([...existingTags, ...extraTags]));
    const existingAttrs = opts.attributes ?? {};
    const mergedAttributes: Record<string, unknown[]> = {
      ...existingAttrs,
      details: Array.from(new Set([...(existingAttrs.details ?? []), 'open'])),
      abbr: Array.from(new Set([...(existingAttrs.abbr ?? []), 'title'])),
      ...(allowInlineRef
        ? { 'verdor-ref': ['dataKey', 'dataLabel', 'data-key', 'data-label'] }
        : {}),
      ...(allowSkillRef
        ? { 'verdor-skill': ['dataKey', 'dataLabel', 'data-key', 'data-label'] }
        : {}),
      ...(allowAlert
        ? { 'verdor-alert': ['dataKind', 'dataTitle', 'data-kind', 'data-title'] }
        : {}),
      ...(allowEntityRef
        ? {
            'verdor-entity-ref': [
              'dataKind',
              'dataTarget',
              'dataLabel',
              'data-kind',
              'data-target',
              'data-label',
            ],
          }
        : {}),
    };
    plugins.push([
      sanitizeFn,
      {
        ...opts,
        tagNames: mergedTagNames,
        attributes: mergedAttributes,
        protocols: {
          ...opts.protocols,
          href: mergedHrefProtocols,
          src: mergedSrcProtocols,
        },
      },
    ]);
  } else if (sanitizeEntry) {
    plugins.push(sanitizeEntry);
  }
  if (defaultRehypePlugins.undoubleClobberPrefix) {
    plugins.push(defaultRehypePlugins.undoubleClobberPrefix);
  }
  return plugins;
}
