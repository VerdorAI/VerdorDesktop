import { AtSign, FileCode2, Image as ImageIcon, X } from 'lucide-react';
import { FileTypeColorIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import type { ComposerQuote } from '@/stores/workspace.store';

// ==============================
// 导出外部附件与托盘属性契约
// ==============================

/**
 * 拖入、粘贴或经 `+` 菜单上传的真实外部附件条目（独立留在上方托盘，与行内引用严格分流）。
 */
export interface ExternalAttachmentItem {
  /** 本地唯一标识。 */
  readonly id: string;
  /** 附件类别：图片或常规外部文件。 */
  readonly kind: 'image' | 'file';
  /** 原始文件名。 */
  readonly name: string;
  /** 可读体积字符串（如 `'312 KB'`）。 */
  readonly sizeLabel: string;
  /** 可选类型或尺寸副标（如 `'1440×900'`、`'PDF'`）。 */
  readonly metaLabel?: string;
  /** 可选本地预览 Data URL / Object URL（图片缩略图用）。 */
  readonly previewUrl?: string;
  /** 可选本机磁盘绝对路径（由 Electron `webUtils.getPathForFile` 提取，供压缩包/大文件走路径链接）。 */
  readonly localPath?: string;
  /** 标识该外部文件位于当前工作区/已挂载仓内（发送时自动归一化并入 `@mention` 零拷贝引用）。 */
  readonly isWorkspaceFile?: boolean;
  /** 原始浏览器 `File` 对象引用（供多模态图片或轻量文档编码消费）。 */
  readonly file?: File;
}

/**
 * {@link ComposerAttachments} 组件的输入属性。
 */
export interface ComposerAttachmentsProps {
  /** 从外部拖入、粘贴或上传的真实图片与文件附件列表。 */
  externalFiles?: readonly ExternalAttachmentItem[];
  /** 点击移除单个外部附件时触发。 */
  onRemoveExternalFile?: (attachmentId: string) => void;
  /** 当前 Provider 是否支持多模态图像输入（不支持时诚实提示仅作非图像附件）。 */
  supportsMultimodalImage?: boolean;
  /** 从右侧工作区视图回注的代码选区片段（保留兼容，内部严禁绘制横向分割线）。 */
  quotes?: readonly ComposerQuote[];
  /** 点击代码选区芯片移除按钮时触发。 */
  onRemoveQuote?: (quoteId: string) => void;
}

/**
 * 将字节数格式化为紧凑人类可读体积文本。
 */
export function formatAttachmentBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * `[Renderer]` 输入卡片上方外部附件托盘组件（零 `hr` / 零 `border-b` 分割线）。
 *
 * @remarks
 * 严格遵循 `design/0019 §4.3`：
 * - 上方托盘仅承接实际从外部拖入、粘贴或上传的图片与文件，以及来自右侧栏的代码摘录；
 * - 工作区文件、历史会话与插件实体均作为行内原子 Label 融入正文句中，绝不堆叠于此处；
 * - 内部严禁任何横向 `border-b` 或 `<hr>` 分割线，保持纯净浮起纸片一体感。
 */
export function ComposerAttachments({
  externalFiles = [],
  onRemoveExternalFile,
  supportsMultimodalImage = true,
  quotes = [],
  onRemoveQuote,
}: ComposerAttachmentsProps) {
  if (externalFiles.length === 0 && quotes.length === 0) {
    return null;
  }

  return (
    <div
      data-slot="composer-attachments-tray"
      className="flex flex-wrap items-center gap-2 px-3.5 pt-3.5 sm:px-4"
    >
      {externalFiles.map((att) => {
        const imageUnsupported = att.kind === 'image' && !supportsMultimodalImage;
        return (
          <div
            key={att.id}
            data-slot="composer-external-attachment"
            data-attachment-kind={att.kind}
            className={cn(
              'group flex max-w-full items-center gap-2 rounded-xl border bg-muted/45 py-1.5 pr-2 pl-1.5 text-[11.5px]',
              imageUnsupported ? 'border-amber/40 bg-amber-soft' : 'border-border/80',
            )}
          >
            <div
              className={cn(
                'flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/70',
                att.kind === 'image'
                  ? 'bg-gradient-to-br from-primary/20 via-card to-primary/10 text-primary'
                  : 'bg-card text-muted-foreground',
              )}
            >
              {att.kind === 'image' && att.previewUrl ? (
                <img
                  src={att.previewUrl}
                  alt={att.name}
                  className="size-full object-cover"
                />
              ) : att.kind === 'image' ? (
                <ImageIcon className="size-4" strokeWidth={1.75} />
              ) : (
                <FileTypeColorIcon filePath={att.name} size={18} />
              )}
            </div>

            <div className="min-w-0 leading-tight">
              <div className="max-w-[140px] truncate font-medium text-foreground sm:max-w-[160px]">
                {att.name}
              </div>
              <div className="font-mono text-[10px] text-muted-foreground">
                {imageUnsupported
                  ? att.localPath
                    ? '引擎不支持图片 · 将传路径'
                    : '当前引擎不支持图片'
                  : [
                      att.isWorkspaceFile
                        ? '项目内引用'
                        : att.kind === 'file' && att.localPath
                          ? '本地路径'
                          : att.metaLabel,
                      att.sizeLabel,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
              </div>
            </div>

            {onRemoveExternalFile ? (
              <button
                type="button"
                onClick={() => onRemoveExternalFile(att.id)}
                aria-label={`移除外部附件 ${att.name}`}
                title="移除外部附件"
                className="ml-0.5 flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <X className="size-3" strokeWidth={1.75} />
              </button>
            ) : null}
          </div>
        );
      })}

      {quotes.map((quote) => (
        <span
          key={quote.id}
          data-slot="composer-quote-chip"
          title={quote.filePath}
          className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border/80 bg-secondary/75 px-2 py-1 font-mono text-[11.5px] text-foreground"
        >
          {quote.kind === 'code' ? (
            <FileCode2 className="size-3 shrink-0 text-primary" strokeWidth={1.75} />
          ) : (
            <AtSign className="size-3 shrink-0 text-primary" strokeWidth={1.75} />
          )}
          <span className="max-w-[220px] truncate">{quote.label}</span>
          {onRemoveQuote ? (
            <button
              type="button"
              onClick={() => onRemoveQuote(quote.id)}
              aria-label={`移除引用 ${quote.label}`}
              title="移除引用"
              className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" strokeWidth={1.75} />
            </button>
          ) : null}
        </span>
      ))}
    </div>
  );
}
