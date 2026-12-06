import { AppShell } from "@/components/AppShell";
import { SheetView } from "@/components/SheetView";
import { getToken } from "@/lib/api";

export function DsaPage() {
  if (!getToken()) {
    return (
      <AppShell requireAuth>
        <div />
      </AppShell>
    );
  }
  return <SheetView mode="dsa" />;
}
