import type { NoticeFrame__Output } from '@shared/types/index';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';

type Proposal = NonNullable<NoticeFrame__Output['repoRenameProposal']>;

/** 只响应当前节点和会话的服务端提案；普通文本、工具输出与自动批准都不能触发写入。 */
export function RepoRenameProposal({ sessionId }: { sessionId: string }) {
  const node = useConnectionStore((s) => `${s.activeNodeId}:${s.connection.endpointAddress}`);
  const [proposal, setProposal] = useState<Proposal | null>(null);

  useEffect(() => {
    setProposal(null);
    return getVerdorClient().onNotice((frame) => {
      const next = frame.repoRenameProposal;
      if (
        frame.payload === 'repoRenameProposal' && next?.sessionId === sessionId &&
        next.proposalId && next.repoId && Number(next.expiresUnixMs) > Date.now()
      ) {
        setProposal(next);
      }
    });
  }, [sessionId, node]);

  useEffect(() => {
    if (!proposal) return;
    const timer = setTimeout(() => setProposal(null), Number(proposal.expiresUnixMs) - Date.now());
    return () => clearTimeout(timer);
  }, [proposal]);

  if (!proposal) return null;
  return (
    <RenameConfirmation
      key={proposal.proposalId}
      proposal={proposal}
      dismiss={() => setProposal((current) => current === proposal ? null : current)}
    />
  );
}

function RenameConfirmation({ proposal, dismiss }: { proposal: Proposal; dismiss: () => void }) {
  const { t } = useAppTranslation('chat');
  const [name, setName] = useState(proposal.suggestedName);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const value = name.trim();
  const canApply = value && value !== proposal.currentName && Array.from(value).length <= 48;

  const apply = async () => {
    const project = getVerdorClient().project;
    if (!project || !canApply || saving) return;
    setSaving(true);
    try {
      await project.applyRepoName({
        repoId: proposal.repoId,
        expectedRevision: proposal.revision,
        proposalId: proposal.proposalId,
        displayName: value,
      });
    } catch {
      setFailed(true);
      setSaving(false);
      return;
    }
    dismiss();
    void useProjectStore.getState().loadRegisteredRepos();
    useUiStore.getState().pushToast(t('repoRename.updatedToast'));
  };

  return (
    <div data-slot="repo-rename-proposal" className="mx-4 my-2 flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 text-sm">
      <label className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="break-all">{t('repoRename.prompt', { name: proposal.currentName })}</span>
        <input className="min-w-0 flex-1 select-text rounded-md border bg-background px-2 py-1" value={name}
          onChange={(event) => setName(event.target.value)} disabled={saving || failed} />
      </label>
      <Button size="sm" variant="ghost" disabled={saving} onClick={dismiss}>{t('repoRename.cancel')}</Button>
      <Button size="sm" disabled={!canApply || saving || failed} onClick={() => void apply()}>{t('repoRename.apply')}</Button>
      {failed ? <span role="alert" className="w-full text-destructive">{t('repoRename.failed')}</span> : null}
    </div>
  );
}
