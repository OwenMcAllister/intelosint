import sharp from "sharp";
import { ApiError } from "../api/errors";

const extensions = {
  png: "png",
  jpeg: "jpg",
  gif: "gif",
  webp: "webp",
} as const;

export async function readAvatar(file: File) {
  if (file.size > 4194304)
    throw new ApiError(
      400,
      "validation_failed",
      "Images must be at most 4 MiB.",
    );
  const bytes = Buffer.from(await file.arrayBuffer());
  const invalid = new ApiError(
    400,
    "validation_failed",
    "Choose a complete PNG, JPEG, GIF or WebP image.",
  );
  try {
    const image = sharp(bytes, {
      animated: true,
      failOn: "warning",
      limitInputPixels: 32_000_000,
    });
    const { format } = await image.metadata();
    if (!(format in extensions)) throw invalid;
    const mime = "image/" + format;
    if (
      file.type &&
      file.type !== "application/octet-stream" &&
      file.type !== mime
    )
      throw invalid;
    // Force every frame through the decoder before either storage write.
    await image.stats();
    return {
      bytes,
      mime,
      extension: extensions[format as keyof typeof extensions],
    };
  } catch {
    throw invalid;
  }
}
