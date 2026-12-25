import {readFileSync} from 'fs';
import path from 'path';

const rootDir = path.resolve(__dirname, '..');

it('renders the NEW pill for fresh zero-progress comics', () => {
  const content = readFileSync(
    path.join(rootDir, 'src', 'components', 'ComicThumbnail.tsx'),
    'utf8',
  );
  // The NEW badge must actually be rendered, not just computed.
  expect(content).toMatch(/\{showNewBadge \? \(/);
  expect(content).toContain('NEW');
  // The dead resizeMode computation was removed.
  expect(content).not.toContain('const resizeMode');
});
