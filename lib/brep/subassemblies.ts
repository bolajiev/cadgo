import type { BrepFeature } from "./features";

export type BrepSubassembly = {
  id: string;
  name: string;
  parent: string;
};

const GROUP_ID = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;

export function readSubassemblies(features: BrepFeature[] | null): BrepSubassembly[] | null {
  if (!features?.length) return [];
  const groups: BrepSubassembly[] = [];
  const ids = new Set<string>();
  for (const feature of features) {
    if (feature.kind !== "subassembly") continue;
    const id = String(feature.values.group_id ?? "").trim();
    const parent = String(feature.values.parent_id ?? "").trim();
    if (!GROUP_ID.test(id)) return null;
    if (ids.has(id)) return null;
    ids.add(id);
    groups.push({ id, name: feature.name.slice(0, 120), parent });
  }
  for (const group of groups) {
    if (group.parent && !ids.has(group.parent)) return null;
    if (group.parent === group.id) return null;
  }
  for (const group of groups) {
    const seen = new Set<string>();
    let current = group;
    while (current.parent) {
      if (seen.has(current.id)) return null;
      seen.add(current.id);
      const parent = groups.find((entry) => entry.id === current.parent);
      if (!parent) return null;
      current = parent;
    }
  }
  return groups.sort((left, right) => left.id.localeCompare(right.id));
}

export function subassemblyPath(id: string, groups: BrepSubassembly[]): string[] {
  if (!id) return [];
  const path: string[] = [];
  const seen = new Set<string>();
  let current = groups.find((group) => group.id === id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(current.id);
    current = current.parent ? groups.find((group) => group.id === current!.parent) : undefined;
  }
  return path;
}

export function subassemblyPathLabel(id: string, groups: BrepSubassembly[]): string {
  const path = subassemblyPath(id, groups);
  return path.length ? path.join("/") : "";
}

export function subassemblyDepth(id: string, groups: BrepSubassembly[]): number {
  return subassemblyPath(id, groups).length;
}

export function subassemblyDescendants(id: string, groups: BrepSubassembly[]): Set<string> {
  const result = new Set<string>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const group of groups) {
      if (!result.has(group.id) && result.has(group.parent)) {
        result.add(group.id);
        changed = true;
      }
    }
  }
  return result;
}

export function bodyGroup(body: { group?: string }): string {
  return body.group?.trim() || "";
}
