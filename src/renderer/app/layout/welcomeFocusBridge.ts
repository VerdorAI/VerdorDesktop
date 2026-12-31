/**
 * `[Renderer]` 欢迎页轻聚焦事件桥（供右侧栏引导态与空态零循环依赖地唤醒项目选择卡或输入舱，`design/0102`）。
 */

type FocusListener = () => void;

const projectPickerListeners = new Set<FocusListener>();
const composerListeners = new Set<FocusListener>();

/** 订阅「聚焦欢迎页项目选择卡」引导事件，返回幂等注销函数。 */
export function onFocusWelcomeProjectPicker(listener: FocusListener): () => void {
  projectPickerListeners.add(listener);
  return () => {
    projectPickerListeners.delete(listener);
  };
}

/** 触发聚焦并高亮欢迎页 `WelcomeProjectCard`。 */
export function requestFocusWelcomeProjectPicker(): boolean {
  if (projectPickerListeners.size === 0) return false;
  for (const listener of projectPickerListeners) {
    listener();
  }
  return true;
}

/** 订阅「聚焦欢迎页底部输入舱」引导事件，返回幂等注销函数。 */
export function onFocusWelcomeComposer(listener: FocusListener): () => void {
  composerListeners.add(listener);
  return () => {
    composerListeners.delete(listener);
  };
}

/** 精确判定路由是否位于首页欢迎舞台 `/nodes/$nodeId` 或 `/nodes/$nodeId/`（剥离 query/hash，严禁误伤管理子页，`design/0102`）。 */
export function isWelcomeNodeRoute(pathname: string): boolean {
  const clean = (pathname || '').split(/[?#]/)[0] ?? '';
  return /^\/nodes\/[^/]+\/?$/.test(clean);
}

/** 触发聚焦欢迎页底部输入舱（用于「开始对话」快捷行动）。 */
export function requestFocusWelcomeComposer(): boolean {
  if (composerListeners.size === 0) return false;
  for (const listener of composerListeners) {
    listener();
  }
  return true;
}
