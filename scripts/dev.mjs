import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));

const services = [
  {
    name: 'backend',
    executable: fileURLToPath(
      new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url)
    ),
    args: ['watch', 'server/index.ts']
  },
  {
    name: 'frontend',
    executable: fileURLToPath(
      new URL('../node_modules/vite/bin/vite.js', import.meta.url)
    ),
    args: ['--host', '127.0.0.1', '--strictPort']
  }
];

const children = [];
let stopping = false;

function shutdown(code = 0) {
  if (stopping) return;

  stopping = true;
  process.exitCode = code;

  for (const child of children) {
    if (child.exitCode === null && !child.killed) {
      child.kill();
    }
  }
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

const env = {
  ...process.env,
  NODE_ENV: 'development',
  USE_TEST_DB: '0',
  VITEST: 'false'
};

for (const service of services) {
  const child = spawn(
    process.execPath,
    [service.executable, ...service.args],
    {
      cwd,
      env,
      stdio: 'inherit'
    }
  );

  children.push(child);

  child.on('error', (error) => {
    console.error(
      `${service.name} startup failed:`,
      error.code ?? 'process error'
    );
    shutdown(1);
  });

  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(
        `${service.name} stopped unexpectedly:`,
        code ?? signal ?? 'unknown'
      );
      shutdown(typeof code === 'number' && code !== 0 ? code : 1);
    }
  });
}