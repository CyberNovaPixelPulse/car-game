import type { TankBattlefield } from "./tank-occupation";

export interface Structure {
  id: number;
  durability: number;
}

export interface DamageMark {
  id: number;
  damage: number;
  at: number;
  x: number;
  y: number;
  z: number;
  collapsed: boolean;
}

export function activeField(
  field: TankBattlefield,
  marks: DamageMark[],
): TankBattlefield {
  if (!marks.some((m) => m.collapsed)) return field;
  return {
    ...field,
    cover: field.cover.filter(
      (c) =>
        !c.structure ||
        !marks.some((m) => m.collapsed && m.id === c.structure!.id),
    ),
  };
}

export function validMarks(
  marks: DamageMark[],
  field: TankBattlefield,
  time: number,
) {
  if (!Array.isArray(marks) || marks.length > field.cover.length) return false;
  const ids = new Set<number>();
  return marks.every((m) => {
    if (!m || ids.has(m.id)) return false;
    ids.add(m.id);
    const spec = field.cover.find((c) => c.structure?.id === m.id)?.structure;
    return (
      spec &&
      [m.x, m.y, m.z, m.at, m.damage].every(Number.isFinite) &&
      m.at >= 0 &&
      m.at <= time &&
      m.damage > 0 &&
      m.damage <= spec.durability &&
      m.collapsed === (m.damage === spec.durability)
    );
  });
}
