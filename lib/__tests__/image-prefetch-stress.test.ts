import { Image } from "expo-image";
import { prefetchImages } from "../image-prefetch";

jest.mock("expo-image", () => ({ Image: { prefetch: jest.fn().mockResolvedValue(true) } }));
const batches = jest.mocked(Image.prefetch);

it("deduplicates a 10,000-image catalog and honors the stricter cap when a second list joins", async () => {
  const urls = Array.from({ length: 10000 }, (_, i) => "https://example.org/" + i);
  const first = prefetchImages(urls, "disk", 8, new AbortController().signal);
  const next = prefetchImages(urls.slice(8, 20), "disk", 2, new AbortController().signal);
  expect(await Promise.all([first, next])).toEqual([true, true]);
  expect(batches.mock.calls.flatMap(([batch]) => batch)).toEqual(urls);
  expect(batches.mock.calls.slice(1, 7).map(([batch]) => batch.length)).toEqual([2, 2, 2, 2, 2, 2]);
  expect(batches.mock.calls[7]?.[0]).toHaveLength(8);
});

it("retries a failed batch without losing a shared consumer to another screen's cancellation", async () => {
  batches.mockClear().mockRejectedValueOnce(new Error("offline"));
  const first = new AbortController();
  const second = new AbortController();
  const a = prefetchImages(["1", "2", "3"], "disk", 1, first.signal);
  const b = prefetchImages(["2"], "disk", 1, second.signal);
  first.abort();
  expect(await a).toBe(false);
  expect(await b).toBe(true);
  expect(await prefetchImages(["1"], "disk", 1, second.signal)).toBe(true);
  expect(batches.mock.calls.map(([urls]) => urls)).toEqual([["1"], ["2"], ["1"]]);
});
