import type { PluginServerContext, PluginHandlerContext, PluginHookContext, PluginLifecycleEvents } from '@getpaseo/plugin/server';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { readPreview, listFiles } from './shared/contracts';
import { documentLinks } from './shared/links';
import { discoverFiles, resolveDocument } from './server/files';
import { previewFile, stopReaders } from './server/preview';

async function workspaceRoot(paseo: PluginHandlerContext['paseo'], id: string) {
  const workspace = await paseo.workspaces.ref(id).refresh();
  if (!workspace?.workspaceDirectory) throw new Error('This workspace is unavailable.');
  return workspace.workspaceDirectory;
}
// The pinned 0.10 SDK predates addHook. Both SDKs expose the common turn fields.
type Turn = Pick<PluginLifecycleEvents['agent.turn_ended'], 'agent' | 'turnId' | 'outcome'>;
type TurnHandler = (event: Turn, context: PluginHookContext) => Promise<void>;
type PreviewServer = PluginServerContext & {
  addHook?: (name: 'agent.turn.after', handler: TurnHandler) => () => void;
};

export default function contribute(server: PreviewServer) {
  server.handle(readPreview, async (input, { paseo }) => previewFile(await workspaceRoot(paseo, input.workspaceId), input.path, input));
  server.handle(listFiles, async ({ workspaceId }, { paseo }) => discoverFiles(await workspaceRoot(paseo, workspaceId)));
  async function afterTurn(
    { agent, turnId, outcome, timeline }: Turn & { timeline?: readonly { type: string; text?: string; messageId?: string }[] },
    { paseo, signal }: PluginHookContext,
  ) {
    if (!agent.workspaceId || outcome.kind !== 'completed' || signal.aborted) return;
    const history = paseo.agents.ref(agent.id).timeline;
    let final;
    if (typeof server.addHook === 'function') {
      // 0.21.1 sends no history. A newer turn can start before this read.
      if (!turnId) return;
      const latest = { direction: 'tail', limit: 1, wholeTurns: true } as const;
      const page = await history.refetch(latest);
      if (page.error || signal.aborted) return;
      final = page.entries.findLast(entry => entry.turnId === turnId && entry.item.type === 'assistant_message')?.item;
    } else {
      final = timeline?.findLast(item => item.type === 'assistant_message');
    }
    if (final?.type !== 'assistant_message' || !final.text) return;
    const candidates = documentLinks(final.text);
    if (!candidates.length) return;
    const root = await workspaceRoot(paseo, agent.workspaceId);
    const paths: string[] = [];
    for (const candidate of candidates) {
      try {
        const resolved = await resolveDocument(root, path.resolve(agent.cwd, candidate));
        if (!paths.includes(resolved) && Buffer.byteLength(JSON.stringify([...paths, resolved])) < 50000) paths.push(resolved);
      } catch { /* Missing or outside-workspace references remain ordinary links. */ }
    }
    if (!paths.length || signal.aborted) return;
    const id = createHash('sha256').update(turnId ?? final.messageId ?? final.text).digest('hex').slice(0, 20);
    await history.append({
      type: 'plugin', id: `preview-${id}`, kind: 'office-files', version: 1,
      data: { workspaceId: agent.workspaceId, paths },
    });
  }
  const remove = typeof server.addHook === 'function'
    ? server.addHook('agent.turn.after', afterTurn)
    : server.on('agent.turn_ended', afterTurn);
  return () => { remove(); stopReaders(); };
}
