import { spawn } from 'node:child_process';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  /** stdout and stderr interleaved in arrival order */
  output: string;
  ms: number;
  timedOut: boolean;
}

export interface ExecOptions {
  cwd: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

const CAP = 4_000_000;

/** Run a shell command, capturing output. Never rejects. Kills the whole process group on timeout. */
export function exec(cmd: string, opts: ExecOptions): Promise<ExecResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    let stdout = '';
    let stderr = '';
    let output = '';
    let timedOut = false;
    const child = spawn(cmd, {
      cwd: opts.cwd,
      shell: true,
      detached: true,
      env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', npm_config_fund: 'false', npm_config_update_notifier: 'false', ...opts.env },
    });
    const take = (which: 'out' | 'err') => (d: Buffer) => {
      const s = d.toString();
      if (which === 'out' && stdout.length < CAP) stdout += s;
      if (which === 'err' && stderr.length < CAP) stderr += s;
      if (output.length < CAP) output += s;
    };
    child.stdout?.on('data', take('out'));
    child.stderr?.on('data', take('err'));
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          try {
            if (child.pid) process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill('SIGKILL');
          }
        }, opts.timeoutMs)
      : undefined;
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + String(err), output: output + String(err), ms: Date.now() - start, timedOut });
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr, output, ms: Date.now() - start, timedOut });
    });
  });
}

/** Quote a value for POSIX sh. */
export function q(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Keep the head and tail of long output, which is where errors usually live. */
export function clip(text: string, max = 8000): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.25);
  const tail = max - head;
  return `${text.slice(0, head)}\n\n... [${text.length - max} chars omitted] ...\n\n${text.slice(-tail)}`;
}
