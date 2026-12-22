import { it, expect } from "vitest";
import { edgesAfterRemoval, insertStep } from "./workflow-edge";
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

it("reconnects a deleted linear step without disturbing other routes", () => {
  const next = insertStep({...graph, edges: [
    {id:"path", source:"a", target:"b", targetHandle:"in"},
    ...graph.edges,
  ]}, "path", {id:"middle", type:"validation", config:{}});
  expect(edgesAfterRemoval(next, new Set(["a", "b"]))).toEqual([
    ...graph.edges, {id:"path", source:"a", target:"b", targetHandle:"in"},
  ]);
});

it("does not bypass branches, special routes, loops or multiple removals", () => {
  const next = insertStep(graph, "link", {id:"middle", type:"validation", config:{}});
  const remaining = new Set(["a", "b"]);
  expect(edgesAfterRemoval(next, remaining)).toEqual([]);
  const first = {...next.edges[0], sourceHandle:"success"};
  const second = next.edges[1];
  for (const edges of [
    [first, second, {...second, id:"extra", sourceHandle:"error"}],
    [first, {...second, target:"a"}],
    [first, {...second, sourceHandle:"tool"}],
    [first, {...second, sourceHandle:"error"}],
  ]) expect(edgesAfterRemoval({...next, edges}, remaining)).toEqual([]);
  const linear = {...next, edges:[first, second]};
  expect(edgesAfterRemoval(linear, new Set(["b"]))).toEqual([]);
  expect(edgesAfterRemoval({...linear, edges:[first, second, {id:"direct",source:"a",target:"b"}]}, remaining))
    .toEqual([{id:"direct",source:"a",target:"b"}]);
});
