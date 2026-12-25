#!/usr/bin/env node
/**
 * Full-stack debugging suite for Vega Komix.
 * Runs, in order: sandbox build, TypeScript typecheck, frontend verifier,
 * native parity verifier, Node regression tests, the Jest suite, and ESLint
 * (errors must be zero; style warnings are reported but do not fail).
 */
const {spawnSync} = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

const gates = [
  {
    name: 'Build Sandbox Runtime',
    command: 'node',
    args: [path.join(root, 'scripts/build-sandbox-runtime.mjs')],
  },
  {
    name: 'TypeScript Typecheck',
    command: 'node',
    args: [path.join(root, 'node_modules/typescript/bin/tsc'), '--noEmit'],
  },
  {
    name: 'verify:frontend',
    command: 'node',
    args: [path.join(root, 'scripts/verify-frontend.mjs')],
  },
  {
    name: 'verify:native',
    command: 'node',
    args: [path.join(root, 'scripts/verify-native-parity.cjs')],
  },
  {
    name: 'Node Regression Tests (scripts/tests)',
    command: 'node',
    args: ['--test', path.join(root, 'scripts/tests')],
  },
  {
    name: 'Jest Unit & Regression Tests',
    command: 'node',
    args: [path.join(root, 'node_modules/jest/bin/jest.js'), '--runInBand'],
  },
  {
    name: 'ESLint (errors must be zero)',
    command: 'node',
    args: [path.join(root, 'node_modules/eslint/bin/eslint.js'), '.'],
  },
];

let failed = false;
for (const gate of gates) {
  console.log(`\n=== ${gate.name} ===`);
  const result = spawnSync(gate.command, gate.args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    failed = true;
    console.error(`\x1b[31mFAIL\x1b[0m ${gate.name} (exit ${result.status})`);
  } else {
    console.log(`\x1b[32mPASS\x1b[0m ${gate.name}`);
  }
}

if (failed) {
  console.error('\n\x1b[31mFull debug suite: FAILED\x1b[0m');
  process.exit(1);
}
console.log('\n\x1b[32mFull debug suite: PASSED\x1b[0m');
