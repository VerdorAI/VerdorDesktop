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

function formatFilePreviewError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const normalized = raw.trim();
  if (!normalized) return '暂无法读取该文件内容';
  if (/暂不支持读取外部文件|UNIMPLEMENTED/i.test(normalized)) {
    return '当前后台服务版本暂不支持读取外部文件，请升级并重启后台服务后重试';
  }
  if (/PERMISSION_DENIED|EACCES|permission denied|无权限|暂无权限/i.test(normalized)) {
    return '暂无权限读取该文件';
  }
  if (/NOT_FOUND|ENOENT|no such file|不存在|未找到/i.test(normalized)) {
    return '未找到该文件（可能已移动或删除）';
  }
  if (/is a directory|EISDIR|目录/i.test(normalized)) {
    return '目标是一个文件夹，暂不支持直接按文件预览';
  }
  if (/regular file|常规文件|symlink|符号链接|FIFO|socket/i.test(normalized)) {
    return '仅支持预览常规文本、Markdown 或图片文件';
  }
  if (/too large|size limit|上限/i.test(normalized)) {
    return '文件体积超出预览上限';
  }
  if (/^Connect RPC\b|^\[gRPC\b|^[\x20-\x7e]+$/i.test(normalized)) {
    return '读取文件失败，请确认文件可读后重试';
  }
  return normalized;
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
  const [error, setError] = React.useState<string | null>(null);
  const [appending, setAppending] = React.useState(false);

  React.useEffect(() => {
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
        if (!disposed) setError(formatFilePreviewError(err));
      }
    };
    void loadWithRetry(0);
    return () => { disposed = true; };
  }, [root, path, preview, unsupported, readWorkspace, readExternal, allowImage, isExternal]);

  const loadNext = async () => {
    if (!path || appending) return;
    setAppending(true);
    setError(null);
    try {
      if (isExternal) {
        await readExternal(path, { allowImage, append: true });
      } else {
        await readWorkspace(root, path, { allowImage, append: true });
      }
    } catch (err: unknown) {
      setError(formatFilePreviewError(err));
    } finally {
      setAppending(false);
    }
  };

  return { preview, unsupported, error, appending, loadNext };
}
