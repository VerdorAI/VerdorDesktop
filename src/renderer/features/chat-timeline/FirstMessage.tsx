import * as React from 'react';
import { m } from 'motion/react';
import { VerdorMarkdown } from '@/components/markdown';
import { useMagicSendGenieTarget } from '@/components/ui/magic-send-genie';
import { EASE_OUT_EXPO, resolveEffectiveMotionMode } from '@/lib/motion';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { renderPrecisionRow, userBubbleClassName } from './MessageTurnParts';

/** 等待真实回合时渲染用户首条消息（保持 `@文件` 等行内 Label 与 Markdown 样式一致，不创建可回滚、分叉的虚拟回合）。 */
export function FirstMessage({ text, failed }: { text: string; failed?: boolean }) {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotion = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const bubbleRef = React.useRef<HTMLDivElement | null>(null);
  const genieControlled = useMagicSendGenieTarget(bubbleRef, activeSessionId, text, !failed);

  const chatStageStyle = useUiStore((s) => s.chatStageStyle);
  const bubble = (
    <div
      ref={bubbleRef}
      data-slot="user-message"
      className={`${userBubbleClassName(chatStageStyle)} select-text`}
    >
      <VerdorMarkdown profile="chat-user" content={text} />
    </div>
  );

  return (
    <m.div
      data-slot="first-message"
      initial={
        genieControlled || effectiveMotion === 'off'
          ? false
          : effectiveMotion === 'reduced'
            ? { opacity: 0 }
            : { opacity: 0, y: 10, scale: 0.985 }
      }
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={
        genieControlled || effectiveMotion === 'off'
          ? { duration: 0 }
          : effectiveMotion === 'reduced'
            ? { duration: 0.12, ease: 'easeOut' }
            : { duration: 0.22, ease: EASE_OUT_EXPO }
      }
      className="relative flex shrink-0 flex-col pt-3 pb-4"
    >
      {chatStageStyle === 'precision-workbench' ? (
        renderPrecisionRow('pending', 'USER', '', bubble)
      ) : (
        <div className="flex flex-col items-end">{bubble}</div>
      )}
      {failed !== undefined ? (
        <span
          role="status"
          className={`absolute right-0 bottom-0 text-xs ${failed ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {failed ? '发送失败' : '发送中…'}
        </span>
      ) : null}
    </m.div>
  );
}
