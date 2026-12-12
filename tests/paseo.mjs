// Offline integration check. Use only the trusted CLI package and this project's build.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { checkCurrentTurn } from './current-turn.ts';
import { writeFixtures } from './fixtures.ts';
import { verifyDependencies, checkSchemas } from './cli/verify.mjs';
import { checkBrowser } from './browser.ts';

verifyDependencies();
const version = '0.21.1';
const packages = path.join(import.meta.dirname, 'cli/node_modules/@getpaseo');
const directory = path.resolve(process.argv[2] ?? '.');
for (const name of ['cli', 'server', 'plugin', 'client', 'protocol', 'highlight', 'relay']) {
  const pkg = JSON.parse(await readFile(path.join(packages, name, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@getpaseo/' + name);
  assert.equal(pkg.version, version);
}
const host = path.join(packages, 'server/dist/server/server/plugins');
const { compileDirectoryPlugin } = await import(pathToFileURL(path.join(host, 'compiler-build.js')));
const { evaluateBundle } = await import(pathToFileURL(path.join(host, 'bundle-evaluator.js')));
const { PluginHookHandlers, publishAgentStream } = await import(pathToFileURL(path.join(host, 'lifecycle/index.js')));
const hostRequire = createRequire(path.join(packages, 'server/package.json'));
// The checkout uses the legacy SDK. Resolve the same source against the target
// declarations and its own Zod peer without changing the project's locked tree.
if (directory === process.cwd()) {
  const paths = {};
  for (const name of ['@getpaseo/plugin', '@getpaseo/plugin/server', '@getpaseo/plugin/client',
    '@getpaseo/plugin/client/react-native', 'zod']) {
    paths[name] = [hostRequire.resolve(name).replace(/\.(c?)js$/, '.d.$1ts')];
  }
  paths.react = [path.resolve('node_modules/@types/react/index.d.ts')];
  paths['react-native'] = [path.resolve('node_modules/react-native/types/index.d.ts')];
  for (const [name, [file]] of Object.entries(paths)) {
    assert(ts.sys.fileExists(file), 'Missing declarations for ' + name);
  }
  const config = JSON.parse(await readFile('tsconfig.json', 'utf8'));
  const parsed = ts.parseJsonConfigFileContent(config, ts.sys, directory, { paths });
  const program = ts.createProgram([...parsed.fileNames, 'tests/cli/contract.ts'], parsed.options);
  const errors = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
  if (errors.length) throw new Error(ts.formatDiagnostics(errors, {
    getCanonicalFileName: name => name, getCurrentDirectory: process.cwd, getNewLine: () => '\n',
  }));
}
const { assertPluginCompatibility } = hostRequire('@getpaseo/protocol/plugin-requirements');
const { callPluginRpc } = hostRequire('@getpaseo/plugin/client/host');
const { serverBundle, clientBundle, manifest } = await compileDirectoryPlugin(directory, version);
for (const runtime of ['daemon', 'app']) {
  for (const supported of ['0.10.2', '0.11.4', version]) {
    assertPluginCompatibility({ ...manifest, version: supported, runtime });
  }
  for (const unsupported of ['0.10.1', '0.12.0', '0.18.2', '0.21.0', '0.21.2']) {
    assert.throws(() => assertPluginCompatibility({ ...manifest, version: unsupported, runtime }), /requires/);
  }
}
assert(clientBundle && serverBundle);
const setup = evaluateBundle(serverBundle);
const root = await mkdtemp(path.join(tmpdir(), 'office-sdk-'));
try {
  await mkdir(path.join(root, 'nested'));
  await writeFixtures(root);
  const card = await checkCurrentTurn(setup, root);
  const handlers = new Map();
  const hooks = new PluginHookHandlers(() => {});
  const cleanup = setup({
    handle(contract, run) { handlers.set(contract.name, { contract, run }); },
    addHook: hooks.addHook,
  });
  const workspaceId = card.data.workspaceId;
  const paseo = { workspaces: { ref(id) {
    assert.equal(id, workspaceId);
    return { refresh: async () => ({ workspaceDirectory: root }) };
  } } };
  async function invoke(name, input) {
    const { contract, run } = handlers.get(name);
    return run(await contract.input.parseAsync(input), { paseo });
  }
  const rpc = (name, args) => callPluginRpc(handlers.get('office-preview.' + name).contract, invoke, { workspaceId, ...args });
  try {
    assert.deepEqual(hooks.catalog(), ['agent.turn.after']);
    const events = [];
    const agent = { id: 'test', cwd: root, workspaceId };
    publishAgentStream({ emit: (name, event) => events.push({ name, event }) },
      agent, { type: 'turn_completed', turnId: 'turn' });
    assert.equal(events.length, 1);
    const cards = [];
    const timeline = {
      refetch: async () => ({ entries: [
        { turnId: 'turn', item: { type: 'assistant_message', text: '[Read](<Reading sample.docx>)' } },
      ] }),
      append: async item => cards.push(item),
    };
    await hooks.invoke('test', events[0].name, events[0].event, {
      ...paseo, agents: { ref: () => ({ timeline }) },
    });
    assert.deepEqual(cards, [card]);
    checkSchemas(handlers);
    await assert.rejects(callPluginRpc(handlers.get('office-preview.list').contract,
      async () => ({ paths: [42], truncated: false }), { workspaceId }), { name: 'ZodError' });
    const list = await rpc('list');
    assert(list.paths.includes('Reading sample.docx'));
    const word = await rpc('read', { path: card.data.paths[0] });
    assert.equal(word.blocks[0].runs[0].text, 'Quarterly reading sample');
    for (const file of ['Workbook sample.xlsx', 'Legacy workbook.xls']) {
      const book = await rpc('read', { path: file, rowStart: 100 });
      assert.deepEqual(book.sheets, ['Inventory', 'Summary']);
      assert.equal(book.rows[0][0], 'Sample item 100');
    }
    await assert.rejects(rpc('read', { path: '../outside.xlsx' }), /inside this workspace/);
    await assert.rejects(rpc('read', { path: 'Broken.docx' }), /damaged/);
    await assert.rejects(rpc('read', { path: 'missing.xlsx', rowStart: -1 }), { name: 'ZodError' });
    await checkBrowser({ clientBundle, invoke, card: cards[0] });
  } finally {
    await cleanup();
    assert.deepEqual(hooks.catalog(), []);
  }
} finally { await rm(root, { recursive: true, force: true }); }
console.log('Paseo 0.21.1 manifest, client and server compilation, turn hook and preview RPC checks passed.');
