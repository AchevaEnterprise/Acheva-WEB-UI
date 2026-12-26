import { studentLookupMessage } from './student-lookup-message';

describe('studentLookupMessage', () => {
  it('shows the API’s own words for a number it cannot open', () => {
    for (const status of [404, 400]) {
      expect(
        studentLookupMessage({ status, error: { message: 'Check it.' } })
      ).toBe('Check it.');
    }
  });

  it('has words of its own when the API sends none', () => {
    expect(studentLookupMessage({ status: 404 })).toContain('could not find');
    expect(
      studentLookupMessage({ status: 400, error: { message: ['a', 'b'] } })
    ).toContain('could not find');
  });

  it('asks for another try when the fault is not the number', () => {
    for (const error of [
      { status: 0 },
      { status: 500, error: { message: 'stack' } },
      undefined,
    ]) {
      expect(studentLookupMessage(error)).toContain('try again in a moment');
    }
  });
});
