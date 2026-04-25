#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { ImagePool } = require("@squoosh/lib");

async function main() {
  const [, , inputPath, outputPath, encoderName, qualityArg] = process.argv;

  if (!inputPath || !outputPath || !encoderName || !qualityArg) {
    throw new Error("Usage: node compress.js <input> <output> <encoder> <quality>");
  }

  const quality = Number(qualityArg);
  if (!Number.isFinite(quality) || quality < 0 || quality > 100) {
    throw new Error("Quality must be a number between 0 and 100.");
  }

  const imagePool = new ImagePool(1);

  try {
    const image = imagePool.ingestImage(inputPath);
    await image.decoded;
    await image.encode(getEncoderOptions(encoderName, quality));

    const encoded = await image.encodedWith[encoderName];

    if (!encoded) {
      throw new Error(`Squoosh could not encode ${path.basename(inputPath)}.`);
    }

    fs.writeFileSync(outputPath, encoded.binary);
    process.stdout.write(
      JSON.stringify({
        size: encoded.size,
        extension: encoded.extension,
      }),
    );
  } finally {
    await imagePool.close();
  }
}

main().catch((error) => {
  process.stderr.write(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

function getEncoderOptions(encoderName, quality) {
  switch (encoderName) {
    case "oxipng":
      return { oxipng: {} };
    case "mozjpeg":
      return { mozjpeg: { quality } };
    case "webp":
      return { webp: { quality } };
    case "avif":
      return { avif: { quality } };
    default:
      throw new Error(`Unsupported encoder: ${encoderName}`);
  }
}
