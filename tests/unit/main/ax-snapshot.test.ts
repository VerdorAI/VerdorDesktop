import { describe, expect, it } from 'vitest';
import { compileAXTreeNodes, parseRefEpoch, type CdpAXNode } from '../../../src/main/browser/ax-snapshot';

describe('compileAXTreeNodes', () => {
  it('assigns epoch-tagged refs to interactive nodes and redacts password values', () => {
    const nodes: CdpAXNode[] = [
      { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'Login' }, childIds: ['2', '3', '4', '5'] },
      { nodeId: '2', role: { value: 'heading' }, name: { value: 'Sign in' } },
      {
        nodeId: '3',
        role: { value: 'textbox' },
        name: { value: 'Email' },
        value: { value: 'dev@verdor.dev' },
        backendDOMNodeId: 101,
      },
      {
        nodeId: '4',
        role: { value: 'textbox' },
        name: { value: 'Password' },
        value: { value: 'super-secret-123' },
        backendDOMNodeId: 102,
        properties: [{ name: 'protected', value: { value: true } }],
      },
      {
        nodeId: '5',
        role: { value: 'button' },
        name: { value: 'Submit' },
        backendDOMNodeId: 103,
        properties: [{ name: 'focused', value: { value: true } }],
      },
    ];

    const res = compileAXTreeNodes(nodes, { snapshotEpoch: 4, interactiveOnly: true });
    expect(res.snapshotEpoch).toBe(4);
    expect(res.truncated).toBe(false);
    expect(res.refs.size).toBe(3);
    expect(res.refs.get('e1@4')?.backendDOMNodeId).toBe(101);
    expect(res.refs.get('e2@4')?.backendDOMNodeId).toBe(102);
    expect(res.refs.get('e3@4')?.backendDOMNodeId).toBe(103);
    expect(res.text).toContain('[e1@4] "Email" value="dev@verdor.dev"');
    expect(res.text).toContain('[e2@4] "Password" value="[REDACTED]"');
    expect(res.text).not.toContain('super-secret-123');
    expect(res.text).toContain('[e3@4] "Submit" (focused)');
  });

  it('truncates gracefully when exceeding maxNodes', () => {
    const childIds: string[] = [];
    const nodes: CdpAXNode[] = [{ nodeId: '0', role: { value: 'RootWebArea' }, childIds }];
    for (let i = 1; i <= 30; i++) {
      childIds.push(String(i));
      nodes.push({
        nodeId: String(i),
        role: { value: 'button' },
        name: { value: `Btn ${i}` },
        backendDOMNodeId: i,
      });
    }
    const res = compileAXTreeNodes(nodes, { snapshotEpoch: 2, maxNodes: 10 });
    expect(res.truncated).toBe(true);
    expect(res.text).toContain('snapshot truncated');
  });

  it('parses valid epoch refs and rejects malformed ones', () => {
    expect(parseRefEpoch('e12@7')).toBe(7);
    expect(parseRefEpoch('e0@1')).toBe(1);
    expect(parseRefEpoch('e12')).toBeNull();
    expect(parseRefEpoch('bad@0')).toBeNull();
  });
});
