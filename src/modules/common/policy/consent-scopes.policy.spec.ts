import { scopeSatisfies } from './consent-scopes.policy';

describe('scopeSatisfies', () => {
  it('a scope satisfies an identical request', () => {
    expect(scopeSatisfies('IMAGING_READ', 'IMAGING_READ')).toBe(true);
  });

  it('FULL_RECORD subsumes narrower scopes', () => {
    expect(scopeSatisfies('FULL_RECORD', 'IMAGING_READ')).toBe(true);
    expect(scopeSatisfies('FULL_RECORD', 'LAB_READ')).toBe(true);
  });

  it('a narrow scope does not satisfy a broader request', () => {
    expect(scopeSatisfies('IMAGING_READ', 'FULL_RECORD')).toBe(false);
  });

  it('unrelated scopes never satisfy each other', () => {
    expect(scopeSatisfies('IMAGING_READ', 'LAB_READ')).toBe(false);
  });
});
