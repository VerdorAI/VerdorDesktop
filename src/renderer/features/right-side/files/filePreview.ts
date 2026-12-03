import * as React from 'react';
import { useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';

export function getFilePreviewKind(path: string): 'markdown' | 'svg' | 'image' | 'source' {
  if (/\.mdx?$/i.test(path)) return 'markdown';
  if (/\.svg$/i.test(path)) return 'svg';
  if (/\.(?:png|jpe?g|gif|webp|ico)$/i.test(path)) return 'image';
  return 'source';
}

export function useWorkspaceFile(root: string, path: string | null, allowImage = false) {
  const preview = useWorkspaceStore((state) => path ? state.filePreviewCache[workspaceCacheKey(root, path)] : undefined);
  const unsupported = useWorkspaceStore((state) => state.supportsFsRpc === false);
  const read = useWorkspaceStore((state) => state.readWorkspaceFile);
  const [error, setError] = React.useState<string | null>(null);
  const [appending, setAppending] = React.useState(false);

  React.useEffect(() => {
    setError(null);
    if (!root || !path || unsupported || preview && (!allowImage || preview.requestedImage)) return;
    let disposed = false;
    void read(root, path, { allowImage }).catch((err: unknown) => {
      if (!disposed) setError(String(err));
    });
    return () => { disposed = true; };
  }, [root, path, preview, unsupported, read, allowImage]);

  const loadNext = async () => {
    if (!path || appending) return;
    setAppending(true);
    setError(null);
    try { await read(root, path, { allowImage, append: true }); }
    catch (err) { setError(String(err)); }
    finally { setAppending(false); }
  };

  return { preview, unsupported, error, appending, loadNext };
}
