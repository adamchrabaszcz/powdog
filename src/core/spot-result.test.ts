import { describe, expect, it } from 'vitest';
import { RESULT_LABELS, resultActions } from './spot-result.ts';

describe('resultActions (#289)', () => {
  it('adds the label on a first check, with no result label yet', () => {
    expect(resultActions('spot-checked', ['spot-request'])).toEqual({ remove: [], add: 'spot-checked', close: null, reopenNote: false });
  });

  it('changes nothing when the result is the same as last time', () => {
    expect(resultActions('spot-unclear', ['spot-request', 'spot-unclear'])).toEqual({ remove: [], add: null, close: null, reopenNote: false });
  });

  it('replaces the last result: unclear becomes checked', () => {
    expect(resultActions('spot-checked', ['spot-request', 'spot-unclear'])).toEqual({ remove: ['spot-unclear'], add: 'spot-checked', close: null, reopenNote: false });
  });

  it('closes a duplicate, with the line on reopening it', () => {
    expect(resultActions('spot-duplicate', ['spot-request', 'spot-checked'])).toEqual({ remove: ['spot-checked'], add: 'spot-duplicate', close: 'duplicate', reopenNote: true });
    // Rechecked and still a duplicate: closed again, the label left as it is.
    expect(resultActions('spot-duplicate', ['spot-request', 'spot-duplicate'])).toEqual({ remove: [], add: null, close: 'duplicate', reopenNote: true });
  });

  it('never removes the issue’s other labels', () => {
    for (const label of RESULT_LABELS) {
      const { remove } = resultActions(label, ['spot-request', 'enhancement', ...RESULT_LABELS]);
      expect(remove, label).toEqual(RESULT_LABELS.filter((other) => other !== label));
    }
  });

  it('refuses a label that isn’t a result label', () => {
    for (const label of ['spot-request', 'enhancement', 'spot-accepted', '', 'SPOT-CHECKED']) expect(() => resultActions(label, []), label).toThrow(/must be one of/);
  });
});
