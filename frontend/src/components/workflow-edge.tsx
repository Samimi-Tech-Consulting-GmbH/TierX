import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { Plus, Trash2 } from "lucide-react";
import type { FlowGraph, FlowNode } from "@/lib/workflows";

type Actions = { insert?: () => void; remove: () => void; show: boolean };

function EditableEdge(props: EdgeProps<Edge<Actions>>) {
  const [path, x, y] = getBezierPath(props);
  const { data, selected } = props;
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        interactionWidth={28}
        style={
          selected
            ? { ...props.style, stroke: "var(--primary)", strokeWidth: 2.5 }
            : props.style
        }
      />
      {data && (data.insert || selected) && (
        <EdgeLabelRenderer>
          <div
            onClick={(event) => event.stopPropagation()}
            style={{
              transform:
                "translate(-50%, -50%) translate(" + x + "px," + y + "px)",
            }}
            className={
              "nodrag nopan pointer-events-auto absolute flex items-center rounded-full border bg-card shadow-sm " +
              (selected || data.show
                ? ""
                : "opacity-0 hover:opacity-100 focus-within:opacity-100")
            }
          >
            {data.insert && (
              <button
                type="button"
                className="grid size-7 place-items-center rounded-full text-primary hover:bg-muted"
                aria-label="Insert step on connection"
                title="Insert step"
                onClick={data.insert}
              >
                <Plus size={16} />
              </button>
            )}
            {selected && (
              <button
                type="button"
                className="grid size-7 place-items-center rounded-full text-destructive hover:bg-muted"
                aria-label="Delete connection"
                title="Delete connection"
                onClick={data.remove}
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const edgeTypes = { editable: EditableEdge };

export function edgesAfterRemoval(graph: FlowGraph, remaining: Set<string>) {
  const kept = graph.edges.filter(e => remaining.has(e.source) && remaining.has(e.target));
  const removed = graph.nodes.filter(n => !remaining.has(n.id));
  if (removed.length !== 1) return kept;
  const [step] = removed;
  if (["entry", "decision", "fork", "join", "catch", "complete", "dead_letter"].includes(step.type))
    return kept;

  const incoming = graph.edges.filter(e => e.target === step.id);
  const outgoing = graph.edges.filter(e => e.source === step.id);
  if (incoming.length !== 1 || outgoing.length !== 1) return kept;
  const [before] = incoming, [after] = outgoing;
  // Only bridge a plain success path, never turn a conditional route into an unconditional one.
  if ([before, after].some(e => (e.sourceHandle ?? "success") !== "success" || e.targetHandle === "tools")
      || !remaining.has(before.source) || !remaining.has(after.target)
      || before.source === after.target
      || kept.some(e => e.source === before.source && (e.sourceHandle ?? "success") === "success"))
    return kept;

  return [...kept, {
    id: before.id,
    source: before.source,
    target: after.target,
    ...(before.sourceHandle ? {sourceHandle: before.sourceHandle} : {}),
    ...(after.targetHandle ? {targetHandle: after.targetHandle} : {}),
  }];
}

export function insertStep(
  graph: FlowGraph,
  edgeId: string,
  step: FlowNode,
): FlowGraph {
  const edge = graph.edges.find((e) => e.id === edgeId);
  if (
    !edge ||
    edge.sourceHandle === "tool" ||
    edge.targetHandle === "tools" ||
    ["entry", "complete", "dead_letter", "fork", "join"].includes(step.type)
  )
    return graph;
  const nodes = graph.nodes.map((node, i) => ({
    ...node,
    position: node.position ?? { x: i * 300, y: 60 },
  }));
  const from = nodes.find((n) => n.id === edge.source)?.position;
  const to = nodes.find((n) => n.id === edge.target)?.position;
  if (!from || !to) return graph;
  // Make space in a left-to-right chain without changing the order of later columns.
  const shift = to.x > from.x ? Math.max(0, 640 - (to.x - from.x)) : 0;
  const placed = nodes.map((n) =>
    shift && n.position.x >= to.x
      ? { ...n, position: { ...n.position, x: n.position.x + shift } }
      : n,
  );
  const position = { x: (from.x + to.x + shift) / 2, y: (from.y + to.y) / 2 };
  while (
    placed.some(
      (n) =>
        Math.abs(n.position.x - position.x) < 280 &&
        Math.abs(n.position.y - position.y) < 180,
    )
  )
    position.y += 200;
  return {
    ...graph,
    nodes: [...placed, { ...step, position }],
    edges: graph.edges.flatMap((e) =>
      e !== edge
        ? [e]
        : [
            {
              id: e.id,
              source: e.source,
              target: step.id,
              ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}),
            },
            {
              id: crypto.randomUUID(),
              source: step.id,
              target: e.target,
              sourceHandle: step.type === "decision" ? "true" : "success",
              ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}),
            },
          ],
    ),
  };
}
