import { describe,expect,it } from "vitest";
import { filterChassiCoreCatalog } from "../shared/chassiCoreSearch";
const brands=[{code:"1",name:"Citroën"},{code:"2",name:"BYD"},{code:"3",name:"Chevrolet"}];
describe("ChassiCore searchable catalog",()=>{
  it("finds partial, case insensitive and accent insensitive matches",()=>{
    expect(filterChassiCoreCatalog(brands,"citroen")).toEqual([brands[0]]);
    expect(filterChassiCoreCatalog(brands,"bY")).toEqual([brands[1]]);
    expect(filterChassiCoreCatalog(brands,"  CHEV ")).toEqual([brands[2]]);
  });
  it("matches several model terms and clears empty searches",()=>{
    const models=[{code:"1",name:"Song Pro GS 1.5 Híbrido"},{code:"2",name:"Song Plus 1.5"},{code:"3",name:"Dolphin"}];
    expect(filterChassiCoreCatalog(models,"GS hibrido")).toEqual([models[0]]);
    expect(filterChassiCoreCatalog(models,"")).toEqual(models);
    expect(filterChassiCoreCatalog(models,"unknown")).toEqual([]);
  });
});
