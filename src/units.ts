// Hevy stores kilograms. People who use pounds see, and step in, pounds.
export type Unit = 'kg' | 'lb';

const LB = 2.2046226218;

export const toKg = (value: number, unit: Unit) => (unit === 'lb' ? Math.round((value / LB) * 1e4) / 1e4 : value);
const fromKg = (kg: number, unit: Unit) => (unit === 'lb' ? kg * LB : kg);

export const showWeight = (kg: number, unit: Unit) =>
  unit === 'lb' ? `${Math.round(fromKg(kg, 'lb') * 10) / 10} lb` : `${Math.round(kg * 100) / 100} kg`;

/** Smallest step to assume when the log does not show one, in kg. */
export const assumedStep = (unit: Unit) => (unit === 'lb' ? toKg(5, 'lb') : 2.5);

/** Round to something a gym is likely to have: 0.5 kg or 2.5 lb. */
export const tidy = (kg: number, unit: Unit) =>
  unit === 'lb' ? toKg(Math.round(fromKg(kg, 'lb') / 2.5) * 2.5, 'lb') : Math.round(kg * 2) / 2;
