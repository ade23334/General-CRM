import { Router } from "express";
import { BRAND_IMAGE_KINDS, type BrandImageKind } from "@mfcrm/contracts";
import { prisma } from "../../lib/prisma.js";
import { brandImageKey, storedBrandImageSchema } from "../../lib/organization-branding.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Serves uploaded logo and hero images. Public, because the sign-in pages show them
 * before anyone is logged in; they hold nothing beyond what those pages display.
 */
export const brandImagesRouter = Router();

brandImagesRouter.get("/:organizationId/:kind", async (req, res) => {
  const { organizationId, kind } = req.params;
  if (!UUID.test(organizationId) || !BRAND_IMAGE_KINDS.includes(kind as BrandImageKind)) {
    res.status(404).end();
    return;
  }
  const setting = await prisma.systemSetting.findUnique({
    where: { organizationId_key: { organizationId, key: brandImageKey(kind as BrandImageKind) } },
  });
  const image = storedBrandImageSchema.safeParse(setting?.value);
  if (!image.success) {
    res.status(404).end();
    return;
  }
  const versioned = req.query.v === image.data.hash;
  res.set({
    "Content-Type": image.data.mimeType,
    "Cache-Control": versioned ? "public, max-age=31536000, immutable" : "no-cache",
    ETag: `"${image.data.hash}"`,
    "Content-Security-Policy": "default-src 'none'",
  });
  if (req.get("if-none-match") === `"${image.data.hash}"`) {
    res.status(304).end();
    return;
  }
  res.send(Buffer.from(image.data.data, "base64"));
});
