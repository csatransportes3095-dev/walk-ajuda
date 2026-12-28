import {beforeAll,afterAll,describe,it,expect,vi} from "vitest";
import {createPool,type Pool} from "mysql2/promise";
import {drizzle} from "drizzle-orm/mysql2";
import {registerSpreadsheetRide,saveSpreadsheetOperationalDay,deleteSpreadsheetLedger} from "./spreadsheet-ride-store";
import {restoreSpreadsheetClientBackup} from "./spreadsheetClientBackup";
import {getDb} from "./db";
vi.mock("./db",()=>({getDb:vi.fn()}));
const fixture="mysql://root:isolated-h2-ride@127.0.0.1:3306/h2_driver_ride_test";
let pool:Pool,db:any;
async function sql(q:string,args:any[]=[]){return (await pool.execute(q,args))[0] as any;}
const ride=(date:string)=>({date,platform:"uber" as const,fareValue:"15.01",pickupKm:"2.20",tripKm:"3.30"});
describe.skipIf(!process.env.H2_DRIVER_RIDE_DB_URL)("actual isolated MySQL ride transactions",()=>{
  beforeAll(async()=>{
    if(process.env.H2_DRIVER_RIDE_DB_URL!==fixture)throw Error("Disposable fixture required");
    pool=createPool({host:"127.0.0.1",port:3306,user:"root",password:"isolated-h2-ride",database:"h2_driver_ride_test",connectionLimit:8});
    db=drizzle(pool);
    vi.mocked(getDb).mockResolvedValue(db);
    await sql("CREATE TABLE spreadsheetClients (id INT PRIMARY KEY) ENGINE=InnoDB");
    await sql("INSERT INTO spreadsheetClients VALUES (101),(202),(303),(404),(505)");
    await sql("CREATE TABLE spreadsheetEarnings (id INT AUTO_INCREMENT PRIMARY KEY,userId INT NOT NULL,date VARCHAR(10) NOT NULL,uber DECIMAL(10,2) DEFAULT 0,ninetynine DECIMAL(10,2) DEFAULT 0,indrive DECIMAL(10,2) DEFAULT 0,particular DECIMAL(10,2) DEFAULT 0,deliveries DECIMAL(10,2) DEFAULT 0,tips DECIMAL(10,2) DEFAULT 0,otherEarnings DECIMAL(10,2) DEFAULT 0,createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await sql("CREATE TABLE spreadsheetOperational (id INT AUTO_INCREMENT PRIMARY KEY,userId INT NOT NULL,date VARCHAR(10) NOT NULL,kmInitial DECIMAL(10,2) DEFAULT 0,kmFinal DECIMAL(10,2) DEFAULT 0,timeInitial VARCHAR(5),timeFinal VARCHAR(5),rideCount INT DEFAULT 0,ridesUber INT DEFAULT 0,rides99 INT DEFAULT 0,ridesIndrive INT DEFAULT 0,ridesParticular INT DEFAULT 0,ridesDeliveries INT DEFAULT 0,createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await sql("CREATE TABLE spreadsheetExpenses (id INT AUTO_INCREMENT PRIMARY KEY,userId INT NOT NULL,date VARCHAR(10) NOT NULL,fuel DECIMAL(10,2) DEFAULT 0,carRental DECIMAL(10,2) DEFAULT 0,maintenance DECIMAL(10,2) DEFAULT 0,oilChange DECIMAL(10,2) DEFAULT 0,washing DECIMAL(10,2) DEFAULT 0,insurance DECIMAL(10,2) DEFAULT 0,internetPhone DECIMAL(10,2) DEFAULT 0,food DECIMAL(10,2) DEFAULT 0,parking DECIMAL(10,2) DEFAULT 0,tolls DECIMAL(10,2) DEFAULT 0,financing DECIMAL(10,2) DEFAULT 0,fines DECIMAL(10,2) DEFAULT 0,accessories DECIMAL(10,2) DEFAULT 0,otherExpenses DECIMAL(10,2) DEFAULT 0,createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await sql("CREATE TABLE spreadsheetGoals (id INT AUTO_INCREMENT PRIMARY KEY,userId INT NOT NULL,month VARCHAR(7) NOT NULL,dailyGoal DECIMAL(10,2),weeklyGoal DECIMAL(10,2),monthlyGoal DECIMAL(10,2),createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await sql("CREATE TABLE spreadsheetVehicleConfig (id INT AUTO_INCREMENT PRIMARY KEY,userId INT NOT NULL UNIQUE,vehicleName VARCHAR(100),kmPerLiter DECIMAL(8,2),fuelPricePerLiter DECIMAL(8,2),tankCapacityLiters DECIMAL(8,2),minRatePerKm DECIMAL(8,2),minRatePerMin DECIMAL(8,2),createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
  },60000);
  afterAll(async()=>{await pool?.end();});
  it("adds one earning without changing multiple existing gains, and updates one operational row",async()=>{
    const date="2026-12-01";
    await sql("INSERT INTO spreadsheetEarnings (userId,date,uber) VALUES (101,?,80),(101,?,20),(202,?,900)",[date,date,date]);
    await sql("INSERT INTO spreadsheetOperational (userId,date,kmInitial,kmFinal,timeInitial,timeFinal,rideCount,ridesUber) VALUES (101,?,100,150,'08:00','10:00',2,2),(202,?,500,700,'07:00','11:00',5,5)",[date,date]);
    await registerSpreadsheetRide(db,101,ride(date));
    expect((await sql("SELECT uber FROM spreadsheetEarnings WHERE userId=101 AND date=? ORDER BY id",[date])).map((r:any)=>r.uber)).toEqual(["80.00","20.00","15.01"]);
    expect((await sql("SELECT kmInitial,kmFinal,timeInitial,timeFinal,rideCount,ridesUber FROM spreadsheetOperational WHERE userId=101 AND date=?",[date]))[0]).toMatchObject({kmInitial:"100.00",kmFinal:"155.50",timeInitial:"08:00",timeFinal:"10:00",rideCount:3,ridesUber:3});
    expect((await sql("SELECT SUM(uber) AS total FROM spreadsheetEarnings WHERE userId=202 AND date=?",[date]))[0].total).toBe("900.00");
    expect((await sql("SELECT kmFinal,rideCount FROM spreadsheetOperational WHERE userId=202 AND date=?",[date]))[0]).toMatchObject({kmFinal:"700.00",rideCount:5});
  });
  it("serializes twenty distinct concurrent rides into one daily operational row",async()=>{
    const date="2026-12-02";
    await Promise.all(Array.from({length:20},()=>registerSpreadsheetRide(db,101,ride(date))));
    expect((await sql("SELECT COUNT(*) AS n,SUM(uber) AS total FROM spreadsheetEarnings WHERE userId=101 AND date=?",[date]))[0]).toMatchObject({n:20,total:"300.20"});
    const rows=await sql("SELECT kmFinal,rideCount,ridesUber FROM spreadsheetOperational WHERE userId=101 AND date=?",[date]);
    expect(rows).toEqual([{kmFinal:"110.00",rideCount:20,ridesUber:20}]);
  },30000);
  it("rolls back the earning when the operational insert fails",async()=>{
    const date="2026-12-03";
    await pool.query("CREATE TRIGGER fixture_ride_failure BEFORE INSERT ON spreadsheetOperational FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic operational failure'");
    try{await expect(registerSpreadsheetRide(db,101,ride(date))).rejects.toThrow();}
    finally{await pool.query("DROP TRIGGER fixture_ride_failure");}
    expect((await sql("SELECT COUNT(*) AS n FROM spreadsheetEarnings WHERE date=?",[date]))[0].n).toBe(0);
    await registerSpreadsheetRide(db,101,ride(date));
    expect((await sql("SELECT COUNT(*) AS n FROM spreadsheetEarnings WHERE date=?",[date]))[0].n).toBe(1);
  });
  it("rolls back a new earning when an existing operational update fails",async()=>{
    const date="2026-12-04";await registerSpreadsheetRide(db,101,ride(date));
    await pool.query("CREATE TRIGGER fixture_update_failure BEFORE UPDATE ON spreadsheetOperational FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic update failure'");
    try{await expect(registerSpreadsheetRide(db,101,ride(date))).rejects.toThrow();}
    finally{await pool.query("DROP TRIGGER fixture_update_failure");}
    expect((await sql("SELECT COUNT(*) AS n FROM spreadsheetEarnings WHERE date=?",[date]))[0].n).toBe(1);
    expect((await sql("SELECT rideCount FROM spreadsheetOperational WHERE date=?",[date]))[0].rideCount).toBe(1);
  });
  it("rejects ambiguous daily rows instead of modifying any of them",async()=>{
    const date="2026-12-05";
    await sql("INSERT INTO spreadsheetOperational (userId,date,kmFinal) VALUES (101,?,10),(101,?,20)",[date,date]);
    await expect(registerSpreadsheetRide(db,101,ride(date))).rejects.toThrow("mais de um");
    await expect(saveSpreadsheetOperationalDay(db,{userId:101,date,kmFinal:"99"})).rejects.toThrow("mais de um");
    expect((await sql("SELECT COUNT(*) AS n FROM spreadsheetEarnings WHERE date=?",[date]))[0].n).toBe(0);
    expect((await sql("SELECT kmFinal FROM spreadsheetOperational WHERE date=? ORDER BY id",[date])).map((r:any)=>r.kmFinal)).toEqual(["10.00","20.00"]);
  });
  it("manual operational saves and rides share the same account lock",async()=>{
    const date="2026-12-06";
    await Promise.all([saveSpreadsheetOperationalDay(db,{userId:101,date,kmInitial:"100",kmFinal:"150",rideCount:2,ridesUber:2}),registerSpreadsheetRide(db,101,ride(date))]);
    const rows=await sql("SELECT kmInitial,kmFinal,rideCount FROM spreadsheetOperational WHERE userId=101 AND date=?",[date]);
    expect(rows).toHaveLength(1);
    // The explicit manual snapshot may be last, or the ride may add to it.
    expect(["150.00","155.50"]).toContain(rows[0].kmFinal);
    expect((await sql("SELECT COUNT(*) AS n FROM spreadsheetEarnings WHERE date=?",[date]))[0].n).toBe(1);
  });
  it("rejects invalid inputs and missing accounts before writing",async()=>{
    const date="2026-12-07";
    for(const input of [{...ride(date),fareValue:"0"},{...ride(date),fareValue:"1.001"},{...ride(date),tripKm:"-1"},{...ride(date),pickupKm:"2x"},{...ride(date),date:"2026-02-30"}])await expect(registerSpreadsheetRide(db,101,input)).rejects.toThrow();
    await expect(registerSpreadsheetRide(db,999,ride(date))).rejects.toThrow("Conta financeira");
    expect((await sql("SELECT COUNT(*) AS n FROM spreadsheetEarnings WHERE date=?",[date]))[0].n).toBe(0);
  });
  // Hold a genuine transaction just before commit, then prove the other
  // operation is waiting for the same account primary-key lock in MySQL.
  function pauseCommit(){
    let signal!:()=>void,release!:()=>void;
    const ready=new Promise<void>(resolve=>{signal=resolve;});
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const pausedDb={transaction:(fn:any,config:any)=>db.transaction(async(tx:any)=>{
      const result=await fn(tx);signal();await gate;return result;
    },config)};
    return{ready,release,pausedDb};
  }
  async function expectWaitingAccount(){
    const until=Date.now()+5000;
    while(Date.now()<until){
      const rows=await sql("SELECT COUNT(*) AS n FROM performance_schema.data_locks WHERE OBJECT_SCHEMA=DATABASE() AND OBJECT_NAME='spreadsheetClients' AND INDEX_NAME='PRIMARY' AND LOCK_STATUS='WAITING'");
      if(Number(rows[0].n)>0)return;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    throw Error("Expected a blocked account primary-key lock");
  }
  it("real backup restore and concurrent ride serialize without duplicate snapshots",async()=>{
    const date="2026-12-08",userId=303;
    const backup=JSON.stringify({format:"h2-spreadsheet-backup",version:1,data:{earnings:[{date,uber:"80"}],expenses:[{date,fuel:"12"}],operational:[{date,kmInitial:"100",kmFinal:"150",rideCount:2,ridesUber:2}],goals:[{month:"2026-12",monthlyGoal:"200"}],vehicleConfig:{vehicleName:"Fixture"}}});
    const gate=pauseCommit();vi.mocked(getDb).mockResolvedValueOnce(gate.pausedDb as any);
    const restored=restoreSpreadsheetClientBackup(userId,backup);
    let added:Promise<unknown>|undefined;
    try{
      await Promise.race([gate.ready,restored.then(()=>{throw Error("Restore ended before gate");})]);
      added=registerSpreadsheetRide(db,userId,ride(date));added.catch(()=>{});
      await expectWaitingAccount();
    }finally{gate.release();await Promise.allSettled([restored,...(added?[added]:[])]);}
    await restored;await added;
    expect(await sql("SELECT uber FROM spreadsheetEarnings WHERE userId=303 ORDER BY id")).toEqual([{uber:"80.00"},{uber:"15.01"}]);
    expect(await sql("SELECT kmInitial,kmFinal,rideCount,ridesUber FROM spreadsheetOperational WHERE userId=303")).toEqual([{kmInitial:"100.00",kmFinal:"155.50",rideCount:3,ridesUber:3}]);
    expect((await sql("SELECT SUM(uber) AS total FROM spreadsheetEarnings WHERE userId=202"))[0].total).toBe("900.00");
  },15000);
  it("delete all waits for an in-flight ride and removes both ledgers together",async()=>{
    const date="2026-12-09",userId=404;
    await sql("INSERT INTO spreadsheetVehicleConfig (userId,vehicleName) VALUES (404,'Keep')");
    await sql("INSERT INTO spreadsheetExpenses (userId,date,fuel) VALUES (404,?,10)",[date]);
    const gate=pauseCommit(),added=registerSpreadsheetRide(gate.pausedDb,userId,ride(date));
    let removed:Promise<unknown>|undefined;
    try{
      await Promise.race([gate.ready,added.then(()=>{throw Error("Ride ended before gate");})]);
      removed=deleteSpreadsheetLedger(db,userId);removed.catch(()=>{});
      await expectWaitingAccount();
    }finally{gate.release();await Promise.allSettled([added,...(removed?[removed]:[])]);}
    await added;await removed;
    for(const table of ["spreadsheetEarnings","spreadsheetExpenses","spreadsheetOperational","spreadsheetGoals"])expect((await sql("SELECT COUNT(*) AS n FROM "+table+" WHERE userId=404"))[0].n).toBe(0);
    expect((await sql("SELECT vehicleName FROM spreadsheetVehicleConfig WHERE userId=404"))[0].vehicleName).toBe("Keep");
    expect((await sql("SELECT COUNT(*) AS n FROM spreadsheetEarnings WHERE userId=303"))[0].n).toBe(2);
  },15000);
  it("a ride after a paused delete creates a complete new pair, never half a record",async()=>{
    const date="2026-12-10",userId=404;
    const gate=pauseCommit(),removed=deleteSpreadsheetLedger(gate.pausedDb,userId);
    let added:Promise<unknown>|undefined;
    try{
      await Promise.race([gate.ready,removed.then(()=>{throw Error("Delete ended before gate");})]);
      added=registerSpreadsheetRide(db,userId,ride(date));added.catch(()=>{});
      await expectWaitingAccount();
    }finally{gate.release();await Promise.allSettled([removed,...(added?[added]:[])]);}
    await removed;await added;
    expect(await sql("SELECT uber FROM spreadsheetEarnings WHERE userId=404")).toEqual([{uber:"15.01"}]);
    expect(await sql("SELECT kmFinal,rideCount FROM spreadsheetOperational WHERE userId=404")).toEqual([{kmFinal:"5.50",rideCount:1}]);
  },15000);
  it("rolls back all ledger deletions if the operational delete fails",async()=>{
    const date="2026-12-11",userId=505;await registerSpreadsheetRide(db,userId,ride(date));
    await sql("INSERT INTO spreadsheetExpenses (userId,date,fuel) VALUES (505,?,10)",[date]);
    await pool.query("CREATE TRIGGER fixture_delete_failure BEFORE DELETE ON spreadsheetOperational FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic delete failure'");
    try{await expect(deleteSpreadsheetLedger(db,userId)).rejects.toThrow();}
    finally{await pool.query("DROP TRIGGER fixture_delete_failure");}
    expect((await sql("SELECT COUNT(*) AS n FROM spreadsheetEarnings WHERE userId=505"))[0].n).toBe(1);
    expect((await sql("SELECT COUNT(*) AS n FROM spreadsheetExpenses WHERE userId=505"))[0].n).toBe(1);
    expect((await sql("SELECT COUNT(*) AS n FROM spreadsheetOperational WHERE userId=505"))[0].n).toBe(1);
  });

});
