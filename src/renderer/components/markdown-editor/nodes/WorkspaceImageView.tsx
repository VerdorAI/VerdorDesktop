/**
 * `[Renderer]` 工作区安全图片可编辑 React NodeView（`design/0055`）。
 *
 * @remarks
 * 复用 `SafeMarkdownImage` 经 Daemon 沙箱加载本地工作区图片，支持就地微调 `alt` 说明文字。
 */

import * as React from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { SafeMarkdownImage } from '@/components/markdown';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

/** `[Renderer]` 工作区安全图片的 TipTap 可编辑 React NodeView，复用 `SafeMarkdownImage` 并支持就地修改 `alt` 文本。 */
export function WorkspaceImageView({ node, updateAttributes, editor, selected }: NodeViewProps) {
  const { t } = useAppTranslation('rightSide');
  const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
  const alt = typeof node.attrs.alt === 'string' ? node.attrs.alt : '';
  const title = typeof node.attrs.title === 'string' ? node.attrs.title : '';
  const [editingAlt, setEditingAlt] = React.useState(false);
  const [altDraft, setAltDraft] = React.useState(alt);

  React.useEffect(() => {
    setAltDraft(alt);
  }, [alt]);

  const storage = (editor.storage as unknown as {
    verdorImage?: { workspaceRoot?: string; sourceFilePath?: string };
  }).verdorImage;
  const baseDir = React.useMemo(() => {
    const raw = (storage?.sourceFilePath ?? '').replace(/\\/g, '/');
    const idx = raw.lastIndexOf('/');
    return idx <= 0 ? '' : raw.slice(0, idx);
  }, [storage?.sourceFilePath]);

  const commitAlt = React.useCallback(() => {
    setEditingAlt(false);
    if (altDraft !== alt) {
      updateAttributes({ alt: altDraft });
    }
  }, [alt, altDraft, updateAttributes]);

  return (
    <NodeViewWrapper
      as="figure"
      data-slot="markdown-image-node"
      contentEditable={false}
      className={cn(
        'my-3 flex flex-col items-start gap-1.5 rounded-lg p-1 select-none',
        selected && 'ring-1 ring-emphasis/45',
      )}
    >
      <SafeMarkdownImage
        src={src}
        alt={alt}
        title={title || undefined}
        imagePolicy="workspace-and-guarded-remote"
        workspaceRoot={storage?.workspaceRoot}
        baseDir={baseDir}
      />
      {editingAlt ? (
        <input
          type="text"
          autoFocus
          value={altDraft}
          onChange={(e) => setAltDraft(e.target.value)}
          onBlur={commitAlt}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.preventDefault();
              commitAlt();
            }
          }}
          placeholder={t('markdownEditor.image.altPlaceholder')}
          className="w-full max-w-sm rounded border border-emphasis/50 bg-background px-2 py-0.5 text-[11.5px] text-foreground outline-none select-text"
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditingAlt(true)}
          className="rounded px-1 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted/60 hover:text-foreground"
        >
          {alt ? alt : t('markdownEditor.image.addAltHint')}
        </button>
      )}
    </NodeViewWrapper>
  );
}
