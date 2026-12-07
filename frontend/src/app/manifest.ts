import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "LOOP_N_LOOOM",
    short_name: "LOOP_N_LOOOM",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#fcf9f5",
    theme_color: "#4a3b32",
    icons: [192, 512].map(size => ({
      src: `/images/app-${size}.png`,
      sizes: `${size}x${size}`,
      type: "image/png",
    })),
  };
}
