import { isFuzzyNameMatch } from './levenshtein.util';

describe('isFuzzyNameMatch', () => {
  it('matches identical names regardless of case/whitespace', () => {
    expect(isFuzzyNameMatch('John Smith', '  john   smith ')).toBe(true);
  });

  it('matches names within the default edit-distance threshold', () => {
    expect(isFuzzyNameMatch('Mohammed Ali', 'Mohamed Ali')).toBe(true);
  });

  it('does not match clearly different names', () => {
    expect(isFuzzyNameMatch('John Smith', 'Sarah Connor')).toBe(false);
  });
});
