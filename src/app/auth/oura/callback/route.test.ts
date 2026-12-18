import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "oura_state" ? { name, value: "STATE" } : undefined),
  }),
}));
vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn(async () => true) }));
vi.mock("@/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/oura/connection", () => ({ saveOuraConnection: vi.fn() }));
vi.mock("@/lib/oura/oauth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/oura/oauth")>()),
  exchangeOuraCode: vi.fn(),
}));

import { saveOuraConnection } from "@/lib/oura/connection";
import { exchangeOuraCode } from "@/lib/oura/oauth";
import { GET } from "./route";

const url = (q: string) => new NextRequest(`http://localhost:3000/auth/oura/callback?${q}`);
const TOKENS = { accessToken: "AT", refreshToken: "RT", expiresAt: new Date("2027-01-17T00:00:00Z"), scope: "s" };

describe("GET /auth/oura/callback", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.mocked(exchangeOuraCode).mockReset();
    vi.mocked(saveOuraConnection).mockReset();
    vi.unstubAllGlobals();
  });

  it("rejects a state mismatch", async () => {
    const res = await GET(url("state=OTHER&code=abc"));
    expect(res.status).toBe(400);
    expect(saveOuraConnection).not.toHaveBeenCalled();
  });

  it("saves the tokens and goes home, clearing the state cookie", async () => {
    vi.mocked(exchangeOuraCode).mockResolvedValue(TOKENS);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "oura-user-1" }), { status: 200 })));
    const res = await GET(url("state=STATE&code=abc"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/?connected=1");
    expect(vi.mocked(saveOuraConnection).mock.calls[0].slice(1)).toEqual([TOKENS, "oura-user-1"]);
    expect(res.headers.get("set-cookie")).toMatch(/oura_state=;/);
  });

  it("a thrown error returns a generic 502", async () => {
    vi.mocked(exchangeOuraCode).mockRejectedValue(new Error("secret internal detail"));
    const res = await GET(url("state=STATE&code=abc"));
    expect(res.status).toBe(502);
    expect(await res.text()).toBe("Oura connect failed");
  });
});
