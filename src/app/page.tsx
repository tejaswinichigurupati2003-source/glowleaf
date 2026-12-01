import { Workspace } from "@/components/workspace";

export default function Home() {
  return <Workspace turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ""} />;
}
