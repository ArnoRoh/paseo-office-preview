import { constants } from 'node:fs';
import { open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { PreviewError } from './errors';
import { limits } from '../shared/limits';
import { isOfficePath } from '../shared/links';

const excluded = new Set(['.git', '.secrets', '.ssh', '.aws', 'node_modules', '.next', '.venv', 'venv']);
function blocked(parts: string[]) {
  return parts.some(part => excluded.has(part.toLowerCase()) || /^\.env(?:\.|$)/i.test(part));
}
function contained(root: string, target: string) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) && !blocked(relative.split(path.sep));
}
export async function resolveDocument(root: string, supplied: string): Promise<string> {
  if (!supplied || supplied.includes('\0') || !isOfficePath(supplied)) throw new PreviewError('Choose a .docx, .xlsx or .xls file.');
  const base = await realpath(root);
  const requested = path.resolve(base, supplied);
  if (!contained(base, requested)) throw new PreviewError('Choose a file inside this workspace.');
  const resolved = await realpath(requested);
  if (!contained(base, resolved) || !isOfficePath(resolved)) throw new PreviewError('The file points outside this workspace or to an unsupported file.');
  return resolved;
}
export async function readDocument(root: string, supplied: string): Promise<Buffer> {
  const resolved = await resolveDocument(root, supplied);
  const handle = await open(resolved, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new PreviewError('Choose a regular file.');
    if (stat.size > limits.fileBytes) throw new PreviewError('This file exceeds the 10 MB preview limit.');
    // Verify the opened file on Linux, including races in parent symlinks.
    if (process.platform === 'linux') {
      const opened = await realpath(`/proc/self/fd/${handle.fd}`);
      if (opened !== resolved) throw new PreviewError('The file moved while opening. Try again.');
    }
    const bytes = Buffer.alloc(Math.min(stat.size + 1, limits.fileBytes + 1));
    let length = 0;
    while (length < bytes.length) {
      const result = await handle.read(bytes, length, bytes.length - length, null);
      if (!result.bytesRead) break;
      length += result.bytesRead;
    }
    const after = await handle.stat();
    if (length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs) {
      throw new PreviewError('The file changed while opening. Try again.');
    }
    return bytes.subarray(0, length);
  } finally { await handle.close(); }
}
export async function discoverFiles(root: string) {
  const paths: string[] = [];
  const base = await realpath(root).catch(() => null);
  if (!base) return { paths, truncated: true };
  const queue = [''];
  let visited = 0;
  let truncated = false;
  while (queue.length && paths.length < 200 && visited < 5000) {
    const dir = queue.shift()!;
    const directory = path.join(base, dir);
    try {
      // Skip directories replaced by symlinks since their parent was listed.
      if (await realpath(directory) !== directory) { truncated = true; continue; }
      // The async iterator closes the directory even when we reach a limit.
      for await (const entry of await opendir(directory)) {
        visited++;
        if (!blocked([entry.name]) && !entry.isSymbolicLink()) {
          const relative = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (relative.split(path.sep).length < 6) queue.push(relative);
            else truncated = true;
          } else if (entry.isFile() && isOfficePath(entry.name)) paths.push(relative);
        }
        if (visited >= 5000 || paths.length === 200) break;
      }
    } catch { truncated = true; }
  }
  return { paths: paths.sort(), truncated: truncated || paths.length === 200 || visited >= 5000 };
}
