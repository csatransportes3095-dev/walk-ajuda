import { describe, expect, it } from "vitest";
import { validateManualProofReview, type RaffleProofReviewInput } from "../shared/raffleProofReviewPolicy";
describe("manual receipt review safeguards", () => {
  it("valid", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"idle","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":"Não localizado no extrato","bankChecked":true} as RaffleProofReviewInput)).toBe(null);
  });
  it("replacement", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"idle","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"request_new","reason":"Não localizado no extrato","bankChecked":true} as RaffleProofReviewInput)).toBe(null);
  });
  it("paid", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"idle","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"paid","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":"Não localizado no extrato","bankChecked":true} as RaffleProofReviewInput)).toBe("reservation_changed");
  });
  it("bank", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"idle","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png","paymentChargeId":"bank"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":"Não localizado no extrato","bankChecked":true} as RaffleProofReviewInput)).toBe("reservation_changed");
  });
  it("no confirmation", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"idle","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":"Não localizado no extrato","bankChecked":false} as RaffleProofReviewInput)).toBe("bank_check_required");
  });
  it("no reason", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"idle","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":" ","bankChecked":true} as RaffleProofReviewInput)).toBe("bank_check_required");
  });
  it("changed proof", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"idle","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"other","paymentProofMimeType":"image/png"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":"Não localizado no extrato","bankChecked":true} as RaffleProofReviewInput)).toBe("reservation_changed");
  });
  it("closed", () => {
    expect(validateManualProofReview({"status":"drawn","autoDrawState":"idle","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":"Não localizado no extrato","bankChecked":true} as RaffleProofReviewInput)).toBe("raffle_unavailable");
  });
  it("automatic", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"idle","paymentMethod":"automatic"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":"Não localizado no extrato","bankChecked":true} as RaffleProofReviewInput)).toBe("raffle_unavailable");
  });
  it("processing", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"processing","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":"Não localizado no extrato","bankChecked":true} as RaffleProofReviewInput)).toBe("raffle_unavailable");
  });
  it("group", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"idle","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png","manualPaymentGroupId":"g"},{"id":2,"number":75,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png","manualPaymentGroupId":"g"}], {"entryId":1,"entryIds":[1,2],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":"Não localizado no extrato","bankChecked":true,"manualGroupId":"g"} as RaffleProofReviewInput)).toBe(null);
  });
  it("partial group", () => {
    expect(validateManualProofReview({"status":"open","autoDrawState":"idle","paymentMethod":"manual"}, [{"id":1,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png","manualPaymentGroupId":"g"},{"id":2,"number":71,"customerPhone":"11900000000","paymentStatus":"pending","paymentAmountCents":1200,"paymentProofUrl":"proof","paymentProofMimeType":"image/png","manualPaymentGroupId":"g"}], {"entryId":1,"entryIds":[1],"raffleId":1,"expectedProofUrl":"proof","expectedProofMimeType":"image/png","action":"release","reason":"Não localizado no extrato","bankChecked":true,"manualGroupId":"g"} as RaffleProofReviewInput)).toBe("reservation_changed");
  });
});
