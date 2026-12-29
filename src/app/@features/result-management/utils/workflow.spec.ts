import { RoleEnum } from '../../auth/model/auth.model';
import { IResult, ResultStatusEnum } from '../models/results.model';
import { canTakeBack, isFirstDraft, isResultReadonlyFor } from './workflow';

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

describe('isResultReadonlyFor', () => {
  const draft = { status: ResultStatusEnum.DRAFT, hasBeenSent: false };
  const sent = { status: ResultStatusEnum.DRAFT, hasBeenSent: true };

  it('is always true for a Course Coordinator', () => {
    for (const status of Object.values(ResultStatusEnum)) {
      for (const hasBeenSent of [true, false]) {
        expect(
          isResultReadonlyFor(RoleEnum.COURSE_COORDINATOR, {
            status,
            hasBeenSent,
          })
        ).toBe(true);
      }
    }
    expect(isResultReadonlyFor(RoleEnum.COURSE_COORDINATOR, null)).toBe(true);
  });

  it('leaves a lecturer their own draft, and one returned to them', () => {
    expect(isResultReadonlyFor(RoleEnum.LECTURER, draft)).toBe(false);
    expect(isResultReadonlyFor(RoleEnum.LECTURER, sent)).toBe(true);
  });

  it('changes nothing for the other offices', () => {
    for (const role of [
      RoleEnum.HOD,
      RoleEnum.DEAN,
      RoleEnum.COURSE_ADVISOR,
    ]) {
      expect(isResultReadonlyFor(role, draft)).toBe(false);
      expect(isResultReadonlyFor(role, sent)).toBe(false);
    }
  });
});

describe('canTakeBack', () => {
  const sent = {
    status: ResultStatusEnum.DRAFT,
    hasBeenSent: true,
    lastAction: 'FORWARDED',
    uploadedBy: { _id: 'me', firstname: 'Ada', lastname: 'Obi' },
    currentHandler: 'me',
  } as NonNullable<Parameters<typeof canTakeBack>[0]>;

  it('is true for the lecturer who sent it, until the coordinator acts', () => {
    expect(canTakeBack(sent, 'me')).toBe(true);
    expect(canTakeBack({ ...sent, uploadedBy: 'me' }, 'me')).toBe(true);
  });

  it('is false for anyone else', () => {
    expect(canTakeBack(sent, 'coordinator')).toBe(false);
    expect(canTakeBack(sent, undefined)).toBe(false);
  });

  it('is false before it is sent, and once the coordinator has acted', () => {
    expect(canTakeBack({ ...sent, hasBeenSent: false }, 'me')).toBe(false);
    expect(canTakeBack({ ...sent, lastAction: 'WITHDRAWN' }, 'me')).toBe(false);
    expect(canTakeBack({ ...sent, lastAction: 'REJECTED' }, 'me')).toBe(false);
    expect(
      canTakeBack({ ...sent, currentHandler: 'coordinator' }, 'me')
    ).toBe(false);
    expect(
      canTakeBack({ ...sent, status: ResultStatusEnum.PENDING }, 'me')
    ).toBe(false);
  });
});
