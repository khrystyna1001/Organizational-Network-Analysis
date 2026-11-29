// Network view on vis-network (vendored in vendor/). No data is ever put in innerHTML.
export const BG = "#FFFFFF";
export const BOTTLENECK = "#E11D48";
const PALETTE = ["#4F46E5", "#0EA5E9", "#10B981", "#8B5CF6", "#F59E0B", "#64748B", "#14B8A6", "#EC4899", "#3B82F6", "#84CC16"];
export const MAX_NODES = 400;

export function departmentColors(nodes) {
  const names = [...new Set(nodes.map((n) => n.department.trim()))].sort();
  return Object.fromEntries(names.map((d, i) => [d, PALETTE[i % PALETTE.length]]));
}

/** Big graphs: keep the most central people, then the biggest hubs, plus their direct neighbours. */
export function limitNodes(nodes, connections, metrics) {
  if (nodes.length <= MAX_NODES) return { nodes, connections, trimmed: false };
  const degree = new Map();
  for (const c of connections) {
    degree.set(c.source_node_id, (degree.get(c.source_node_id) ?? 0) + 1);
    degree.set(c.target_node_id, (degree.get(c.target_node_id) ?? 0) + 1);
  }
  const score = (n) => [metrics.get(n.id)?.betweenness ?? 0, degree.get(n.id) ?? 0];
  const ranked = [...nodes].sort((a, b) => {
    const [ba, da] = score(a), [bb, db] = score(b);
    return bb - ba || db - da;
  });
  const keep = new Set(ranked.slice(0, MAX_NODES / 4).map((n) => n.id));
  for (const c of connections) {
    if (keep.size >= MAX_NODES) break;
    if (keep.has(c.source_node_id) || keep.has(c.target_node_id)) { keep.add(c.source_node_id); keep.add(c.target_node_id); }
  }
  return {
    nodes: nodes.filter((n) => keep.has(n.id)),
    connections: connections.filter((c) => keep.has(c.source_node_id) && keep.has(c.target_node_id)),
    trimmed: true,
  };
}

/** A tree reads best as a hierarchy; many separate pieces would become one endless row, so use the force layout. */
export function suggestedLayout(nodes, connections) {
  const hasParent = new Set(connections.map((c) => c.target_node_id));
  const roots = nodes.filter((n) => !hasParent.has(n.id)).length;
  return roots > 12 ? "force" : "hierarchy";
}

function options(hierarchy) {
  const o = {
    nodes: { shape: "dot", borderWidth: 0, borderWidthSelected: 3, shadow: { enabled: false },
      font: { color: "#475467", size: 13, face: "Inter, sans-serif", strokeWidth: 3, strokeColor: "#FFFFFF" },
      chosen: { node: (v, id, selected, hovering) => { if (hovering) v.size *= 1.18; } } },
    edges: {
      arrows: { to: { enabled: false } },            // the layout already shows who reports to whom
      color: { color: "#C6CCDD", highlight: "#4F46E5", hover: "#8B93AE", inherit: false, opacity: 1 },
      width: 1.1, selectionWidth: 1.6, hoverWidth: 0.4,
      smooth: hierarchy ? { enabled: true, type: "cubicBezier", forceDirection: "vertical", roundness: 0.5 }
                        : { enabled: true, type: "continuous", roundness: 0.15 },
    },
    interaction: { hover: true, hoverConnectedEdges: true, tooltipDelay: 80, navigationButtons: false, keyboard: { enabled: true }, zoomSpeed: 0.6 },
  };
  if (hierarchy) {
    o.layout = { hierarchical: { enabled: true, direction: "UD", sortMethod: "directed", shakeTowards: "roots",
      levelSeparation: 170, nodeSpacing: 70, treeSpacing: 90 } };
    o.physics = { enabled: false };
  } else {
    o.physics = { solver: "forceAtlas2Based",
      forceAtlas2Based: { gravitationalConstant: -60, centralGravity: 0.015, springLength: 90, springConstant: 0.05, damping: 0.55 },
      stabilization: { iterations: 250 } };
  }
  return o;
}

let network = null;

/** metrics: Map(node_id -> {betweenness, in_degree, out_degree, is_bottleneck}) – may be empty. */
export function renderGraph(container, { nodes, connections, metrics, hierarchy, labels, selected, onSelect }) {
  if (network) { network.destroy(); network = null; }
  const colors = departmentColors(nodes);
  const maxB = Math.max(0, ...[...metrics.values()].map((m) => m.betweenness)) || 1;
  const few = nodes.length <= 60;

  const items = nodes.map((n) => {
    const m = metrics.get(n.id);
    const hot = !!m?.is_bottleneck;
    const base = hot ? BOTTLENECK : colors[n.department.trim()];
    const showLabel = labels === "all" || (labels === "smart" && (few || hot));
    const item = {
      id: n.id,
      label: showLabel ? n.name : " ",
      title: `${n.name}\n${n.title} · ${n.department.trim()}` +
        (m ? `\nBetweenness ${m.betweenness.toFixed(4)} · in ${m.in_degree} · out ${m.out_degree}` : "") + (hot ? "\nBOTTLENECK" : ""),
      size: metrics.size ? 9 + 20 * Math.sqrt((m?.betweenness ?? 0) / maxB) : 12,
      color: { background: base, border: "#1B2033", highlight: { background: base, border: "#1B2033" }, hover: { background: base, border: base } },
    };
    if (hot) {
      item.shadow = { enabled: true, color: "rgba(225,29,72,0.22)", size: 16, x: 0, y: 0 };   // soft halo, no hard ring
      item.font = { color: "#9F1239", size: 14, face: "Inter, sans-serif", bold: true, strokeWidth: 3, strokeColor: "#FFFFFF" };
    }
    return item;
  });
  const edges = connections.map((c) => ({ from: c.source_node_id, to: c.target_node_id }));

  network = new vis.Network(container, { nodes: new vis.DataSet(items), edges: new vis.DataSet(edges) }, options(hierarchy));
  network.on("selectNode", (e) => onSelect?.(e.nodes[0]));
  if (!hierarchy) {  // freeze the physics once it has settled so the picture stays calm
    network.once("stabilizationIterationsDone", () => { network.setOptions({ physics: false }); network.fit({ animation: true }); });
  }
  if (selected) network.selectNodes([selected]);
  return network;
}

export function selectInGraph(id) {
  if (network && id) { try { network.selectNodes([id]); } catch { /* node not drawn (trimmed) */ } }
}

export function zoomGraph(factor) {
  if (network) network.moveTo({ scale: network.getScale() * factor, animation: { duration: 200, easingFunction: "easeInOutQuad" } });
}
export function fitGraph() {
  if (network) network.fit({ animation: { duration: 300, easingFunction: "easeInOutQuad" } });
}
