# Contributing

Branch from main. Keep stdout reserved for JSON-RPC. Add a loopback regression test for transport changes. Run node --test bridge.test.mjs and npm pack --dry-run --ignore-scripts. Expect only index.mjs, README.md, LICENSE and package.json. Include test output and compatibility notes in your pull request. Never commit credentials or local configuration.
