import { createRequire } from "node:module";

export interface DecimalInstance {
  plus(value: string | number | DecimalInstance): DecimalInstance;
  minus(value: string | number | DecimalInstance): DecimalInstance;
  times(value: string | number | DecimalInstance): DecimalInstance;
  lt(value: string | number | DecimalInstance): boolean;
  lte(value: string | number | DecimalInstance): boolean;
  gt(value: string | number | DecimalInstance): boolean;
  toDecimalPlaces(
    decimalPlaces: number,
    roundingMode?: number,
  ): DecimalInstance;
  toFixed(decimalPlaces?: number): string;
}

interface DecimalConstructor {
  ROUND_HALF_UP: number;
  set(config: { precision?: number; rounding?: number }): void;
  new (value: string | number | DecimalInstance): DecimalInstance;
}

const require = createRequire(import.meta.url);
const Decimal = require("decimal.js") as DecimalConstructor;

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export type MoneyValue = string | number | DecimalInstance;

export function toMoneyDecimal(value: MoneyValue): DecimalInstance {
  return new Decimal(value);
}

export function formatMoney(value: MoneyValue): string {
  return new Decimal(value).toFixed(2);
}

export function formatQty(value: MoneyValue, decimals = 3): string {
  return new Decimal(value)
    .toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP)
    .toFixed(decimals);
}

export function multiplyDecimal(a: MoneyValue, b: MoneyValue): DecimalInstance {
  return new Decimal(a).times(new Decimal(b));
}

export function addDecimals(values: Array<MoneyValue>): DecimalInstance {
  return values.reduce<DecimalInstance>(
    (acc, v) => acc.plus(new Decimal(v)),
    new Decimal(0),
  );
}

export function subtractDecimal(a: MoneyValue, b: MoneyValue): DecimalInstance {
  return new Decimal(a).minus(new Decimal(b));
}
