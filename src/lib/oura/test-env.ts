/** Env for Oura tests: an Oura deployment with made-up client values. */
export const OURA_TEST_ENV = {
  WEARABLE: "oura",
  OURA_CLIENT_ID: "ocid",
  OURA_CLIENT_SECRET: "osecret",
  OURA_REDIRECT_URI: "http://localhost:3000/auth/oura/callback",
  APP_PASSWORD_HASH: "$2b$12$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  SESSION_SECRET: "x".repeat(32),
  TOKEN_ENC_KEY: Buffer.alloc(32, 9).toString("base64"),
  CRON_SECRET: "cron-secret",
  INGEST_TOKEN: "i".repeat(32),
};
