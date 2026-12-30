import { readFileSync } from 'node:fs';
import { lookupCountry } from '../../../../apps/web/src/lib/country-lookup.ts';
import { command, curlOptions, validateDns } from '../containers.ts';
import { Trial, exercise } from '../trial.ts';

// Only the throwaway control key enters this container. Its network and
// resolv.conf belong to Gluetun. It has no access to the Docker daemon.
const curl = command('curl');
const probe = {
  curl: (args: string[], signal: AbortSignal, input?: string) =>
    curl([...curlOptions, ...args], signal, input),
  async checkDns(signal: AbortSignal) {
    signal.throwIfAborted();
    validateDns(readFileSync('/etc/resolv.conf', 'utf8'));
  },
};

async function main(): Promise<void> {
  let stage = 'probe setup';
  try {
    if (process.argv[2] === '--check') {
      const result = await probe.curl(['--version'], AbortSignal.timeout(5_000));
      if (result.status || !result.output.startsWith('curl ') ||
          lookupCountry('8.8.8.8') !== 'US' || lookupCountry('193.99.144.80') !== 'DE')
        throw Error('Probe unavailable');
      return;
    }
    if (process.argv[2] !== '--live') throw Error('Choose --check or --live');
    const key = readFileSync(0, 'utf8').trim();
    const trial = new Trial(probe, key);
    stage = 'control API';
    await exercise(trial, AbortSignal.timeout(330_000), (line, next) => {
      process.stdout.write(line + '\n');
      stage = next;
    });
  } catch {
    process.stdout.write('Check failed (' + stage + ').\n');
    process.exitCode = 1;
  }
}

void main();
