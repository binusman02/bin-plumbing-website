import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "FlowGuard Plumbing Enterprises",
    short_name: "FlowGuard Plumbing",
    description: "Coordinated Plumbing Services, Job Tracking & Management Portal",
    id: "/app",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    categories: ["business", "utilities"],
    lang: "en",
    shortcuts: [
      { name: "My jobs", url: "/customer", icons: [{ src: "/icons/icon-192x192.png", sizes: "192x192" }] },
      { name: "Plumber portal", url: "/plumber", icons: [{ src: "/icons/icon-192x192.png", sizes: "192x192" }] },
      { name: "Track a job", url: "/tracking", icons: [{ src: "/icons/icon-192x192.png", sizes: "192x192" }] },
    ],
    background_color: "#07152B",
    theme_color: "#0B1F3A",
    orientation: "portrait",
    icons: [
      {
        src: "/icons/icon-192x192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
