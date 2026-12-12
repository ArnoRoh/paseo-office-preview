# Office Preview CLI verification

## Decision

The base commit is 73ebb516948e322448568cb0dc0f3e0f964af072.
Keep Office Preview 0.1.0 and its production dependencies unchanged.
Use the private npm project in `tests/cli` for the Paseo 0.21.1 checks.
Follow the offline procedure in README.md.

The published CLI, server, client and protocol specify Zod 4.4.3.
The plugin SDK specifies the same peer version. The prior npm audit
reported versions below 4.6.6 for GHSA-mrhx-c7xc-m3w5. The test project
uses an npm override and an exact dependency on 4.6.7. The upstream
declarations remain visible in the lock. Each tree resolves one copy of
4.6.7. The tests check the installed resolutions and the runtime that
supplies the compiled schemas. This is a local compatibility result.
The upstream packages and installed hosts have not changed.

## Branch review

Both branches start from 4882a00. A read-only three-way comparison with
the base identified potential conflicts in README.md, OVERVIEW.md,
index.server.ts, paseo-plugin.json, server/files.ts, server/preview.ts,
server/reader.ts and tests/reader.test.ts for 7863171. For 673ec2c, the
comparison also found conflicts in package.json and npm-shrinkwrap.json.

Keep the existing Word and Excel modals, worker limits and workspace checks.
The PDF branch adds a native canvas dependency, PDF.js and a separate
runtime lookup after installation. These changes require a separate review.
Keep the legacy turn handler and the 0.21.1 whole-turn query with a matching
turn ID. The 673ec2c query can select a different turn when the ID is absent.
Keep the supported range at 0.10.2 through 0.11.x and exactly 0.21.1.
No branch was merged.

## Local verification

The checks used Node.js 22.24.0, npm 10.9.9, TypeScript 5.9.3, esbuild
0.25.12 and Playwright 1.66.0. The browser was Chrome for Testing
153.0.8010.12, revision 1243. The web adapter used React and React DOM
19.1.10, React Native 0.81.6 and React Native Web 0.21.4.

The two clean installs used a fresh cache of public tarballs with matching
integrity values. They ran offline with lifecycle scripts disabled.
Both full npm dependency tree checks passed. The CLI reported 0.21.1.
The server, plugin, client, protocol, highlight and relay packages also
reported 0.21.1.

The build, SDK 0.10.2 and 0.21.1 type checks, 16 reader and hook tests
and nine browser checks passed. The official compiler built both entrypoints
from source and from the rebuilt archive. Both runs passed the manifest,
hook registration, completion, cleanup and RPC checks. These included
invalid input and output, damaged files and paths outside the workspace.
The compiled browser tests passed all nine cases on each run. They used
the actual RPC provider, the card from the server hook and a native UI
adapter. The command and slash action opened the same panel.

The archive contained 21 expected files. It excluded the harness, test
documents, output and local host paths. The offline production rebuild
produced identical worker source and license notices.
Archive SHA-256 is `b955b0eeaedf917d8b6681461ee9b1c75994390b8b31b5d6981aaefe51541bb5`.

The tests used synthetic files. They did not connect to a daemon, install
the plugin on a host or verify live desktop or phone acceptance.
