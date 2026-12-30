import { randomBytes } from 'node:crypto';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { PassThrough } from 'node:stream';
import { Containers, localDocker, prepare } from './containers.ts';
import { Trial, exercise } from './trial.ts';

function print(line: string): void { stdout.write(line + '\n'); }

async function credentials(stop: AbortController): Promise<[string, string]> {
  const silent = new PassThrough();
  silent.resume();
  const terminal = createInterface({ input: stdin, output: silent, terminal: true, historySize: 0 });
  const cancel = () => stop.abort();
  terminal.once('SIGINT', cancel);
  terminal.once('close', cancel);
  const options = { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(120_000)]) };
  try {
    print('Enter NordVPN manual setup service credentials. Both fields are hidden.');
    stdout.write('Service username: ');
    const user = await terminal.question('', options);
    stdout.write('\nService password: ');
    return [user, await terminal.question('', options)];
  } finally {
    terminal.off('close', cancel);
    terminal.close();
    silent.destroy();
    stdout.write('\n');
  }
}

async function main(): Promise<void> {
  if (process.argv.length !== 3 || process.argv[2] !== '--live' || !stdin.isTTY || !stdout.isTTY) {
    print('No trial started. Read scripts/vpn/nordvpn/README.md and use --live in a local terminal.');
    process.exitCode = 2;
    return;
  }
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.on(signal, () => stop.abort());

  let containers: Containers | undefined;
  let stage = 'Docker preflight';
  try {
    print('NordVPN trial. Checking the local Linux engine and the two pinned images.');
    const preflight = AbortSignal.any([stop.signal, AbortSignal.timeout(180_000)]);
    const docker = await localDocker(preflight);
    const platform = await prepare(docker, preflight);
    print('Docker ready on ' + platform + '. No host ports will be published.');
    stage = 'service credentials';
    const [user, pass] = await credentials(stop);
    const key = randomBytes(32).toString('hex');
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(330_000)]);
    containers = new Containers(docker);
    stage = 'container startup';
    await containers.start(user, pass, key, signal);
    stage = 'control API';
    await exercise(new Trial(containers, key), signal, (line, nextStep) => {
      print(line);
      stage = nextStep;
    });
  } catch {
    process.exitCode = 1;
    print(stop.signal.aborted ? 'Trial cancelled.' : 'Check failed (' + stage + '). See the troubleshooting notes.');
  } finally {
    if (containers) {
      try {
        await containers.remove();
        print('Trial containers removed.');
      } catch (error) {
        process.exitCode = 1;
        print(error instanceof Error ? error.message : 'Check Docker for remaining trial containers.');
      }
    }
  }
  if (!process.exitCode) print('NordVPN trial passed. Flight Finder settings are unchanged.');
}

void main();
