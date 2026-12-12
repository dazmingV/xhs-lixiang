import sharp from "sharp";

// A valid header alone does not prove that the persisted PNG can still be decoded.
export async function inspectPng(bytes: Buffer) {
  const image = sharp(bytes, { limitInputPixels: 20_000_000, failOn: "warning" });
  const { format, width, height, pages } = await image.metadata();
  if (format !== "png" || (pages ?? 1) !== 1 ||
      bytes.subarray(-8).toString("hex") !== "49454e44ae426082") throw new Error("Invalid PNG");
  await image.stats();
  return { width, height };
}
