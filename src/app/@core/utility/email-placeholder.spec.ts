import { emailPlaceholder } from './email-placeholder';

describe('emailPlaceholder', () => {
  it('takes the domain of the signed-in person’s own address', () => {
    expect(emailPlaceholder('name', 'hod.maths@futo.edu.ng')).toBe(
      'name@futo.edu.ng'
    );
    expect(emailPlaceholder('name', 'Records.Head@UNN.edu.ng ')).toBe(
      'name@unn.edu.ng'
    );
  });

  it('shows a neutral example when nobody is known, or the address is not one', () => {
    expect(emailPlaceholder('you')).toBe('you@university.edu.ng');
    expect(emailPlaceholder('you', null)).toBe('you@university.edu.ng');
    expect(emailPlaceholder('name', 'not an email')).toBe(
      'name@university.edu.ng'
    );
    expect(emailPlaceholder('name', 'someone@localhost')).toBe(
      'name@university.edu.ng'
    );
  });
});
