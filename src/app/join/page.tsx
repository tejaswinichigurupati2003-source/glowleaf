import { JoinPanel } from "@/components/devices";

export const metadata = { title: "Open your campaigns · Glowleaf", robots: { index: false } };

/** Landing page for a device link. The token is only consumed by an explicit click, so link previews cannot use it up. */
export default async function Join({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  return <JoinPanel token={t ?? ""} />;
}
