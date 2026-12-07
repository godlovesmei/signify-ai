import type { MetadataRoute } from "next";
import { SITE_URL } from "@/i18n/config";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/recognize",
        "/translate",
        "/words",
        "/practice",
        "/history",
        "/reference",
        "/profile",
        "/contributions",
        "/curator",
        "/admin",
        "/button",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
