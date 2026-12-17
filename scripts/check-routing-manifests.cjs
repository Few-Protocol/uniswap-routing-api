// Public PRs must be checkable without exposing the private SDKs to an untrusted build.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { dependencies } = require('../package.json')
const lock = require('../package-lock.json').packages
const sdk = require('../vendor/ring-protocol/sdk-manifest.json')
const sor = require('../vendor/ring-protocol/sor-manifest.json')
const archives = [...sdk.packages, sor]
const byName = new Map(archives.map((p) => [p.name, p.version]))
assert.equal(sdk.dirty_source, false)
assert.equal(sdk.packages.length, 8)
assert.equal(sor.name, '@ring-protocol/smart-order-router')
for (const rev of [sdk.revision, sdk.officialRevision, sor.revision]) assert.match(rev, /^[a-f0-9]{40}$/)
assert.deepEqual(
  [...byName.keys()].sort(),
  Object.keys(dependencies)
    .filter((name) => name.startsWith('@ring-protocol/'))
    .sort()
)
for (const { name, version, file, sha256 } of archives) {
  assert.match(file, /^ring-protocol-[a-z0-9.-]+\.tgz$/)
  assert.equal(file, name.slice(1).replace('/', '-') + '-' + version + '.tgz')
  assert.match(sha256, /^[a-f0-9]{64}$/)
  const location = 'file:vendor/ring-protocol/' + file
  const entry = lock['node_modules/' + name]
  assert.equal(dependencies[name], location)
  assert.equal(lock[''].dependencies[name], location)
  assert.equal(entry.resolved, location)
  assert.equal(entry.version, version)
  assert.match(entry.integrity, /^sha512-[a-zA-Z0-9+/]{86}==$/)
  for (const [dep, pin] of Object.entries(entry.dependencies)) {
    if (dep.startsWith('@ring-protocol/')) assert.equal(byName.get(dep), pin, dep)
  }
}
const tracked = execFileSync('git', ['ls-files', '-z', 'vendor/ring-protocol', '*.tgz'], { encoding: 'utf8' })
assert.deepEqual(tracked.split('\0').filter(Boolean), [
  'vendor/ring-protocol/README.md',
  'vendor/ring-protocol/sdk-manifest.json',
  'vendor/ring-protocol/sor-manifest.json',
])
