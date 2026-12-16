# Local routing dependencies

The manifests pin eight SDK builds and the Smart Order Router. This draft uses
unreleased archives. They are excluded from this public repository.

Obtain the matching vendor directory from the authorized private API checkout.
Set RING_ARCHIVES to its absolute path and run these commands from the repository root.

```sh
cp "$RING_ARCHIVES"/ring-protocol-*-rc.3.tgz vendor/ring-protocol/
npm ci --ignore-scripts
node scripts/verify-routing-packages.cjs
npm run build
```

The npm lockfile checks archive integrity at installation. The verification script
checks the exact set of archives, SHA-256 hashes, installed versions and shared
module identity. Keep all three API lockfiles synchronized. A public checkout
alone cannot build this draft until the packages are available.
