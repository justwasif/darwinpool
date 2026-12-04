import { fileURLToPath } from 'node:url';
import { generateWallets } from './lib/wallets.js';

const projectPath = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));

try {
  await generateWallets({
    envPath: projectPath('.env.local'),
    todoPath: projectPath('MORNING_TODO.md'),
    examplePath: projectPath('.env.example'),
  });
  process.stdout.write('Wallet generation complete. See MORNING_TODO.md for public funding addresses and user-only steps.\n');
} catch {
  process.stderr.write('Wallet generation failed; no credentials were logged. Review file safety and environment configuration.\n');
  process.exitCode = 1;
}
