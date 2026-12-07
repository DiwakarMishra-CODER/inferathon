import type { MetadataRoute } from "next";

/** Installs tmrw to a phone's home screen: opens the app full-screen, in navy. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "tmrw",
    short_name: "tmrw",
    description: "See the short day before it arrives. A small Indian shop's money month, on one page, kept up to date by an agent.",
    start_url: "/today",
    scope: "/",
    display: "standalone",
    background_color: "#0e1a2b",
    theme_color: "#0e1a2b",
    categories: ["finance", "business", "productivity"],
    share_target: {
      action: "/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: { name: "files", accept: ["image/*", "audio/*"] },
      },
    },
    icons: [
      { src: "/tmrw/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/tmrw/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/tmrw/brand/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
