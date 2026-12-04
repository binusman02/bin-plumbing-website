import { connection, NextResponse } from "next/server";
import { MAP_CONFIG, SERVICE_AREA_CENTER, resolvePublicMapboxToken } from "@/lib/map-config";

export async function GET() {
  await connection();
  const publicToken = resolvePublicMapboxToken();
  return NextResponse.json({
    mapboxPublicToken: publicToken,
    provider: publicToken ? "mapbox" : "osm",
    styleUrl: MAP_CONFIG.styleUrl,
    streetTileUrl: MAP_CONFIG.streetFallbackUrl,
    osmTileUrl: MAP_CONFIG.streetUrl,
    satelliteTileUrl: MAP_CONFIG.satelliteUrl,
    // Same default view + zoom ceiling as the website, so web and app open on the same area.
    serviceAreaCenter: SERVICE_AREA_CENTER,
    maxZoom: MAP_CONFIG.maxZoom,
  });
}
