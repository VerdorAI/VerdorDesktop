/**
 * `[Renderer]` 侧栏悬浮详情卡共用的纯文本会话回顾预览组件。
 *
 * @remarks
 * 面向全部顶层主对话（不限引擎，排除子会话），与对话顶栏 `SessionRecapBar`
 * 共用 `stores/session-recap` 订阅资源，遵守 `design/0053`、`design/0067` 与 `spec/0008`。
 */

import * as React from 'react';
import type { SessionSummary__Output } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { observeRecap, recapNodeKey, type Resource, type SessionRecap } from '@/stores/session-recap';
import { useSessionStore } from '@/stores/session.store';

// ==============================
// 导出回顾正文与悬浮预览组件
// ==============================

const groups = [['done', '已完成'], ['next', '待处理'], ['blockers', '阻碍']] as const;

/** 仅呈现有内容的分组，不解析模型返回的标记。 */
export function RecapContent({ recap }: { recap: SessionRecap }) {
  const generated = new Date(Number(recap.generatedUnixMs));
  return (
    <div className="select-text space-y-2 break-words">
      <p className="text-muted-foreground">
        {recap.partial ? '最近几轮' : '截至来源回合'}
        {generated.getTime() > 0 && (
          <time dateTime={generated.toISOString()}> · {generated.toLocaleString()} 生成</time>
        )}
      </p>
      {groups.map(([key, label]) => recap[key].length > 0 && (
        <div key={key}>
          <p className="font-medium">{label}</p>
          <ul className="list-disc pl-4">
            {recap[key].map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** 为所有顶层主对话挂载回顾预览，切换节点或对话时重置展开状态。 */
export function SessionRecapCard({
  session,
  preview = false,
}: {
  session: SessionSummary__Output;
  preview?: boolean;
}) {
  const node = useConnectionStore(recapNodeKey);
  if (session.parentSessionId) return null;
  return (
    <VisibleRecap
      key={`${node}:${session.sessionId}`}
      sessionId={session.sessionId}
      preview={preview}
    />
  );
}

// ==============================
// 私有回合定位与可见订阅实现
// ==============================

/** 复用消息已有的回合标记，不把回顾插入聊天历史。 */
function locateTurn(turnId: string) {
  const turns = document.querySelectorAll<HTMLElement>('[data-slot="chat-timeline"] [data-turn-id]');
  const target = Array.from(turns).find((item) => item.dataset.turnId === turnId);
  target?.scrollIntoView({ block: 'center' });
  return Boolean(target);
}

function VisibleRecap({ sessionId, preview }: { sessionId: string; preview: boolean }) {
  const [model, setModel] = React.useState<ReturnType<Resource['getState']> & Pick<Resource, 'clear'>>();
  const [missingTurn, setMissingTurn] = React.useState('');
  const active = useSessionStore((s) => s.activeSessionId === sessionId);
  const turnId = model?.recap?.throughTurnId;
  const turnIndex = useSessionStore((s) => active && !s.view.hasMoreMessages && turnId
    ? s.committedTurns.findIndex((turn) => turn.turnId === turnId) : -1);
  React.useEffect(() => observeRecap(sessionId, (resource) => {
    setModel({ ...resource.getState(), clear: resource.clear });
  }), [sessionId]);

  const recap = model?.recap;
  if (!recap || !groups.some(([key]) => recap[key].length)) return null;
  const source = turnIndex >= 0 ? `第 ${turnIndex + 1} 轮` : '来源回合';
  return (
    <details
      data-slot="session-recap"
      open={preview || undefined}
      className={cn(preview && 'mt-3.5', 'px-1 text-xs leading-relaxed')}
    >
      <summary className="cursor-pointer font-medium">{preview ? '对话回顾' : '当前对话回顾'}</summary>
      <div className="mt-1 max-h-[30vh] space-y-2 overflow-y-auto overscroll-contain pr-1">
        <RecapContent recap={recap} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          {active && turnId && (
            <button
              type="button"
              className="cursor-pointer text-primary hover:underline"
              onClick={() => setMissingTurn(locateTurn(turnId) ? '' : turnId)}
            >
              查看{source}
            </button>
          )}
          <button
            type="button"
            className="cursor-pointer text-muted-foreground hover:text-destructive"
            disabled={model.clearing}
            onClick={() => void model.clear()}
          >
            {model.clearing ? '正在清除…' : '清除回顾'}
          </button>
        </div>
        {turnId && missingTurn === turnId && <p role="status">请先向上滚动，加载较早的对话。</p>}
        {model.failed && <p role="alert">未能清除回顾，请重试。</p>}
      </div>
    </details>
  );
}
