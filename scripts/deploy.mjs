// No dependencies needed to start from a clean archive on Ubuntu.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const project = 'relayops-f5d94'
const checkOnly = process.argv[2] === '--check'
const stop = (message) => {
  console.error(message)
  process.exit(1)
}
if (process.argv.length > (checkOnly ? 3 : 2)) stop('Use npm run deploy or npm run deploy -- --check.')
const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 24 && !(major === 22 && minor >= 18))
  stop('Use Node.js 22.18+ on the 22.x line, or Node.js 24 or newer.')
function run(program, ...args) {
  const result = spawnSync(program, args, {
    stdio: 'inherit',
    env: { ...process.env, VITE_APP_MODE: 'shared', VITE_API_BASE_URL: '/api' },
  })
  if (result.error) stop('Could not start ' + program + '. Check that it is installed and on PATH.')
  if (result.status !== 0) process.exit(result.status ?? 1)
}

if (!checkOnly) {
  for (const name of ['.env', '.env.' + project, '.env.default']) {
    const path = 'server/' + name
    if (existsSync(path) && /^\s*(?:export\s+)?DATABASE_URL\s*=/m.test(readFileSync(path, 'utf8')))
      stop(
        'Move the local DATABASE_URL out of ' +
          path +
          ' before deploying. Firebase uses the existing database secret.',
      )
  }
  console.log('Firebase target: ' + project + ' · api (us-central1) and Hosting')
  run('firebase', '--version')
}
run('npm', 'ci', '--include=dev', '--no-audit', '--no-fund')
run('npm', 'ci', '--prefix', 'server', '--include=dev', '--no-audit', '--no-fund')
run('npm', 'test')
if (checkOnly) {
  run('npm', 'run', 'lint')
  run('npm', 'run', 'build')
  run('npm', '--prefix', 'server', 'run', 'build')
  console.log('Local checks passed. Nothing was deployed.')
} else {
  // firebase.json builds both targets before upload. No init, schema changes or deletions here.
  run('firebase', 'deploy', '--project', project, '--only', 'functions:api,hosting')
  run(process.execPath, 'scripts/verify.mjs')
}
