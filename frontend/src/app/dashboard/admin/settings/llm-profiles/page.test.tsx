import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { workflowRequest } from "@/lib/workflows";
import Page from "./page";

vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { role: "PLATFORM_ADMIN" } }) }));
vi.mock("@/lib/workflows", () => ({ workflowRequest: vi.fn() }));
vi.mock("@/components/workflow-library", () => ({
  ResourceLibrary: ({ items, navigation }: {
    items: { name: string; status: string; onOpen: () => void }[];
    navigation?: React.ReactNode;
  }) => <>{navigation}{items.map((item) => <div key={item.name}>
    <button onClick={item.onOpen}>{item.name}</button><span>{item.status}</span>
  </div>)}</>,
  EditorBack: ({ label, onClick }: { label: string; onClick: () => void }) =>
    <button onClick={onClick}>{label}</button>,
  TenantSelection: () => null,
}));

const row = { profile_code: "sample-profile", provider: "ollama", base_url: "http://ollama:11434",
  model: "fixture", tenant_ids: ["a"], allow_external_data: false, enabled: true,
  tool_mode: "disabled", temperature: 0, max_tokens: 2048, timeout_seconds: 120,
  revision: 1, tested: true, updated_at: "2026-12-09T12:00:00.123000" };
const request = vi.mocked(workflowRequest);

beforeEach(() => request.mockReset().mockResolvedValueOnce({ items: [row] }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function openProfile() {
  render(<Page />);
  fireEvent.click(await screen.findByRole("button", { name: row.profile_code }));
}

it("returns to the list on save, with the server's new status and no discard prompt", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  request.mockResolvedValueOnce({ ...row, revision: 2, tested: false, model: "changed",
    updated_at: "2026-12-09T12:00:00.123456+00:00" });
  await openProfile();
  fireEvent.change(screen.getByLabelText("Model name"), { target: { value: "changed" } });
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
  expect(await screen.findByText("Profile saved.")).toBeInTheDocument();
  expect(screen.getByText("Needs test")).toBeInTheDocument();
  expect(request).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: row.profile_code }));
  expect(screen.getByRole("button", { name: "Test saved profile" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Back to model profiles" }));
  expect(confirm).not.toHaveBeenCalled();
});

it("keeps an unsuccessful save open and protects real edits", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  request.mockRejectedValueOnce(new Error("Save failed"));
  await openProfile();
  fireEvent.click(screen.getByRole("checkbox", { name: "Enabled" }));
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
  expect(await screen.findByText("Save failed")).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Enabled" })).not.toBeChecked();
  await waitFor(() => expect(screen.getByRole("button", { name: "Save profile" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Back to model profiles" }));
  expect(confirm).toHaveBeenCalledWith("Discard unsaved profile changes?");
});
