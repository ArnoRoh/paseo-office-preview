# Office Preview compatibility with Paseo 0.21.1

## Decision

The local review started at 5b11fd0. Keep the existing Paseo range and add
only 0.21.1. The original manifest rejected 0.21.1. Its SDK also rejected
access to the timeline field on the completed turn event.

The review covered 7863171 and 673ec2c. The latter used the new hook and a
timeline query. The 0.21.1 SDK can request one complete turn. Use that query
and require a matching turn ID. Do not select a reply from another turn when
the ID is missing. Keep the original hook for older hosts. Keep the existing
Word and Excel modals, workspace checks and RPC contracts.

## Local checks

The initial build, type check, 15 tests and nine browser checks passed with
the original development setup. The final build, type checks, 16 tests and
nine browser checks passed. The source passed checks with the pinned 0.10.2
SDK and the 0.21.1 declarations from the local CLI package.

The 0.21.1 compiler built both entrypoints from source and from the extracted
archive after an offline production install. The compiled server passed the
synthetic turn, card, file list, DOCX, XLSX, XLS and rejection checks. The
rebuilt worker and notices matched the archive. The compiled client passed
the browser checks with the 0.21.1 RPC hook and a host UI adapter. The
Command Center and slash command opened the expected panel in the adapter.

## Limits

The 0.21.1 CLI supplies Zod 4.4.3. The earlier npm audit lists that version
in the affected range for GHSA-mrhx-c7xc-m3w5. The local development pin
remains 4.6.7. Review the host dependency separately. The current SDK still
supports the older React Native UI import. Check it again before adding
another release.

No daemon, installed plugin or real document was used. Live desktop and
phone acceptance require separate approval. This review does not add PDF
support or change the other branches.
