import { describe, expect, it } from 'vitest'
import { add, compare, divide, fraction, gcd, multiply, subtract } from '../fraction'

describe('分数の正規化', () => {
  it('最大公約数は引数の符号や順序によらず非負になる', () => {
    expect(gcd(6n, -3n)).toBe(3n)
    expect(gcd(-3n, 6n)).toBe(3n)
    expect(gcd(0n, -8n)).toBe(8n)
    expect(gcd(-8n, 0n)).toBe(8n)
  })

  it('負の分子は符号を保って約分し、ゼロは分母を1にそろえる', () => {
    expect(fraction(-12n, 18n)).toEqual({ n: -2n, d: 3n })
    expect(fraction(0n, 32n)).toEqual({ n: 0n, d: 1n })
  })

  it('ゼロや負の分母を拒否する', () => {
    expect(() => fraction(1n, 0n)).toThrow('分母')
    expect(() => fraction(1n, -2n)).toThrow('分母')
  })
})

describe('分数の演算', () => {
  it('異なる分母の加減算で負の差や相殺も正確に扱う', () => {
    const a = fraction(1n, 6n)
    const b = fraction(1n, 3n)

    expect(add(a, b)).toEqual({ n: 1n, d: 2n })
    expect(subtract(a, b)).toEqual({ n: -1n, d: 6n })
    expect(subtract(a, a)).toEqual({ n: 0n, d: 1n })
  })

  it('負の移動量に割合を掛ける場合も、正の間隔で割る場合も端数を保つ', () => {
    const distance = fraction(-3n, 4n)

    expect(multiply(distance, fraction(2n, 9n))).toEqual({ n: -1n, d: 6n })
    expect(divide(distance, fraction(2n, 3n))).toEqual({ n: -9n, d: 8n })
    expect(() => divide(distance, fraction(0n))).toThrow()
  })

  it('浮動小数点では同じ値になる隣接した位置も区別する', () => {
    const split = 2n ** 55n
    const before = fraction(split - 1n, split)
    const boundary = fraction(1n)

    expect(compare(before, boundary)).toBeLessThan(0n)
    expect(compare(boundary, before)).toBeGreaterThan(0n)
    expect(compare(boundary, fraction(4n, 4n))).toBe(0n)
  })
})
