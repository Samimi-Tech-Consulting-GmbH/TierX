import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { InvestigationHistory } from "./investigation-history";
import { workflowRequest } from "@/lib/workflows";
vi.mock("@/lib/workflows", () => ({ workflowRequest: vi.fn() }));
vi.mock("./workflow-run-view", () => ({
  WorkflowRunView: ({ runId }: { runId: string }) => (
    <div>Pipeline {runId}</div>
  ),
}));
afterEach(cleanup);
it("renders structured evidence, opens the correct pipeline and keeps raw JSON optional", async () => {
  vi.mocked(workflowRequest).mockResolvedValueOnce({
    total: 1,
    items: [
      {
        run_id: "run-2",
        state: "SUCCEEDED",
        definition_ref: "demo",
        created_at: "2026-01-01T10:00:00Z",
        analyses: [
          {
            result: {
              verdict: "FALSE_POSITIVE",
              findings: [{ host: "fixture" }],
            },
          },
        ],
      },
    ],
  });
  render(<InvestigationHistory tenantId="one" kind="alerts" id="a" />);
  expect(await screen.findByText("FALSE POSITIVE")).toBeVisible();
  expect(screen.getByText("Completed")).toBeVisible();
  expect(screen.queryByText("Pipeline run-2")).toBeNull();
  fireEvent.click(screen.getByText("FALSE POSITIVE"));
  expect(screen.getByText("Pipeline run-2")).toBeVisible();
  expect(screen.getByText("fixture")).toBeVisible();
  expect(document.querySelector("pre")).toBeNull();
  fireEvent.click(screen.getByText("Show raw result"));
  expect(await screen.findByText("Raw result")).toBeVisible();
  expect(document.querySelector("pre")).toHaveTextContent("FALSE_POSITIVE");
});
