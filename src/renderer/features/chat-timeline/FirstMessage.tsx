import * as React from 'react';

/** 等待真实回合时仅展示用户原文，不创建可回滚、分叉的虚拟回合。 */
export function FirstMessage({ text, failed }: { text: string; failed?: boolean }) {
  return (
    <div data-slot="first-message" className="flex shrink-0 flex-col items-end gap-1 py-3">
      <div
        data-slot="user-message"
        className="max-w-[82%] rounded-lg border border-border/60 bg-secondary px-4 py-2.5 text-[14.5px] leading-[1.6] whitespace-pre-wrap text-foreground break-words select-text"
      >
        {text}
      </div>
      {failed !== undefined ? (
        <span role="status" className={failed ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
          {failed ? '发送失败' : '发送中…'}
        </span>
      ) : null}
    </div>
  );
}
