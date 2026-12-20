/** Browser-side privacy guard. Server authorization remains the source of truth.
 * A query in error or containing placeholder data is not an affirmative release. */
export function resolveReleasedLoginVisibility(input: {
  access: boolean;
  primaryConfirmed: boolean;
  additionalConfirmed: boolean;
  additionalIds: readonly number[];
}) {
  if (!input.access) return { primary: false, additionalIds: [] as number[] };
  return {
    primary: input.primaryConfirmed,
    additionalIds: input.additionalConfirmed ? input.additionalIds.filter(id => Number.isSafeInteger(id) && id > 0) : [],
  };
}
