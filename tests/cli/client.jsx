// The compiler returns a factory. Supply the public SDK and the test host UI.
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import * as native from 'react-native';
import * as query from '@tanstack/react-query';
import * as sdk from '@getpaseo/plugin';
import { useRpc } from '@getpaseo/plugin/client';
import { PluginRpcProvider } from '@getpaseo/plugin/client/host';
import * as zod from 'zod';
import * as ui from '../host-mock';
import { render } from '../render';

const modules = {
  react: React, 'react/jsx-runtime': jsx, 'react-native': native,
  '@tanstack/react-query': query, '@getpaseo/plugin': sdk,
  '@getpaseo/plugin/client': { useRpc }, '@getpaseo/plugin/client/react-native': ui, zod,
};
const register = loadOffice(name => modules[name]).default;
let panel, renderer, command, slash;
register({
  addWorkspacePanel(item) { panel = item; },
  addTimelineRenderer(item) { renderer = item; },
  addCommandCenterItem(item) { command = item; },
  addSlashCommand(item) { slash = item; },
});
const opened = [];
const context = { openPanel: id => opened.push(id) };
command.onSelect(context);
slash.onSubmit(context);
if (panel.id !== 'office-preview' || opened.join() !== 'office-preview,office-preview') {
  throw Error('Command or slash action opened the wrong panel');
}
const { major, minor, patch } = zod.z.core.version;
if (renderer.kind !== card.kind || renderer.version !== card.version ||
    renderer.schema._zod.version !== zod.z.core.version || `${major}.${minor}.${patch}` !== '4.6.7') {
  throw Error('Unexpected renderer or Zod runtime');
}
const data = renderer.schema.parse(card.data);
if (renderer.schema.safeParse({ ...data, paths: Array(21).fill('a.docx') }).success) {
  throw Error('Accepted more than 20 paths');
}
async function invoke(name, input) {
  const response = await fetch('/rpc/' + name, { method: 'POST', body: JSON.stringify(input) });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}
render(data.workspaceId, props => <PluginRpcProvider invoke={invoke}>
  <panel.Component {...props} />
  <renderer.Component {...props} agentId="test" item={{ ...card, data }} timestamp={new Date()} />
</PluginRpcProvider>);
