import { it, expect } from "vitest";
import { insertStep } from "./workflow-edge";
import type { FlowGraph } from "@/lib/workflows";

const graph: FlowGraph = {
  format_version: "2.0",
  nodes: [
    { id: "a", type: "entry", config: {} },
    { id: "b", type: "complete", config: {} },
  ],
  edges: [{ id: "link", source: "a", sourceHandle: "error", target: "b" }],
};
it("preserves the incoming outcome and moves the next node to make space", () => {
  const next = insertStep(graph, "link", {
    id: "new",
    type: "validation",
    config: {},
  });
  expect(next.edges).toEqual([
    { id: "link", source: "a", sourceHandle: "error", target: "new" },
    {
      id: expect.any(String),
      source: "new",
      sourceHandle: "success",
      target: "b",
    },
  ]);
  expect(next.nodes[2].position?.x).toBe(320);
  expect(next.nodes[1].position?.x).toBe(640);
  expect(graph.nodes).toHaveLength(2);
});
it("never splits a tool capability or a missing connection", () => {
  const tool = {
    ...graph,
    edges: [{ ...graph.edges[0], sourceHandle: "tool" }],
  };
  for (const id of ["link", "gone"])
    expect(
      insertStep(tool, id, { id: "new", type: "validation", config: {} }),
    ).toBe(tool);
});
