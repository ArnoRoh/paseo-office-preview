import { Worker } from 'node:worker_threads';
import path from 'node:path';
import type { Preview, Selection } from '../shared/contracts';
import { previewSchema } from '../shared/contracts';
import workerSource from './generated/reader-source';
import { previewMessage } from './errors';
import { readDocument } from './files';

const workers = new Set<Worker>();
let opening = 0;
let generation = 0;
const stopped = 'The document reader stopped. Please try again.';

export function stopReaders() {
  generation++;
  for (const worker of workers) void worker.terminate();
}

export async function previewFile(root: string, file: string, selection: Selection): Promise<Preview> {
  // Reserve capacity before the first await, including the file buffer.
  if (opening + workers.size >= 2) throw new Error('Two previews are opening. Please try again in a moment.');
  const current = generation;
  opening++;
  let bytes: Buffer;
  try {
    bytes = await readDocument(root, file);
  } catch (error) {
    throw new Error(previewMessage(error, 'This file is unavailable. Check the path and try again.'));
  } finally {
    opening--;
  }
  if (current !== generation) throw new Error(stopped);
  const worker = new Worker(workerSource, {
    eval: true, workerData: { bytes, name: path.basename(file), selection },
    resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
  });
  workers.add(worker);
  try {
    return await new Promise<Preview>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('This document took too long to open. Try a smaller file.')), 15000);
      worker.once('message', (message: { preview?: unknown; error?: string }) => {
        if (current !== generation) return reject(new Error(stopped));
        if (message.error) return reject(new Error(message.error));
        const result = previewSchema.safeParse(message.preview);
        if (result.success) resolve(result.data); else reject(new Error('The reader returned an invalid preview.'));
      });
      worker.once('error', () => reject(new Error('The document exceeded the reader limits or could not be opened.')));
      worker.once('exit', () => { clearTimeout(timer); reject(new Error(stopped)); });
    });
  } finally {
    await worker.terminate();
    workers.delete(worker);
  }
}
