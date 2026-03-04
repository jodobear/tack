=== FROSTR-ORG REPOS ===
## frost2x
- Description: Nostr signer extension, with the power of FROST.
- Language: TypeScript
- Stars: 13
- Updated: 2026-03-03T05:31:27Z
- URL: https://github.com/FROSTR-ORG/frost2x
---
## igloo-desktop
- Description: Frostr desktop signer and key management app.
- Language: TypeScript
- Stars: 28
- Updated: 2026-03-01T06:01:49Z
- URL: https://github.com/FROSTR-ORG/igloo-desktop
---
## bifrost
- Description: Core library for implementing the FROSTR signing protocol.
- Language: TypeScript
- Stars: 8
- Updated: 2026-01-25T05:50:45Z
- URL: https://github.com/FROSTR-ORG/bifrost
---
## nips
- Description: Nostr Implementation Possibilities
- Language: unknown
- Stars: 0
- Updated: 2025-08-25T17:22:55Z
- URL: https://github.com/FROSTR-ORG/nips
---
## .github
- Description: Profile page for the Frostr Github Organization
- Language: unknown
- Stars: 0
- Updated: 2025-12-11T21:11:46Z
- URL: https://github.com/FROSTR-ORG/.github
---
## frostr-website
- Description: none
- Language: JavaScript
- Stars: 0
- Updated: 2026-02-04T00:09:19Z
- URL: https://github.com/FROSTR-ORG/frostr-website
---
## igloo-mobile
- Description: A native mobile Frostr signing client built with... I haven't decided yet.
- Language: unknown
- Stars: 0
- Updated: 2025-05-19T14:13:44Z
- URL: https://github.com/FROSTR-ORG/igloo-mobile
---
## nip46-bridge
- Description: Library to bridge NIP-46 remote signing functionality with Frostr protocol
- Language: unknown
- Stars: 0
- Updated: 2025-02-21T23:20:42Z
- URL: https://github.com/FROSTR-ORG/nip46-bridge
---
## igloo-server
- Description: Lightweight self-hostable Frostr server & signing client
- Language: TypeScript
- Stars: 7
- Updated: 2025-12-25T17:28:08Z
- URL: https://github.com/FROSTR-ORG/igloo-server
---
## igloo-android
- Description: Mobile signing device for nostr apps, using NIP-55 and FROSTR protocol.
- Language: Kotlin
- Stars: 0
- Updated: 2025-12-24T19:41:07Z
- URL: https://github.com/FROSTR-ORG/igloo-android
---
## web-demo
- Description: Basic web demo of a FROSTR node.
- Language: TypeScript
- Stars: 0
- Updated: 2026-01-25T06:14:12Z
- URL: https://github.com/FROSTR-ORG/web-demo
---
## igloo-core
- Description: none
- Language: TypeScript
- Stars: 1
- Updated: 2025-10-18T20:45:52Z
- URL: https://github.com/FROSTR-ORG/igloo-core
---
## nostr-connect
- Description: none
- Language: TypeScript
- Stars: 0
- Updated: 2025-09-25T23:16:30Z
- URL: https://github.com/FROSTR-ORG/nostr-connect
---
## igloo-cli
- Description: A simple CLI for interacting with all frostr functionality including keys, signing, peering, and recovery.
- Language: TypeScript
- Stars: 0
- Updated: 2026-01-06T18:36:23Z
- URL: https://github.com/FROSTR-ORG/igloo-cli
---
## igloo-web
- Description: Simple Web Implementation of a FROSTR signer built with igloo-core
- Language: TypeScript
- Stars: 1
- Updated: 2026-01-03T00:56:43Z
- URL: https://github.com/FROSTR-ORG/igloo-web
---
## igloo-server-store
- Description: Umbrel Community Store Repo for Igloo Server
- Language: unknown
- Stars: 0
- Updated: 2025-12-10T19:38:02Z
- URL: https://github.com/FROSTR-ORG/igloo-server-store
---
## igloo-ios
- Description: wip
- Language: TypeScript
- Stars: 0
- Updated: 2026-03-03T21:16:27Z
- URL: https://github.com/FROSTR-ORG/igloo-ios
---
## igloo-android-prototype
- Description: Expo React Native prototype for igloo android signer application
- Language: TypeScript
- Stars: 0
- Updated: 2026-03-03T19:53:59Z
- URL: https://github.com/FROSTR-ORG/igloo-android-prototype
---
## bifrost-infra
- Description: Monorepo and infrastructure development environment.
- Language: Shell
- Stars: 0
- Updated: 2026-02-21T03:32:27Z
- URL: https://github.com/FROSTR-ORG/bifrost-infra
---
## igloo-ui
- Description: ui library for igloo apps
- Language: unknown
- Stars: 0
- Updated: 2026-02-26T23:48:28Z
- URL: https://github.com/FROSTR-ORG/igloo-ui
---
## bifrost-rs
- Description: Bifrost in Rust.
- Language: Rust
- Stars: 0
- Updated: 2026-02-27T18:39:54Z
- URL: https://github.com/FROSTR-ORG/bifrost-rs
---


=== BIFROST PACKAGE.JSON ===
{
  "name": "@frostr/bifrost",
  "version": "2.0.2",
  "description": "Reference node and library for the FROSTR protocol.",
  "author": "Christopher Scott",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "https://github.com/frostr-org/bifrost"
  },
  "publishConfig": {
    "registry": "https://registry.npmjs.org",
    "access": "public"
  },
  "files": [
    "README.md",
    "LICENSE",
    "dist"
  ],
  "type": "module",
  "exports": {
    ".": {
      "import": "./dist/index.js",
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    },
    "./encoder": {
      "import": "./dist/encoder/index.js",
      "types": "./dist/encoder/index.d.ts",
      "default": "./dist/encoder/index.js"
    },
    "./lib": {
      "import": "./dist/lib/api.js",
      "types": "./dist/lib/api.d.ts",
      "default": "./dist/lib/api.js"
    },
    "./util": {
      "import": "./dist/util/index.js",
      "types": "./dist/util/index.d.ts",
      "default": "./dist/util/index.js"
    }
  },
  "scripts": {
    "build": "./scripts/build.sh",
    "check": "npx tsc --project tsconfig.json --noEmit",
    "lint": "biome check src/",
    "keygen": "npm run script test/keygen.ts",
    "package": "./scripts/package.sh",
    "release": "./scripts/release.sh",
    "scratch": "npm run script test/scratch.ts",
    "script": "tsx --tsconfig ./test/tsconfig.json",
    "test": "npm run script test/runner.ts",
    "test:unit": "npm run script test/case/unit/runner.ts",
    "test:int": "npm run script test/case/integration/runner.ts",
    "test:e2e": "npm run script test/case/e2e/runner.ts",
    "demo": "./demo/tmux.sh start",
    "demo:relay": "npm run script demo/relay.ts",
    "demo:keygen": "npm run script demo/keygen.ts",
    "demo:onboard": "npm run script demo/onboard.ts",
    "demo:alice": "npm run script demo/node.ts -- --name alice",
    "demo:bob": "npm run script demo/node.ts -- --name bob",
    "demo:carol": "npm run script demo/node.ts -- --name carol"
  },
  "devDependencies": {
    "@biomejs/biome": "2.3.12",
    "@rollup/plugin-commonjs": "^29.0.0",
    "@rollup/plugin-json": "^6.1.0",
    "@rollup/plugin-node-resolve": "^16.0.3",
    "@rollup/plugin-terser": "^0.4.4",
    "@rollup/plugin-typescript": "^12.3.0",
    "@types/node": "^25.0.10",
    "@types/tape": "^5.8.1",
    "@types/ws": "^8.18.1",
    "faucet": "^0.0.4",
    "nostr-tools": "^2.20.0",
    "rollup": "^4.56.0",
    "tape": "^5.9.0",
    "tslib": "^2.8.1",
    "tsx": "^4.21.0",
    "typescript": "^5.9.3",
    "ws": "^8.19.0"
  },
  "dependencies": {
    "@noble/ciphers": "^2.1.1",
    "@noble/curves": "^2.0.1",
    "@noble/hashes": "^2.0.1",
    "@scure/base": "^1.2.1",
    "@types/debug": "^4.1.12",
    "@vbyte/buff": "^1.0.4",
    "@vbyte/frost": "^1.1.5",
    "@vbyte/nostr-sdk": "^1.0.1",
    "debug": "^4.4.3",
    "zod": "^4.3.6"
  }
}


=== BIFROST SRC LISTING ===
.gitignore
.gitmodules
CHANGELOG.md
CLAUDE.md
CONTRIBUTING.md
DEVELOPMENT.md
LICENSE
README.md
RELEASE.md
biome.json
package-lock.json
package.json
rollup.config.js
rollup.config.ts
tsconfig.json
