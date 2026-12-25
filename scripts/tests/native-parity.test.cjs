const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  verifyNativeParity,
  rewriteSourceForPackage,
} = require('../verify-native-parity.cjs');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vega-native-parity-'));
  const sourceDir = path.join(root, 'native-src/android/com/vega');
  const targetDir = path.join(root, 'android/app/src/main/java/com/vegakomix/app');
  const sourceJni = path.join(root, 'native-src/android/jniLibs/arm64-v8a');
  const targetJni = path.join(root, 'android/app/src/main/jniLibs/arm64-v8a');
  fs.mkdirSync(sourceDir, {recursive: true});
  fs.mkdirSync(targetDir, {recursive: true});
  fs.mkdirSync(sourceJni, {recursive: true});
  fs.mkdirSync(targetJni, {recursive: true});
  const source = 'package com.vega\nimport com.vega.Helper\nclass Demo\n';
  const target = rewriteSourceForPackage(source, 'com.vegakomix.app');
  fs.writeFileSync(path.join(sourceDir, 'Demo.kt'), source);
  fs.writeFileSync(path.join(targetDir, 'Demo.kt'), target);
  fs.writeFileSync(path.join(sourceJni, 'libdemo.so'), 'binary');
  fs.writeFileSync(path.join(targetJni, 'libdemo.so'), 'binary');
  return {root, sourceDir, targetDir, sourceJni, targetJni, source, target};
}

test('native-src and checked-in Android copies are in sync', () => {
  const result = verifyNativeParity(path.resolve(__dirname, '../..'));
  assert.deepEqual(result.errors, []);
  assert.ok(result.checked > 0);
});

test('parity check normalizes only the package rename and catches drift', () => {
  const f = fixture();
  try {
    assert.equal(f.target, 'package com.vegakomix.app\nimport com.vegakomix.app.Helper\nclass Demo\n');
    assert.deepEqual(verifyNativeParity(f.root).errors, []);

    fs.writeFileSync(path.join(f.targetDir, 'Demo.kt'), f.target + '// drift\n');
    assert.match(verifyNativeParity(f.root).errors[0], /differs from native-src/);

    fs.writeFileSync(path.join(f.targetDir, 'Demo.kt'), f.target);
    fs.rmSync(path.join(f.targetDir, 'Demo.kt'));
    assert.match(verifyNativeParity(f.root).errors[0], /Missing Android copy/);
  } finally {
    fs.rmSync(f.root, {recursive: true, force: true});
  }
});

test('native sources do not reference undeclared Cast/MediaRouter SDKs or nonexistent view APIs', () => {
  const root = path.resolve(__dirname, '../..');
  const dirs = [
    path.join(root, 'native-src/android/com/vega'),
    path.join(root, 'android/app/src/main/java/com/vegakomix/app'),
  ];
  for (const dir of dirs) {
    for (const name of fs.readdirSync(dir).filter(file => file.endsWith('.kt'))) {
      const content = fs.readFileSync(path.join(dir, name), 'utf8');
      assert.doesNotMatch(content, /import androidx\.mediarouter\./, `${name} imports undeclared MediaRouter`);
      assert.doesNotMatch(content, /import com\.google\.android\.gms\.cast\./, `${name} imports undeclared Cast SDK`);
      assert.doesNotMatch(content, /\bvideoDecoderStatus\b/, `${name} references nonexistent videoDecoderStatus`);
    }
  }
});

test('parity check catches missing or changed jniLibs', () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.targetJni, 'libdemo.so'), 'changed');
    assert.match(verifyNativeParity(f.root).errors[0], /jniLib differs/);
    fs.rmSync(path.join(f.targetJni, 'libdemo.so'));
    assert.match(verifyNativeParity(f.root).errors[0], /Missing Android jniLib/);
  } finally {
    fs.rmSync(f.root, {recursive: true, force: true});
  }
});
