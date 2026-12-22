import type { AppState, Quote } from "./estimator-data";

const missing = Symbol("missing");
type MergeValue = unknown | typeof missing;

export interface EstimatorStateMergeResult {
  state: AppState | null;
  conflicts: string[];
}

function same(left: MergeValue, right: MergeValue) {
  if (left === missing || right === missing) return left === right;
  return JSON.stringify(left) === JSON.stringify(right);
}

// Compare JSON values without treating a different object key order as an edit.
// Most fields still share their references with the saved state during editing.
function equalContent(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => equalContent(value, right[index]));
  }
  if (!isPlainRecord(left) || !isPlainRecord(right)) return false;
  const keys = Object.keys(left).filter(key => left[key] !== undefined);
  return keys.length === Object.keys(right).filter(key => right[key] !== undefined).length
    && keys.every(key => Object.prototype.hasOwnProperty.call(right, key) && equalContent(left[key], right[key]));
}

export function sameQuoteContent(left: Quote, right: Quote) {
  if (left === right) return true;
  const { updatedAt: _leftEditedAt, ...leftContent } = left;
  const { updatedAt: _rightEditedAt, ...rightContent } = right;
  return equalContent(leftContent, rightContent);
}

export function sameWorkspaceContent(left: AppState, right: AppState) {
  if (left === right) return true;
  // Vendor records save through their own Portal API. A quote's edit timestamp
  // follows content changes; version history and other dates still participate.
  const { vendors: _leftVendors, quotes: leftQuotes, ...leftContent } = left;
  const { vendors: _rightVendors, quotes: rightQuotes, ...rightContent } = right;
  return leftQuotes.length === rightQuotes.length
    && leftQuotes.every((quote, index) => sameQuoteContent(quote, rightQuotes[index]))
    && equalContent(leftContent, rightContent);
}

function isPlainRecord(value: MergeValue): value is Record<string, unknown> {
  return value !== missing && Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isIdRecordArray(value: MergeValue): value is Array<Record<string, unknown> & { id: string }> {
  return Array.isArray(value) && value.every((item) => isPlainRecord(item) && typeof item.id === "string");
}

function mergeIdRecordArray(
  path: string,
  base: Array<Record<string, unknown> & { id: string }>,
  local: Array<Record<string, unknown> & { id: string }>,
  remote: Array<Record<string, unknown> & { id: string }>,
  conflicts: string[],
) {
  const baseById = new Map(base.map((item) => [item.id, item]));
  const localById = new Map(local.map((item) => [item.id, item]));
  const remoteById = new Map(remote.map((item) => [item.id, item]));
  const ids = new Set([...baseById.keys(), ...localById.keys(), ...remoteById.keys()]);
  const mergedById = new Map<string, Record<string, unknown> & { id: string }>();

  for (const id of ids) {
    const merged = mergeValue(
      `${path}[${id}]`,
      baseById.get(id) ?? missing,
      localById.get(id) ?? missing,
      remoteById.get(id) ?? missing,
      conflicts,
    );
    if (merged !== missing) mergedById.set(id, merged as Record<string, unknown> & { id: string });
  }

  const baseOrder = base.map((item) => item.id).filter((id) => mergedById.has(id));
  const localOrder = local.map((item) => item.id).filter((id) => mergedById.has(id));
  const remoteOrder = remote.map((item) => item.id).filter((id) => mergedById.has(id));
  let order: string[];
  if (same(localOrder, remoteOrder)) order = localOrder;
  else if (same(localOrder, baseOrder)) order = remoteOrder;
  else if (same(remoteOrder, baseOrder)) order = localOrder;
  else order = [...remoteOrder, ...localOrder.filter((id) => !remoteOrder.includes(id))];

  for (const id of mergedById.keys()) if (!order.includes(id)) order.push(id);
  return order.map((id) => mergedById.get(id)!);
}

function mergeValue(path: string, base: MergeValue, local: MergeValue, remote: MergeValue, conflicts: string[]): MergeValue {
  if (same(local, remote)) return local;
  if (same(local, base)) return remote;
  if (same(remote, base)) return local;

  // The first two drafts of a year can arrive from different estimators.
  // Merge counters independently, then reconcile any duplicate draft numbers.
  if (path === "settings.nextQuoteNumbersByYear" && isPlainRecord(local) && isPlainRecord(remote)) {
    return Object.fromEntries([...new Set([...Object.keys(local), ...Object.keys(remote)])].map(year =>
      [year, Math.max(Number(local[year] ?? 1), Number(remote[year] ?? 1))]));
  }
  if (path === "settings.nextQuoteNumber" && typeof local === "number" && typeof remote === "number") {
    return Math.max(local, remote);
  }
  if (/^quotes\[[^\]]+\]\.updatedAt$/.test(path) && typeof local === "string" && typeof remote === "string") {
    return local > remote ? local : remote;
  }

  // A revision, its decision and its audit entries form one unit. Never combine
  // two reviewers' competing edits or two separately created "next" revisions.
  if (/\.(?:shopDrawings|rfis)\[[^\]]+\]$/.test(path) || /\.(?:schedule(?:Draft)?|warranty|siteSpecific)$/.test(path)) {
    conflicts.push(path);
    return local;
  }

  if (isPlainRecord(base) && isPlainRecord(local) && isPlainRecord(remote)) {
    const result: Record<string, unknown> = {};
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
    for (const key of keys) {
      const merged = mergeValue(
        path ? `${path}.${key}` : key,
        Object.prototype.hasOwnProperty.call(base, key) ? base[key] : missing,
        Object.prototype.hasOwnProperty.call(local, key) ? local[key] : missing,
        Object.prototype.hasOwnProperty.call(remote, key) ? remote[key] : missing,
        conflicts,
      );
      if (merged !== missing) result[key] = merged;
    }
    return result;
  }

  if (isIdRecordArray(base) && isIdRecordArray(local) && isIdRecordArray(remote)) {
    return mergeIdRecordArray(path, base, local, remote, conflicts);
  }

  conflicts.push(path || "workspace");
  return local;
}

export function mergeConcurrentEstimatorState(base: AppState, local: AppState, remote: AppState): EstimatorStateMergeResult {
  const conflicts: string[] = [];
  const state = mergeValue("", base, local, remote, conflicts) as AppState;
  return { state: conflicts.length ? null : state, conflicts };
}
