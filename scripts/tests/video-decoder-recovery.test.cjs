const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');

test('legacy decoder-recovery patch is not referenced after the player removal', () => {
  for (const relative of ['patches', 'android/app/src/main/java', 'native-src']) {
    const dir = path.join(root, relative);
    const stack = [dir];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!fs.existsSync(current)) continue;
      for (const entry of fs.readdirSync(current, {withFileTypes: true})) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.isFile() && /\.(?:kt|java|js|cjs|mjs|patch)$/.test(entry.name)) {
          const content = fs.readFileSync(full, 'utf8');
          assert.equal(
            content.includes('SafeBufferingPlayer') || content.includes('recoverFromVideoDecoderFailure'),
            false,
            `obsolete react-native-video patch code found in ${path.relative(root, full)}`,
          );
        }
      }
    }
  }
});

test('Metro keeps a safe stub for legacy react-native-video imports', () => {
  const metro = fs.readFileSync(path.join(root, 'metro.config.js'), 'utf8');
  assert.match(metro, /'react-native-video': path\.resolve\(__dirname, 'src\/lib\/stubs\/emptyStub\.js'\)/);
  assert.ok(fs.existsSync(path.join(root, 'src/lib/stubs/emptyStub.js')));
});
