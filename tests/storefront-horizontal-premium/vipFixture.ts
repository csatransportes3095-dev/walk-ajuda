// Only this isolated test Vite configuration aliases the real membership hook.
// No production authentication state or network request is read or changed.
export function useVipMembership() {
  return { isVipCustomer: new URLSearchParams(window.location.search).get("vip") === "1" };
}
