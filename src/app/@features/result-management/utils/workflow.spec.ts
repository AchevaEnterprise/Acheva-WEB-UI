import { IResult, ResultStatusEnum } from '../models/results.model';
import { isFirstDraft } from './workflow';

type FirstDraftFields = Parameters<typeof isFirstDraft>[0];

describe('isFirstDraft', () => {
  const draft = {
    status: ResultStatusEnum.DRAFT,
    hasBeenSent: false,
  } as FirstDraftFields;

  it('is true for a draft that was never sent', () => {
    expect(isFirstDraft(draft)).toBe(true);
    expect(isFirstDraft({ ...draft, workflowHistory: [] })).toBe(true);
  });

  it('is false once the draft is sent', () => {
    expect(isFirstDraft({ ...draft, hasBeenSent: true })).toBe(false);
  });

  it('is false for a draft the coordinator returned', () => {
    const history = [{}] as unknown as IResult['workflowHistory'];
    expect(isFirstDraft({ ...draft, workflowHistory: history })).toBe(false);
  });

  it('is false at every later stage', () => {
    for (const status of Object.values(ResultStatusEnum)) {
      if (status === ResultStatusEnum.DRAFT) continue;
      expect(isFirstDraft({ ...draft, status })).toBe(false);
    }
  });
});
