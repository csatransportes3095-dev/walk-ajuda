import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";

const CHUNK=256*1024;
const MAX_BYTES=15*1024*1024;
const MAX_UNRESERVED=120*1024*1024;
type Meta={byte_length:number|string;etag:string;mime_type:string;owner_id:number};
const digest=(body:Buffer)=>"db-sha256-"+createHash("sha256").update(body).digest("hex");
export function isValidraDatabaseEtag(etag:string){return /^db-sha256-[a-f0-9]{64}$/.test(etag);}
export async function ensureValidraPrivateDatabaseStorage(){
  const db=await getDb();
  if(!db)throw new Error("validra_document_storage_unavailable");
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_private_objects (
    file_key VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    owner_id INT NOT NULL, byte_length INT UNSIGNED NOT NULL, etag VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    mime_type VARCHAR(128) NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY validra_private_owner(owner_id)
  ) ENGINE=InnoDB`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_private_chunks (
    file_key VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    chunk_index INT UNSIGNED NOT NULL, payload MEDIUMBLOB NOT NULL,
    PRIMARY KEY(file_key,chunk_index),
    CONSTRAINT validra_private_chunk_object FOREIGN KEY(file_key) REFERENCES validra_private_objects(file_key) ON DELETE CASCADE
  ) ENGINE=InnoDB`);
  return db;
}
/** Private database backend, never a public bucket. Each upload is immutable,
 * atomic and capped; unreserved uploads have an owner-scoped storage quota. */
export async function putValidraDatabaseObject(key:string,body:Buffer,mimeType:string,ownerId:number){
  if(!Number.isSafeInteger(ownerId)||ownerId<=0||!body.length||body.length>MAX_BYTES)throw new Error("validra_invalid_document");
  const db=await ensureValidraPrivateDatabaseStorage();
  const etag=digest(body);
  await db.transaction(async tx=>{
    const [owners]=await tx.execute(sql`SELECT id FROM customers WHERE id=${ownerId} AND blocked=0 AND deletedAt IS NULL FOR UPDATE`);
    if(!(owners as unknown[]).length)throw new Error("validra_customer_mismatch");
    const [quota]=await tx.execute(sql`SELECT COALESCE(SUM(o.byte_length),0) AS total FROM validra_private_objects o
      LEFT JOIN validra_document_uploads d ON d.file_key=o.file_key
      WHERE o.owner_id=${ownerId} AND d.reserved_external_id IS NULL`);
    if(Number((quota as unknown as Array<{total:number|string}>)[0]?.total??0)+body.length>MAX_UNRESERVED)throw new Error("validra_document_quota");
    await tx.execute(sql`INSERT INTO validra_private_objects(file_key,owner_id,byte_length,etag,mime_type)
      VALUES(${key},${ownerId},${body.length},${etag},${mimeType})`);
    for(let offset=0,i=0;offset<body.length;offset+=CHUNK,i++){
      await tx.execute(sql`INSERT INTO validra_private_chunks(file_key,chunk_index,payload)
        VALUES(${key},${i},${body.subarray(offset,offset+CHUNK)})`);
    }
  },{isolationLevel:"read committed"});
}
export async function headValidraDatabaseObject(key:string){
  const db=await ensureValidraPrivateDatabaseStorage();
  const [rows]=await db.execute(sql`SELECT o.byte_length,o.etag,COUNT(c.chunk_index) AS chunks,COALESCE(SUM(OCTET_LENGTH(c.payload)),0) AS stored_bytes
    FROM validra_private_objects o LEFT JOIN validra_private_chunks c ON c.file_key=o.file_key
    WHERE o.file_key=${key} GROUP BY o.file_key,o.byte_length,o.etag`);
  const row=(rows as unknown as Array<{byte_length:number|string;etag:string;chunks:number|string;stored_bytes:number|string}>)[0];
  if(!row)return null;
  const length=Number(row.byte_length);
  if(!Number.isSafeInteger(length)||length<1||length>MAX_BYTES||Number(row.stored_bytes)!==length||Number(row.chunks)!==Math.ceil(length/CHUNK)||!isValidraDatabaseEtag(row.etag))throw new Error("validra_document_storage_unavailable");
  return {httpStatus:200,contentLength:length,etag:row.etag};
}
/** Only called after the existing registry/session authorization check. */
export async function getValidraDatabaseObject(key:string,expected:{etag:string;byteLength:number;mimeType:string}){
  const db=await ensureValidraPrivateDatabaseStorage();
  const [rows]=await db.execute(sql`SELECT byte_length,etag,mime_type,owner_id FROM validra_private_objects WHERE file_key=${key}`);
  const row=(rows as unknown as Meta[])[0];
  if(!row||Number(row.byte_length)!==expected.byteLength||row.etag!==expected.etag||row.mime_type!==expected.mimeType||!isValidraDatabaseEtag(row.etag)||expected.byteLength<1||expected.byteLength>MAX_BYTES)
    throw new Error("validra_document_storage_unavailable");
  const [parts]=await db.execute(sql`SELECT chunk_index,payload FROM validra_private_chunks WHERE file_key=${key} ORDER BY chunk_index`);
  const chunks=parts as unknown as Array<{chunk_index:number;payload:Buffer}>;
  if(chunks.length!==Math.ceil(expected.byteLength/CHUNK)||chunks.some((c,i)=>Number(c.chunk_index)!==i||!Buffer.isBuffer(c.payload)||c.payload.length!==Math.min(CHUNK,expected.byteLength-i*CHUNK)))throw new Error("validra_document_storage_unavailable");
  const result=Buffer.concat(chunks.map(c=>c.payload));
  if(result.length!==expected.byteLength||digest(result)!==expected.etag)throw new Error("validra_document_storage_unavailable");
  return result;
}
