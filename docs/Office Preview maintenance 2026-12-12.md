# Office Preview maintenance

## Scope

This local review started at 07a7182 on main. The plugin reads Word and
Excel files. The separate PDF and Paseo compatibility branches have different
entrypoints and worker setup. This review did not integrate those changes.

## Changes

- Reserve one of the two preview slots before reading a file. Cancel pending
  worker starts when the plugin stops. Release the slot after worker exit.
- Return only reader messages for file and parser errors. Check the opened
  path on Linux. Reject a read if the length or file metadata changes.
- Read directory entries in batches. Check each queued directory again before
  listing it. Indicate when a limit or a read error prevents a complete list.
- Warn when the last text run in a Word document exceeds the limit.
- Update compatible npm pins and the shrinkwrap. Keep the host SDK and the
  plugin manifest unchanged.

## Local verification

Node 22.24.0 and npm 10.9.9 passed the build and type check before and after
the changes. The initial nine tests passed. All 15 final tests passed in the
default time zone and in America/Los_Angeles. The nine Chromium checks passed
before and after the changes with a Paseo test adapter. The tests used
synthetic documents.

The extracted npm archive passed an offline production install and build.
The worker and license notices matched the packaged files. The rebuilt worker
read DOCX, XLSX and XLS test data. The archive excluded fixtures and test output.

## Limits

The production npm audit reported no findings. The full audit decreased from
two high and 12 moderate findings to 11 moderate findings. All remaining
findings refer to the glob advisory GHSA-c6wh-w8c3-cv3g in the React Native
development tools. The proposed npm fix changes the React Native release line.
Review this with the next SDK update. Check the host versions separately.
The plugin uses host modules at runtime.

The local Paseo CLI was 0.21.1. The manifest requires 0.10.2 through 0.11.x.
The CLI version does not establish the daemon or client version. Confirm the
target release and reconcile the other branches before installation. No live
service or client was tested. Desktop and phone acceptance remain open.
