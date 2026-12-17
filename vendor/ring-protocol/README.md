# Routing dependencies

The public checkout contains only the manifests and lockfile for eight Ring SDKs and the Smart Order Router. Never add the private archives, extracted sources or registry credentials. Public CI checks the pins and scans PR history for archives. It does not run the application tests.

## Private verification

Use a reviewed commit in a trusted private workspace. Obtain the matching archives from the private Unified API checkout. Set RING_ARCHIVES to the absolute path of its vendor/ring-protocol directory.

```sh
node scripts/check-routing-manifests.cjs
cp "$RING_ARCHIVES"/ring-protocol-*.tgz vendor/ring-protocol/
npm ci --ignore-scripts
node scripts/verify-routing-packages.cjs
npm run build
npm run test:unit
npm run test:integ
```

Check the full test result for the exact commit before approving the change. The private validation workflow pins the Routing API commit and verifies the archives and installed module identity. Keep private bundles, logs and caches out of public CI. Never run a PR checkout with private registry credentials or a privileged PR trigger.
