import { initialAccessState, type AccessState } from "thesidedoor-core/access";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import robots from "./robots";

const database = vi.hoisted(() => ({ state: null as AccessState | null }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    sidedoorState: {
      findUnique: async () => {
        if (!database.state) throw new Error("Database unavailable");
        return { state: database.state };
      },
    },
    user: { findFirst: async () => null },
  },
}));

const TURNED_AWAY = { rules: [{ userAgent: "*", disallow: ["/"] }] };

beforeEach(() => {
  vi.stubEnv("SELF_HOSTED", "false");
  database.state = {
    ...initialAccessState(),
    mode: "household",
    initializations: ["flight-finder-platform-v1"],
  };
});
afterEach(() => vi.unstubAllEnvs());

describe("robots.txt", () => {
  it("lets crawlers into a public instance and names its sitemap", async () => {
    expect(await robots()).toEqual({
      rules: [
        {
          userAgent: "*",
          allow: ["/", "/explore", "/q/"],
          disallow: ["/admin/", "/api/"],
        },
      ],
      sitemap: "https://flight-finder.org/sitemap.xml",
    });
  });

  it("turns crawlers away from an instance with a household password", async () => {
    database.state!.householdPasswordHash = "stored password hash";
    expect(await robots()).toEqual(TURNED_AWAY);
  });

  it("turns crawlers away from an instance with individual accounts", async () => {
    database.state!.mode = "individual";
    expect(await robots()).toEqual(TURNED_AWAY);
  });

  it("turns crawlers away from a self-hosted instance that has no password yet", async () => {
    vi.stubEnv("SELF_HOSTED", "true");
    expect(await robots()).toEqual(TURNED_AWAY);
  });

  it("turns crawlers away from a self-hosted instance while its database is down", async () => {
    vi.stubEnv("SELF_HOSTED", "true");
    database.state = null;
    expect(await robots()).toEqual(TURNED_AWAY);
  });

  it.each([
    { policy: "unreadable", breakIt: () => (database.state = null) },
    { policy: "uninitialized", breakIt: () => (database.state = initialAccessState()) },
  ])("reports an $policy access policy instead of closing a public site", async ({ breakIt }) => {
    breakIt();
    await expect(robots()).rejects.toThrow();
  });
});
