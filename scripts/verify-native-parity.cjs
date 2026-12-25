#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');

const SOURCE_DIR = path.join('native-src', 'android', 'com', 'vega');
const TARGET_REL = path.join('android', 'app', 'src', 'main', 'java');
const TARGET_PACKAGE = 'com.vegakomix.app';
const SOURCE_JNI_DIR = path.join('native-src', 'android', 'jniLibs');
const TARGET_JNI_DIR = path.join('android', 'app', 'src', 'main', 'jniLibs');

function rewriteSourceForPackage(content, packageName) {
  return content
    .replace(
      /^package com\.vega(;?)$/m,
      (_, terminator) => `package ${packageName}${terminator}`,
    )
    .replace(/^import com\.vega\./gm, `import ${packageName}.`);
}

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const result = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...listFiles(full));
    else if (entry.isFile()) result.push(full);
  }
  return result;
}

function verifyNativeParity(projectRoot = path.resolve(__dirname, '..')) {
  const errors = [];
  const sourceDir = path.join(projectRoot, SOURCE_DIR);
  const targetDir = path.join(
    projectRoot,
    TARGET_REL,
    ...TARGET_PACKAGE.split('.'),
  );
  if (!fs.existsSync(sourceDir)) {
    return {errors: [`Missing canonical native source directory: ${SOURCE_DIR}`], checked: 0};
  }
  const sourceFiles = fs
    .readdirSync(sourceDir)
    .filter(name => name.endsWith('.kt') || name.endsWith('.java'))
    .sort();
  for (const name of sourceFiles) {
    const sourcePath = path.join(sourceDir, name);
    const targetPath = path.join(targetDir, name);
    const expected = rewriteSourceForPackage(
      fs.readFileSync(sourcePath, 'utf8'),
      TARGET_PACKAGE,
    );
    if (!fs.existsSync(targetPath)) {
      errors.push(`Missing Android copy: ${path.relative(projectRoot, targetPath)}`);
      continue;
    }
    const actual = fs.readFileSync(targetPath, 'utf8');
    if (actual !== expected) {
      errors.push(
        `Android copy differs from native-src (run prebuild or sync): ${path.relative(projectRoot, targetPath)}`,
      );
    }
  }

  const sourceJniDir = path.join(projectRoot, SOURCE_JNI_DIR);
  const targetJniDir = path.join(projectRoot, TARGET_JNI_DIR);
  const sourceJniFiles = listFiles(sourceJniDir).sort();
  for (const sourcePath of sourceJniFiles) {
    const relative = path.relative(sourceJniDir, sourcePath);
    const targetPath = path.join(targetJniDir, relative);
    if (!fs.existsSync(targetPath)) {
      errors.push(`Missing Android jniLib: ${path.relative(projectRoot, targetPath)}`);
      continue;
    }
    if (!fs.readFileSync(sourcePath).equals(fs.readFileSync(targetPath))) {
      errors.push(
        `Android jniLib differs from native-src: ${path.relative(projectRoot, targetPath)}`,
      );
    }
  }

  return {errors, checked: sourceFiles.length + sourceJniFiles.length};
}

if (require.main === module) {
  const {errors, checked} = verifyNativeParity();
  if (errors.length > 0) {
    for (const error of errors) console.error(`✖ ${error}`);
    console.error(`Native parity failed with ${errors.length} issue(s).`);
    process.exit(1);
  }
  console.log(`✔ Native parity verified: ${checked} source/jniLib files match native-src.`);
}

module.exports = {verifyNativeParity, rewriteSourceForPackage};
