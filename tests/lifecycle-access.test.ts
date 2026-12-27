import { describe, expect, it } from "vitest";
import { canAccessLifecycleWorkbench } from "@/lib/lifecycle-access";

const allowedEnvironment = {
  NODE_ENV: "development",
  ECOCOIN_LIFECYCLE_POC: "1",
};

describe("local lifecycle workbench request fence", () => {
  it("requires the exact development opt-in and loopback dev authority", () => {
    expect(canAccessLifecycleWorkbench(allowedEnvironment, "127.0.0.1:3210")).toBe(true);
    expect(canAccessLifecycleWorkbench({ ...allowedEnvironment, NODE_ENV: "test" }, "127.0.0.1:3210")).toBe(false);
    expect(canAccessLifecycleWorkbench({ ...allowedEnvironment, NODE_ENV: "production" }, "127.0.0.1:3210")).toBe(false);
    expect(canAccessLifecycleWorkbench(allowedEnvironment, "localhost:3210")).toBe(false);
    expect(canAccessLifecycleWorkbench(allowedEnvironment, "0.0.0.0:3210")).toBe(false);
    expect(canAccessLifecycleWorkbench(allowedEnvironment, null)).toBe(false);
  });

  it("rejects deployment and preview environments even with forced development settings", () => {
    expect(canAccessLifecycleWorkbench({ ...allowedEnvironment, VERCEL: "1" }, "127.0.0.1:3210")).toBe(false);
    expect(canAccessLifecycleWorkbench({ ...allowedEnvironment, VERCEL_ENV: "preview" }, "127.0.0.1:3210")).toBe(false);
    expect(canAccessLifecycleWorkbench({ ...allowedEnvironment, VERCEL_ENV: "production" }, "127.0.0.1:3210")).toBe(false);
    expect(canAccessLifecycleWorkbench({ NODE_ENV: "development", ECOCOIN_LIFECYCLE_POC: "0" }, "127.0.0.1:3210")).toBe(false);
  });
});
