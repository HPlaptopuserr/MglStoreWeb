import type { Metadata } from "next";
import { RestaurantQrMenuScreen } from "@/components/restaurant/RestaurantQrMenuScreen";

export const metadata: Metadata = {
  title: "Хоолны цэс",
  description: "Хоолоо сонгож, ширээндээ эсвэл хүргэлтээр захиалаарай.",
};

export default async function RestaurantQrMenuPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <RestaurantQrMenuScreen token={token} />;
}
