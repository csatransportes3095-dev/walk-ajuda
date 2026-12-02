import { describe,it,expect } from "vitest";
import { isChassiCorePath,isChassiCoreAdminPath,isChassiCoreCustomerPath } from "../shared/chassiCoreRoute";
import { getCustomerRouteAuditTarget } from "../shared/customerRouteAudit";
describe("ChassiCore independent routing",()=>{
  it("recognizes public direct paths, trailing slash, case and query",()=>{
    for(const path of ["/chassicore","/CHASSICORE/","/chassicore?source=direct","/chassicore/#catalog"]){
      expect(isChassiCoreCustomerPath(path)).toBe(true);
      expect(isChassiCoreAdminPath(path)).toBe(false);
      expect(getCustomerRouteAuditTarget(path).tracked).toBe(false);
    }
  });
  it("separates protected administrative route from the customer page",()=>{
    expect(isChassiCoreAdminPath("/adm/chassicore/")).toBe(true);
    expect(isChassiCoreCustomerPath("/adm/chassicore")).toBe(false);
    for(const path of ["/","/login","/admin/codes","/chassicore-other","/api/chassicore","/adm/chassicore-other"])expect(isChassiCorePath(path)).toBe(false);
    expect(getCustomerRouteAuditTarget("/").tracked).toBe(true);
  });
});
