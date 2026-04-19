export function weightedChoice<T>(
  items: T[],
  weight: (item: T) => number
): T | undefined {
  if (items.length === 0) {
    return undefined;
  }

  const total = items.reduce((sum, item) => sum + Math.max(0.001, weight(item)), 0);
  const roll = Math.random() * total;
  let cursor = 0;

  for (const item of items) {
    cursor += Math.max(0.001, weight(item));
    if (roll <= cursor) {
      return item;
    }
  }

  return items[items.length - 1];
}

export function weightedTake<T>(
  items: T[],
  weight: (item: T) => number
): T | undefined {
  const item = weightedChoice(items, weight);
  if (!item) {
    return undefined;
  }

  const index = items.indexOf(item);
  if (index >= 0) {
    items.splice(index, 1);
  }

  return item;
}

export function pickOne<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export function randomBetween(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function uniqueId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function normalizeSlider(value: number): number {
  return clamp(value, 1, 10);
}

export function byStat<T>(
  items: T[],
  score: (item: T) => number
): T | undefined {
  return [...items].sort((left, right) => score(right) - score(left))[0];
}
