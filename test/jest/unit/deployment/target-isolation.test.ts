import { execFileSync, spawnSync } from 'child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { resolve, join } from 'path'

describe('deployment target isolation', () => {
  test.each([
    ['beta', 'tbbeta'],
    ['prod', 'ringprod'],
  ])('%s selects only its intended AWS profile', (target, profile) => {
    const directory = mkdtempSync(join(tmpdir(), 'ring-deploy-test-'))
    const bin = join(directory, 'bin')
    const calls = join(directory, 'calls')
    mkdirSync(bin)
    const stub = '#!/bin/sh\nprintf "%s %s\\n" "$(basename "$0")" "$*" >> "$RING_TEST_CALL_LOG"\n'
    for (const name of ['npm', 'npx', 'yarn', 'cdk']) {
      writeFileSync(join(bin, name), stub, { mode: 0o755 })
    }
    const configuration = [
      'WEB3_RPC_1=https://ethereum.example.invalid',
      'WEB3_RPC_56=https://bsc.example.invalid',
      'WEB3_RPC_4663=https://robinhood.example.invalid',
      'WEB3_RPC_5042=https://arc.example.invalid',
      'WEB3_RPC_57073=https://ink.example.invalid',
      'ROUTING_API_KEY=synthetic-existing-key',
      'PARTNER_API_KEY=synthetic-partner-key',
      '#prod',
      'ROUTING_API_URL=https://routing-prod.example.invalid/',
      '#beta',
      '#ROUTING_API_URL=https://routing-beta.example.invalid/',
      '',
    ].join('\n')
    try {
      // deploy.sh uses its own checkout. Never invoke it in the developer's working tree.
      const checkout = join(directory, 'checkout')
      const script = join(checkout, 'deploy.sh')
      const configPath = join(checkout, '.env')
      const branch = target === 'beta' ? 'ring_main' : 'ring_main_prod'
      const env = {
        HOME: directory,
        GIT_CONFIG_NOSYSTEM: '1',
        PATH: `${bin}:/usr/bin:/bin`,
        RING_TEST_CALL_LOG: calls,
      }
      mkdirSync(checkout)
      copyFileSync(resolve(__dirname, '../../../../deploy.sh'), script)
      writeFileSync(configPath, configuration)
      const git = (...args: string[]) => execFileSync('git', args, { cwd: checkout, env, timeout: 10000 })
      git('init', '-q', '--template=', '--initial-branch', branch)
      git('add', '--', 'deploy.sh')
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture')

      const run = (requested: string) =>
        spawnSync('bash', [script, '-t', requested], { cwd: directory, env, encoding: 'utf8', timeout: 10000 })
      const rejected = run(target === 'beta' ? 'prod' : 'beta')
      expect(rejected.status).toBe(1)
      expect(rejected.stderr).toContain(branch)
      expect(existsSync(calls)).toBe(false)
      expect(readFileSync(configPath, 'utf8')).toBe(configuration)

      const result = run(target)
      expect(result.status).toBe(0)
      const commands = readFileSync(calls, 'utf8').trim().split('\n')
      const deploys = commands.filter((command) => /^(cdk|npx cdk) deploy /.test(command))
      expect(deploys).toEqual([`npx cdk deploy RoutingAPIStack --profile ${profile}`])
      expect(commands.some((command) => command.includes(target === 'beta' ? 'ringprod' : 'tbbeta'))).toBe(false)
      const after = readFileSync(configPath, 'utf8')
      expect(after).toBe(configuration)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
