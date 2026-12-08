import { describe, expect, it } from "vitest";
import { NO_FILTERS } from "../src/store";
import { parsePersistedWorkspace, serializePersistedWorkspace, type PersistedWorkspace } from "../src/lib/persist";

const state: PersistedWorkspace = {
  version: 1,
  repo: {
    id: "0123456789ab",
    url: "https://github.com/12errh/zen-proxy",
    owner: "12errh",
    name: "zen-proxy",
    status: "ready",
    defaultBranch: "main",
    commitCount: 128,
  },
  view: "modules",
  sha: "5b6d909cbdc24d4e344e427f7534b7032f5704d8",
  file: "README.md",
  mod: "src",
  filters: { ...NO_FILTERS, branch: "main", range: "30" },
  theme: "dark",
  scopeKind: "module",
};

describe("persisted workspace state", () => {
  it("round-trips the navigation and repository state", () => {
    expect(parsePersistedWorkspace(serializePersistedWorkspace(state))).toEqual(state);
  });

  it("discards corrupt or mismatched payloads", () => {
    expect(parsePersistedWorkspace("{nope")).toBeNull();
    expect(parsePersistedWorkspace(JSON.stringify({ ...state, version: 2 }))).toBeNull();
    expect(parsePersistedWorkspace(JSON.stringify({ ...state, repo: null }))).toBeNull();
  });

  it("normalizes unknown values instead of restoring a broken screen", () => {
    const restored = parsePersistedWorkspace(JSON.stringify({
      ...state,
      view: "settings",
      theme: "blue",
      scopeKind: "file",
      filters: { branch: "dev", range: "90" },
    }));
    expect(restored).not.toBeNull();
    expect(restored?.view).toBe("history");
    expect(restored?.theme).toBe("light");
    expect(restored?.scopeKind).toBe("global");
    expect(restored?.filters).toEqual({ q: "", branch: "dev", author: "", path: "", range: "all" });
  });
});
