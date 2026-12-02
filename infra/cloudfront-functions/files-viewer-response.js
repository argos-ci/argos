import cf from "cloudfront";

var kvs = cf.kvs();

// Types a browser would run if the file were opened directly. Nothing Argos
// serves from this host has one, but the bucket holds what callers uploaded.
var ACTIVE_CONTENT_TYPE =
  /^(text\/html|application\/xhtml|text\/xml|application\/xml|text\/javascript|application\/javascript)/i;

// Only runs on answers below 400: CloudFront skips viewer-response functions
// for origin errors.
async function handler(event) {
  var response = event.response;
  // Not inline: CloudFront's runtime only parses `await` standing alone.
  var maxAge = await readBrowserMaxAge();

  response.headers["cache-control"] = { value: "public, max-age=" + maxAge };
  // On every answer, not only to a request with an Origin: a browser reuses
  // the copy an <img> load cached for a later fetch() (copying an image,
  // detecting changes), which then needs the header. ImageKit sent it too.
  response.headers["access-control-allow-origin"] = { value: "*" };

  var contentType = response.headers["content-type"];
  if (contentType && ACTIVE_CONTENT_TYPE.test(contentType.value)) {
    response.headers["content-type"] = { value: "text/plain; charset=utf-8" };
    response.headers["content-disposition"] = { value: "attachment" };
  }

  return response;
}

/**
 * How long a browser keeps a file, in seconds. Short until a change of origin
 * is trusted: a bad response cached in a browser cannot be invalidated.
 */
async function readBrowserMaxAge() {
  var settings = {};
  try {
    settings = await kvs.get("settings", { format: "json" });
  } catch (error) {
    // Missing settings: the short default.
  }
  return settings.browserMaxAge || 600;
}
