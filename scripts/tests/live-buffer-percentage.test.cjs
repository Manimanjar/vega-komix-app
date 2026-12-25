const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('obsolete react-native-video dependency and its local patch stay removed', () => {
  assert.equal(packageJson.dependencies['react-native-video'], undefined);
  assert.equal(packageJson.devDependencies?.['react-native-video'], undefined);
  assert.equal(fs.existsSync(path.join(root, 'patches/react-native-video+6.19.2.patch')), false);
});

test('active Player route renders the Komix reader instead of the legacy video player', () => {
  const player = fs.readFileSync(path.join(root, 'src/screens/home/Player.tsx'), 'utf8');
  assert.match(player, /import \{ReaderScreen\} from '\.\/ReaderScreen'/);
  assert.match(player, /return <ReaderScreen \{\.\.\.props\} \/>/);
  assert.equal(/<Video\b|from 'react-native-video'/.test(player), false);
});
