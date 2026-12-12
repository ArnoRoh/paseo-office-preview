// Only messages written by the reader may cross the worker and RPC boundaries.
export class PreviewError extends Error {}

export function previewMessage(error: unknown, fallback: string): string {
  return error instanceof PreviewError ? error.message : fallback;
}
