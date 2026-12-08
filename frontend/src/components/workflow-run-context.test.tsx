import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { NodeFields } from "./workflow-node-kit";

afterEach(cleanup);

function Editor({ type }: { type: string }) {
  const [config, setConfig] = useState<Record<string, unknown>>({});
  return <>
    <NodeFields node={{ id: "step", type, config }} value={config} onChange={setConfig}
      profiles={[]} tenantIds={["test"]} fieldPaths={["vars.issue_id"]}
      jiraDirect={[
        { code: "lab", name: "Synthetic Jira", cloud_id: "one", project_keys: ["LAB"],
          tenant_ids: ["test"], enabled: true, revision: 1 },
        { code: "other", name: "Other Jira", cloud_id: "two", project_keys: ["OTHER"],
          tenant_ids: ["different"], enabled: true, revision: 1 },
      ]} />
    <output aria-label="Configuration">{JSON.stringify(config)}</output>
  </>;
}

it("authors a trigger assignment and distinguishes a JSON null from invalid JSON", () => {
  render(<Editor type="set_variables" />);
  fireEvent.click(screen.getByRole("button", { name: "Add variable" }));
  fireEvent.change(screen.getByLabelText("Variable name"), { target: { value: "issue_id" } });
  fireEvent.change(screen.getByLabelText("Source field path"), { target: { value: "trigger.jira.issue_id" } });
  expect(screen.getByLabelText("Configuration")).toHaveTextContent(
    JSON.stringify({ assignments: { issue_id: { path: "trigger.jira.issue_id" } } }),
  );
  fireEvent.change(screen.getByLabelText("Source type"), { target: { value: "literal" } });
  expect(screen.getByLabelText("Configuration")).toHaveTextContent('"value":null');
  fireEvent.change(screen.getByLabelText("JSON literal"), { target: { value: "{" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Enter valid JSON");
  expect(screen.getByLabelText("Configuration")).toHaveTextContent('"invalid_json"');
});

it("configures direct Jira with an authorized connection and a field path", () => {
  render(<Editor type="jira_add_comment" />);
  expect(screen.getByRole("option", { name: "Other Jira" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Jira direct connection"), { target: { value: "lab" } });
  fireEvent.change(screen.getByLabelText("Triggering issue ID or key path"), { target: { value: "vars.issue_id" } });
  fireEvent.change(screen.getByLabelText("Comment text"), { target: { value: "fixture" } });
  fireEvent.change(screen.getByLabelText("Comment source"), { target: { value: "path" } });
  fireEvent.change(screen.getByLabelText("Comment text path"), { target: { value: "nodes.report.output.result.comment" } });
  expect(JSON.parse(screen.getByLabelText("Configuration").textContent!)).toEqual({
    connection_code: "lab", issue_path: "vars.issue_id", comment_path: "nodes.report.output.result.comment",
  });
});
