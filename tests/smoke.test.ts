import { beforeEach, describe, expect, it } from "vitest";
import { browser } from "wxt/browser";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { cn } from "@/lib/utils";

describe("Phase 1 scaffold smoke checks", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("merges Tailwind class names with cn()", () => {
    expect(cn("px-2 py-1", "px-4", undefined, null, { hidden: false, flex: true })).toBe(
      "py-1 px-4 flex",
    );
  });

  it("round-trips data through WXT fakeBrowser storage.local", async () => {
    const payload = { app: "open-tabtab", schemaVersion: 1 };
    await browser.storage.local.set({ "open_tabtab:smoke": payload });

    const result = await browser.storage.local.get("open_tabtab:smoke");
    expect(result["open_tabtab:smoke"]).toEqual(payload);
  });
});
