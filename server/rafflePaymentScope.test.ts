import { describe, expect, it } from "vitest";
import { resolveRafflePaymentScope } from "../shared/rafflePaymentScope";

describe("raffle payment is limited to the confirmed reservation", () => {
  it("new auto excludes prior pending reservation", () => {
    const result = resolveRafflePaymentScope([{"id":1,"number":71,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false},{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, true);
    expect(result?.map(entry => entry.id)).toEqual([2,3]);
  });
  it("prior proof excluded", () => {
    const result = resolveRafflePaymentScope([{"id":1,"number":71,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false,"paymentProofUrl":"previous-proof"},{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false,"manualPaymentGroupId":"manual-new"},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false,"manualPaymentGroupId":"manual-new"}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, false);
    expect(result?.map(entry => entry.id)).toEqual([2,3]);
  });
  it("no reservation", () => {
    const result = resolveRafflePaymentScope([], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, false);
    expect(result?.map(entry => entry.id)).toEqual(undefined);
  });
  it("partial response", () => {
    const result = resolveRafflePaymentScope([{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, true);
    expect(result?.map(entry => entry.id)).toEqual(undefined);
  });
  it("wrong number", () => {
    const result = resolveRafflePaymentScope([{"id":2,"number":74,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, true);
    expect(result?.map(entry => entry.id)).toEqual(undefined);
  });
  it("wrong total", () => {
    const result = resolveRafflePaymentScope([{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":3600}, true);
    expect(result?.map(entry => entry.id)).toEqual(undefined);
  });
  it("duplicate id", () => {
    const result = resolveRafflePaymentScope([{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false}], {"raffleId":1,"entryIds":[2,2],"numbers":[75,95],"expectedTotalCents":2400}, true);
    expect(result?.map(entry => entry.id)).toEqual(undefined);
  });
  it("manual requires actual group", () => {
    const result = resolveRafflePaymentScope([{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, false);
    expect(result?.map(entry => entry.id)).toEqual(undefined);
  });
  it("batch recovery", () => {
    const result = resolveRafflePaymentScope([{"id":1,"number":71,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false,"paymentProofUrl":"previous-proof"},{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":true,"paymentGroupId":"batch-new"},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":true,"paymentGroupId":"batch-new"}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, true);
    expect(result?.map(entry => entry.id)).toEqual([2,3]);
  });
  it("cannot split bank charge", () => {
    const result = resolveRafflePaymentScope([{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":true,"paymentGroupId":"batch-new"},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":true,"paymentGroupId":"batch-new"}], {"raffleId":1,"entryIds":[2],"numbers":[75],"expectedTotalCents":1200}, true);
    expect(result?.map(entry => entry.id)).toEqual(undefined);
  });
  it("cannot split manual group", () => {
    const result = resolveRafflePaymentScope([{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false,"manualPaymentGroupId":"manual-new"},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false,"manualPaymentGroupId":"manual-new"}], {"raffleId":1,"entryIds":[2],"numbers":[75],"expectedTotalCents":1200}, false);
    expect(result?.map(entry => entry.id)).toEqual(undefined);
  });
  it("paid group", () => {
    const result = resolveRafflePaymentScope([{"id":1,"number":71,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false,"paymentProofUrl":"previous-proof"},{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"paid","paymentStarted":false,"manualPaymentGroupId":"manual-new"},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"paid","paymentStarted":false,"manualPaymentGroupId":"manual-new"}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, false);
    expect(result?.map(entry => entry.id)).toEqual([2,3]);
  });
  it("partial paid group", () => {
    const result = resolveRafflePaymentScope([{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false,"manualPaymentGroupId":"manual-new"},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"paid","paymentStarted":false,"manualPaymentGroupId":"manual-new"}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, false);
    expect(result?.map(entry => entry.id)).toEqual(undefined);
  });
  it("single old reservation", () => {
    const result = resolveRafflePaymentScope([{"id":1,"number":71,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false,"paymentProofUrl":"previous-proof"}], {"raffleId":1,"entryIds":[1],"numbers":[71],"expectedTotalCents":1200}, false);
    expect(result?.map(entry => entry.id)).toEqual([1]);
  });
  it("automatic changed to manual", () => {
    const result = resolveRafflePaymentScope([{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":false}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, false);
    expect(result?.map(entry => entry.id)).toEqual(undefined);
  });
  it("other existing bound group excluded", () => {
    const result = resolveRafflePaymentScope([{"id":1,"number":71,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":true,"paymentGroupId":"old"},{"id":2,"number":75,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":true,"paymentGroupId":"batch-new"},{"id":3,"number":95,"paymentAmountCents":1200,"paymentStatus":"pending","paymentStarted":true,"paymentGroupId":"batch-new"}], {"raffleId":1,"entryIds":[2,3],"numbers":[75,95],"expectedTotalCents":2400}, true);
    expect(result?.map(entry => entry.id)).toEqual([2,3]);
  });
});
