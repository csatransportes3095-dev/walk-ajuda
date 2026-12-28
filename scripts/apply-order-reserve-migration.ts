import {createConnection,type Connection,type RowDataPacket} from "mysql2/promise";

// Additive and repeatable. Never classify historical logins automatically.
export async function migrateOrderReserve(db:Connection){
  const [engines]=await db.query<RowDataPacket[]>("SELECT TABLE_NAME,ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('orderAdditionalLogins','orderReserveEvents')");
  if(!engines.some(row=>row.TABLE_NAME==="orderAdditionalLogins"&&String(row.ENGINE).toUpperCase()==="INNODB"))throw Error("Transactional orderAdditionalLogins is required.");
  const defs=[["reserveState","VARCHAR(16) NULL"],["reserveRevision","INT NOT NULL DEFAULT 0"],["reserveLabel","VARCHAR(80) NULL"],["reserveChangedAt","TIMESTAMP NULL"]] as const;
  for(const [name,definition] of defs){
    const [cols]=await db.query<RowDataPacket[]>("SHOW COLUMNS FROM orderAdditionalLogins WHERE Field = ?",[name]);
    if(!cols.length){
      try{await db.query("ALTER TABLE orderAdditionalLogins ADD COLUMN "+name+" "+definition);}
      catch(error){if((error as {code?:string})?.code!=="ER_DUP_FIELDNAME")throw error;}
    }
  }
  const [index]=await db.query<RowDataPacket[]>("SHOW INDEX FROM orderAdditionalLogins WHERE Key_name='idx_order_reserve_state'");
  if(!index.length){
    try{await db.query("ALTER TABLE orderAdditionalLogins ADD INDEX idx_order_reserve_state (reserveState,id)");}
    catch(error){if((error as {code?:string})?.code!=="ER_DUP_KEYNAME")throw error;}
  }
  const [checks]=await db.query<RowDataPacket[]>("SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=\'orderAdditionalLogins\' AND CONSTRAINT_NAME=\'ck_order_additional_reserve_protected\' AND CONSTRAINT_TYPE=\'CHECK\'");
  if(!checks.length)await db.query("ALTER TABLE orderAdditionalLogins ADD CONSTRAINT ck_order_additional_reserve_protected CHECK (reserveState IS NULL OR (releasedToClient=0 AND reserveState IN (\'available\',\'authorized\',\'used\',\'archived\') AND reserveRevision>0))");
  await db.query("CREATE TABLE IF NOT EXISTS orderReserveEvents (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,registrationId INT NOT NULL,additionalLoginId INT NOT NULL,action VARCHAR(24) NOT NULL,fromState VARCHAR(16) NULL,toState VARCHAR(16) NOT NULL,revision INT NOT NULL,actor VARCHAR(128) NOT NULL,createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,INDEX idx_order_reserve_history (additionalLoginId,id),UNIQUE KEY uq_order_reserve_revision (additionalLoginId,revision)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  const [audit]=await db.query<RowDataPacket[]>("SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='orderReserveEvents'");
  if(String(audit[0]?.ENGINE).toUpperCase()!=="INNODB")throw Error("Transactional reserve audit table is required.");
}
async function run(){
  if(!process.env.DATABASE_URL)throw Error("DATABASE_URL is required.");
  const db=await createConnection(process.env.DATABASE_URL);
  try{await migrateOrderReserve(db);console.log("[order-reserve] additive structure ready; existing data unchanged.");}
  finally{await db.end();}
}
if(process.argv[1]?.endsWith("apply-order-reserve-migration.ts"))run().catch(()=>{console.error("[order-reserve] schema verification failed; server must not start.");process.exitCode=1;});
