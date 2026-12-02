// Types a browser would run if the file were opened directly. Nothing Argos
// serves from this host has one, but the bucket holds what callers uploaded.
var ACTIVE_CONTENT_TYPE =
  /^(text\/html|application\/xhtml|text\/xml|application\/xml|text\/javascript|application\/javascript)/i;

// Only runs on answers below 400: CloudFront skips viewer-response functions
// for origin errors.
function handler(event) {
  var response = event.response;

  // Keys are content-addressed, so the bytes behind a URL never change. S3
  // sends no Cache-Control of its own.
  response.headers["cache-control"] = {
    value: "public, max-age=31536000, immutable",
  };
  // On every answer, not only to a request with an Origin: a browser reuses
  // the copy an <img> load cached for a later fetch() (copying an image,
  // detecting changes), which then needs the header.
  response.headers["access-control-allow-origin"] = { value: "*" };

  var contentType = response.headers["content-type"];
  if (contentType && ACTIVE_CONTENT_TYPE.test(contentType.value)) {
    response.headers["content-type"] = { value: "text/plain; charset=utf-8" };
    response.headers["content-disposition"] = { value: "attachment" };
  }

  return response;
}
