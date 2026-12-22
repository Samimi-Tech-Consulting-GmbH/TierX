import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { getPlatformHealth } from "@/lib/api";
import { PlatformHealthProvider } from "@/lib/use-platform-health";
import { HealthPopover, SystemStatusCard } from "./system-status-card";

vi.mock("@/lib/api", () => ({ getPlatformHealth: vi.fn() }));

it("reports degraded workers, shares refresh, and clears stale data on failure", async () => {
  const get = vi.mocked(getPlatformHealth);
  get
    .mockResolvedValueOnce({
      status: "HEALTHY",
      components: {
        mongodb: "green",
        workflow_engine: "amber",
        ollama: "optional",
      },
      knowledge_base_processing_enabled: false,
      llm_analysis_enabled: false,
      release_version: "development",
      release_sha: "development",
    })
    .mockRejectedValueOnce(new Error("offline"));
  render(
    <PlatformHealthProvider>
      <HealthPopover />
      <SystemStatusCard />
    </PlatformHealthProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Platform health: Degraded" }),
  );
  const panel = within(await screen.findByRole("dialog"));
  expect(panel.getByText("Optional")).toBeVisible();
  expect(panel.getByText("Disabled")).toBeVisible();
  expect(panel.getByText(/Last check/).querySelector("time")).toHaveAttribute(
    "datetime",
  );
  fireEvent.click(panel.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
  expect(get).toHaveBeenCalledTimes(2);
  expect(panel.queryByText("Healthy")).toBeNull();
  expect(panel.getByText("Unavailable")).toBeVisible();
});
