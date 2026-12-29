"use client";

import { useEffect, useState } from "react";
import { USAGE_WINDOWS, type UsageWindow } from "@/lib/usage-window";

// The window switch of the admin usage page: Today, 7 days, 30 days, 90
// days, All time. A link carries the browser's time zone offset, so Today
// starts at the viewer's midnight on the server.
export function UsageWindowSwitch({ current, labels }: { current: UsageWindow; labels: Record<UsageWindow, string> }) {
  // Read after the first paint: the server does not know the offset.
  const [tz, setTz] = useState<number | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTz(new Date().getTimezoneOffset());
  }, []);
  return (
    <div className="inline-flex rounded-full bg-sand-100 p-0.5" data-usage-window={current}>
      {USAGE_WINDOWS.map((w) => (
        <a
          key={w}
          href={`/admin/usage?w=${w}${tz === null ? "" : `&tz=${tz}`}#cost`}
          aria-current={w === current ? "true" : undefined}
          className={`rounded-full px-3 py-1 text-xs font-semibold ${
            w === current ? "bg-card text-sand-800 shadow-soft" : "text-sand-600 hover:text-sand-800"
          }`}
        >
          {labels[w]}
        </a>
      ))}
    </div>
  );
}
