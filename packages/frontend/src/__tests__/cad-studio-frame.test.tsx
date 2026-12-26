// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CadStudioFrame } from "../components/cad/CadStudioFrame";
import type { CadStudioMessage } from "@ai-floor-planner/interop/cad-bridge";

it("authenticates the selected floor and saves only a matching same-frame snapshot", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const div = document.createElement("div");
  document.body.append(div);
  const root = createRoot(div);
  const doc = {
    floorId: "floor-1",
    revision: "r1",
    filename: "Floor.dxf",
    dxfText: "original",
    layerNames: [],
    layerCount: 0,
    entityCount: 0,
  };
  const fetchMock = vi.fn(
    async (_url: string, _options: RequestInit) =>
      new Response(JSON.stringify(doc)),
  );
  vi.stubGlobal("fetch", fetchMock);
  if (typeof globalThis.localStorage === "undefined") {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    });
  }
  localStorage.setItem(
    "argon_auth_session",
    JSON.stringify({ token: "session-for-test", user: { id: "user" } }),
  );
  try {
    await act(async () =>
      root.render(
        <CadStudioFrame
          projectId="p"
          floors={[{ id: "floor-1", name: "First" }]}
          floorId="floor-1"
          canonicalVersion={1}
          onSwitchFloor={() => {}}
        />,
      ),
    );
    const iframe = div.querySelector("iframe")!;
    const target = iframe.contentWindow!;
    const post = vi.spyOn(target, "postMessage").mockImplementation(() => {});
    const send = (
      data: CadStudioMessage,
      origin = location.origin,
      source: Window = target,
    ) =>
      act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", { data, source, origin }),
        );
      });
    await send({ type: "CAD_READY" }, "https://other.invalid");
    await send({ type: "CAD_READY" }, location.origin, window);
    expect(fetchMock).not.toHaveBeenCalled();
    await send({ type: "CAD_READY" });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/p/cad-dxf/floor-1?expectedVersion=1",
      expect.objectContaining({
        credentials: "include",
        headers: { Authorization: "Bearer session-for-test" },
      }),
    );
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "LOAD_DXF",
        revision: "r1",
        dxfText: "original",
      }),
      location.origin,
    );
    await send({
      type: "CAD_LOADED",
      floorId: "floor-1",
      revision: "r1",
      entityCount: 0,
      layerCount: 0,
      layerNames: [],
    });
    await send({ type: "CAD_DIRTY_STATE", dirty: true });
    await act(async () =>
      div
        .querySelector<HTMLButtonElement>("[data-testid=cad-save-btn]")!
        .click(),
    );
    const snapshot = post.mock.calls.at(-1)![0];
    expect(snapshot.type).toBe("REQUEST_DXF_SNAPSHOT");
    const reply = {
      type: "CAD_EXPORTED_DXF",
      requestId: snapshot.requestId,
      floorId: "floor-1",
      dxfText: "edited",
      filename: "Floor.dxf",
    } as const;
    await send({ ...reply, requestId: "old" });
    await send({ ...reply, floorId: "floor-2" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await send(reply);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/projects/p/cad-dxf/floor-1?expectedVersion=1",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ dxfText: "edited", baseRevision: "r1" }),
      }),
    );
    expect(div.querySelector("[role=status]")?.textContent).toBe(
      "CAD edits saved",
    );
  } finally {
    await act(async () => root.unmount());
    div.remove();
    localStorage.removeItem("argon_auth_session");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
