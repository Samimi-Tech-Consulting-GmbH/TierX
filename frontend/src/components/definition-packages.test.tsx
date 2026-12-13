import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PackageActions } from "./definition-packages";
import { workflowRequest } from "@/lib/workflows";

vi.mock("@/lib/workflows", () => ({ workflowRequest: vi.fn() }));
vi.mock("@/lib/api", () => ({
  listTenantPage: vi.fn(async () => ({ items: [], total: 0 })),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("previews a dropped package without committing until review", async () => {
  const created = vi.fn();
  const data = {
    root: "workflow:demo@1",
    tierx_version: "test",
    definitions: [
      { kind: "workflow", code: "demo", name: "Demo", revision: 1 },
    ],
  };
  const text = JSON.stringify(data);
  const preview = {
    root: { code: "demo" },
    actions: [
      { source: data.root, code: "demo", kind: "workflow", action: "create" },
    ],
    resources: {},
    missing: [],
    token: "checked",
  };
  const request = vi.mocked(workflowRequest).mockResolvedValue(preview);
  render(<PackageActions kind="workflow" items={[]} onCreated={created} />);
  fireEvent.click(screen.getByText("Import"));
  fireEvent.drop(await screen.findByText(/Drop a/), {
    dataTransfer: {
      files: [
        { name: "demo.tierx.json", size: text.length, text: async () => text },
      ],
    },
  });
  fireEvent.click(screen.getByText("Validate package"));
  expect(await screen.findByDisplayValue("demo")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Next"));
  fireEvent.click(await screen.findByRole("button", { name: "Review" }));
  const confirm = await screen.findByText("Import drafts");
  expect(request.mock.calls.every((c) => c[0].endsWith("/preview"))).toBe(true);
  request.mockResolvedValueOnce(data.definitions[0]);
  fireEvent.click(confirm);
  await vi.waitFor(() =>
    expect(created).toHaveBeenCalledWith(data.definitions[0], [
      "workflow: demo",
    ]),
  );
  expect(request).toHaveBeenLastCalledWith(
    "/admin/workflow-definitions/import/commit",
    "POST",
    expect.objectContaining({
      token: "checked",
      tenant_ids: [],
      package: text,
    }),
  );
});
