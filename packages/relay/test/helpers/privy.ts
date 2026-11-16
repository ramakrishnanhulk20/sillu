import { exportJWK, exportSPKI, generateKeyPair, SignJWT, type CryptoKey, type JWK, type JWTPayload } from "jose";
import type { Address } from "viem";

/** A stand-in for Privy: its own ES256 key pair, a key list, and tokens shaped like Privy's. */
export interface FakePrivy {
  appId: string;
  kid: string;
  jwks: { keys: JWK[] };
  pem: string;
  privateKey: CryptoKey;
}

export async function fakePrivy(appId: string, kid = "privy-test-key"): Promise<FakePrivy> {
  const { publicKey, privateKey } = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: "ES256", use: "sig" };
  return { appId, kid, jwks: { keys: [jwk] }, pem: await exportSPKI(publicKey), privateKey };
}

export interface TokenOptions {
  sub?: string;
  idSub?: string;
  wallets?: Address[];
  linkedAccounts?: unknown;
  audience?: string;
  issuer?: string;
  expiresIn?: string | number;
  signWith?: CryptoKey;
  /** Signs only the access token with this key; the identity token stays genuine. */
  accessSignWith?: CryptoKey;
  kid?: string;
  header?: Record<string, unknown>;
}

async function sign(p: FakePrivy, claims: JWTPayload, o: TokenOptions): Promise<string> {
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: "ES256", typ: "JWT", kid: o.kid ?? p.kid, ...o.header })
    .setIssuer(o.issuer ?? "privy.io")
    .setAudience(o.audience ?? p.appId)
    .setSubject(claims.sub as string)
    .setIssuedAt();
  if (typeof o.expiresIn === "number") jwt.setExpirationTime(o.expiresIn);
  else jwt.setExpirationTime(o.expiresIn ?? "1h");
  return jwt.sign(o.signWith ?? p.privateKey);
}

/** An access token and an identity token for one user, with any field overridden. */
export async function tokens(p: FakePrivy, o: TokenOptions = {}): Promise<{ access: string; identity: string }> {
  const sub = o.sub ?? "did:privy:learner-1";
  const linked =
    o.linkedAccounts ??
    JSON.stringify(
      (o.wallets ?? []).map((address) => ({
        type: "wallet",
        address,
        chain_type: "ethereum",
        wallet_client_type: "privy",
        connector_type: "embedded",
      })),
    );
  const access = await sign(p, { sub, sid: "session-1", app_client_id: "root" }, o.accessSignWith ? { ...o, signWith: o.accessSignWith } : o);
  const identity = await sign(p, { sub: o.idSub ?? sub, linked_accounts: linked as string }, o);
  return { access, identity };
}
