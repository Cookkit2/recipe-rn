import { resolveHomeTrial } from "../home";

const off = { enabled: false, isLoading: false };
const on = { enabled: true, isLoading: false };
const pending = { enabled: false, isLoading: true };

it("only runs a single Home comparison and keeps Detox and expanded Duo on Pantry", () => {
  expect(resolveHomeTrial(on, off, false, false)).toBe("tonight");
  expect(resolveHomeTrial(off, on, false, false)).toBe("tabs");
  expect(resolveHomeTrial(off, off, false, false)).toBeNull();
  expect(resolveHomeTrial(pending, on, false, false)).toBeNull();
  expect(resolveHomeTrial(on, pending, false, false)).toBeNull();
  expect(resolveHomeTrial(on, on, false, false)).toBeNull();
  expect(resolveHomeTrial(off, on, true, false)).toBeNull();
  expect(resolveHomeTrial(on, off, false, true)).toBeNull();
});
