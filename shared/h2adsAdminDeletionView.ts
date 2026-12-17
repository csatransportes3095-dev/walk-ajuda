// Administrative presentation only. These IDs never authorize physical cleanup.
export function isH2AdsDeletionAccepted(result: { success?: boolean; pending?: boolean }): boolean {
  return result.success === true || result.pending === true;
}

export function deriveH2AdsAdminDeletionView<T extends { id: number; groupId: number }>(
  registeredInstances: readonly T[],
  persistedDeletionIds: readonly number[],
  acceptedDeletionIds: ReadonlySet<number>,
) {
  // Keep locally accepted IDs for this mounted panel so a stale polling response
  // cannot bring back a card while the server's deletion fence is propagating.
  const hiddenIds = new Set([...persistedDeletionIds, ...acceptedDeletionIds]);
  const instances: T[] = [];
  const hiddenInstances: T[] = [];
  const registeredCountByGroup = new Map<number, number>();
  for (const instance of registeredInstances) {
    registeredCountByGroup.set(instance.groupId, (registeredCountByGroup.get(instance.groupId) ?? 0) + 1);
    if (hiddenIds.has(instance.id)) hiddenInstances.push(instance);
    else instances.push(instance);
  }
  return { instances, hiddenInstances, hiddenIds, registeredCountByGroup };
}
