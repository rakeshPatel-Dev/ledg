import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceUnavailableError } from "../../common/errors/index.js";
import {
  createLiveToken,
  configuredLiveModel,
  isVoiceLiveEnabled,
} from "./live-token.js";

function tokenResponse(name = "tokens/abc123") {
  return new Response(JSON.stringify({ name }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("voice live token", () => {
  beforeEach(() => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("VOICE_LIVE", "");
    vi.stubEnv("GEMINI_LIVE_MODEL", "");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("issues a single-use token with a short session window", async () => {
    const fetchMock = vi.fn(async () => tokenResponse());
    vi.stubGlobal("fetch", fetchMock);

    const token = await createLiveToken();

    expect(token).toMatchObject({ model: "gemini-3.8-live" });
    expect(token.token).toBe("tokens/abc123");

    const startedAt = Date.parse(token.expiresAt);
    expect(startedAt).toBeGreaterThan(Date.now() + 9 * 60_000);
    expect(startedAt).toBeLessThanOrEqual(Date.now() + 10 * 60_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/auth_tokens");
    expect(new Headers(init.headers).get("x-goog-api-key")).toBe("test-key");

    const body = JSON.parse(String(init.body));
    expect(body.uses).toBe(1);
    expect(body.expireTime).toBe(token.expiresAt);
    expect(Date.parse(body.newSessionExpireTime)).toBeLessThan(
      Date.parse(body.expireTime)
    );
  });

  it("returns 503 without calling Google when the key is missing", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(createLiveToken()).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 503 when the feature is switched off", async () => {
    vi.stubEnv("VOICE_LIVE", "off");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(createLiveToken()).rejects.toMatchObject({ statusCode: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([429, 500])("maps Google %i to 503", async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status }))
    );

    await expect(createLiveToken()).rejects.toMatchObject({ statusCode: 503 });
  });

  it("maps a network failure to 503", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect timeout");
      })
    );

    await expect(createLiveToken()).rejects.toMatchObject({ statusCode: 503 });
  });

  it("maps a malformed response to 503", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }))
    );

    await expect(createLiveToken()).rejects.toMatchObject({ statusCode: 503 });
  });

  it("honours a model override but rejects unsafe values", () => {
    vi.stubEnv("GEMINI_LIVE_MODEL", "gemini-3.1-flash-live-preview");
    expect(configuredLiveModel()).toBe("gemini-3.1-flash-live-preview");

    vi.stubEnv("GEMINI_LIVE_MODEL", "bad model/../path");
    expect(configuredLiveModel()).toBe("gemini-3.8-live");

    expect(isVoiceLiveEnabled()).toBe(true);
    vi.stubEnv("VOICE_LIVE", "off");
    expect(isVoiceLiveEnabled()).toBe(false);
  });
});
