// What the spot request bot does with its result label (#289, ADR 0021): one result label on the issue at a
// time, the new one replacing the last check's, and a duplicate closed with a line on how to reopen it.
// No I/O: the workflow's post step reads the issue's labels and does what this says.

/** The labels a check ends with, one at a time; the issue's other labels are never touched. */
export const RESULT_LABELS = ['spot-checked', 'spot-duplicate', 'spot-unclear'] as const;

export type ResultLabel = (typeof RESULT_LABELS)[number];

export interface ResultActions {
  /** The result labels on the issue other than the new one: only labels that are there, so removing never fails. */
  remove: string[];
  /** The new label, null when the issue already has it. */
  add: ResultLabel | null;
  /** Close the issue with this reason: duplicates only; the others stay open for the owner. */
  close: 'duplicate' | null;
  /** Append the line on reopening with `/spot` to the comment: a closed request needs it. */
  reopenNote: boolean;
}

export function isResultLabel(label: string): label is ResultLabel {
  return (RESULT_LABELS as readonly string[]).includes(label);
}

/** The label changes, the close and the reopen line for a check that ended with `newLabel`. Throws for any other label. */
export function resultActions(newLabel: string, currentLabels: readonly string[]): ResultActions {
  // Never the label in the message: the model wrote it.
  if (!isResultLabel(newLabel)) throw new Error(`the label must be one of ${RESULT_LABELS.join(', ')}`);
  const duplicate = newLabel === 'spot-duplicate';
  return {
    remove: RESULT_LABELS.filter((label) => label !== newLabel && currentLabels.includes(label)),
    add: currentLabels.includes(newLabel) ? null : newLabel,
    close: duplicate ? 'duplicate' : null,
    reopenNote: duplicate,
  };
}
