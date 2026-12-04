import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const buildOnly = args.includes('--build-only');
const includeRules = args.includes('--all') || args.includes('--rules');

function run(cmd, cmdArgs, extraEnv = {}) {
  const result = spawnSync(cmd, cmdArgs, {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, ...extraEnv },
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (!buildOnly && includeRules) {
  for (const rulesPath of ['firebase/firestore.local.rules', 'firebase/storage.local.rules']) {
    if (!existsSync(rulesPath)) {
      console.error(`Missing ${rulesPath}. Copy the template from ${rulesPath.replace('.local', '')} and add your email.`);
      process.exit(1);
    }
    const content = readFileSync(rulesPath, 'utf8');
    if (content.includes('you@example.com')) {
      console.error(`Update ${rulesPath} with your real email address before deploying security rules.`);
      process.exit(1);
    }
  }
}

console.log('1/2 Building production bundle for Firebase Hosting (VITE_BASE_PATH=/)...');
run('npm', ['run', 'lint']);
run('npm', ['run', 'build'], { VITE_BASE_PATH: '/' });

if (buildOnly) {
  console.log('Firebase build complete (dist/).');
  process.exit(0);
}

const target = includeRules ? 'hosting,firestore:rules,storage' : 'hosting';
console.log(`2/2 Deploying (${target}) to Firebase...`);
run('npx', ['--yes', 'firebase-tools', 'deploy', '--only', target]);
