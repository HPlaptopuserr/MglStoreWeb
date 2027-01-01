import { PosStoresDirectory } from "../_components/PosStoresDirectory";
import { dayOptions } from "../_components/statistics-format";

export default async function PosStoresPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { days } = await searchParams;
  const initialDays =
    dayOptions.find((option) => String(option.value) === days)?.value ?? 30;
  return <PosStoresDirectory key={initialDays} initialDays={initialDays} />;
}
