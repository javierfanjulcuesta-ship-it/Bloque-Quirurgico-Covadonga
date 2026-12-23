import { LiteApp } from "@/components/lite/LiteApp";
import { isLiteDemoEnabled } from "@/lib/lite/access";

export const dynamic = "force-dynamic";

export default function LitePage() {
  return <LiteApp liteEnabled={isLiteDemoEnabled()} />;
}
