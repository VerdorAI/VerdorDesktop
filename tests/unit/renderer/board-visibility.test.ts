import { beforeEach, describe, expect, it } from 'vitest';
import { activeBoardPane } from '@/stores/ui/boardVisibility';
import { useUiStore } from '@/stores/ui.store';

const ui = useUiStore.getState;

describe('对话顶栏看板显隐', () => {
  beforeEach(() => ui().reset());

  it('悬浮开关不影响右侧文件，启动和智能体事件能重新唤起看板', () => {
    ui().setBoardPlacement('floating');
    ui().openModuleInPane(0, 'files');
    ui().toggleBoardVisibility(true);
    expect(ui().floatingBoardVisible).toBe(false);
    expect(ui().rightOpen).toBe(true);
    ui().revealBoardForSubagent();
    expect(ui().floatingBoardVisible).toBe(true);
    ui().toggleBoardVisibility(true);
    ui().applySessionStartBoard();
    expect(ui().floatingBoardVisible).toBe(true);
    expect(ui().rightOpen).toBe(false);
  });

  it('内嵌模式整体收放，保留第二栏看板及第一栏内容', () => {
    ui().openModuleInPane(0, 'files');
    ui().setRightSplit(true);
    ui().openModuleInPane(1, 'board');
    ui().toggleBoardVisibility(false);
    expect(ui().rightOpen).toBe(false);
    expect(activeBoardPane(ui())).toBe(1);
    ui().toggleBoardVisibility(false);
    expect(ui().rightOpen).toBe(true);
    expect(activeBoardPane(ui())).toBe(1);
    expect(ui().panes[0].activeTab).toBe('files');
  });

  it('右侧显示其他标签时先返回看板，不直接关闭面板', () => {
    ui().openModuleInPane(0, 'files');
    ui().toggleBoardVisibility(false);
    expect(ui().rightOpen).toBe(true);
    expect(activeBoardPane(ui())).toBe(0);
  });
});
