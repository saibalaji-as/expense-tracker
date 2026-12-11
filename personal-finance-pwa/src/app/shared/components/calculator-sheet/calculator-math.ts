/** Pure calculator logic. The expression is a string of digits, `.`, `%` and `+ - * /`. */
export type CalculatorOperator = '+' | '-' | '*' | '/';

const MAX_LENGTH = 40;
const isOperator = (c: string): boolean => c === '+' || c === '-' || c === '*' || c === '/';

/** Returns the expression after a key press. Invalid presses leave it unchanged. */
export function appendKey(expr: string, key: string): string {
  if (expr.length >= MAX_LENGTH) return expr;
  const last = expr.slice(-1);
  const current = /[\d.]*$/.exec(expr)![0];

  if (/^\d$/.test(key)) {
    if (last === '%') return expr;
    return current === '0' ? expr.slice(0, -1) + key : expr + key;
  }
  if (key === '.') {
    if (last === '%' || current.includes('.')) return expr;
    return expr + (current ? '.' : '0.');
  }
  if (key === '%') {
    return /[\d.]/.test(last) ? expr + '%' : expr;
  }
  if (isOperator(key)) {
    if (!expr) return key === '-' ? key : expr;
    if (expr === '-') return expr;
    return (isOperator(last) || last === '.' ? expr.slice(0, -1) : expr) + key;
  }
  return expr;
}

/**
 * Evaluates with × ÷ before + −. A percentage added or subtracted is relative to
 * the running total (200 + 10% = 220); elsewhere it means ÷ 100.
 * A trailing operator is ignored. Returns null when there is no finite result.
 */
export function evaluateExpression(expr: string): number | null {
  const trimmed = expr.replace(/[+\-*/]+$/, '');
  const tokens = trimmed.match(/\d+(\.\d*)?%?|[+\-*/]/g);
  if (!tokens) return null;

  let sign = 1;
  if (tokens[0] === '-') {
    sign = -1;
    tokens.shift();
  }

  const value = (token: string): number =>
    token.endsWith('%') ? parseFloat(token) / 100 : parseFloat(token);

  let total = 0;
  let pendingSign = 1;
  let term = sign * value(tokens[0]);
  let termIsPercent = false; // the first number has nothing to be a percentage of
  const closeTerm = (): void => {
    total += pendingSign * (termIsPercent ? total * term : term);
  };

  for (let i = 1; i + 1 < tokens.length; i += 2) {
    const op = tokens[i];
    const next = tokens[i + 1];
    if (op === '*' || op === '/') {
      term = op === '*' ? term * value(next) : term / value(next);
      termIsPercent = false;
    } else {
      closeTerm();
      pendingSign = op === '+' ? 1 : -1;
      term = value(next);
      termIsPercent = next.endsWith('%');
    }
  }
  closeTerm();

  return Number.isFinite(total) && Math.abs(total) < 1e15 ? total : null;
}

/** Plain decimal text (never exponent notation), at most 8 decimal places. */
export function formatResult(value: number): string {
  const text = value.toFixed(8).replace(/\.?0+$/, '');
  return text === '-0' ? '0' : text;
}
