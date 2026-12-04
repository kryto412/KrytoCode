// Local AI Hub: search Hugging Face GGUF models, download with progress, and load via llama-server / Ollama / LM Studio.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { homedir, totalmem } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { findLmStudio, LLAMACPP_URL } from '../../src/lib/llm.js';
import type { DownloadProgress, HfGgufFile, HfModelResult, LoadLocalResult, LocalModelFile, LocalRuntimeStatus, RamFit } from '../../src/types/ipc.js';

export const MODELS_DIR = path.join(homedir(), '.krytocode', 'models');
const BIN_DIR = path.join(homedir(), '.krytocode', 'bin');
const LLAMA_PORT = Number(new URL(LLAMACPP_URL).port);
const LLAMA_URL = LLAMACPP_URL;
const OLLAMA_URL = 'http://127.0.0.1:11434';
const LLAMA_CPP_RELEASES = 'https://github.com/ggml-org/llama.cpp/releases/latest';

export function ramFit(sizeBytes: number, totalRamBytes = totalmem()): RamFit {
  if (sizeBytes <= 0) return 'Fits comfortably';
  const gib = 1024 ** 3;
  if (sizeBytes * 1.2 + 1.5 * gib <= totalRamBytes * 0.75) return 'Fits comfortably';
  if (sizeBytes * 1.1 <= totalRamBytes * 0.9) return 'Tight fit';
  return 'Too large';
}

function quantOf(filename: string): string {
  const m = /(IQ[1-4]_[A-Z0-9_]+|Q[2-8]_[A-Z0-9_]+|F16|F32|BF16)/i.exec(filename);
  return m ? m[1].toUpperCase() : 'GGUF';
}

function safeName(filename: string): string {
  const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base.toLowerCase().endsWith('.gguf')) throw new Error('Only .gguf files are supported');
  return base;
}

function findLlamaServer(): string | null {
  const localBin = path.join(BIN_DIR, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
  if (existsSync(localBin)) return localBin;
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(cmd, ['llama-server'], { encoding: 'utf8', windowsHide: true });
  if (res.status === 0 && res.stdout.trim()) return res.stdout.trim().split(/\r?\n/)[0];
  return null;
}

const lmStudioUrl = (fetcher: typeof fetch) => findLmStudio(fetcher).then((found) => found.baseUrl, () => null);

async function probe(url: string, timeoutMs = 1200): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

export class LocalHub {
  private llamaChild: ChildProcess | null = null;
  private loadedFilename: string | null = null;
  private activeEndpoint: string | null = null;
  private activeRuntime: LocalRuntimeStatus['runtime'] = 'none';
  private readonly downloads = new Map<string, AbortController>();

  constructor(private readonly fetcher: typeof fetch = fetch) {
    mkdirSync(MODELS_DIR, { recursive: true });
  }

  async searchHf(query: string): Promise<HfModelResult[]> {
    const q = encodeURIComponent(query.trim());
    const url = `https://huggingface.co/api/models?search=${q}&filter=gguf&sort=downloads&direction=-1&limit=15`;
    const res = await this.fetcher(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Hugging Face returned HTTP ${res.status}`);
    const list = (await res.json()) as { id?: string; downloads?: number; likes?: number }[];
    if (!Array.isArray(list)) return [];

    const total = totalmem();
    const enriched = await Promise.all(
      list.slice(0, 12).map(async (item): Promise<HfModelResult | null> => {
        if (!item.id) return null;
        try {
          const detailRes = await this.fetcher(`https://huggingface.co/api/models/${item.id}?blobs=true`, {
            signal: AbortSignal.timeout(10_000),
          });
          if (!detailRes.ok) return null;
          const detail = (await detailRes.json()) as { siblings?: { rfilename?: string; size?: number }[] };
          const files: HfGgufFile[] = (detail.siblings ?? [])
            .filter((s) => typeof s.rfilename === 'string' && s.rfilename.toLowerCase().endsWith('.gguf') && !/mmproj/i.test(s.rfilename))
            .slice(0, 8)
            .map((s) => {
              const sizeBytes = Number(s.size ?? 0);
              return {
                filename: s.rfilename!,
                quant: quantOf(s.rfilename!),
                sizeBytes,
                fit: ramFit(sizeBytes, total),
                url: `https://huggingface.co/${item.id}/resolve/main/${encodeURIComponent(s.rfilename!)}`,
              };
            });
          if (!files.length) return null;
          return {
            id: item.id,
            downloads: item.downloads ?? 0,
            likes: item.likes ?? 0,
            files,
          };
        } catch {
          return null;
        }
      }),
    );

    return enriched.filter((x): x is HfModelResult => x !== null);
  }

  listDownloaded(): LocalModelFile[] {
    mkdirSync(MODELS_DIR, { recursive: true });
    const total = totalmem();
    return readdirSync(MODELS_DIR)
      .filter((f) => f.toLowerCase().endsWith('.gguf'))
      .map((filename) => {
        const full = path.join(MODELS_DIR, filename);
        const sizeBytes = statSync(full).size;
        return {
          filename,
          path: full,
          sizeBytes,
          fit: ramFit(sizeBytes, total),
          loaded: this.loadedFilename === filename,
        };
      });
  }

  async status(): Promise<LocalRuntimeStatus> {
    let runtime = this.activeRuntime;
    let endpoint = this.activeEndpoint;
    if (runtime === 'none') {
      if (findLlamaServer()) runtime = 'llama-server';
      else if (await probe(`${OLLAMA_URL}/api/tags`)) {
        runtime = 'ollama';
        endpoint = OLLAMA_URL;
      } else if ((endpoint = await lmStudioUrl(this.fetcher))) {
        runtime = 'lmstudio';
      }
    }
    return {
      totalRamBytes: totalmem(),
      modelsDir: MODELS_DIR,
      loadedFilename: this.loadedFilename,
      runtime,
      endpoint,
      models: this.listDownloaded(),
    };
  }

  async download(modelId: string, filename: string, url: string, onProgress: (p: DownloadProgress) => void): Promise<void> {
    if (!url.startsWith('https://huggingface.co/')) throw new Error('Invalid Hugging Face download URL');
    mkdirSync(MODELS_DIR, { recursive: true });
    const safe = safeName(filename);
    const dest = path.join(MODELS_DIR, safe);
    const part = `${dest}.part`;

    const controller = new AbortController();
    this.downloads.set(safe, controller);
    let downloadedBytes = 0;
    let totalBytes = 0;
    const startedAt = Date.now();

    try {
      const res = await this.fetcher(url, { signal: controller.signal, redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error(`Download failed with HTTP ${res.status}`);
      totalBytes = Number(res.headers.get('content-length') ?? 0);

      const fileStream = createWriteStream(part);
      const nodeStream = Readable.fromWeb(res.body as any);
      let lastEmit = 0;

      await new Promise<void>((resolve, reject) => {
        nodeStream.on('data', (chunk: Buffer) => {
          downloadedBytes += chunk.length;
          const now = Date.now();
          if (now - lastEmit >= 200) {
            lastEmit = now;
            const elapsed = Math.max(0.1, (now - startedAt) / 1000);
            onProgress({
              modelId,
              filename: safe,
              downloadedBytes,
              totalBytes,
              speedBps: Math.round(downloadedBytes / elapsed),
              status: 'downloading',
            });
          }
        });
        nodeStream.on('error', reject);
        fileStream.on('error', reject);
        fileStream.on('finish', resolve);
        nodeStream.pipe(fileStream);
      });

      renameSync(part, dest);
      const elapsed = Math.max(0.1, (Date.now() - startedAt) / 1000);
      onProgress({
        modelId,
        filename: safe,
        downloadedBytes,
        totalBytes: totalBytes || downloadedBytes,
        speedBps: Math.round(downloadedBytes / elapsed),
        status: 'done',
      });
    } catch (error) {
      if (existsSync(part)) unlinkSync(part);
      if (controller.signal.aborted) {
        onProgress({ modelId, filename: safe, downloadedBytes, totalBytes, speedBps: 0, status: 'cancelled' });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      onProgress({ modelId, filename: safe, downloadedBytes, totalBytes, speedBps: 0, status: 'error', error: message });
      throw error;
    } finally {
      this.downloads.delete(safe);
    }
  }

  cancelDownload(filename: string): void {
    const safe = safeName(filename);
    this.downloads.get(safe)?.abort();
  }

  async load(filename: string): Promise<LoadLocalResult> {
    const safe = safeName(filename);
    const fullPath = path.join(MODELS_DIR, safe);
    if (!existsSync(fullPath)) return { ok: false, error: 'Model file not found on disk.' };

    await this.unload();

    const llamaBin = findLlamaServer();
    if (llamaBin) {
      const child = spawn(llamaBin, ['-m', fullPath, '--port', String(LLAMA_PORT), '--host', '127.0.0.1'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      this.llamaChild = child;
      let exited = false;
      child.once('exit', () => {
        exited = true;
        if (this.llamaChild === child) {
          this.llamaChild = null;
          this.loadedFilename = null;
          this.activeRuntime = 'none';
          this.activeEndpoint = null;
        }
      });

      for (let i = 0; i < 40 && !exited; i++) {
        await new Promise((r) => setTimeout(r, 500));
        if (await probe(`http://127.0.0.1:${LLAMA_PORT}/v1/models`, 1000)) {
          this.loadedFilename = safe;
          this.activeRuntime = 'llama-server';
          this.activeEndpoint = LLAMA_URL;
          return { ok: true, endpoint: LLAMA_URL };
        }
      }
      await this.unload();
      return { ok: false, error: 'llama-server failed to start for this GGUF.' };
    }

    // LM Studio and Ollama keep their own model libraries; neither can be told to load this file from here.
    return {
      ok: false,
      needsRuntime: true,
      downloadUrl: LLAMA_CPP_RELEASES,
      error: `Not loaded. Install llama.cpp to run it here, or import this file in LM Studio or Ollama: ${fullPath}`,
    };
  }

  async unload(): Promise<LocalRuntimeStatus> {
    if (this.llamaChild) {
      const pid = this.llamaChild.pid;
      this.llamaChild = null;
      if (pid) {
        try {
          if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true });
          else process.kill(-pid);
        } catch {
          // already stopped
        }
      }
    }
    this.loadedFilename = null;
    this.activeRuntime = 'none';
    this.activeEndpoint = null;
    return this.status();
  }
}
