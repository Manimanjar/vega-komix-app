const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('yaml');
const updateDraft = require('../update-action-build-release.cjs');

function fixture({draft = true, existing = true, latest = 'commit', missingAab = false} = {}) {
  const artifactDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'vega-action-build-'));
  fs.writeFileSync(path.join(artifactDirectory, 'vega-tv.apk'), 'apk');
  fs.writeFileSync(path.join(artifactDirectory, 'apk-name.txt'), 'vega-v5.3.0.apk');
  if (!missingAab) fs.writeFileSync(path.join(artifactDirectory, 'vega-tv-playstore.aab'), 'aab');
  const calls = [], release = {id: 12, draft, tag_name: 'action-build'};
  const record = name => async args => {calls.push([name, args]); return {data: release};};
  const github = {rest: {
    git: {
      getRef: async args => {
        if (args.ref === 'tags/action-build') throw {status: 404};
        return {data: {object: {sha: latest}}};
      }, updateRef: record('tag'),
    },
    repos: {
      listReleases() {}, listReleaseAssets() {},
      createRelease: record('create'), updateRelease: record('update'),
      uploadReleaseAsset: record('upload'), deleteReleaseAsset: record('delete'),
    },
  }, paginate: async method => method === github.rest.repos.listReleases
    ? existing ? [release] : []
    : [{id: 21, name: 'vega-tv.apk'}, {id: 22, name: 'vega-tv-playstore.aab'}]};
  const args = {github, artifactDirectory, core: {info() {}}, context: {
    repo: {owner: 'owner', repo: 'vega'}, sha: 'commit', serverUrl: 'https://github.com', runId: 42,
  }};
  return {calls, args};
}

test('APK workflow runs verification gates and only packages a release build', () => {
  const workflow = yaml.parse(fs.readFileSync(path.join(__dirname, '../../.github/workflows/build-android-apk.yml'), 'utf8'));
  assert.deepEqual(workflow.on.push.branches.sort(), ['main', 'master', 'test-native-translator', 'testing/**']);
  const jobSteps = workflow.jobs.build.steps.map(step => step.name);
  assert.ok(jobSteps.includes('Create or Update Testing Pre-Release'));
  assert.equal(workflow.concurrency['cancel-in-progress'], true);
  const job = workflow.jobs.build;
  assert.equal(job['runs-on'], 'ubuntu-latest');
  const stepRuns = job.steps.map(step => step.run || '').join('\n');
  assert.match(stepRuns, /npm run debug/);
  assert.equal(stepRuns.includes('assembleDebug'), false);
  assert.equal(stepRuns.includes('falling back to assembleDebug'), false);
  const build = job.steps.find(step => step.run?.includes('assembleRelease'));
  assert.ok(build.run.includes('./gradlew assembleRelease --no-daemon --console=plain --stacktrace'));
  const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
  assert.equal(packageJson.scripts.debug, 'node scripts/debug-suite.cjs');
  const packageStep = job.steps.find(step => step.name === 'Locate and Package APK');
  assert.ok(packageStep);
  assert.match(packageStep.run, /outputs\/apk\/release/);
});

test('reuses the existing draft and replaces both fixed asset names', async () => {
  const f = fixture(); await updateDraft(f.args);
  assert.equal(f.calls.filter(([name]) => name === 'create').length, 0);
  assert.deepEqual(f.calls.filter(([name]) => name === 'delete').map(([, args]) => args.asset_id), [21, 22]);
  assert.deepEqual(f.calls.filter(([name]) => name === 'upload').map(([, args]) => args.name), ['vega-v5.3.0.apk', 'vega-tv-playstore.aab']);
  const metadata = f.calls.find(([name]) => name === 'update')[1];
  assert.equal(metadata.body.includes('Both builds support TV'), false);
  assert.equal(metadata.body.includes('com.vega'), false);
  assert.equal(metadata.draft, true); assert.equal(metadata.name, 'Action build');
  assert.equal(metadata.release_id, 12); assert.equal(metadata.target_commitish, 'commit');
});

test('creates only the fixed draft on first use', async () => {
  const f = fixture({existing: false}); await updateDraft(f.args);
  const created = f.calls.filter(([name]) => name === 'create');
  assert.equal(created.length, 1); assert.equal(created[0][1].tag_name, 'action-build');
  assert.equal(created[0][1].draft, true);
});

test('never uploads binaries to a published release', async () => {
  const f = fixture({draft: false});
  await assert.rejects(updateDraft(f.args), /public release/);
  assert.deepEqual(f.calls, []);
});

test('obsolete builds cannot replace newer main results', async () => {
  const f = fixture({latest: 'newer-commit'});
  await assert.rejects(updateDraft(f.args), /newer main commit/);
  assert.deepEqual(f.calls, []);
});

test('a missing build preserves the previous draft and assets', async () => {
  const f = fixture({missingAab: true});
  await assert.rejects(updateDraft(f.args), /ENOENT/);
  assert.deepEqual(f.calls, []);
});

for (const [kind, packageName] of [['apk', 'com.vegakomix.app'], ['aab', 'vega.komix.app']]) {
  for (const quote of ["'", '"']) {
    test(`collector accepts ${kind} with ${quote} quoted applicationId and rejects wrong package`, () => {
      const {spawnSync} = require('node:child_process');
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vega-collector-'));
      try {
        const gradle = path.join(root, 'android/app/build.gradle');
        const output = path.join(root, 'android/app/build/outputs', kind === 'apk' ? 'apk/release' : 'bundle/release');
        fs.mkdirSync(output, {recursive: true});
        fs.writeFileSync(gradle, `android {\n defaultConfig {\n applicationId ${quote}${packageName}${quote}\n }\n}`);
        fs.writeFileSync(path.join(output, `app-release.${kind}`), 'signed build');
        const destination = path.join(root, `collected.${kind}`);
        const script = path.resolve(__dirname, '../collect-action-build.cjs');
        const result = spawnSync(process.execPath, [script, kind, destination], {cwd: root, encoding: 'utf8'});
        assert.equal(result.status, 0, result.stderr);
        assert.equal(fs.readFileSync(destination, 'utf8'), 'signed build');
        fs.writeFileSync(gradle, `applicationId ${quote}wrong.package${quote}`);
        const rejected = spawnSync(process.execPath, [script, kind, destination], {cwd: root, encoding: 'utf8'});
        assert.notEqual(rejected.status, 0);
        assert.match(rejected.stderr, /Wrong package/);
      } finally {
        fs.rmSync(root, {recursive: true, force: true});
      }
    });
  }
}
