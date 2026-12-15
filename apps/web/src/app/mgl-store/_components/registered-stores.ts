export type RegisteredStoreBranch = {
  id: string;
  name: string;
  address: string;
  lat: number | null;
  lng: number | null;
  profileHref?: string | null;
  organization: {
    id: string;
    name: string;
    slug: string;
  };
};

export type LocatedStoreBranch = RegisteredStoreBranch & {
  lat: number;
  lng: number;
};

export function hasStoreCoordinates(
  branch: RegisteredStoreBranch,
): branch is LocatedStoreBranch {
  return (
    typeof branch.lat === "number" &&
    typeof branch.lng === "number" &&
    Number.isFinite(branch.lat) &&
    Number.isFinite(branch.lng) &&
    Math.abs(branch.lat) <= 90 &&
    Math.abs(branch.lng) <= 180
  );
}
import { isPointInMongolia, projectMongoliaPoint } from "./mongolia-map";

export function hasMongoliaCoordinates(
  branch: RegisteredStoreBranch,
): branch is LocatedStoreBranch {
  return (
    hasStoreCoordinates(branch) && isPointInMongolia(branch.lat, branch.lng)
  );
}

export type StoreLocationGroup = {
  id: string;
  x: number;
  y: number;
  branches: LocatedStoreBranch[];
};

export function groupStoreLocations(branches: RegisteredStoreBranch[]) {
  const groups: StoreLocationGroup[] = [];
  for (const branch of branches.filter(hasMongoliaCoordinates)) {
    const point = projectMongoliaPoint(branch.lat, branch.lng);
    const nearby = groups.find(
      (group) => Math.hypot(group.x - point.x, group.y - point.y) < 32,
    );
    if (nearby) {
      nearby.branches.push(branch);
    } else {
      groups.push({ id: branch.id, ...point, branches: [branch] });
    }
  }
  return groups;
}
