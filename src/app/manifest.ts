import type { MetadataRoute } from "next";
import { appConfig } from "@/lib/app-config";
import { getWearable } from "@/lib/wearable";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: appConfig().name,
    short_name: appConfig().name,
    description: `Personal training dashboard built on ${getWearable().label} data.`,
    start_url: "/",
    display: "standalone",
    background_color: "#0b0e12",
    theme_color: "#0b0e12",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
