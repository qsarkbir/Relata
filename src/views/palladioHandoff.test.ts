import { expect, it } from 'vitest';
import { palladioHandoffStore } from './palladioHandoff';

it('FR-IN-11: 渡した旧 Palladio のファイルは 1 度だけ受け取れる', () => {
  palladioHandoffStore.getState().hand({ name: 'a.json', text: '{}' });
  expect(palladioHandoffStore.getState().take()).toEqual({ name: 'a.json', text: '{}' });
  expect(palladioHandoffStore.getState().take()).toBeNull();
});
