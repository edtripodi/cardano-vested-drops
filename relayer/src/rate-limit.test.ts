import { describe, expect, it } from "vitest";

import { RateLimiter, clientAddress } from "./rate-limit.js";

describe("RateLimiter", () => {
  it("lets a client make its quota in a minute and refuses the next request", () => {
    let now = 1_000;
    const limiter = new RateLimiter(3, () => now, 100);
    for (let i = 0; i < 3; i++) expect(limiter.check("a")).toEqual({ allowed: true });
    expect(limiter.check("a")).toEqual({ allowed: false, retryAfterSeconds: 60 });
    now += 20_500;
    expect(limiter.check("a")).toEqual({ allowed: false, retryAfterSeconds: 40 });
  });

  it("accepts the client again when the minute is over", () => {
    let now = 0;
    const limiter = new RateLimiter(1, () => now, 100);
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(false);
    now = 59_999;
    expect(limiter.check("a").allowed).toBe(false);
    now = 60_000;
    expect(limiter.check("a").allowed).toBe(true);
  });

  it("counts each client on its own", () => {
    const limiter = new RateLimiter(1, () => 0, 100);
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("b").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(false);
  });

  it("does not grow without bound: it forgets expired clients first, then the oldest", () => {
    let now = 0;
    const limiter = new RateLimiter(5, () => now, 3);
    for (const id of ["a", "b", "c"]) limiter.check(id);
    now = 60_000;
    limiter.check("d");
    expect(limiter.size).toBe(1);
    for (const id of ["e", "f", "g", "h"]) limiter.check(id);
    expect(limiter.size).toBe(3);
  });

  it("keeps counting a client the table did not have to evict", () => {
    const limiter = new RateLimiter(1, () => 0, 2);
    limiter.check("a");
    limiter.check("b");
    limiter.check("c");
    expect(limiter.check("c").allowed).toBe(false);
  });
});

describe("clientAddress", () => {
  it("is the address of the socket, and ignores X-Forwarded-For, unless a proxy is trusted", () => {
    expect(clientAddress("10.0.0.9", "1.2.3.4", false)).toBe("10.0.0.9");
    expect(clientAddress("10.0.0.9", undefined, false)).toBe("10.0.0.9");
  });

  it("takes the last value of X-Forwarded-For behind a trusted proxy: the one the proxy added", () => {
    expect(clientAddress("10.0.0.9", "6.6.6.6, 1.2.3.4", true)).toBe("1.2.3.4");
    expect(clientAddress("10.0.0.9", " 1.2.3.4 ", true)).toBe("1.2.3.4");
  });

  it("falls back to the socket when a trusted proxy sent nothing usable", () => {
    expect(clientAddress("10.0.0.9", undefined, true)).toBe("10.0.0.9");
    expect(clientAddress("10.0.0.9", " , ", true)).toBe("10.0.0.9");
  });
});
