export type CommercialFloorNumber = -1 | 1 | 2 | 3;
export const commercialFloorNumbers = [-1, 1, 2, 3] as const;
export function isCommercialFloor(
  number: number,
): number is CommercialFloorNumber {
  return commercialFloorNumbers.some((floor) => floor === number);
}
export function floorName(number: number): string {
  return number < 0 ? `B${-number}` : `${number}-р давхар`;
}
