import { describe, expect, it } from 'vitest';
import { updateText, type UpdateState } from '../src/core/desktop';

const s = (x: Partial<UpdateState>): UpdateState => ({ status: 'idle', current: '1.0.0', version: null, percent: 0, message: '', ...x });

describe('update notice in the status bar', () => {
  it('installs only what is downloaded, and only on a click', () => {
    expect(updateText(s({ status: 'ready', version: '1.0.1' }))).toMatchObject({ act: 'install', text: 'Restart to update to 1.0.1' });
    expect(updateText(s({ status: 'downloading', version: '1.0.1', percent: 42 }))).toMatchObject({ act: null, text: 'v1.0.0 · downloading 1.0.1 42%' });
  });
  it('a failed check can be repeated', () => {
    expect(updateText(s({ status: 'error', message: 'offline.' }))).toMatchObject({ act: 'check', title: 'offline. Click to try again.' });
  });
  it('a copy that was not installed only shows its version', () => {
    expect(updateText(s({ status: 'off' }))).toMatchObject({ act: null, text: 'v1.0.0' });
  });
});
