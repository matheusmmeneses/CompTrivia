import { afterEach, describe, expect, it } from "vitest";
import { isHttps, siteOrigin, siteUrl } from "@/lib/server/site";

const behindProxy = new Request("http://localhost:3000/api/auth/google");

afterEach(() => {
  delete process.env.PUBLIC_URL;
});

describe("site origin", () => {
  it("uses the request address when PUBLIC_URL is not set (npm run dev)", () => {
    expect(siteOrigin(behindProxy)).toBe("http://localhost:3000");
    expect(isHttps(behindProxy)).toBe(false);
  });

  it("uses PUBLIC_URL behind a proxy: redirects and Secure cookies follow the real domain", () => {
    process.env.PUBLIC_URL = "https://comptrivia.example/";
    expect(siteOrigin(behindProxy)).toBe("https://comptrivia.example");
    expect(siteUrl(behindProxy, "/?account=signed_in").toString()).toBe("https://comptrivia.example/?account=signed_in");
    expect(isHttps(behindProxy)).toBe(true);
  });
});
