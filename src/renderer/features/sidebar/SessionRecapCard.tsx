/**
 * `[Renderer]` 侧栏悬浮详情卡共用的纯文本会话回顾预览组件。
 *
 * @remarks
 * 面向全部顶层主对话（不限引擎，排除子会话），与对话顶栏 `SessionRecapBar`
 * 共用 `stores/session-recap` 订阅资源，遵守 `design/0053`、`design/0067` 与 `spec/0008`。
 */

import * as React from 'react';
import type { SessionSummary__Output } from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { observeRecap, recapNodeKey, type Resource, type SessionRecap } from '@/stores/session-recap';
import { useSessionStore } from '@/stores/session.store';

// ==============================
// 导出回顾正文与悬浮预览组件
// ==============================

/** 仅呈现对话进展要点（无「下一步」列、无冗余小标题），不解析模型返回的标记。 */
export function RecapContent({ recap }: { recap: SessionRecap }) {
  const { t, locale } = useAppTranslation('nav');
  const generated = new Date(Number(recap.generatedUnixMs));
  const doneItems = Array.isArray(recap.done) ? recap.done : [];
  return (
    <div className="select-text space-y-1.5 break-words">
      <p className="text-muted-foreground">
        {recap.partial ? t('sidebar.recap.recentTurns') : t('sidebar.recap.throughSourceTurn')}
        {generated.getTime() > 0 && (
          <time dateTime={generated.toISOString()}>
            {' '}
            {t('sidebar.recap.generatedAt', { time: generated.toLocaleString(locale) })}
          </time>
        )}
      </p>
      {doneItems.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4">
          {doneItems.map((item, index) => <li key={index}>{item}</li>)}
        </ul>
      )}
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
  const { t, locale } = useAppTranslation('nav');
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
  if (!recap || !Array.isArray(recap.done) || recap.done.length === 0) return null;
  const source =
    turnIndex >= 0
      ? t('sidebar.recap.turnNumber', { index: turnIndex + 1 })
      : t('sidebar.recap.sourceTurn');

  if (preview) {
    const doneItems = recap.done;
    const generated = new Date(Number(recap.generatedUnixMs));
    const scopeLabel = recap.partial
      ? t('sidebar.recap.recentTurns')
      : t('sidebar.recap.throughSourceTurn');
    return (
      <div
        data-slot="session-recap"
        className="hovercard-well mt-3 rounded-lg px-3 py-2.5 text-[11.5px]"
      >
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[10.5px] font-medium leading-none text-muted-foreground/80">
          <span>{t('sidebar.recap.titlePreview')}</span>
          <span
            className="truncate font-normal"
            title={generated.getTime() > 0 ? generated.toLocaleString(locale) : undefined}
          >
            {scopeLabel}
          </span>
        </div>
        <div className="max-h-[26vh] space-y-2 overflow-y-auto overscroll-contain pr-0.5">
          <ul className="select-text space-y-1 break-words text-[11.5px] leading-[1.48] text-foreground/80">
            {doneItems.map((item, index) => (
              <li key={index} className="relative pl-[11px]">
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-[7px] size-1 rounded-full bg-muted-foreground/65"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] leading-none">
            {active && turnId ? (
              <button
                type="button"
                className="cursor-pointer text-emphasis tx-fast hover:underline"
                onClick={() => setMissingTurn(locateTurn(turnId) ? '' : turnId)}
              >
                {t('sidebar.recap.viewSource', { source })}
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              className="cursor-pointer text-muted-foreground/80 tx-fast hover:text-destructive"
              disabled={model.clearing}
              onClick={() => void model.clear()}
            >
              {model.clearing ? t('sidebar.recap.clearing') : t('sidebar.recap.clearRecap')}
            </button>
          </div>
          {turnId && missingTurn === turnId && (
            <p role="status" className="text-[11px] text-muted-foreground">
              {t('sidebar.recap.scrollUpForEarlier')}
            </p>
          )}
          {model.failed && (
            <p role="alert" className="text-[11px] text-destructive">
              {t('sidebar.recap.clearFailed')}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <details
      data-slot="session-recap"
      className={cn('px-1 text-xs leading-relaxed')}
    >
      <summary className="cursor-pointer font-medium">
        {t('sidebar.recap.titleCurrent')}
      </summary>
      <div className="mt-1 max-h-[30vh] space-y-2 overflow-y-auto overscroll-contain pr-1">
        <RecapContent recap={recap} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          {active && turnId && (
            <button
              type="button"
              className="cursor-pointer text-emphasis hover:underline"
              onClick={() => setMissingTurn(locateTurn(turnId) ? '' : turnId)}
            >
              {t('sidebar.recap.viewSource', { source })}
            </button>
          )}
          <button
            type="button"
            className="cursor-pointer text-muted-foreground hover:text-destructive"
            disabled={model.clearing}
            onClick={() => void model.clear()}
          >
            {model.clearing ? t('sidebar.recap.clearing') : t('sidebar.recap.clearRecap')}
          </button>
        </div>
        {turnId && missingTurn === turnId && (
          <p role="status">{t('sidebar.recap.scrollUpForEarlier')}</p>
        )}
        {model.failed && <p role="alert">{t('sidebar.recap.clearFailed')}</p>}
      </div>
    </details>
  );
}
