import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { EventCountdownItem } from "@/domain/calendar";

export interface ComingUpProps {
  items: EventCountdownItem[];
  /** Quiet note when a feed in the window failed its last sync. */
  stale?: boolean;
}

function whenLabel(
  daysUntil: number,
  t: (key: string, values?: Record<string, number>) => string,
): string {
  if (daysUntil === 0) return t("today");
  if (daysUntil === 1) return t("oneDay");
  return t("days", { count: daysUntil });
}

export async function ComingUp({ items, stale }: ComingUpProps) {
  const t = await getTranslations("dashboard.countdown");

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarClock className="h-5 w-5 text-primary" />
            {t("title")}
          </CardTitle>
          <Link
            href="/calendar"
            className="shrink-0 text-xs text-primary hover:underline"
          >
            {t("openCalendar")}
          </Link>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={`${item.source}:${item.id}`}>
                <Link
                  href="/calendar"
                  className="flex items-baseline justify-between gap-3 rounded-lg border p-3 text-sm transition-colors hover:bg-muted"
                >
                  <span className="min-w-0 truncate font-medium">
                    {item.title.trim() || t("untitled")}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {whenLabel(item.daysUntil, t)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {stale ? (
          <p className="text-xs text-muted-foreground">{t("stale")}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
