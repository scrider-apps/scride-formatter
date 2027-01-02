import type { Format } from '../../Format';
import type { ColumnLayout } from '../../document-metadata';

export const COLUMN_SECTION_ATTR = 'column-section';
export const COLUMN_SECTION_MAX_COUNT = 4;

export interface ColumnSection {
  id: string;
  layout: ColumnLayout;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
  );
}

function validPx(value: unknown, allowZero = false): boolean {
  return (
    typeof value === 'number' && Number.isFinite(value) && (allowZero ? value >= 0 : value > 0)
  );
}

export function isColumnSection(value: unknown): value is ColumnSection {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== 'id' && key !== 'layout')) {
    return false;
  }
  const { id, layout } = value;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || !isRecord(layout)) {
    return false;
  }
  const { count, minWidthPx, maxWidthPx, gapPx, weights } = layout;
  if (
    typeof count !== 'number' ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > COLUMN_SECTION_MAX_COUNT
  ) {
    return false;
  }
  if (
    Object.keys(layout).some(
      (key) => !['count', 'minWidthPx', 'maxWidthPx', 'gapPx', 'weights'].includes(key),
    )
  ) {
    return false;
  }
  if (minWidthPx !== undefined && !validPx(minWidthPx)) return false;
  if (maxWidthPx !== undefined && !validPx(maxWidthPx)) return false;
  if (gapPx !== undefined && !validPx(gapPx, true)) return false;
  if (weights === undefined) return true;
  if (count === 1 || !Array.isArray(weights) || weights.length !== count) return false;
  let total = 0;
  for (const weight of weights as unknown[]) {
    if (typeof weight !== 'number' || !Number.isInteger(weight) || weight <= 0) return false;
    total += weight;
  }
  return total === 10_000;
}

export const columnSectionFormat: Format = {
  name: COLUMN_SECTION_ATTR,
  scope: 'block',
  validate: isColumnSection,
};
