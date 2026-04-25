import { Action, ActionPanel, closeMainWindow, environment, Form, getSelectedFinderItems, LocalStorage, showToast, Toast } from "@raycast/api";
import { execFile } from "child_process";
import { promisify } from "util";
import { stat } from "fs/promises";
import { basename, dirname, extname, join } from "path";
import { useEffect, useMemo, useState } from "react";

const SUPPORTED_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif"]);
const RUN_LOCK_KEY = "active-squoosh-compression";
const SQUOOSHED_SUFFIX = "--squooshed";
const execFileAsync = promisify(execFile);
const DEFAULT_QUALITY = "75";

type EncoderName = "oxipng" | "mozjpeg" | "webp" | "avif";
type FormValues = {
  quality: string;
};

export default function Command() {
  const [filePaths, setFilePaths] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string>();
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    getSelectedImagePaths()
      .then((paths) => {
        if (!cancelled) {
          setFilePaths(paths);
          setLoadError(undefined);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(getErrorMessage(error));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const selectedSummary = useMemo(() => {
    if (filePaths.length === 0) {
      return "No images selected.";
    }

    if (filePaths.length === 1) {
      return basename(filePaths[0]);
    }

    return `${filePaths.length} images selected`;
  }, [filePaths]);

  async function handleSubmit(values: FormValues) {
    if (loadError || filePaths.length === 0) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Compression failed",
        message: loadError ?? "Select one or more supported images in Explorer/Desktop.",
      });
      return;
    }

    const quality = validateQuality(values.quality);
    if (!quality) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Invalid quality",
        message: "Enter a whole number between 0 and 100.",
      });
      return;
    }

    const runId = `${Date.now()}:${filePaths.join("|")}:${quality}`;

    if (!(await acquireRunLock(runId, `${filePaths.length} files`))) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Compression already running",
        message: "Wait for the current compression to finish.",
      });
      return;
    }

    const toast = await showToast({
      style: Toast.Style.Animated,
      title: "Compressing images...",
      message: `Squoosh is processing ${filePaths.length} selected file${filePaths.length === 1 ? "" : "s"} locally.`,
    });

    try {
      setIsLoading(true);
      await closeMainWindow();

      let totalOriginalSize = 0;
      let totalCompressedSize = 0;

      for (const [index, filePath] of filePaths.entries()) {
        toast.title = `Compressing ${index + 1} of ${filePaths.length}...`;
        toast.message = basename(filePath);

        const originalSize = (await stat(filePath)).size;
        const outputPath = getOutputPath(filePath);
        const compressedSize = await compressWithSquooshCli(filePath, outputPath, quality);
        totalOriginalSize += originalSize;
        totalCompressedSize += compressedSize;
      }

      const savings = getSavingsPercentage(totalOriginalSize, totalCompressedSize);

      toast.style = Toast.Style.Success;
      toast.title = `Compression complete: ${savings} smaller`;
      toast.message = `Saved ${filePaths.length} image${filePaths.length === 1 ? "" : "s"}`;
    } catch (error) {
      toast.style = Toast.Style.Failure;
      toast.title = "Compression failed";
      toast.message = getErrorMessage(error);
    } finally {
      setIsLoading(false);
      await releaseRunLock(runId);
    }
  }

  return (
    <Form
      isLoading={isLoading}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Save" onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Description title="Selected" text={loadError ?? selectedSummary} />
      <Form.TextField
        id="quality"
        title="Quality"
        defaultValue={DEFAULT_QUALITY}
        placeholder={DEFAULT_QUALITY}
        info="Enter a value from 0 to 100. Applies to JPEG, WebP, and AVIF. PNG remains lossless."
        error={loadError ? "Select one or more supported images in Explorer/Desktop." : undefined}
        storeValue={false}
      />
    </Form>
  );
}

async function getSelectedImagePaths() {
  const selectedItems = await getSelectedFinderItems().catch(() => {
    throw new Error("Select an image in Explorer/Desktop before running the command.");
  });

  if (selectedItems.length === 0) {
    throw new Error("Select an image in Explorer/Desktop before running the command.");
  }

  return selectedItems.map((item) => {
    const filePath = item.path;
    const baseName = basename(filePath, extname(filePath));
    const extension = extname(filePath).toLowerCase();

    if (!SUPPORTED_EXTENSIONS.has(extension)) {
      throw new Error("Squoosh supports PNG, JPEG, WebP, and AVIF images in this extension.");
    }

    if (baseName.endsWith(SQUOOSHED_SUFFIX)) {
      throw new Error("Select the original image, not an already squooshed copy.");
    }

    return filePath;
  });
}

function getOutputPath(filePath: string) {
  const ext = extname(filePath);
  const name = basename(filePath, ext);
  const directory = dirname(filePath);
  return join(directory, `${name}${SQUOOSHED_SUFFIX}${ext}`);
}

async function compressWithSquooshCli(filePath: string, outputPath: string, quality: number) {
  const encoderName = getEncoderName(filePath);
  const runtimeDir = join(environment.assetsPath, "squoosh-runtime");
  const helperPath = join(runtimeDir, "compress.js");
  const nodeOptions = [process.env.NODE_OPTIONS, "--no-experimental-fetch"].filter(Boolean).join(" ");

  const { stdout, stderr } = await execFileAsync(process.execPath, [helperPath, filePath, outputPath, encoderName, String(quality)], {
    cwd: runtimeDir,
    env: {
      ...process.env,
      NODE_OPTIONS: nodeOptions,
      NODE_NO_WARNINGS: "1",
    },
  });

  if (stderr?.trim()) {
    throw new Error(stderr.trim());
  }

  const result = JSON.parse(stdout) as { size: number };
  return result.size;
}

function getEncoderName(filePath: string): EncoderName {
  const extension = extname(filePath).toLowerCase();

  switch (extension) {
    case ".png":
      return "oxipng";
    case ".jpg":
    case ".jpeg":
      return "mozjpeg";
    case ".webp":
      return "webp";
    case ".avif":
      return "avif";
    default:
      throw new Error("Unsupported image format.");
  }
}

function getSavingsPercentage(originalSize: number, compressedSize: number) {
  if (originalSize <= 0 || compressedSize >= originalSize) {
    return "0.0%";
  }

  return `${(((originalSize - compressedSize) / originalSize) * 100).toFixed(1)}%`;
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function validateQuality(value: string) {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
    return undefined;
  }

  return parsed;
}

async function acquireRunLock(runId: string, filePath: string) {
  const activeRun = await LocalStorage.getItem<string>(RUN_LOCK_KEY);

  if (activeRun) {
    try {
      const parsed = JSON.parse(activeRun) as { runId: string; filePath: string; startedAt: number };
      if (Date.now() - parsed.startedAt < 60_000) {
        return false;
      }
    } catch {
      // Ignore malformed lock data and replace it.
    }
  }

  await LocalStorage.setItem(
    RUN_LOCK_KEY,
    JSON.stringify({
      runId,
      filePath,
      startedAt: Date.now(),
    }),
  );

  return true;
}

async function releaseRunLock(runId: string) {
  const activeRun = await LocalStorage.getItem<string>(RUN_LOCK_KEY);

  if (!activeRun) {
    return;
  }

  try {
    const parsed = JSON.parse(activeRun) as { runId: string };
    if (parsed.runId === runId) {
      await LocalStorage.removeItem(RUN_LOCK_KEY);
    }
  } catch {
    await LocalStorage.removeItem(RUN_LOCK_KEY);
  }
}
