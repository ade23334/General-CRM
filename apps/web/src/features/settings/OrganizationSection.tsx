import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BRAND_IMAGE_MAX_BYTES,
  BRAND_IMAGE_MAX_DIMENSION,
  BRAND_IMAGE_MAX_SOURCE_BYTES,
  BRAND_IMAGE_MIME_TYPES,
  type BrandImageKind,
} from "@mfcrm/contracts";
import { Check, ImageOff, Trash2, Upload } from "lucide-react";
import { Button, ErrorNotice, Field, Input, Panel, PanelHeader, Spinner } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";
import { FormErrorNotice, formError } from "./shared";

function readAsBase64(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file."));
    reader.readAsDataURL(file);
  });
}

/**
 * Scales the picture down to a sensible size and re-encodes it, so a large phone photo uploads
 * as a few hundred KB. Hero photos become JPEG; logos keep transparency (WebP, else PNG).
 * Returns the original file if that is already smaller.
 */
async function shrinkImage(file: File, kind: BrandImageKind): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, BRAND_IMAGE_MAX_DIMENSION[kind] / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return file;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type: string, quality?: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  let blob = kind === "hero" ? await encode("image/jpeg", 0.85) : await encode("image/webp", 0.9);
  // Browsers that can't write WebP hand back PNG, which is fine for a logo.
  if (blob && !(BRAND_IMAGE_MIME_TYPES as readonly string[]).includes(blob.type)) blob = await encode("image/png");
  if (!blob) return file;
  return blob.size < file.size || file.size > BRAND_IMAGE_MAX_BYTES[kind] ? blob : file;
}

/**
 * Logo / hero picker: upload a picture from this computer (stored in the CRM, live immediately),
 * remove it, or paste an image link instead (applied on "Save changes").
 */
function BrandImageField({
  kind,
  label,
  hint,
  value,
  error,
  onChange,
}: {
  kind: BrandImageKind;
  label: string;
  hint: string;
  value: string;
  error?: string;
  onChange: (url: string) => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState<string>();
  const [broken, setBroken] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const refreshBranding = () => queryClient.invalidateQueries(trpc.auth.branding.queryFilter());

  const upload = useMutation(
    trpc.settings.uploadBrandImage.mutationOptions({
      onSuccess: async ({ url }) => {
        onChange(url);
        await refreshBranding();
      },
      onError: (e) => setLocalError(e.message),
    }),
  );
  const remove = useMutation(
    trpc.settings.removeBrandImage.mutationOptions({
      onSuccess: async () => {
        onChange("");
        await refreshBranding();
      },
      onError: (e) => setLocalError(e.message),
    }),
  );

  useEffect(() => setBroken(false), [value]);

  async function pick(file: File | undefined) {
    setLocalError(undefined);
    if (!file) return;
    if (!(BRAND_IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) {
      setLocalError("Use a PNG, JPEG or WebP image.");
      return;
    }
    if (file.size > BRAND_IMAGE_MAX_SOURCE_BYTES) {
      setLocalError(`That file is too large. Pick an image under ${BRAND_IMAGE_MAX_SOURCE_BYTES / (1024 * 1024)} MB.`);
      return;
    }
    setPreparing(true);
    try {
      const image = await shrinkImage(file, kind).catch(() => file);
      if (image.size > BRAND_IMAGE_MAX_BYTES[kind]) {
        setLocalError(`${label} is still over ${BRAND_IMAGE_MAX_BYTES[kind] / (1024 * 1024)} MB after resizing. Try a smaller image.`);
        return;
      }
      upload.mutate({ kind, dataBase64: await readAsBase64(image) });
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : "Could not read the file.");
    } finally {
      setPreparing(false);
    }
  }

  const id = `o-${kind}`;
  const uploaded = value.startsWith("/api/branding/");
  return (
    <Field label={label} htmlFor={`${id}-url`} error={localError ?? error} hint={hint} className="sm:col-span-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div
          className={
            kind === "logo"
              ? "grid h-20 w-48 shrink-0 place-items-center rounded-lg border border-line bg-surface p-2"
              : "grid h-24 w-40 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-surface"
          }
        >
          {value && !broken ? (
            <img
              src={value}
              alt={`${label} preview`}
              onError={() => setBroken(true)}
              className={kind === "logo" ? "max-h-full max-w-full object-contain" : "h-full w-full object-cover object-left"}
            />
          ) : (
            <span className="flex flex-col items-center gap-1 text-xs text-ink-muted">
              <ImageOff className="size-4" aria-hidden />
              {value ? "Can't load image" : kind === "hero" ? "Default photo" : "No logo"}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept={BRAND_IMAGE_MIME_TYPES.join(",")}
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button type="button" variant="secondary" size="sm" loading={preparing || upload.isPending} onClick={() => fileInput.current?.click()}>
            <Upload className="size-4" aria-hidden /> {value ? "Replace image" : "Upload image"}
          </Button>
          {value && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={remove.isPending}
              onClick={() => {
                setLocalError(undefined);
                if (uploaded) remove.mutate({ kind });
                else onChange("");
              }}
            >
              <Trash2 className="size-4" aria-hidden /> Remove
            </Button>
          )}
        </div>
      </div>
      <Input
        id={`${id}-url`}
        className="mt-3"
        placeholder="…or paste an https:// image link"
        value={uploaded ? "" : value}
        onChange={(e) => onChange(e.target.value)}
      />
      {uploaded && <p className="mt-1 text-xs text-ink-muted">Uploaded picture is stored in the CRM and already live.</p>}
    </Field>
  );
}

export default function OrganizationSection() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const org = useQuery(trpc.settings.organization.queryOptions());
  const [form, setForm] = useState({
    name: "",
    brandName: "",
    shortName: "",
    tagline: "",
    logoUrl: "",
    heroImageUrl: "",
    primaryColor: "#001a49",
    accentColor: "#356998",
    timezone: "",
    currency: "",
  });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (org.data) {
      setForm({
        name: org.data.name,
        brandName: org.data.brandName,
        shortName: org.data.shortName,
        tagline: org.data.tagline,
        logoUrl: org.data.logoUrl,
        heroImageUrl: org.data.heroImageUrl,
        primaryColor: org.data.primaryColor,
        accentColor: org.data.accentColor,
        timezone: org.data.timezone,
        currency: org.data.currency,
      });
    }
  }, [org.data]);

  const save = useMutation(
    trpc.settings.updateOrganization.mutationOptions({
      onSuccess: async () => {
        await Promise.all([
          queryClient.invalidateQueries(trpc.settings.organization.queryFilter()),
          queryClient.invalidateQueries(trpc.auth.branding.queryFilter()),
        ]);
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      },
    }),
  );
  const err = formError(save.error);

  if (org.isPending) return <Spinner />;
  if (org.isError) return <ErrorNotice error={org.error} />;

  return (
    <Panel>
      <PanelHeader title="Institution profile" description={`Organization code ${org.data.code}. Set the identity and branding shown throughout the system.`} />
      <form
        className="grid max-w-2xl gap-4 p-5 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(form);
        }}
      >
        <FormErrorNotice message={err.message} />
        <Field label="Registered institution name" htmlFor="o-name" required error={err.fields.name} className="sm:col-span-2">
          <Input id="o-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Brand name" htmlFor="o-brand" error={err.fields.brandName} hint="Shown on sign-in, messages and exports. Blank uses the registered name." className="sm:col-span-2">
          <Input id="o-brand" value={form.brandName} onChange={(e) => setForm({ ...form, brandName: e.target.value })} />
        </Field>
        <Field label="Short name / initials" htmlFor="o-short" error={err.fields.shortName} hint="Used in the collapsed navigation. Blank generates initials from the brand name.">
          <Input id="o-short" value={form.shortName} maxLength={16} onChange={(e) => setForm({ ...form, shortName: e.target.value })} />
        </Field>
        <Field label="Sign-in tagline" htmlFor="o-tagline" error={err.fields.tagline}>
          <Input id="o-tagline" value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} />
        </Field>
        <BrandImageField
          kind="logo"
          label="Logo"
          hint="Shown in the sidebar and on the sign-in pages. PNG, JPEG or WebP; large images are resized automatically. A transparent PNG works best."
          value={form.logoUrl}
          error={err.fields.logoUrl}
          onChange={(url) => setForm((f) => ({ ...f, logoUrl: url }))}
        />
        <BrandImageField
          kind="hero"
          label="Sign-in hero image"
          hint="Background photo on the sign-in pages. A wide landscape photo with the subject on the left; large photos are resized automatically. Leave empty for the default photo."
          value={form.heroImageUrl}
          error={err.fields.heroImageUrl}
          onChange={(url) => setForm((f) => ({ ...f, heroImageUrl: url }))}
        />
        <Field label="Primary brand colour" htmlFor="o-primary" error={err.fields.primaryColor}>
          <div className="flex items-center gap-2">
            <Input id="o-primary" type="color" className="w-14 px-1" value={form.primaryColor} onChange={(e) => setForm({ ...form, primaryColor: e.target.value })} />
            <Input aria-label="Primary brand colour hex value" value={form.primaryColor} maxLength={7} onChange={(e) => setForm({ ...form, primaryColor: e.target.value })} />
          </div>
        </Field>
        <Field label="Accent brand colour" htmlFor="o-accent" error={err.fields.accentColor}>
          <div className="flex items-center gap-2">
            <Input id="o-accent" type="color" className="w-14 px-1" value={form.accentColor} onChange={(e) => setForm({ ...form, accentColor: e.target.value })} />
            <Input aria-label="Accent brand colour hex value" value={form.accentColor} maxLength={7} onChange={(e) => setForm({ ...form, accentColor: e.target.value })} />
          </div>
        </Field>
        <Field label="Timezone" htmlFor="o-tz" required error={err.fields.timezone} hint="IANA name, e.g. Africa/Lusaka">
          <Input id="o-tz" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} />
        </Field>
        <Field label="Default currency" htmlFor="o-cur" required error={err.fields.currency} hint="3-letter ISO code, e.g. ZMW">
          <Input
            id="o-cur"
            value={form.currency}
            maxLength={3}
            onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })}
          />
        </Field>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={save.isPending}>
            Save changes
          </Button>
          {saved && (
            <span className="flex items-center gap-1 text-sm text-positive" role="status">
              <Check className="size-4" /> Saved
            </span>
          )}
        </div>
      </form>
    </Panel>
  );
}
