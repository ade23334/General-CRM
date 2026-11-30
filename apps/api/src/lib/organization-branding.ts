import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { BRAND_IMAGE_MIME_TYPES, organizationBrandingSchema, type BrandImageKind } from "@mfcrm/contracts";

type Db = PrismaClient | Prisma.TransactionClient;

export const ORGANIZATION_BRANDING_KEY = "organization.branding";

/** Uploaded brand images live in SystemSetting, one row per organization and kind. */
export const brandImageKey = (kind: BrandImageKind) => `organization.branding.image.${kind}`;
export const brandImageBasePath = (organizationId: string, kind: BrandImageKind) => `/api/branding/${organizationId}/${kind}`;
/** `v` changes with the content, so browsers can cache each version forever. */
export const brandImagePath = (organizationId: string, kind: BrandImageKind, hash: string) =>
  `${brandImageBasePath(organizationId, kind)}?v=${hash}`;

export const storedBrandImageSchema = z.object({
  mimeType: z.enum(BRAND_IMAGE_MIME_TYPES),
  size: z.number().int().positive(),
  hash: z.string().min(1),
  data: z.string().min(1),
});

/** Identifies PNG, JPEG and WebP from the file's first bytes; anything else (including SVG) is rejected. */
export function detectBrandImageType(buf: Buffer): (typeof BRAND_IMAGE_MIME_TYPES)[number] | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}
export const DEFAULT_ORGANIZATION_BRANDING = {
  brandName: undefined,
  shortName: undefined,
  tagline: undefined,
  logoUrl: undefined,
  heroImageUrl: undefined,
  primaryColor: "#001a49",
  accentColor: "#356998",
} as const;

export async function getOrganizationBranding(db: Db, organizationId: string) {
  const setting = await db.systemSetting.findUnique({
    where: { organizationId_key: { organizationId, key: ORGANIZATION_BRANDING_KEY } },
  });
  const parsed = organizationBrandingSchema.safeParse(setting?.value);
  return parsed.success ? parsed.data : DEFAULT_ORGANIZATION_BRANDING;
}

export function organizationIdentity(name: string, branding: Awaited<ReturnType<typeof getOrganizationBranding>>) {
  const brandName = branding.brandName || name;
  const shortName =
    branding.shortName ||
    brandName
      .split(/[\s&-]+/)
      .filter(Boolean)
      .slice(0, 3)
      .map((part) => part[0]!.toUpperCase())
      .join("") ||
    brandName.slice(0, 3).toUpperCase();
  return {
    organizationName: name,
    brandName,
    shortName,
    tagline: branding.tagline || "Customer Relationship Management",
    logoUrl: branding.logoUrl || "",
    heroImageUrl: branding.heroImageUrl || "",
    primaryColor: branding.primaryColor,
    accentColor: branding.accentColor,
  };
}
