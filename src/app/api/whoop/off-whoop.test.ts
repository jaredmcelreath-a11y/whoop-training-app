import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("@/lib/auth/session", () => ({ requireSession: vi.fn(async () => true) }));

describe("WHOOP routes on an Oura deployment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("answer 404", async () => {
    vi.stubEnv("WEARABLE", "oura");
    vi.resetModules();
    const connect = await import("./connect/route");
    const callback = await import("@/app/auth/whoop/callback/route");
    const webhook = await import("@/app/api/webhooks/whoop/route");
    expect((await connect.GET()).status).toBe(404);
    expect((await callback.GET(new NextRequest("http://localhost:3000/auth/whoop/callback?code=x&state=y"))).status).toBe(404);
    expect((await webhook.POST(new Request("http://localhost:3000/api/webhooks/whoop", { method: "POST", body: "{}" }))).status).toBe(404);
  });
});
