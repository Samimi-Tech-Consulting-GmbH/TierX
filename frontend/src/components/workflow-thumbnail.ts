import { getBezierPath, Position } from "@xyflow/react";
import type { FlowGraph } from "@/lib/workflows";
import { NODE_DESIGN } from "./workflow-node-kit";

export const thumbnailWidth = 640;
export const thumbnailHeight = 360;
const nodeWidth = 240;
const nodeHeight = 110;

/** Render from the saved graph, independent of the editor's viewport and open panels. */
export function captureWorkflowThumbnail(graph: FlowGraph): string | undefined {
  if (!graph.nodes.length) return;
  const image = document.createElement("canvas");
  image.width = thumbnailWidth;
  image.height = thumbnailHeight;
  const ctx = image.getContext("2d");
  if (!ctx) return;

  const css = getComputedStyle(document.documentElement);
  const color = (token: string, fallback: string) => css.getPropertyValue(token).trim() || fallback;
  const background = color("--tx-bg", "#f7f8f9");
  const surface = color("--tx-surface", "#ffffff");
  const line = color("--tx-border-strong", "#8590a2");
  const ink = color("--tx-text", "#172b4d");
  const subtle = color("--tx-text-subtle", "#44546f");
  const brand = color("--tx-brand", "#0c66e4");
  const danger = color("--tx-danger", "#c9372c");
  const context = color("--tx-context", "#5e4db2");
  const nodes = graph.nodes.map((node, i) => ({
    ...node,
    x: Number.isFinite(node.position?.x) ? node.position!.x : i * 300,
    y: Number.isFinite(node.position?.y) ? node.position!.y : 60,
  }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const minX = Math.min(...nodes.map((node) => node.x));
  const minY = Math.min(...nodes.map((node) => node.y));
  const width = Math.max(...nodes.map((node) => node.x)) - minX + nodeWidth;
  const height = Math.max(...nodes.map((node) => node.y)) - minY + nodeHeight;
  const scale = Math.min((image.width - 80) / width, (image.height - 70) / height, 1.35);

  ctx.fillStyle = background;
  ctx.fillRect(0, 0, image.width, image.height);
  ctx.fillStyle = color("--tx-border", "#dcdfe4");
  for (let x = 8; x < image.width; x += 14) {
    for (let y = 8; y < image.height; y += 14) ctx.fillRect(x, y, 1.25, 1.25);
  }
  ctx.translate((image.width - width * scale) / 2, (image.height - height * scale) / 2);
  ctx.scale(scale, scale);
  ctx.translate(-minX, -minY);

  ctx.lineWidth = Math.max(2, 1 / scale);
  for (const edge of graph.edges) {
    const from = byId.get(edge.source);
    const to = byId.get(edge.target);
    if (!from || !to) continue;
    const tool = edge.sourceHandle === "tool";
    const error = edge.sourceHandle === "error";
    const [curve] = getBezierPath({
      sourceX: from.x + nodeWidth, sourceY: from.y + nodeHeight * (error ? 0.7 : 0.4),
      sourcePosition: Position.Right,
      targetX: tool && edge.targetHandle === "tools" ? to.x + nodeWidth / 2 : to.x,
      targetY: tool && edge.targetHandle === "tools" ? to.y + nodeHeight : to.y + nodeHeight / 2,
      targetPosition: tool && edge.targetHandle === "tools" ? Position.Bottom : Position.Left,
    });
    ctx.strokeStyle = tool ? context : error ? danger : line;
    ctx.setLineDash(tool || error ? [6, 5] : []);
    ctx.stroke(new Path2D(curve));
  }
  ctx.setLineDash([]);

  for (const node of nodes) {
    const design = Object.hasOwn(NODE_DESIGN, node.type) ? NODE_DESIGN[node.type] : undefined;
    const token = design?.color.match(/^var\((--tx-[\w-]+)\)$/)?.[1];
    ctx.beginPath();
    ctx.roundRect(node.x, node.y, nodeWidth, nodeHeight, 12);
    ctx.fillStyle = surface;
    ctx.fill();
    ctx.strokeStyle = line;
    ctx.stroke();
    ctx.fillStyle = token ? color(token, brand) : brand;
    ctx.beginPath();
    ctx.roundRect(node.x + 14, node.y + 17, 7, 76, 3.5);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.font = "600 17px system-ui";
    ctx.fillText((node.label || design?.title || node.id).slice(0, 80), node.x + 33, node.y + 45, 193);
    ctx.fillStyle = subtle;
    ctx.font = "13px system-ui";
    ctx.fillText(design?.title || node.type, node.x + 33, node.y + 73, 193);
  }
  const data = image.toDataURL("image/png");
  return data.length <= 180_000 && data.startsWith("data:image/png;base64,") ? data : undefined;
}

export function isWorkflowThumbnail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 180_000
    && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}
