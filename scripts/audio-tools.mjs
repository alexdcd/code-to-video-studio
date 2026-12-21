import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [command, ...args] = process.argv.slice(2);
const script = { balance: 'voice_balance', bed: 'documentary_beds', visual: 'visual_events' }[command];
if (!script) throw new Error('Expected balance, bed or visual');
const win = process.platform === 'win32';
const local = ['.venv', 'herramientas/.venv', '.venv-sfx']
  .map(dir => fileURLToPath(new URL('../' + dir + (win ? '/Scripts/python.exe' : '/bin/python'), import.meta.url)))
  .find(existsSync);
const python = process.env.STUDIO_AUDIO_PYTHON || local || (win ? 'python' : 'python3');
const path = fileURLToPath(new URL('./lib/' + script + '.py', import.meta.url));
const result = spawnSync(python, [path, ...args], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
