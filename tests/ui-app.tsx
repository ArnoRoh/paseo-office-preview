import { OfficePanel, OfficeCard } from '../client/panel';
import { render } from './render';

render('test-workspace', props => <>
  <OfficePanel {...props} />
  <OfficeCard {...props} agentId="test-agent" item={{ type: 'plugin', kind: 'office-files', version: 1, data: { workspaceId: 'test-workspace', paths: ['Reading sample.docx'] } }} timestamp={new Date()} />
</>);
