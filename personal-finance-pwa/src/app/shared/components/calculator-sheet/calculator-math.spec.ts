import { describe, it, expect } from 'vitest';
import { appendKey, evaluateExpression, formatResult } from './calculator-math';

const type = (keys: string): string => [...keys].reduce(appendKey, '');
const calc = (expr: string): string => {
  const result = evaluateExpression(expr);
  return result === null ? 'null' : formatResult(result);
};

describe('evaluateExpression', () => {
  it.each([
    ['2+3', '5'],
    ['2+3*4', '14'],
    ['20/4-2', '3'],
    ['0.1+0.2', '0.3'],
    ['-5+2', '-3'],
    ['100', '100'],
    ['12+', '12'],
    ['200+10%', '220'],
    ['200-10%', '180'],
    ['200*10%', '20'],
    ['50%', '0.5'],
    ['100+2*50%', '101'],
    ['1/10000000', '0.0000001'],
  ])('%s = %s', (expr, expected) => {
    expect(calc(expr)).toBe(expected);
  });

  it.each(['', '-', '5/0', '0/0'])('has no result for "%s"', (expr) => {
    expect(evaluateExpression(expr)).toBeNull();
  });
});

describe('appendKey', () => {
  it('replaces a leading zero', () => {
    expect(type('05')).toBe('5');
    expect(type('1+05')).toBe('1+5');
  });

  it('allows one decimal point per number', () => {
    expect(type('1..5.2')).toBe('1.52');
    expect(type('.5+.5')).toBe('0.5+0.5');
  });

  it('replaces the previous operator', () => {
    expect(type('5+*2')).toBe('5*2');
    expect(type('5.+2')).toBe('5+2');
  });

  it('only allows minus to start an expression', () => {
    expect(type('+*/')).toBe('');
    expect(type('-+3')).toBe('-3');
  });

  it('only allows % after a number, and no digits right after it', () => {
    expect(type('%')).toBe('');
    expect(type('5+%')).toBe('5+');
    expect(type('5%%3')).toBe('5%');
  });
});
