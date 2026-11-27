#!/usr/bin/env node
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const ROOT = process.cwd();
const args = process.argv.slice(2);

const flags = {
  dryRun: args.includes('--dry-run'),
  ghPagesBranch: args.includes('--gh-pages'),
  skipChecks: args.includes('--skip-checks'),
  help: args.includes('--help') || args.includes('-h'),
};

function getFlagValue(name) {
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return null;
}

const remoteArg = getFlagValue('--remote');
const messageFlag = getFlagValue('-m') || getFlagValue('--message');
const positionalMsg = args.filter(
  (a, i) =>
    !a.startsWith('-') &&
    args[i - 1] !== '--remote' &&
    args[i - 1] !== '-m' &&
    args[i - 1] !== '--message',
);
const initialMessage = messageFlag || positionalMsg.join(' ').trim();

if (flags.help) {
  console.log(`
Hangar Ledger — Package & GitHub Pages Deploy Script

Usage:
  npm run package                     Run lint + production build + git dry-run check
  npm run deploy -- "Your message"    Lint, build, commit, and push to GitHub (triggers Pages)
  .\\publish.ps1 "Your message"        PowerShell shortcut for the same workflow

Options:
  -m, --message <msg>   Commit message (prompts if omitted)
  --remote <url>        Set or update the GitHub origin remote URL
  --dry-run             Run lint, build, and show git status without committing/pushing
  --gh-pages            Also push built dist/ directly to the gh-pages branch
  --skip-checks         Skip lint/typecheck (not recommended)
`);
  process.exit(0);
}

function run(cmd, options = {}) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...(options.env || {}) },
  });
}

function capture(cmd) {
  try {
    return execSync(cmd, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
      .toString()
      .trim();
  } catch {
    return '';
  }
}

function parseGitHubPagesUrl(remoteUrl) {
  if (!remoteUrl) return null;
  // Supports https://github.com/user/repo.git and git@github.com:user/repo.git
  const m = remoteUrl.match(/github\.com[:/]([^/]+)\/([^/.]+)(?:\.git)?$/i);
  if (!m) return null;
  const [, owner, repo] = m;
  return {
    owner,
    repo,
    basePath: `/${repo}/`,
    pagesUrl: `https://${owner.toLowerCase()}.github.io/${repo}/`,
    settingsUrl: `https://github.com/${owner}/${repo}/settings/pages`,
  };
}

async function promptLine(question) {
  const rl = readline.createInterface({ input, output });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function main() {
  console.log('=== Hangar Ledger: Package & Deploy ===');

  // 1. Inspect existing remote to detect GitHub Pages base path if available
  const hasGit = fs.existsSync(path.join(ROOT, '.git'));
  let originUrl = hasGit ? capture('git remote get-url origin') : '';
  if (remoteArg) originUrl = remoteArg;
  const ghInfo = parseGitHubPagesUrl(originUrl);

  // 2. Lint + Production Build
  if (!flags.skipChecks) {
    run('npm run lint');
  }
  const buildBase = ghInfo ? ghInfo.basePath : './';
  console.log(`\nPackaging production bundle (VITE_BASE_PATH="${buildBase}")...`);
  run('npm run build', { env: { VITE_BASE_PATH: buildBase } });

  const distIndex = path.join(ROOT, 'dist', 'index.html');
  const dist404 = path.join(ROOT, 'dist', '404.html');
  if (!fs.existsSync(distIndex) || !fs.existsSync(dist404)) {
    throw new Error('Build verification failed: dist/index.html or dist/404.html is missing.');
  }
  console.log('✓ Production package verified in dist/ (index.html + 404.html SPA fallback).');

  // 3. Dry-run exits cleanly after verifying build & showing pending changes
  if (flags.dryRun) {
    console.log('\n[Dry Run] Checking git status (no commit or push will be made):');
    if (hasGit) {
      const status = capture('git status --short');
      console.log(status || '(working tree clean)');
      console.log(`Remote origin: ${originUrl || '(not set yet)'}`);
    } else {
      console.log('Git repo is not initialized yet. Running deploy will initialize `main`.');
    }
    if (ghInfo) {
      console.log(`Expected GitHub Pages URL: ${ghInfo.pagesUrl}`);
    }
    console.log('\n✓ Package dry-run complete!');
    return;
  }

  // 4. Initialize git repo if needed & ensure main branch
  if (!hasGit) {
    run('git init -b main');
  } else {
    const currentBranch = capture('git rev-parse --abbrev-ref HEAD');
    if (currentBranch && currentBranch !== 'main' && currentBranch !== 'HEAD') {
      console.log(`\nNote: currently on branch "${currentBranch}". GitHub Pages workflow deploys from "main".`);
    }
  }

  // 5. Ensure GitHub origin remote is configured
  let currentRemote = capture('git remote get-url origin');
  if (remoteArg) {
    if (currentRemote) {
      run(`git remote set-url origin "${remoteArg}"`);
    } else {
      run(`git remote add origin "${remoteArg}"`);
    }
    currentRemote = remoteArg;
  } else if (!currentRemote) {
    console.log('\nNo GitHub remote (`origin`) is configured yet.');
    const entered = await promptLine(
      'Paste your GitHub repo URL (e.g. https://github.com/yourname/StarCitizen_Insurance_Tracker.git): ',
    );
    if (!entered) {
      throw new Error('Aborted: a GitHub remote URL is required to push.');
    }
    run(`git remote add origin "${entered}"`);
    currentRemote = entered;
  }

  const finalGh = parseGitHubPagesUrl(currentRemote);

  // 6. Stage & commit changes
  const statusBefore = capture('git status --short');
  if (statusBefore) {
    console.log('\nFiles to commit:\n' + statusBefore);
    let commitMsg = initialMessage;
    if (!commitMsg) {
      const defaultMsg = `Update Hangar Ledger (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`;
      const typed = await promptLine(`\nCommit message [${defaultMsg}]: `);
      commitMsg = typed || defaultMsg;
    }

    run('git add -A');
    const commitRes = spawnSync('git', ['commit', '-m', commitMsg], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (commitRes.status !== 0) {
      throw new Error('git commit failed.');
    }
  } else {
    console.log('\nWorking tree is already clean — skipping commit.');
  }

  // 7. Push current branch to origin
  const branch = capture('git rev-parse --abbrev-ref HEAD') || 'main';
  run(`git push -u origin ${branch}`);

  // 8. Optional direct gh-pages branch publish (if --gh-pages flag passed)
  if (flags.ghPagesBranch) {
    const pagesBase = finalGh ? finalGh.basePath : './';
    if (pagesBase !== buildBase) {
      run('npm run build', { env: { VITE_BASE_PATH: pagesBase } });
    }
    console.log('\nPublishing dist/ directly to the `gh-pages` branch...');
    const tmpDir = path.join(ROOT, '.gh-pages-tmp');
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.cpSync(path.join(ROOT, 'dist'), tmpDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.nojekyll'), '');
    execSync('git init -b gh-pages', { cwd: tmpDir, stdio: 'inherit' });
    execSync('git add -A', { cwd: tmpDir, stdio: 'inherit' });
    execSync('git commit -m "Deploy Hangar Ledger to GitHub Pages"', { cwd: tmpDir, stdio: 'inherit' });
    execSync(`git push --force "${currentRemote}" gh-pages`, { cwd: tmpDir, stdio: 'inherit' });
    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log('✓ Pushed static build to `gh-pages` branch.');
  }

  console.log('\n========================================');
  console.log('✓ Pushed to GitHub successfully!');
  if (finalGh) {
    console.log(`Live URL (after ~1 min): ${finalGh.pagesUrl}`);
    console.log(`First-time setup: open ${finalGh.settingsUrl}`);
    console.log(
      flags.ghPagesBranch
        ? '  -> Set Source to "Deploy from a branch" (gh-pages / root)'
        : '  -> Set Source to "GitHub Actions" (uses .github/workflows/deploy.yml)',
    );
  }
  console.log('========================================');
}

main().catch((err) => {
  console.error('\nDeploy failed:', err.message);
  process.exit(1);
});
