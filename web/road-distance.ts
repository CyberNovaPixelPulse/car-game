type Road = { readonly points: readonly (readonly [number, number])[] };
export function roadDistance(x: number, z: number, road: Road) {
  let nearest = Infinity;
  for (let i = 1; i < road.points.length; i++) {
    const [ax, az] = road.points[i - 1];
    const [bx, bz] = road.points[i];
    const dx = bx - ax;
    const dz = bz - az;
    const fraction = Math.max(
      0,
      Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)),
    );
    const offX = x - ax - fraction * dx;
    const offZ = z - az - fraction * dz;
    nearest = Math.min(nearest, offX * offX + offZ * offZ);
  }
  return Math.sqrt(nearest);
}
