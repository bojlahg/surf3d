import type { StudioJobs } from './studio.worker.ts';

export function studioJob<K extends keyof StudioJobs>(kind: K, payload: StudioJobs[K]['request'], signal: AbortSignal,
  transfer: Transferable[] = []) {
  return new Promise<StudioJobs[K]['result']>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./studio.worker.ts', import.meta.url), { type: 'module' });
    function stop() {
      signal.removeEventListener('abort', abort);
      worker.terminate();
    }
    function abort() { stop(); reject(signal.reason); }
    function fail(error: string) { stop(); reject(new Error(error)); }
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<{ result: StudioJobs[K]['result'] } | { error: string }>) => {
      stop();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.result);
    };
    worker.onerror = event => { event.preventDefault(); fail(event.message || 'The background job failed.'); };
    worker.onmessageerror = () => fail('The background job returned unreadable data.');
    try { worker.postMessage({ kind, ...payload }, transfer); }
    catch (error) { stop(); reject(error); }
  });
}
