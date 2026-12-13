import { describe, test, expect } from 'vitest';
import { normalizeName, editDistance, findSimilar } from './similarNames';

const list = [
  { id: 1, name: 'ميمكو' }, { id: 2, name: 'ميمكو للتجارة' }, { id: 3, name: 'شركة النور' },
  { id: 4, name: 'أحمد محمد' }, { id: 5, name: 'مصنع الأمل' },
];

describe('normalizeName', () => {
  test('ignores spacing, hamza, ya, ta marbuta and diacritics', () => {
    expect(normalizeName('  شَرِكة   النّور ')).toBe(normalizeName('شركه النور'));
    expect(normalizeName('أحمد')).toBe(normalizeName('احمد'));
    expect(normalizeName('مصطفى')).toBe(normalizeName('مصطفي'));
  });
  test('punctuation and case do not matter', () => {
    expect(normalizeName('Memco-Plast!')).toBe('memco plast');
  });
});

describe('editDistance', () => {
  test('counts single-letter differences', () => {
    expect(editDistance('abc', 'abc')).toBe(0);
    expect(editDistance('abc', 'abd')).toBe(1);
    expect(editDistance('abc', 'abcd')).toBe(1);
    expect(editDistance('', 'ab')).toBe(2);
  });
});

describe('findSimilar', () => {
  test('the same name written differently is exact', () => {
    expect(findSimilar('شركه  النور', list).exact.map(r => r.id)).toEqual([3]);
    expect(findSimilar('احمد محمد', list).exact.map(r => r.id)).toEqual([4]);
  });
  test('a shorter or longer version of a name is similar, not exact', () => {
    const r = findSimilar('ميمكو', list);
    expect(r.exact.map(x => x.id)).toEqual([1]);
    expect(r.similar.map(x => x.id)).toEqual([2]);
    expect(findSimilar('ميمكو للتجارة والصناعة', list).similar.map(x => x.id)).toEqual(expect.arrayContaining([1, 2]));
  });
  test('one letter off is similar for names of 4+ letters', () => {
    expect(findSimilar('مصنع الامل', list).exact.map(x => x.id)).toEqual([5]);
    expect(findSimilar('مصنع الأمن', list).similar.map(x => x.id)).toEqual([5]);
  });
  test('an unrelated or very short name finds nothing', () => {
    expect(findSimilar('الراجحي', list)).toEqual({ exact: [], similar: [] });
    expect(findSimilar('م', list)).toEqual({ exact: [], similar: [] });
    expect(findSimilar('', list)).toEqual({ exact: [], similar: [] });
  });
  test('the record being edited is not its own duplicate', () => {
    expect(findSimilar('ميمكو', list, { exclude: 1 }).exact).toEqual([]);
    expect(findSimilar('ميمكو', list, { exclude: '1' }).exact).toEqual([]);
  });
  test('at most `limit` are returned', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: i, name: `ميمكو ${i}` }));
    expect(findSimilar('ميمكو', many, { limit: 3 }).similar).toHaveLength(3);
  });
});
