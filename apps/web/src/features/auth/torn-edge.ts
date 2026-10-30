// Builds a clip-path polygon with one edge that looks like torn paper.
// Seeded so the edge is identical on every render.
function seededRandom(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function tornEdgePolygon(side: "left" | "right" = "right", teeth = 150, seed = 7): string {
  const random = seededRandom(seed);
  const edge: string[] = [];
  for (let i = 0; i <= teeth; i++) {
    const y = (i / teeth) * 100;
    const wave = Math.sin(i / 14) * 3.5 + Math.sin(i / 4.7) * 1.5;
    const jitter = (random() - 0.5) * 3;
    const depth = Math.max(0, 10 - wave - jitter);
    const x = side === "right" ? 100 - depth : depth;
    edge.push(`${x.toFixed(2)}% ${y.toFixed(2)}%`);
  }
  const points = side === "right" ? ["0% 0%", ...edge, "0% 100%"] : ["100% 0%", ...edge, "100% 100%"];
  return `polygon(${points.join(", ")})`;
}
