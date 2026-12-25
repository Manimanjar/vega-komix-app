const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const configFactory = require(path.join(root, 'app.config.js'));
const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');

function withEnv(overrides) {
  const previous = {};
  for (const [key, value] of Object.entries(overrides)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return configFactory();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('dynamic Expo config stays aligned with app.json and package.json', () => {
  const config = withEnv({APP_VARIANT: undefined, EXPO_TV: undefined}).expo;
  assert.equal(config.version, appJson.version);
  assert.equal(config.version, packageJson.version);
  assert.equal(config.orientation, appJson.orientation);
  assert.equal(config.android.versionCode, appJson.android.versionCode);
  assert.equal(config.slug, appJson.slug);
  assert.equal(config.name, appJson.name);
});

test('release variants keep their Android package names aligned with Gradle and collectors', () => {
  const standard = withEnv({APP_VARIANT: undefined}).expo;
  const tv = withEnv({APP_VARIANT: 'tv'}).expo;
  const playstore = withEnv({APP_VARIANT: 'playstore'}).expo;
  assert.equal(standard.android.package, 'com.vegakomix.app');
  assert.equal(tv.android.package, 'com.vegakomix.app');
  assert.equal(playstore.android.package, 'vega.komix.app');
  assert.match(gradle, /applicationId\s+['"]com\.vegakomix\.app['"]/);
  assert.match(gradle, /namespace\s+['"]com\.vegakomix\.app['"]/);
});

test('every configured Expo plugin exists on disk', () => {
  const config = withEnv({APP_VARIANT: undefined}).expo;
  for (const plugin of config.plugins || []) {
    const name = Array.isArray(plugin) ? plugin[0] : plugin;
    if (typeof name !== 'string' || !name.startsWith('.')) continue;
    assert.ok(fs.existsSync(path.join(root, name)), `missing plugin ${name}`);
  }
});
