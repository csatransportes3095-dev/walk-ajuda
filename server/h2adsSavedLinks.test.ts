import { describe, expect, it } from "vitest";
import { appendSavedLink, consumeSavedLinkGrant, issueSavedLinkGrant, savedLinkInput } from "./h2adsSavedLinks";

describe("H2ADS isolated saved links", () => {
  it("normalizes groups and permits only public HTTPS copy-only links", () => {
    expect(savedLinkInput.parse({name:"Link inicial",group:"  geral  ",url:"https://example.com/a"})).toEqual({name:"Link inicial",group:"GERAL",url:"https://example.com/a"});
    for(const url of ["javascript:alert(1)","http://example.com","https://localhost/a","https://127.0.0.1/a","https://[::1]/a","https://10.0.0.1/a","https://user:pass@example.com/","https://example.com/?access_token=secret"]) {
      expect(savedLinkInput.safeParse({name:"Test",group:"Geral",url}).success).toBe(false);
    }
    expect(savedLinkInput.safeParse({name:"test",group:"geral",url:"https://example.com",autoOpen:true}).success).toBe(false);
  });
  it("adds a new group without losing old entries and prevents duplicate links", () => {
    const a=appendSavedLink([],{name:"Inicial",group:"Geral",url:"https://example.com/"});
    const b=appendSavedLink(a,{name:"Veículo",group:"Veículos",url:"https://example.com/vehicle"});
    expect(b).toHaveLength(2);expect(b[0]).toEqual(a[0]);expect(b[1].group).toBe("VEÍCULOS");
    expect(()=>appendSavedLink(b,{name:"Duplicate",group:"Taxi",url:"https://example.com/"})).toThrow("Link já cadastrado");
  });
  it("requires a valid, expiring admin grant bound to a single Worker", () => {
    const now=Date.now(),worker=881;
    const grant=issueSavedLinkGrant(worker,now);
    expect(consumeSavedLinkGrant(worker,undefined,now)).toBe(false);
    expect(consumeSavedLinkGrant(worker+1,grant.code,now)).toBe(false);
    expect(consumeSavedLinkGrant(worker,"0".repeat(48),now)).toBe(false);
    expect(consumeSavedLinkGrant(worker,grant.code,now+100)).toBe(true);
    const replacement=issueSavedLinkGrant(worker,now+200);
    expect(consumeSavedLinkGrant(worker,grant.code,now+300)).toBe(false);
    expect(consumeSavedLinkGrant(worker,replacement.code,replacement.expiresAt)).toBe(false);
  });
});
