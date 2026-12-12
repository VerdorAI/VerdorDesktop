import * as React from 'react';
import {
  externalFileCacheKey,
  useWorkspaceStore,
  workspaceCacheKey,
} from '@/stores/workspace.store';

/** 根据文件路径扩展名归类右侧预览渲染形态。 */
export function getFilePreviewKind(path: string): 'markdown' | 'svg' | 'image' | 'source' {
  if (/\.mdx?$/i.test(path)) return 'markdown';
  if (/\.svg$/i.test(path)) return 'svg';
  if (/\.(?:png|jpe?g|gif|webp|ico)$/i.test(path)) return 'image';
  return 'source';
}

/**
 * `[Renderer]` 订阅并按需分片加载右侧工作区文件或仓库外外部只读文件预览内容。
 *
 * @param root - 物理工作区根路径；外部临时预览为 `EXTERNAL_WORKSPACE_ROOT`
 * @param path - 待读取文件相对路径或规范化外部路径；为 `null` 时暂停拉取
 * @param allowImage - 是否允许读取图片/SVG 二进制载荷
 * @param isExternal - 是否走仓库外只读读取通道（启用时不触发 `supportsFsRpc` 降级联动）
 */
export function useWorkspaceFile(
  root: string,
  path: string | null,
  allowImage = false,
  isExternal = false,
) {
  const preview = useWorkspaceStore((state) => {
    if (!path) return undefined;
    const key = isExternal ? externalFileCacheKey(path) : workspaceCacheKey(root, path);
    return state.filePreviewCache[key];
  });
  const unsupported = useWorkspaceStore((state) => !isExternal && state.supportsFsRpc === false);
  const readWorkspace = useWorkspaceStore((state) => state.readWorkspaceFile);
  const readExternal = useWorkspaceStore((state) => state.readExternalFile);
  const [error, setError] = React.useState<{ message: string; append: boolean } | null>(null);
  const [attemptId, setAttemptId] = React.useState(0);
  const generation = React.useRef(0);
  const [appending, setAppending] = React.useState(false);

  React.useEffect(() => {
    generation.current++;
    setAppending(false);
    setError(null);
    if ((!root && !isExternal) || !path || unsupported || (preview && (!allowImage || preview.requestedImage))) {
      return;
    }
    let disposed = false;
    const loadWithRetry = async (attempt: number) => {
      try {
        const result = isExternal
          ? await readExternal(path, { allowImage })
          : await readWorkspace(root, path, { allowImage });
        if (disposed || result) return;
        // 若在途读取因工作区文件变更代次递增被放弃（而非服务不支持），重试读取最新内容防永久停留加载态
        if (attempt < 2 && (isExternal || useWorkspaceStore.getState().supportsFsRpc !== false)) {
          await loadWithRetry(attempt + 1);
        }
      } catch (err: unknown) {
        if (!disposed) setError({ message: String(err), append: false });
      }
    };
    void loadWithRetry(0);
    return () => { disposed = true; };
  }, [root, path, preview, unsupported, readWorkspace, readExternal, allowImage, isExternal, attemptId]);

  const loadNext = async () => {
    if (!path || appending) return;
    const current = generation.current;
    setAppending(true);
    setError(null);
    try {
      if (isExternal) {
        await readExternal(path, { allowImage, append: true });
      } else {
        await readWorkspace(root, path, { allowImage, append: true });
      }
    } catch (err: unknown) {
      if (current === generation.current) setError({ message: String(err), append: true });
    } finally {
      if (current === generation.current) setAppending(false);
    }
  };

  const retry = error?.append ? loadNext : () => setAttemptId((id) => id + 1);
  return { preview, unsupported, error, appending, loadNext, retry };
}
