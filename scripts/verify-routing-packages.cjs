// Check the offline Ring distribution before TypeChain or Lambda bundling.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync, readdirSync } = require('node:fs')
const { createRequire } = require('node:module')
const path = require('node:path')

const vendor = path.resolve(__dirname, '../vendor/ring-protocol')
const sdk = require('../vendor/ring-protocol/sdk-manifest.json')
const sor = require('../vendor/ring-protocol/sor-manifest.json')
const { dependencies } = require('../package.json')
const packages = [...sdk.packages, sor]
assert.equal(sdk.dirty_source, false)
assert.equal(new Set(packages.map((p) => p.name)).size, 9)
assert.deepEqual(
  readdirSync(vendor)
    .filter((file) => file.endsWith('.tgz'))
    .sort(),
  packages.map((p) => p.file).sort()
)

for (const { name, file, version, sha256 } of packages) {
  assert.equal(dependencies[name], 'file:vendor/ring-protocol/' + file, name)
  assert.equal(
    createHash('sha256')
      .update(readFileSync(path.join(vendor, file)))
      .digest('hex'),
    sha256,
    name
  )
  const installed = require(name + '/package.json')
  assert.equal(installed.name, name)
  assert.equal(installed.version, version, name)
  const local = createRequire(require.resolve(name))
  for (const [dependency, pin] of Object.entries(installed.dependencies)) {
    if (dependency.startsWith('@ring-protocol/')) {
      assert.equal(local.resolve(dependency), require.resolve(dependency), name + ' has a second ' + dependency)
      assert.equal(require(dependency + '/package.json').version, pin, dependency)
    }
  }
  const alias = name.replace('@ring-protocol/', '@uniswap/')
  if (alias in dependencies) assert.equal(require.resolve(alias), require.resolve(name), alias)
}
console.log('Verified 8 Ring SDK packages and SOR:', sdk.revision, sor.revision)
