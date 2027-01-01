import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const rootDir = process.cwd();
const tsxBin = path.resolve(rootDir, 'node_modules/.bin/tsx');
const localDir = path.resolve(rootDir, 'Local');
const serverDir = path.resolve(rootDir, 'Server');

const localPort = String(process.env.PORT || '3000');
const centralPort = String(process.env.CENTRAL_PORT || '3001');

const children: ChildProcess[] = [];
let shuttingDown = false;

function startChild(
  label: string,
  cwd: string,
  entry: string,
  extraEnv: Record<string, string>,
  exitParentOnClose: boolean
): ChildProcess {
  const child = spawn(tsxBin, [entry], {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: 'inherit',
  });

  child.on('error', (err) => {
    console.error(`[${label}] Failed to start:`, err);
    if (exitParentOnClose && !shuttingDown) shutdown(1);
  });

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    if (exitParentOnClose) {
      console.error(`[${label}] Exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);
      shutdown(code ?? 1);
    } else {
      console.warn(`[${label}] Stopped (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);
    }
  });

  children.push(child);
  return child;
}

function shutdown(exitCode = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => process.exit(exitCode), 500).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

if (fs.existsSync(path.join(serverDir, 'server.ts'))) {
  startChild(
    'Server',
    serverDir,
    'server.ts',
    { PORT: centralPort },
    false
  );
}

const localEnv: Record<string, string> = {
  PORT: localPort,
};
if (!process.env.SERVER_URL && !process.env.LICENSE_API_BASE_URL) {
  localEnv.SERVER_URL = `http://127.0.0.1:${centralPort}`;
}
if (!process.env.LICENSE_PUBLIC_KEY_PATH && !process.env.LICENSE_PUBLIC_KEY) {
  localEnv.LICENSE_PUBLIC_KEY_PATH = path.resolve(serverDir, 'data/.keys/license-ed25519.pub');
}

startChild('Local', localDir, 'server.ts', localEnv, true);
