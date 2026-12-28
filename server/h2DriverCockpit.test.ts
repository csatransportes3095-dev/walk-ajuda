import {describe,it,expect} from "vitest";
import {driverToday,driverDate,driverRange,driverPreviousMonth,driverMetrics,driverGoal,driverNumber,validDriverMonth,estimateDriverRide,driverEntryAmounts} from "../shared/h2DriverCockpit";
const range=driverRange("month","2026-12","2026-12-27");
describe("H2 Driver accounting",()=>{
  it("sums money in cents and keeps losses negative",()=>{
    expect(driverMetrics({range,earnings:[{date:"2026-12-01",uber:"0,10"},{date:"2026-12-01",ninetynine:"0.20"}],expenses:[{date:"2026-12-01",fuel:"0.50"}],operational:[]})).toMatchObject({revenue:.3,costs:.5,profit:-.2,profitPerKm:null});
  });
  it("never substitutes zero for an unloaded or malformed ledger",()=>{
    expect(driverMetrics({range,earnings:undefined,expenses:[],operational:[]}).profit).toBeNull();
    expect(driverMetrics({range,earnings:[{date:"2026-12-01",uber:"12x"}],expenses:[],operational:[]}).revenue).toBeNull();
    expect(driverNumber("1.234,56")).toBeNull();
    expect(driverMetrics({range,earnings:[],expenses:[],operational:[]}).profit).toBe(0);
  });
  it("uses civil dates in Sao Paulo and validates months",()=>{
    expect(driverToday(new Date("2027-01-01T02:30:00Z"))).toBe("2026-12-31");
    expect(driverDate("2026-02-30")).toBeNull();expect(validDriverMonth("2026-13")).toBe(false);
    expect(driverPreviousMonth("2027-01")).toBe("2026-12");
  });
  it("includes both months of the crossing week and excludes outside records",()=>{
    const r=driverRange("week","2027-01","2027-01-02");
    expect(r).toEqual({start:"2026-12-27",end:"2027-01-02"});
    expect(driverMetrics({range:r,earnings:[{date:"2026-12-28",uber:100},{date:"2027-01-01",uber:80},{date:"2026-12-26",uber:900},{date:"2027-01-03",uber:900}],expenses:[{date:"2026-12-28",fuel:30},{date:"2027-01-01",fuel:10}],operational:[{date:"2026-12-28",kmInitial:100,kmFinal:150,timeInitial:"23:00",timeFinal:"01:00",rideCount:2},{date:"2027-01-01",kmInitial:150,kmFinal:180,timeInitial:"10:00",timeFinal:"11:00",rideCount:1}]})).toMatchObject({revenue:180,costs:40,profit:140,distance:80,duration:180,count:3,profitPerKm:1.75,ticket:60});
  });
  it("does not mix annual money with incomplete operating data",()=>{
    expect(driverMetrics({range:driverRange("year","2026-12","2026-12-27"),earnings:[{date:"2026-01-01",uber:200},{date:"2026-12-27",uber:100}],expenses:[],operational:undefined})).toMatchObject({revenue:300,profitPerKm:null,profitPerHour:null,ticket:null});
  });
  it("suppresses ratios when income dates lack operational records",()=>{
    expect(driverMetrics({range,earnings:[{date:"2026-12-01",uber:100},{date:"2026-12-02",uber:100}],expenses:[],operational:[{date:"2026-12-01",kmInitial:0,kmFinal:20,timeInitial:"08:00",timeFinal:"09:00",rideCount:1}]})).toMatchObject({profitPerKm:null,profitPerHour:null,ticket:null});
  });
  it("accepts overnight time and keeps absent duration independent of distance",()=>{
    const e=[{date:"2026-12-01",uber:90}];const o={date:"2026-12-01",kmInitial:5,kmFinal:35,ridesUber:3};
    expect(driverMetrics({range,earnings:e,expenses:[],operational:[{...o,timeInitial:"22:30:00",timeFinal:"01:30:00"}]})).toMatchObject({distance:30,duration:180,count:3,profitPerHour:30});
    expect(driverMetrics({range,earnings:e,expenses:[],operational:[o]})).toMatchObject({profitPerKm:3,profitPerHour:null});
    expect(driverMetrics({range,earnings:e,expenses:[],operational:[{...o,timeInitial:"20:00",timeFinal:"27:00",kmFinal:0}]})).toMatchObject({profitPerKm:null,profitPerHour:null});
  });
  it("reconciles positive legacy counts with detailed platform totals",()=>{
    const earnings=[{date:"2026-12-01",uber:90}],expenses=[{date:"2026-12-01",fuel:30}];
    const base={date:"2026-12-01",kmInitial:0,kmFinal:30,timeInitial:"08:00",timeFinal:"09:00"};
    expect(driverMetrics({range,earnings,expenses,operational:[{...base,rideCount:1,ridesUber:3}]})).toMatchObject({count:3,ticket:30,costPerRide:10});
    expect(driverMetrics({range,earnings,expenses,operational:[{...base,rideCount:4,ridesUber:3}]})).toMatchObject({count:4,ticket:22.5});
    expect(driverMetrics({range,earnings,expenses,operational:[{...base,rideCount:1,ridesUber:-3}]}).count).toBeNull();
  });
  it("does not add repeated daily operational snapshots but keeps every legitimate financial entry",()=>{
    const earnings=[{date:"2026-12-01",uber:80},{date:"2026-12-01",uber:20}],expenses=[{date:"2026-12-01",fuel:20}];
    const snapshot={date:"2026-12-01",kmInitial:100,kmFinal:150,timeInitial:"08:00",timeFinal:"10:00",rideCount:2,ridesUber:2};
    expect(driverMetrics({range,earnings,expenses,operational:[{...snapshot,id:1},{...snapshot,id:2}]})).toMatchObject({revenue:100,costs:20,profit:80,operationalConflicts:["2026-12-01"],distance:null,duration:null,count:null,profitPerKm:null,profitPerHour:null,ticket:null});
    expect(driverMetrics({range,earnings,expenses,operational:[snapshot,{...snapshot,date:"2026-11-01"},{...snapshot,date:"2026-11-01"}]})).toMatchObject({operationalConflicts:[],distance:50,count:2,profitPerKm:1.6});
  });
  it("calculates daily target from recorded revenue, not future entries",()=>{
    const earnings=[{date:"2026-12-01",uber:100},{date:"2026-12-31",uber:900}];
    expect(driverGoal({month:"2026-12",today:"2026-12-10",earnings,monthlyGoal:320})).toMatchObject({revenue:100,remaining:220,neededPerDay:10});
    expect(driverGoal({month:"2026-12",today:"2027-01-01",earnings,monthlyGoal:320})).toMatchObject({neededPerDay:null,remaining:0});
    expect(driverGoal({month:"2027-01",today:"2026-12-10",earnings,monthlyGoal:320})).toBeNull();
  });
});

describe("H2 Driver ride estimates",()=>{
  const ride={fare:"35,00",pickup:"3",trip:"12",minutes:"30",extras:"2",costPerKm:1.2,fuelPerKm:.6,targetPerKm:2};
  it("uses pickup, trip, duration and additional costs",()=>{
    expect(estimateDriverRide(ride)).toMatchObject({totalKm:15,operatingCost:20,netProfit:15,netHourly:30,label:"Lucro estimado"});
  });
  it("cannot give a positive score to a loss-making ride",()=>{
    expect(estimateDriverRide({...ride,fare:100,costPerKm:10})).toMatchObject({netProfit:-52,score:0,label:"Prejuízo estimado"});
    expect(estimateDriverRide({...ride,fare:20})).toMatchObject({netProfit:0,score:0});
  });
  it("rejects invalid/negative inputs and never invents duration",()=>{
    for(const patch of [{pickup:-1},{trip:0},{fare:"15x"},{costPerKm:Infinity},{minutes:"0"},{extras:-1},{targetPerKm:0}])expect(estimateDriverRide({...ride,...patch})).toBeNull();
    expect(estimateDriverRide({...ride,minutes:""})?.netHourly).toBeNull();
  });
});

describe("H2 Driver single entry form",()=>{
  it("normalizes Brazilian decimals and preserves signed reversals",()=>{
    expect(driverEntryAmounts([{key:"fuel",value:"45,50"},{key:"food",value:"-5.00"},{key:"parking",value:""}])).toEqual({fuel:"45.50",food:"-5.00",parking:"0.00"});
  });
  it("rejects malformed, duplicate and all-zero entries",()=>{
    expect(driverEntryAmounts([{key:"fuel",value:"0"},{key:"food",value:""}])).toBeNull();
    expect(driverEntryAmounts([{key:"fuel",value:"1,234"}])).toBeNull();
    expect(driverEntryAmounts([{key:"fuel",value:"10"},{key:"fuel",value:"20"}])).toBeNull();
    expect(driverEntryAmounts([{key:"fuel",value:"10abc"}])).toBeNull();
  });
});
