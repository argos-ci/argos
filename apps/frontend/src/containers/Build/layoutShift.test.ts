import { expect, test } from "vitest";

import { getMaskHolesImageUrl } from "./layoutShift";

test("getMaskHolesImageUrl masks each hole out of the mask's box", () => {
  const url = getMaskHolesImageUrl(
    [
      { x: 0, y: 0, width: 200, height: 90 },
      // Overlaps the first one.
      { x: 10, y: 80, width: 5, height: 30 },
    ],
    {
      width: 200,
      height: 430,
    },
  );
  const svg = decodeURIComponent(url.replace("data:image/svg+xml,", ""));
  expect(svg).toContain('width="200" height="430" viewBox="0 0 200 430"');
  expect(svg).toContain(
    '<mask id="m"><rect width="200" height="430" fill="#fff"/><rect x="0" y="0" width="200" height="90"/><rect x="10" y="80" width="5" height="30"/></mask>',
  );
  expect(svg).toContain('<rect width="200" height="430" mask="url(#m)"/>');
});
