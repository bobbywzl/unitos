**Intent:** Show the owner where accounts leave, what they go back on, which accounts stopped, and which accounts repeat one function.

**Files:**
- `src/lib/visits.ts`: visits, last clicks, back outs, stopped accounts, repeats, read from events.
- `src/app/admin/visits/page.tsx`: the admin visits page.
- `src/components/admin/admin-sidebar.tsx`: the Visits entry.
- `src/lib/clicks.ts`, `src/components/click-tracker.tsx`, `src/app/api/clicks/route.ts`: a click carries its own time; six surfaces that recorded nothing now record.
- `src/lib/i18n/dict/admin.ts`, `admin.zh.ts`: the page's text.
- `scripts/qa/visits-check.ts`: the check.
- `SPEC.md`, `CLAUDE.md`: the terms visit and back out.

**Decisions:**
- No new table: the page reads `ClickEvent` and `FunnelEvent`. A visit is a 30 minute gap, a back out is 15 seconds, stopped is 7 days.
- The page reads 300,000 events at most per window, in memory.
- The dashboard's own buttons carry no `data-track`, so a visit that ends there reads "Opened dashboard".
