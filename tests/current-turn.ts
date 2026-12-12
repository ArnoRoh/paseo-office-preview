import assert from 'node:assert/strict';
import path from 'node:path';
import type { PluginHookContext, PluginLifecycleEvents, PluginServerContribution } from '@getpaseo/plugin/server';
import { cardSchema } from '../shared/contracts';

type Turn = Pick<PluginLifecycleEvents['agent.turn_ended'], 'agent' | 'turnId' | 'outcome'>;
type Hook = (event: Turn, context: PluginHookContext) => Promise<void>;

// Exercise the same synthetic turn against source and the 0.21.1 compiler output.
export async function checkCurrentTurn(setup: PluginServerContribution, root: string) {
  let hook!: Hook;
  let removed = false;
  const cleanup = setup({
    handle() {},
    addHook(name: string, handler: Hook) {
      assert.equal(name, 'agent.turn.after');
      hook = handler;
      return () => { removed = true; };
    },
    on() { assert.fail('Only one turn hook should be registered'); },
  } as unknown as Parameters<PluginServerContribution>[0]);
  const event = {
    agent: { id: 'test', workspaceId: 'workspace', parentAgentId: null, provider: 'test', cwd: path.join(root, 'nested'), title: null, background: false, metadata: {} },
    turnId: 'turn', outcome: { kind: 'completed' as const },
  };
  const entries = [
    { turnId: 'turn', item: { type: 'assistant_message', text: '[Earlier](<../Legacy workbook.xls>)' } },
    { turnId: 'turn', item: { type: 'assistant_message', text: '[Read](<../Reading sample.docx>) [Again](<../Reading sample.docx>) [Missing](missing.xlsx) [Outside](../../outside.docx)' } },
    { turnId: 'turn', item: { type: 'reasoning', text: '[Ignored](<../Workbook sample.xlsx>)' } },
    { turnId: 'other', item: { type: 'assistant_message', text: '[Other](<../Workbook sample.xlsx>)' } },
  ];
  const original = structuredClone(entries);
  const appended: { kind: string; version: number; data: unknown }[] = [];
  let reads = 0;
  let error: string | null = null;
  const timeline = {
    async refetch(options: unknown) {
      reads++;
      assert.deepEqual(options, { direction: 'tail', limit: 1, wholeTurns: true });
      return { entries, error };
    },
    async append(item: typeof appended[number]) { appended.push(item); },
  };
  const context = {
    signal: new AbortController().signal,
    paseo: {
      agents: { ref: () => ({ timeline }) },
      workspaces: { ref: () => ({ refresh: async () => ({ workspaceDirectory: root }) }) },
    },
  } as unknown as PluginHookContext;
  try {
    await hook({ ...event, turnId: null }, context);
    await hook({ ...event, outcome: { kind: 'canceled', reason: 'test' } }, context);
    await hook({ ...event, outcome: { kind: 'failed', error: { message: 'test' } } }, context);
    await hook(event, { ...context, signal: AbortSignal.abort() });
    assert.equal(reads, 0);
    await hook({ ...event, turnId: 'absent' }, context);
    error = 'unavailable';
    await hook(event, context);
    assert.equal(appended.length, 0);
    error = null;
    const wireEvent = { ...event, timeline: [] };
    await hook(wireEvent, context);
    assert.deepEqual(entries, original);
    assert.equal(appended.length, 1);
    const card = appended[0]!;
    assert.equal(card.kind, 'office-files');
    assert.equal(card.version, 1);
    assert.deepEqual(cardSchema.parse(card.data), { workspaceId: 'workspace', paths: [path.join(root, 'Reading sample.docx')] });
    return card;
  } finally {
    await cleanup();
    assert(removed);
  }
}
