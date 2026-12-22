import { expect, it } from "vitest";
import { parseGraphJson } from "./workflow-graph-json";

const node = {id:"start", type:"entry", config:{}};
const edge = {id:"line", source:"start", target:"end"};
const graph = {format_version:"2.0", nodes:[node], edges:[]};
const types = {entry:true, complete:true, fork:true, llm_tools:true};
const parse = (input: unknown) => parseGraphJson(JSON.stringify(input), types);

it("accepts unfinished drafts without execution prerequisites", () => {
  expect(parse(graph).graph).toEqual(graph);
  expect(parse({...graph,nodes:[]}).error).toBeNull();
});

it.each([
  [null, "workflow object"],
  [{...graph, nodes:[null]}, "nodes[0]"],
  [{...graph, nodes:[node,node]}, "duplicates"],
  [{...graph, nodes:[{...node,type:"unknown"}]}, ".type"],
  [{...graph, nodes:[{...node,config:null}]}, ".config"],
  [{...graph, nodes:[{...node,position:{x:"0",y:1}}]}, ".position"],
  [{...graph, nodes:[{...node,label:{}}]}, ".label"],
  [{...graph, nodes:[{...node,type:"fork",config:{branches:[{}]}}]}, ".branches"],
  [{...graph, nodes:[{...node,type:"llm_tools",config:{tools:[null]}}]}, ".tools"],
  [{...graph, nodes:[{...node,type:"complete",config:{output_schema:{properties:{field:null}}}}]}, ".properties"],
  [{...graph, edges:[null]}, "edges[0]"],
  [{...graph, edges:[edge]}, ".target"],
  [{...graph, nodes:[node,{...node,id:"end"}],edges:[edge,edge]}, "edges[1].id"],
  [{...graph, viewport:{x:1,y:1,zoom:0}}, "zoom"],
] as const)("blocks malformed canvas data %#", (value, reason) => {
  const result = parse(value);
  expect(result.graph).toBeNull();
  expect(result.error).toContain(reason);
});
