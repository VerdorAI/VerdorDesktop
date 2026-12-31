/**
 * `[Renderer]` 桌面壳层布局几何尺寸常量、Sheet 比例边界与右侧内置模块元信息目录。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，对应设计见 `design/0007`、`design/0008`、
 * `design/0011`、`design/0012`、`design/0013`、`design/0024`、`design/0045` 与 `design/0080`。
 */

import { DEFAULT_FONT_PREFERENCES } from '@shared/font-sanitize';
import type { UiLanguagePreference } from '@shared/i18n/index';
import {
  DEFAULT_COLOR_PALETTE,
  FILES_TREE_WIDTH_DEFAULT,
  FILES_TREE_WIDTH_MAX,
  FILES_TREE_WIDTH_MIN,
} from '@shared/types/preferences';
import type {
  AmbientBackgroundMode,
  ColorPalette,
  DesktopFontPreferences,
  LocalRuntimeLaunchMode,
  MarkdownReadingScale,
  RenderFrameRateMode,
  RightSideModuleId,
  RunningSendModePreference,
} from '@shared/types/index';
import type { MotionMode, RightSideModuleMeta, ThemeMode } from './types';

// ==============================
// 导出侧边栏与右侧栏布局尺寸常量
// ==============================

/** 桌面全局导航图标栏固定宽度（像素），收起会话栏后仍保留。 */
export const ACTIVITY_BAR_WIDTH = 52;

/** 桌面二级导航默认宽度（像素），不包含全局图标栏。 */
export const SIDEBAR_WIDTH_DEFAULT = 240;

/** 左侧浮动边栏允许拖拽收缩的最小宽度（像素）。 */
export const SIDEBAR_WIDTH_MIN = 220;

/** 左侧浮动边栏允许拖拽拉伸的最大宽度（像素）。 */
export const SIDEBAR_WIDTH_MAX = 340;

/** 右侧浮层卡片在基础模式及 Sheet 模式下均必须保证的最小宽度（像素）。 */
export const RIGHT_MIN_WIDTH = 340;

/** 右侧浮层基础模式默认宽度（像素）。 */
export const RIGHT_BASE_WIDTH_DEFAULT = 340;

/** 右侧浮层基础模式全局绝对最大宽度（像素，实际动态拖拽上限由视口与主对话最小留白共同约束）。 */
export const RIGHT_BASE_WIDTH_MAX = 2400;

/** 桌面宽屏拖拽加宽右侧基础面板时，必须为主对话区保留的最小安全宽度（像素）。 */
export const RIGHT_BASE_CHAT_MIN_RESERVE = 420;

/** 市场画布右侧详情浮动卡片默认宽度（像素，对应 `design/0037` §3.3）。 */
export const MARKET_DETAIL_WIDTH_DEFAULT = 440;

/** 市场画布右侧详情浮动卡片允许拖拽收缩的最小宽度（像素）。 */
export const MARKET_DETAIL_WIDTH_MIN = 360;

/** 市场画布右侧详情浮动卡片持久化上限宽度（像素；实际拖拽同时受左侧列表 >= 420px 约束）。 */
export const MARKET_DETAIL_WIDTH_MAX = 1200;

export {
  FILES_TREE_WIDTH_DEFAULT,
  FILES_TREE_WIDTH_MAX,
  FILES_TREE_WIDTH_MIN,
};

/**
 * 右侧基础面板进入宽屏内嵌直显态（列表 + 详情平铺双栏）的最小宽度阈值（像素）。
 *
 * @remarks
 * 兼顾右侧 260–280px 列表列宽与左侧 `>= 360px` 详情预览区宽度；仅在非移动视口下生效。
 */
export const RIGHT_INLINE_DETAIL_MIN_WIDTH = 640;

/** 浮动面板距离窗口视口四边以及面板间的统一视觉间隙（像素）。 */
export const FLOATING_EDGE_GAP = 10;

/** 主对话容器允许用户拖拽收缩的最小宽度（像素）。 */
export const CHAT_CONTENT_WIDTH_MIN = 560;

/** 主对话容器允许用户拖拽拉伸与持久化的最大宽度（像素）。 */
export const CHAT_CONTENT_WIDTH_MAX = 1600;

/** 主对话舞台左右保留的合计安全水平呼吸留白（左右各 24px，含手柄外缘隔离空间）。 */
export const CHAT_CONTENT_HORIZONTAL_GUTTER_PX = 48;

/** 主对话舞台未自定义或双击复位时的默认基础最大宽度（像素）。 */
export const CHAT_CONTENT_WIDTH_DEFAULT = 740;

/** 插件详情页居中正文与回复坞默认最大宽度（像素）。 */
export const PLUGIN_DETAIL_CONTENT_WIDTH_DEFAULT = 840;

/** 插件详情页居中正文允许拖拽收缩的最小宽度（像素）。 */
export const PLUGIN_DETAIL_CONTENT_WIDTH_MIN = 560;

/** 插件详情页居中正文允许拖拽拉伸与持久化的最大宽度（像素）。 */
export const PLUGIN_DETAIL_CONTENT_WIDTH_MAX = 1600;

/** 插件详情页居中正文左右保留的合计水平呼吸留白（左右各 24px）。 */
export const PLUGIN_DETAIL_HORIZONTAL_GUTTER_PX = 48;

/** 插件详情双栏展开态右侧语境导航轨默认宽度（像素）。 */
export const PLUGIN_RAIL_WIDTH_DEFAULT = 280;

/** 插件详情双栏展开态右侧语境导航轨允许拖拽收缩的最小宽度（像素）。 */
export const PLUGIN_RAIL_WIDTH_MIN = 220;

/** 插件详情双栏展开态右侧语境导航轨允许拖拽拉伸的最大宽度（像素）。 */
export const PLUGIN_RAIL_WIDTH_MAX = 480;

/** 触发移动端全屏抽屉自动收起策略的视口宽度阈值（像素）。 */
export const MOBILE_BREAKPOINT_PX = 768;

// ==============================
// 导出自适应 Sheet 与分栏比例常量
// ==============================

/** 3/4 屏自适应 Sheet 在左侧保留的 1/4 视口安全留白比例（`design/0008`）。 */
export const SHEET_LEFT_RESERVE_RATIO = 0.25;

/** 自适应 Sheet 左侧保留安全区的下限像素值，防止窄屏下无法触发外部点击收起。 */
export const SHEET_LEFT_RESERVE_MIN = 88;

/** 自适应 Sheet 左侧保留安全区的上限像素值，防止超宽屏下过度留白。 */
export const SHEET_LEFT_RESERVE_MAX = 560;

/**
 * 自适应 Sheet 左侧保留安全区上限的旧版别名。
 *
 * @deprecated 请直接改用 {@link SHEET_LEFT_RESERVE_MAX}（`560`）与 `computeSheetLeftReserve`。
 */
export const ADAPTIVE_RESERVE_MAX = SHEET_LEFT_RESERVE_MAX;

/** 插件声明 Sheet 默认宽度占视口比例的安全下限（`spec/0005` 与 `design/0014 §4.1`）。 */
export const PLUGIN_SHEET_WIDTH_RATIO_MIN = 0.45;

/** 插件声明 Sheet 默认宽度占视口比例的安全上限（`spec/0005` 与 `design/0014 §4.1`）。 */
export const PLUGIN_SHEET_WIDTH_RATIO_MAX = 0.8;

/** 插件未声明 `defaultWidthRatio` 或值非法时采用的默认视口占比。 */
export const PLUGIN_SHEET_WIDTH_RATIO_DEFAULT = 0.75;

/** 右侧 1:2 上下分栏模式中上卡片默认的纵向占比。 */
export const SPLIT_RATIO_DEFAULT = 0.52;

/** 右侧 1:2 上下分栏允许拖拽调整的最小纵向占比。 */
export const SPLIT_RATIO_MIN = 0.28;

/** 右侧 1:2 上下分栏允许拖拽调整的最大纵向占比。 */
export const SPLIT_RATIO_MAX = 0.72;

// ==============================
// 导出 v1 兼容尺寸别名
// ==============================

/** v1 检查器默认宽度兼容别名，映射至 {@link RIGHT_BASE_WIDTH_DEFAULT}。 */
export const INSPECTOR_WIDTH_DEFAULT = RIGHT_BASE_WIDTH_DEFAULT;

/** v1 检查器最小宽度兼容别名，映射至 {@link RIGHT_MIN_WIDTH}。 */
export const INSPECTOR_WIDTH_MIN = RIGHT_MIN_WIDTH;

/** v1 检查器最大宽度兼容别名，映射至 {@link RIGHT_BASE_WIDTH_MAX}。 */
export const INSPECTOR_WIDTH_MAX = RIGHT_BASE_WIDTH_MAX;

// ==============================
// 导出内置右侧模块目录
// ==============================

/**
 * 右侧浮层所有内置功能模块的有序注册表（用于启动台、加号菜单与 Tab 渲染）。
 */
export const RIGHT_SIDE_MODULES: readonly RightSideModuleMeta[] = [
  {
    id: 'git',
    label: '变更',
    description: '代码变更、分支提交与行级审阅',
    lucideIcon: 'git-branch',
    policy: 'sheet-on-select',
    postDesign: false,
  },
  {
    id: 'files',
    label: '文件',
    description: '项目文件树、多标签源码与文档直出预览',
    lucideIcon: 'folder-tree',
    policy: 'sheet-on-select',
    postDesign: false,
  },
  {
    id: 'artifacts',
    label: '产物',
    description: '文档、交互网页与扩展产物的版本审阅与批注',
    lucideIcon: 'layers',
    policy: 'sheet-on-select',
    postDesign: false,
  },
  {
    id: 'board',
    label: '看板',
    description: '项目上下文、活跃智能体与产物总览',
    lucideIcon: 'activity',
    policy: 'locked-compact',
    postDesign: false,
  },
  {
    id: 'terminal',
    label: '终端',
    description: '工作区交互终端、智能体后台与定时任务，支持单行垂直列表与大屏视口',
    lucideIcon: 'square-terminal',
    policy: 'sheet-on-select',
    postDesign: false,
  },
  {
    id: 'browser',
    label: '浏览器',
    description: '内嵌协作网页预览、本地端口快开与错误引用',
    lucideIcon: 'globe',
    policy: 'sheet-on-select',
    postDesign: false,
  },
] as const;

// ==============================
// 内部模块索引映射
// ==============================

/**
 * 以内置模块 ID 为键的 O(1) 查找字典，供同目录辅助模块使用。
 *
 * @internal
 */
export const MODULE_META_MAP: Record<RightSideModuleId, RightSideModuleMeta> = {
  git: RIGHT_SIDE_MODULES[0],
  files: RIGHT_SIDE_MODULES[1],
  artifacts: RIGHT_SIDE_MODULES[2],
  board: RIGHT_SIDE_MODULES[3],
  terminal: RIGHT_SIDE_MODULES[4],
  browser: RIGHT_SIDE_MODULES[5],
};

/**
 * 渲染层首次启动及重置时采用的基础主题配置，仅供同目录 Store 初始化使用。
 *
 * @internal
 */
export const INITIAL_THEME_MODE: ThemeMode = 'dark';

/**
 * 渲染层首次启动及重置时采用的默认配色方案（`DEFAULT_COLOR_PALETTE`，当前为「琴漆朱批」`'qinqi'`），仅供同目录 Store 初始化使用。
 *
 * @internal
 */
export const INITIAL_COLOR_PALETTE: ColorPalette = DEFAULT_COLOR_PALETTE;

/**
 * 渲染层首次启动及重置时采用的默认界面语言偏好（跟随系统），仅供同目录 Store 初始化使用。
 *
 * @internal
 */
export const INITIAL_UI_LANGUAGE: UiLanguagePreference = 'system';

/**
 * 渲染层首次启动及重置时采用的基础动效配置，仅供同目录 Store 初始化使用。
 *
 * @internal
 */
export const INITIAL_MOTION_MODE: MotionMode = 'system';

/**
 * 代码与 Diff 预览默认自动换行开关，仅供同目录 Store 初始化与水合回退使用。
 *
 * @internal
 */
export const INITIAL_CODE_WRAP = true;

/**
 * 公网链接自动预览默认开关，仅供同目录 Store 初始化与水合回退使用。
 *
 * @internal
 */
export const INITIAL_WEB_PREVIEW_ENABLED = true;

/**
 * 首次启动默认本机运行时启动方式（直接启动本机临时运行时），仅供同目录 Store 初始化与水合回退使用。
 *
 * @internal
 */
export const INITIAL_LOCAL_LAUNCH_MODE: LocalRuntimeLaunchMode = 'ephemeral';

/**
 * Markdown 默认阅读字号尺度（标准），仅供同目录 Store 初始化与水合回退使用。
 *
 * @internal
 */
export const INITIAL_MARKDOWN_SCALE: MarkdownReadingScale = 'md';

/**
 * 右侧文件面板可写 Markdown 编辑态默认是否开启 800ms 停顿自动保存（`design/0055`），仅供同目录 Store 初始化与水合回退使用。
 *
 * @internal
 */
export const INITIAL_MARKDOWN_AUTO_SAVE = true;

/**
 * 右侧文件面板可写普通源码编辑态默认是否开启 1000ms 停顿自动保存（`design/0059`），默认关闭（手动 `⌘/Ctrl + S`）。
 *
 * @internal
 */
export const INITIAL_SOURCE_AUTO_SAVE = false;

/**
 * 文件预览打开时右侧文件树默认是否折叠收纳（`BUG 0178`），默认展开（`false`）。
 *
 * @internal
 */
export const INITIAL_FILES_TREE_COLLAPSED = false;

/**
 * 网页类产物沙箱默认是否开启纯离线模式，默认关闭（`false`）。
 *
 * @internal
 */
export const INITIAL_ARTIFACT_WEB_OFFLINE_ONLY = false;

/** 渲染帧率与动效品质默认档位（`'native'` 原生高刷，见 BUG 0105）。 */
export const INITIAL_RENDER_FRAME_RATE_MODE: RenderFrameRateMode = 'native';

/** 工作台背景光影默认模式（`'dynamic'` 动态光影）。 */
export const INITIAL_AMBIENT_BACKGROUND_MODE: AmbientBackgroundMode = 'dynamic';

export { DEFAULT_TIMELINE_PREFERENCES as INITIAL_TIMELINE_PREFERENCES } from '@shared/types/preferences';

/**
 * 对话运行中提交新消息时的默认发送策略（插入发送），仅供同目录 Store 初始化与水合回退使用。
 *
 * @internal
 */
export const INITIAL_RUNNING_SEND_MODE: RunningSendModePreference = 'steer';

/**
 * 三域字体与代码排版默认偏好，仅供同目录 Store 初始化与重置使用。
 *
 * @internal
 */
export const INITIAL_FONT_PREFERENCES: Readonly<Required<DesktopFontPreferences>> =
  DEFAULT_FONT_PREFERENCES;
