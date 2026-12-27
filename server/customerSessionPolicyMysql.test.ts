import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { createConnection, type Connection } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import jwt from "jsonwebtoken";
import type { TrpcContext } from "./_core/context";

// Only email transport and the DB getter are replaced. Issuance, policy SQL,
// authentication, transactions and expiration comparisons execute for real.
const isolated = vi.hoisted(() => ({ db: null as any, delivery: vi.fn() }));
vi.mock("./db", () => ({ getDb: async () => isolated.db }));
vi.mock("./siteAccessCodeDelivery", () => ({ deliverOwnSiteCode: isolated.delivery }));
const notices=vi.hoisted(()=>({send:vi.fn()}));
vi.mock("./_core/sendMailDirect",()=>({sendMailDirect:notices.send}));
import { ensureCustomerOtpTables, requestCustomerCode, verifyCustomerCode, redeemNewRegistrationProof,
  getVerifiedCustomerOtpSession, revokeCustomerOtpSession, checkCustomerRegistrationWait } from "./customerOtpAccess";
import { issueLoginEmailProof } from "./customerLoginEmailProof";
import { ensureRegistrationReviewSchema, registerNewCustomerForReview, approveRegistration } from "./customerRegistrationReview";
import { reconcileRegistrationReviewNotices } from "./customerRegistrationNotice";
import { migrateCustomerLoginHistory } from "./customerLoginHistorySchema";
import { requireCustomerSession } from "./customerSession";
import { canReuseCustomerSessionAfterSiteCode } from "./siteAccessCustomerContinuity";
import { customerPasswordRouter } from "./routers/customerPassword";
import { router } from "./_core/trpc";

const testUrl = process.env.CUSTOMER_SESSION_POLICY_TEST_DB_URL?.trim();
const databaseName = "h2_customer_session_policy_test";
const secret = "isolated-session-policy-mysql-secret-never-production-20261119";
const hour = 3_600_000, epoch = Date.parse("2026-11-19T12:00:00Z");
const phone = "11999990001", email = "session-policy@example.test";
const settingKey = "customer_session_hours";
let connection: Connection | undefined;
let now = epoch;
const combinedRouter = router({ customerPassword: customerPasswordRouter });
const policy = (hours: number) => ({ hours, minHours: 1, maxHours: 2160, appliesTo: "new_logins" });
const hash = (scope: string, value: string) => createHmac("sha256", secret)
  .update("customer-otp-v2:" + scope + ":" + value).digest("hex");

function safeDatabaseUrl(value: string): URL {
  const parsed = new URL(value), host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (parsed.protocol !== "mysql:" || !["127.0.0.1", "localhost", "::1", "mysql"].includes(host)
    || decodeURIComponent(parsed.pathname) !== "/" + databaseName || parsed.search || parsed.hash) {
    throw new Error("CUSTOMER_SESSION_POLICY_TEST_DB_URL must use only the isolated local h2_customer_session_policy_test database.");
  }
  return parsed;
}
async function query(statement: string, values: any[] = []): Promise<any> {
  const [result] = await connection!.query(statement, values); return result;
}
async function clock(value: number) {
  now = value; vi.setSystemTime(value);
  // One dedicated connection keeps SQL NOW() and JavaScript Date on the same
  // clock. Never change MySQL's global clock or use the production DATABASE_URL.
  await query("SET timestamp = ?", [value / 1000]);
}
function context(admin = false): TrpcContext {
  return {
    user: null,
    req: { headers: { cookie: admin ? "admin_token=" + jwt.sign({ sub: "session-policy-test", role: "admin" }, secret) : "" } } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}
const admin = () => customerPasswordRouter.createCaller(context(true));
async function issue() {
  await requestCustomerCode(phone, { headers: {}, ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } } as any);
  const code = isolated.delivery.mock.calls.at(-1)?.[1];
  expect(code).toMatch(/^\d{6}$/);
  return code as string;
}
async function login() {
  const code = await issue(), result = await verifyCustomerCode(phone, code);
  expect(result.success).toBe(true);
  if (!result.success) throw new Error("Synthetic OTP verification failed");
  return { code, token: result.token };
}
async function session(token: string) {
  const [row] = await query(`SELECT s.phone,UNIX_TIMESTAMP(s.createdAt)*1000 AS createdMs,
    UNIX_TIMESTAMP(s.expiresAt)*1000 AS passwordExpiryMs,b.expiresAt AS otpExpiryMs
    FROM customerPasswordSessions s JOIN customerOtpSessions b ON b.tokenHash=? WHERE s.token=?`,
    [hash("session", token), token]);
  return row ? { phone: row.phone, createdMs: Number(row.createdMs), passwordExpiryMs: Number(row.passwordExpiryMs), otpExpiryMs: Number(row.otpExpiryMs) } : null;
}
async function counts() {
  const result: Record<string, number> = {};
  for (const table of ["customerPasswordSessions", "customerOtpSessions", "customerLoginHistory", "customerOtpUsedProofs"]) {
    result[table] = Number((await query(`SELECT COUNT(*) AS total FROM ${table}`))[0].total);
  }
  return result;
}
async function assertLifetime(token: string, hours: number, issuedAt = now) {
  const expected = Math.floor(issuedAt / 1000) * 1000 + hours * hour;
  expect(await session(token)).toEqual({ phone, createdMs: Math.floor(issuedAt / 1000) * 1000, passwordExpiryMs: expected, otpExpiryMs: expected });
}

describe.skipIf(!testUrl)("Customer session policy — isolated MySQL and real OTP sessions", () => {
  beforeAll(async () => {
    const parsed = safeDatabaseUrl(testUrl!);
    connection = await createConnection({ host: parsed.hostname, port: Number(parsed.port || 3306),
      user: decodeURIComponent(parsed.username), password: decodeURIComponent(parsed.password), database: databaseName, timezone: "Z" });
    expect((await query("SELECT DATABASE() AS name"))[0].name).toBe(databaseName);
    isolated.db = drizzle(connection);
    for (const [name, value] of Object.entries({ JWT_SECRET: secret, H2_SITE_ACCESS_SECRET: secret, H2_CUSTOMER_OTP_V2_ENABLED: "true", RENDER: "false" })) vi.stubEnv(name, value);
    await query("DROP TRIGGER IF EXISTS session_policy_test_reject_update");
    await query("DROP TABLE IF EXISTS session_policy_test_hidden_settings");
    for (const table of ["customerLoginHistory", "customerPasswordSessions", "customerOtpSessions", "customerOtpChallenges", "customerOtpLimits", "customerOtpUsedProofs", "customerOtpRegistrationWait", "customerRegistrationNoticeOutbox", "customerRegistrationReviews", "customerRegistrationReviewConfig", "customers", "appSettings"]) await query(`DROP TABLE IF EXISTS ${table}`);
    await query("CREATE TABLE appSettings (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,`key` VARCHAR(128) NOT NULL UNIQUE,value TEXT NOT NULL,updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await query(`CREATE TABLE customers (
      id INT NOT NULL PRIMARY KEY,phone VARCHAR(32) NOT NULL,email VARCHAR(320) NOT NULL,name VARCHAR(128) NOT NULL,
      blocked INT NOT NULL DEFAULT 0,deletedAt TIMESTAMP NULL,cpf VARCHAR(32),cep VARCHAR(16),street VARCHAR(255),
      addressNumber VARCHAR(32),neighborhood VARCHAR(128),city VARCHAR(128),uf VARCHAR(2),profilePhotoUrl TEXT,
      lastAccessAt TIMESTAMP NULL,createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`);
    await query(`CREATE TABLE customerPasswordSessions (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,phone VARCHAR(32) NOT NULL,token VARCHAR(255) NOT NULL UNIQUE,
      expiresAt TIMESTAMP NOT NULL,createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,lastAccessAt TIMESTAMP NULL
    ) ENGINE=InnoDB`);
    await query(`CREATE TABLE customerLoginHistory (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,phone VARCHAR(32) NOT NULL,loginAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      ipAddress VARCHAR(64) NULL,userAgent VARCHAR(512) NULL
    ) ENGINE=InnoDB`);
    await ensureCustomerOtpTables(isolated.db);
    await ensureRegistrationReviewSchema(isolated.db);
    await migrateCustomerLoginHistory(isolated.db);
  }, 30_000);

  beforeEach(async () => {
    vi.restoreAllMocks(); vi.useFakeTimers({ toFake: ["Date"] });
    await query("SET time_zone = '+00:00'"); await clock(epoch);
    isolated.delivery.mockReset().mockResolvedValue({ channel: "smtp", messageId: "isolated-session-policy" });
    notices.send.mockReset().mockResolvedValue(undefined);
    await query("DROP TRIGGER IF EXISTS session_policy_test_reject_update");
    for (const table of ["customerLoginHistory", "customerPasswordSessions", "customerOtpSessions", "customerOtpChallenges", "customerOtpLimits", "customerOtpUsedProofs", "customerOtpRegistrationWait", "customerRegistrationNoticeOutbox", "customerRegistrationReviews", "customers", "appSettings"]) await query(`DELETE FROM ${table}`);
    await query("UPDATE customerRegistrationReviewConfig SET mode='automatico',manualSince=NULL WHERE id=1");
    await query(`INSERT INTO customers (id,phone,email,name,cpf,cep,street,addressNumber,neighborhood,city,uf,profilePhotoUrl)
      VALUES (101,?,?,'Cliente sintético','90000000175','01000000','Rua de teste','1','Teste','São Paulo','SP','https://example.test/profile.png')`, [phone, email]);
  });

  afterAll(async () => {
    if (connection) { await query("DROP TRIGGER IF EXISTS session_policy_test_reject_update"); await query("SET timestamp = 0"); }
    await connection?.end(); isolated.db = null;
    vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs();
  });

  it("persists 48 hours and both valid limits through the real admin API without changing other settings", async () => {
    expect(await admin().getSessionPolicy()).toEqual(policy(720));
    await query("INSERT INTO appSettings (`key`,value) VALUES ('unrelated_fixture','keep')");
    for (const hours of [48, 1, 720, 2160]) {
      expect(await admin().updateSessionPolicy({ hours })).toEqual(policy(hours));
      expect(await admin().getSessionPolicy()).toEqual(policy(hours));
    }
    expect(await query("SELECT value FROM appSettings WHERE `key`=?", [settingKey])).toEqual([expect.objectContaining({ value: "2160" })]);
    expect((await query("SELECT value FROM appSettings WHERE `key`='unrelated_fixture'"))[0].value).toBe("keep");
  });

  it("issues the initial 30-day duration when no policy was stored", async () => {
    const { token } = await login(); await assertLifetime(token, 720);
    expect(await query("SELECT * FROM appSettings")).toHaveLength(0);
  });

  it("enforces the 90-day upper duration and expires at its exact deadline", async () => {
    await admin().updateSessionPolicy({ hours: 2160 });
    const { token } = await login();
    await assertLifetime(token, 2160);
    await clock(epoch + 2160 * hour - 1);
    expect(await getVerifiedCustomerOtpSession(isolated.db, token)).toMatchObject({ phone });
    await clock(epoch + 2160 * hour);
    expect(await getVerifiedCustomerOtpSession(isolated.db, token)).toBeNull();
  });

  it("uses 24 hours for an invalid historical value without overwriting that setting", async () => {
    await query("INSERT INTO appSettings (`key`,value) VALUES (?, 'bad legacy setting')", [settingKey]);
    expect(await admin().getSessionPolicy()).toEqual(policy(24));
    const { token } = await login(); await assertLifetime(token, 24);
    expect((await query("SELECT value FROM appSettings WHERE `key`=?", [settingKey]))[0].value).toBe("bad legacy setting");
  });

  it("issues identical 48-hour expirations in both tables and still consumes the OTP once", async () => {
    await admin().updateSessionPolicy({ hours: 48 });
    const { code, token } = await login(); await assertLifetime(token, 48);
    expect(isolated.delivery.mock.calls[0]).toEqual([email, code, "customer-login"]);
    expect((await verifyCustomerCode(phone, code)).success).toBe(false);
    expect(await counts()).toEqual({ customerPasswordSessions: 1, customerOtpSessions: 1, customerLoginHistory: 1, customerOtpUsedProofs: 0 });
  });

  it("applies the same duration to an approved registration proof and refuses its replay", async () => {
    await admin().updateSessionPolicy({ hours: 48 });
    const proof = issueLoginEmailProof(phone, email), result = await redeemNewRegistrationProof(phone, proof);
    expect(result.success).toBe(true); if (!result.success) throw new Error("Synthetic registration was not approved");
    await assertLifetime(result.token, 48);
    await expect(redeemNewRegistrationProof(phone, proof)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(await counts()).toEqual({ customerPasswordSessions: 1, customerOtpSessions: 1, customerLoginHistory: 1, customerOtpUsedProofs: 1 });
    expect(isolated.delivery).not.toHaveBeenCalled();
  });

  it("stores the same absolute expiry at millisecond input precision and in a non-UTC SQL session", async () => {
    await admin().updateSessionPolicy({ hours: 48 });
    await query("SET time_zone = '-03:00'"); await clock(epoch + 789);
    const { token } = await login(); await assertLifetime(token, 48);
    const verified = await getVerifiedCustomerOtpSession(isolated.db, token);
    expect(Number(verified?.sessionExpiresAtMs)).toBe(epoch + 48 * hour);
    expect(Number(verified?.bindingExpires)).toBe(epoch + 48 * hour);
  });

  it("expires at exactly 48 hours using both the SQL and JavaScript clocks", async () => {
    await admin().updateSessionPolicy({ hours: 48 });
    const { token } = await login();
    await clock(epoch + 48 * hour - 1);
    expect(await getVerifiedCustomerOtpSession(isolated.db, token)).toMatchObject({ phone });
    await expect(requireCustomerSession(token, phone)).resolves.toEqual({ phone });
    await clock(epoch + 48 * hour);
    expect(await getVerifiedCustomerOtpSession(isolated.db, token)).toBeNull();
    expect(await combinedRouter.createCaller(context()).customerPassword.checkSession({ token })).toMatchObject({ valid: false, reason: "expired" });
    await expect(requireCustomerSession(token, phone)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("reuses only a live OTP customer session with the same verified site email, without extending it", async () => {
    await admin().updateSessionPolicy({ hours: 48 });
    const { token }=await login();
    const before=await session(token);
    await clock(epoch+25*hour);
    expect(await canReuseCustomerSessionAfterSiteCode(isolated.db,token,email)).toBe(true);
    expect(await canReuseCustomerSessionAfterSiteCode(isolated.db,token,"other@example.test")).toBe(false);
    expect(await canReuseCustomerSessionAfterSiteCode(isolated.db,"invalid",email)).toBe(false);
    expect(await session(token)).toEqual(before);
    await clock(epoch+48*hour);
    expect(await canReuseCustomerSessionAfterSiteCode(isolated.db,token,email)).toBe(false);
  });
  it("does not reuse a blocked or revoked customer token even when the email matches",async()=>{
    const {token}=await login();
    await query("UPDATE customers SET blocked=1 WHERE id=101");
    expect(await canReuseCustomerSessionAfterSiteCode(isolated.db,token,email)).toBe(false);
    await query("UPDATE customers SET blocked=0 WHERE id=101");
    await revokeCustomerOtpSession(isolated.db,token);
    expect(await canReuseCustomerSessionAfterSiteCode(isolated.db,token,email)).toBe(false);
  });
  it("validates passive focus checks without extending the session; renews only on explicit request", async () => {
    await admin().updateSessionPolicy({hours:48});
    const {token}=await login();
    const before=await session(token),caller=combinedRouter.createCaller(context()).customerPassword;
    for(const offset of [hour,24*hour,47*hour]){
      await clock(epoch+offset);
      expect(await caller.checkSession({token,renew:false})).toMatchObject({valid:true,phone});
      expect(await session(token)).toEqual(before);
    }
    expect(await caller.checkSession({token,renew:true})).toMatchObject({valid:true,phone});
    expect((await session(token))?.otpExpiryMs).toBe(epoch+95*hour);
    await clock(epoch+95*hour);
    expect(await caller.checkSession({token,renew:false})).toMatchObject({valid:false});
    expect(await caller.checkSession({token,renew:true})).toMatchObject({valid:false});
  });

  it("a temporary customer continuity lookup outage is propagated, not mistaken for invalidity",async()=>{
    const {token}=await login();
    const before=await session(token);
    const unavailable={execute:async()=>{throw new Error("synthetic lookup outage");}};
    await expect(canReuseCustomerSessionAfterSiteCode(unavailable,token,email)).rejects.toThrow();
    expect(await session(token)).toEqual(before);
    expect(await canReuseCustomerSessionAfterSiteCode(isolated.db,token,email)).toBe(true);
  });

  it("renews both expirations on valid checkSession without creating a new login", async () => {
    await admin().updateSessionPolicy({ hours: 48 }); const { token } = await login();
    const before = await session(token), caller = combinedRouter.createCaller(context());
    for (const offset of [hour / 4, hour, 47 * hour, 90 * hour]) {
      await clock(epoch + offset);
      expect(await caller.customerPassword.checkSession({ token })).toMatchObject({ valid: true, phone, source: "customer" });
      const current = await session(token);
      const deadline = offset < hour ? before!.otpExpiryMs : epoch + offset + 48 * hour;
      expect(current).toEqual({ ...before, passwordExpiryMs: deadline, otpExpiryMs: deadline });
    }
    expect((await counts()).customerLoginHistory).toBe(1);
    expect(isolated.delivery).toHaveBeenCalledTimes(1);
    await clock(epoch + 138 * hour);
    expect(await caller.customerPassword.checkSession({ token })).toMatchObject({ valid: false });
  });

  it("renews even a one-hour inactivity policy and does not resurrect a logged-out token", async () => {
    await admin().updateSessionPolicy({ hours: 1 }); const { token } = await login();
    const caller = combinedRouter.createCaller(context()).customerPassword;
    await clock(epoch + hour / 2);
    expect(await caller.checkSession({ token })).toMatchObject({ valid: true });
    expect((await session(token))?.otpExpiryMs).toBe(epoch + 1.5 * hour);
    await caller.logout({ token });
    expect(await caller.checkSession({ token })).toMatchObject({ valid: false });
    expect(await session(token)).toBeNull();
  });

  it("rejects blocked customers without extending either expiry", async () => {
    const { token } = await login();
    const before = await session(token);
    await clock(epoch + 2 * hour);
    await query("UPDATE customers SET blocked=1 WHERE id=101");
    expect(await combinedRouter.createCaller(context()).customerPassword.checkSession({ token })).toMatchObject({ valid: false });
    expect(await session(token)).toEqual(before);
  });

  it("increases only future sessions and never resurrects the old 24-hour token", async () => {
    await admin().updateSessionPolicy({ hours: 24 });
    const first = await login(); await assertLifetime(first.token, 24);
    const firstSnapshot = await session(first.token);
    await clock(epoch + 2 * hour); await admin().updateSessionPolicy({ hours: 48 });
    expect(await session(first.token)).toEqual(firstSnapshot);
    const second = await login(); await assertLifetime(second.token, 48);
    await clock(epoch + 24 * hour);
    expect(await getVerifiedCustomerOtpSession(isolated.db, first.token)).toBeNull();
    expect(await getVerifiedCustomerOtpSession(isolated.db, second.token)).toMatchObject({ phone });
    await admin().updateSessionPolicy({ hours: 720 });
    expect(await getVerifiedCustomerOtpSession(isolated.db, first.token)).toBeNull();
  });

  it("reduces only future sessions while preserving the expiry of an already open 48-hour session", async () => {
    await admin().updateSessionPolicy({ hours: 48 }); const first = await login();
    const firstSnapshot = await session(first.token);
    await clock(epoch + 2 * hour); await admin().updateSessionPolicy({ hours: 1 });
    const second = await login(); await assertLifetime(second.token, 1);
    expect(await session(first.token)).toEqual(firstSnapshot);
    await clock(epoch + 4 * hour);
    expect(await getVerifiedCustomerOtpSession(isolated.db, first.token)).toMatchObject({ phone });
    expect(await getVerifiedCustomerOtpSession(isolated.db, second.token)).toBeNull();
  });

  it("does not restore a revoked token when the administrator increases the duration", async () => {
    const { token } = await login(); await revokeCustomerOtpSession(isolated.db, token);
    await admin().updateSessionPolicy({ hours: 720 });
    expect(await getVerifiedCustomerOtpSession(isolated.db, token)).toBeNull();
    expect(await session(token)).toBeNull();
    expect((await counts()).customerPasswordSessions).toBe(0);
    expect((await counts()).customerOtpSessions).toBe(0);
  });

  it("refuses a token if either of its durable expiration records is expired", async () => {
    await admin().updateSessionPolicy({ hours: 48 }); const { token } = await login();
    await query("UPDATE customerPasswordSessions SET expiresAt=FROM_UNIXTIME(?) WHERE token=?", [(epoch - 1000) / 1000, token]);
    expect(await getVerifiedCustomerOtpSession(isolated.db, token)).toBeNull();
    await query("UPDATE customerPasswordSessions SET expiresAt=FROM_UNIXTIME(?) WHERE token=?", [(epoch + 48 * hour) / 1000, token]);
    await query("UPDATE customerOtpSessions SET expiresAt=? WHERE tokenHash=?", [epoch - 1, hash("session", token)]);
    expect(await getVerifiedCustomerOtpSession(isolated.db, token)).toBeNull();
  });

  it("rolls back OTP consumption and session writes when reading the policy inside issuance fails", async () => {
    await admin().updateSessionPolicy({ hours: 48 }); const code = await issue();
    await query("RENAME TABLE appSettings TO session_policy_test_hidden_settings");
    try {
      await expect(verifyCustomerCode(phone, code)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
      expect(await counts()).toEqual({ customerPasswordSessions: 0, customerOtpSessions: 0, customerLoginHistory: 0, customerOtpUsedProofs: 0 });
      const [challenge] = await query("SELECT usedAt,attempts,codeDigest FROM customerOtpChallenges");
      expect(challenge.usedAt).toBeNull(); expect(Number(challenge.attempts)).toBe(0); expect(challenge.codeDigest).toMatch(/^[a-f0-9]{64}$/);
    } finally { await query("RENAME TABLE session_policy_test_hidden_settings TO appSettings"); }
    const result = await verifyCustomerCode(phone, code);
    expect(result.success).toBe(true); if (!result.success) throw new Error("The rolled-back code was not reusable");
    await assertLifetime(result.token, 48);
  });

  it("rolls back registration-proof consumption if the policy cannot be read", async () => {
    const proof = issueLoginEmailProof(phone, email);
    await query("RENAME TABLE appSettings TO session_policy_test_hidden_settings");
    try {
      await expect(redeemNewRegistrationProof(phone, proof)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
      expect(await counts()).toEqual({ customerPasswordSessions: 0, customerOtpSessions: 0, customerLoginHistory: 0, customerOtpUsedProofs: 0 });
    } finally { await query("RENAME TABLE session_policy_test_hidden_settings TO appSettings"); }
    const result = await redeemNewRegistrationProof(phone, proof);
    expect(result.success).toBe(true); if (!result.success) throw new Error("The rolled-back proof was not reusable");
    await assertLifetime(result.token, 720);
  });

  it("consumes a new registration proof once, denies normal sessions while pending, and promotes the same token without extending the original deadline",async()=>{
    await admin().updateSessionPolicy({hours:48});
    await query("UPDATE customerRegistrationReviewConfig SET mode='manual',manualSince=NOW() WHERE id=1");
    expect(await registerNewCustomerForReview(101)).toBe("pending");
    const proof=issueLoginEmailProof(phone,email);
    const result=await redeemNewRegistrationProof(phone,proof);
    expect(result).toMatchObject({success:true,pendingApproval:true});
    if(!result.success)throw new Error("waiting issuance failed");
    const token=result.token;
    expect(await session(token)).toBeNull();
    expect(await getVerifiedCustomerOtpSession(isolated.db,token)).toBeNull();
    await expect(requireCustomerSession(token,phone)).rejects.toMatchObject({code:"UNAUTHORIZED"});
    await expect(redeemNewRegistrationProof(phone,proof)).rejects.toMatchObject({code:"UNAUTHORIZED"});
    const caller=combinedRouter.createCaller(context()).customerPassword;
    await clock(epoch+12*hour);
    expect(await caller.checkRegistrationWait({token})).toEqual({status:"pending",expiresAt:epoch+48*hour});
    expect(await caller.checkRegistrationWait({token})).toEqual({status:"pending",expiresAt:epoch+48*hour});
    expect(await caller.checkSession({token})).toMatchObject({valid:false});
    expect((await counts()).customerLoginHistory).toBe(0);
    await approveRegistration(101);
    expect(await caller.checkRegistrationWait({token})).toMatchObject({status:"approved",phone});
    await assertLifetime(token,48,epoch);
    expect(await caller.checkRegistrationWait({token})).toMatchObject({status:"approved",phone});
    expect((await counts()).customerLoginHistory).toBe(1);
    await expect(requireCustomerSession(token,phone)).resolves.toEqual({phone});
    await caller.logout({token});
    expect(await caller.checkRegistrationWait({token})).toEqual({status:"invalid"});
  });

  it("accepts a pending customer's valid login code once and expires at the original deadline even after approval",async()=>{
    await admin().updateSessionPolicy({hours:1});
    await query("UPDATE customerRegistrationReviewConfig SET mode='manual',manualSince=NOW() WHERE id=1");
    await registerNewCustomerForReview(101);
    const code=await issue(), result=await verifyCustomerCode(phone,code);
    expect(result).toMatchObject({success:true,pendingApproval:true});
    if(!result.success)throw new Error("waiting issuance failed");
    expect((await verifyCustomerCode(phone,code)).success).toBe(false);
    await clock(epoch+hour-1);
    expect(await checkCustomerRegistrationWait(result.token)).toEqual({status:"pending",expiresAt:epoch+hour});
    await clock(epoch+hour);
    await approveRegistration(101);
    expect(await checkCustomerRegistrationWait(result.token)).toEqual({status:"invalid"});
    expect(await session(result.token)).toBeNull();
  });

  it.each(["blocked","deletedAt","email","logout"])("rejects waiting credentials after %s",async(kind)=>{
    await query("UPDATE customerRegistrationReviewConfig SET mode='manual',manualSince=NOW() WHERE id=1");
    await registerNewCustomerForReview(101);
    const result=await redeemNewRegistrationProof(phone,issueLoginEmailProof(phone,email));
    if(!result.success)throw new Error("waiting issuance failed");
    if(kind==="blocked")await query("UPDATE customers SET blocked=1 WHERE id=101");
    else if(kind==="deletedAt")await query("UPDATE customers SET deletedAt=NOW() WHERE id=101");
    else if(kind==="email")await query("UPDATE customers SET email='changed@example.test' WHERE id=101");
    else await revokeCustomerOtpSession(isolated.db,result.token);
    expect(await checkCustomerRegistrationWait(result.token)).toEqual({status:"invalid"});
    expect(await session(result.token)).toBeNull();
  });

  it("queues a single review notice, retries a failed provider, and does not enqueue on status checks",async()=>{
    await query("UPDATE customerRegistrationReviewConfig SET mode='manual',manualSince=NOW() WHERE id=1");
    await query("INSERT INTO appSettings (\`key\`,value) VALUES ('contact_email','admin@example.test')");
    await registerNewCustomerForReview(101);
    await registerNewCustomerForReview(101);
    const result=await redeemNewRegistrationProof(phone,issueLoginEmailProof(phone,email));
    if(!result.success)throw new Error("waiting issuance failed");
    await checkCustomerRegistrationWait(result.token);
    await checkCustomerRegistrationWait(result.token);
    expect(await query("SELECT customerId FROM customerRegistrationNoticeOutbox")).toHaveLength(1);
    notices.send.mockRejectedValueOnce(new Error("synthetic transport unavailable"));
    await reconcileRegistrationReviewNotices(isolated.db);
    expect((await query("SELECT state FROM customerRegistrationNoticeOutbox"))[0].state).toBe("retry");
    await reconcileRegistrationReviewNotices(isolated.db);
    expect(notices.send).toHaveBeenCalledTimes(1);
    await clock(epoch+5*60_000);
    await reconcileRegistrationReviewNotices(isolated.db);
    await reconcileRegistrationReviewNotices(isolated.db);
    expect(notices.send).toHaveBeenCalledTimes(2);
    expect(notices.send.mock.calls[1][0]).toMatchObject({to:"admin@example.test",subject:"H2 COLOMBIANO - NOVO CADASTRO EM ANÁLISE"});
    expect(notices.send.mock.calls[1][0].html).toContain("https://h2colombiano.com/admin/customers");
    expect((await query("SELECT state FROM customerRegistrationNoticeOutbox"))[0].state).toBe("accepted");
  });

  it("keeps the saved value when MySQL rejects an administrative update", async () => {
    await admin().updateSessionPolicy({ hours: 24 });
    await query(`CREATE TRIGGER session_policy_test_reject_update BEFORE UPDATE ON appSettings
      FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='isolated policy write failure'`);
    await expect(admin().updateSessionPolicy({ hours: 48 })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(await admin().getSessionPolicy()).toEqual(policy(24));
  });
});
