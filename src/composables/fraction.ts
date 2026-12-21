/** 拍数や小節内の位置を、浮動小数点の丸めなしで表す分数。 */
export type Fraction = {
  /** 分子。 */
  n: bigint
  /** 正の分母。 */
  d: bigint
}

/** 引数の符号にかかわらず、約分に使う最大公約数を非負の整数で返す。 */
export function gcd(a: bigint, b: bigint): bigint {
  while (b) {
    [a, b] = [b, a % b]
  }

  return a < 0n ? -a : a
}

/** 正の分母を検証し、約分した分数を生成する。 */
export function fraction(n: bigint, d = 1n): Fraction {
  if (d <= 0n) {
    throw new Error('分母は正の整数で指定してください。')
  }

  const common = gcd(n, d)
  return { n: n / common, d: d / common }
}

/** 二つの分数を加算し、約分した結果を返す。 */
export function add(a: Fraction, b: Fraction): Fraction {
  return fraction(a.n * b.d + b.n * a.d, a.d * b.d)
}

/** 二つの分数の大小関係を、負・ゼロ・正の値で返す。 */
export function compare(a: Fraction, b: Fraction): bigint {
  return a.n * b.d - b.n * a.d
}

/** 二つの分数の差を約分して返す。 */
export function subtract(a: Fraction, b: Fraction): Fraction {
  return fraction(a.n * b.d - b.n * a.d, a.d * b.d)
}

/** 二つの分数の積を約分して返す。 */
export function multiply(a: Fraction, b: Fraction): Fraction {
  return fraction(a.n * b.n, a.d * b.d)
}

/** 正の間隔や拍数で割り、端数を維持した商を返す。 */
export function divide(a: Fraction, b: Fraction): Fraction {
  return fraction(a.n * b.d, a.d * b.n)
}
