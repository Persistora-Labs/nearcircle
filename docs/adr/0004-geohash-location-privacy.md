# ADR 0004 — Geohash cells, distance buckets and opt-in discovery for location privacy

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

Location is the product's core and its biggest risk. The brief requires never exposing exact coordinates, movement or exact distances, and never selling location data.

Known attacks on "people near you" features include:

- trilateration from exact distances;
- inferring a home from where someone posts;
- bulk scraping.

## Decision

1. **The client snaps before sending.** The browser converts the device position to a precision-6 geohash cell (~1.2 × 0.6 km) and sends only the cell. Members may instead pick a city. There is no coordinate field in any API schema.
2. **The server indexes coarser than it stores.**
   - Content is written to precision-4 ("fine") and precision-3 ("coarse") geo partitions.
   - Radius queries fan out over the covering cells and filter by cell-centre distance.
3. **Only bucketed distances are shown.** Distances display as "Within 1/5/10/25/50/100 mi" (or km). Area-based items (posts, default activity locations) have a floor of ~5 mi (`AREA_FLOOR_KM = 8`).
4. **Members are placed by area, not by cell.**
   - Posts and default activity locations use the centre of the author's ~5 km (precision-5) area.
   - People discovery uses the precision-5 area, requires opt-in from both sides, and is capped at 25 mi.
5. **Limits and blocks.** Location changes are limited to 10/day. Blocks are two-way and apply to discovery.

## Consequences

- Ranking by distance is coarse. This is acceptable: buckets are what people act on.
- Geohash cells are rectangles that shrink in width toward the poles. Radius fan-out accounts for this by computing covering cells, not a fixed grid.
- Very dense cities will produce hot precision-4 partitions. The [scaling plan](../architecture/scaling-plan.md) describes per-cell windows and sharding.
