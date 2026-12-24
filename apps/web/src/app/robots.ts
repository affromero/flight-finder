import type { MetadataRoute } from "next";
import { sharedAccessStore } from "@/lib/sidedoor/access/service";

// Only a running instance knows its access policy. The image build has no
// database, so a prerendered answer would be wrong for every instance.
export const dynamic = "force-dynamic";

/** Mirrors the admission rule in middleware.ts. */
async function isPrivateInstance(): Promise<boolean> {
  if (process.env.SELF_HOSTED === "true") return true;
  const policy = await sharedAccessStore.admissionPolicy();
  return policy.passwordRequired || policy.mode === "individual";
}

export default async function robots(): Promise<MetadataRoute.Robots> {
  // A gated instance is private: say so plainly rather than advertising routes
  // no crawler can reach anyway, and do not point at the public sitemap, which
  // belongs to a different deployment.
  if (await isPrivateInstance()) {
    return { rules: [{ userAgent: "*", disallow: ["/"] }] };
  }

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/explore", "/q/"],
        disallow: ["/admin/", "/api/"],
      },
    ],
    sitemap: "https://flight-finder.org/sitemap.xml",
  };
}
