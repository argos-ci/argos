import cf from "cloudfront";

// CloudFront's JavaScript runtime 2.0, not Node: the tests here run on Node, so
// they don't prove it parses. `await` only stands alone (`x = await f()`);
// inside arguments or expressions it is a SyntaxError at the edge.

// Replaced at synth with the URL prefixes that read a bucket of their own, e.g.
// ["development", "test"]. Any other path reads the root bucket.
var PREFIXES = "__PREFIXES__";

var POSTER_SUFFIX = "/ik-thumbnail.jpg";
var VIDEO_EXTENSIONS = ["mp4", "webm", "mov"];

// The subset of ImageKit's `tr` syntax Argos emits, which published URLs carry
// forever. Anything else is refused.
var OPS = {
  w: { type: "int", min: 1, max: 10000 },
  h: { type: "int", min: 1, max: 10000 },
  dpr: { type: "number", min: 0.1, max: 5 },
  q: { type: "int", min: 1, max: 100 },
  so: { type: "number", min: 0, max: 86400 },
  c: { type: "enum", values: ["at_max", "maintain_ratio"] },
  fo: { type: "enum", values: ["top", "bottom", "left", "right", "center"] },
  f: { type: "enum", values: ["avif", "webp", "png", "jpg", "jpeg"] },
  orig: { type: "enum", values: ["true"] },
};

var ORDER = ["orig", "w", "h", "c", "fo", "dpr", "so", "f", "q"];

function handler(event) {
  var request = event.request;
  var tr = readValue(request.querystring.tr);
  var plan = planRequest({
    uri: request.uri,
    tr: tr,
    accept: readValue(request.headers.accept),
  });

  if (plan.status) {
    // In the function's CloudWatch log group: a URL only ImageKit understood.
    console.log("refused " + request.uri + "?tr=" + tr);
    return { statusCode: plan.status, statusDescription: "Bad Request" };
  }

  request.uri = plan.uri;
  request.querystring = plan.tr ? { tr: { value: plan.tr } } : {};
  request.headers.accept = { value: plan.accept };
  request.headers["x-argos-route"] = { value: plan.route };
  delete request.headers["x-argos-transform"];
  if (plan.transform) {
    request.headers["x-argos-transform"] = { value: plan.transform };
  }
  cf.selectRequestOriginById(plan.originId);
  return request;
}

function readValue(entry) {
  return entry ? entry.value : "";
}

/**
 * Decide where a request goes. `route`, sent as `x-argos-route`, is part of
 * the cache key: S3 origins get the path without its bucket prefix, so the
 * origin keeps `/test/<key>` and `/<key>` apart. Changing its format empties
 * the edge cache.
 */
function planRequest(input) {
  var transformations = parseTransformations(input.tr);
  var source = splitPrefix(input.uri);
  var kind =
    transformations === null
      ? null
      : classify(
          transformations,
          source.path,
          input.uri.endsWith(POSTER_SUFFIX),
        );

  if (kind === null) {
    return { status: 400 };
  }

  if (kind === "orig") {
    transformations = { orig: "true" };
  }

  // What the bytes depend on besides the URL: automatic format conversion
  // answers WebP to a viewer that takes it, like ImageKit did.
  var acceptDependent =
    kind === "auto" ||
    (kind === "transform" && transformations.f === undefined);
  var accept =
    acceptDependent && input.accept.indexOf("image/webp") !== -1
      ? "image/webp"
      : "*/*";
  var originId = getOriginId(kind, accept);

  if (originId === "s3") {
    var s3OriginId = "s3-" + (source.prefix || "root");
    return {
      originId: s3OriginId,
      uri: source.path,
      tr: "",
      accept: "*/*",
      route: kind + ":" + s3OriginId,
    };
  }

  return {
    originId: originId,
    uri: input.uri,
    tr: stringifyTransformations(transformations),
    accept: accept,
    route: kind + ":" + originId,
    transform: JSON.stringify(
      Object.assign({ webp: accept === "image/webp" }, transformations),
    ),
  };
}

/** The kind of request, or `null` for one outside the syntax above. */
function classify(transformations, path, isPoster) {
  var video = isVideo(path);
  if (isPoster) {
    var f = transformations.f;
    if (
      // ffmpeg takes a frame from an image too, which ImageKit refused.
      !isVideo(path.slice(0, path.length - POSTER_SUFFIX.length)) ||
      transformations.orig !== undefined ||
      (f !== undefined && f !== "jpg")
    ) {
      return null;
    }
    return "poster";
  }
  if (transformations.so !== undefined) {
    return null;
  }
  if (transformations.orig !== undefined) {
    return "orig";
  }
  if (Object.keys(transformations).length === 0) {
    return video ? "video" : "auto";
  }
  return video ? null : "transform";
}

function getOriginId(kind, accept) {
  if (kind === "orig" || kind === "video") {
    return "s3";
  }
  if (kind === "auto") {
    // Without WebP there is nothing to convert to: the original is the answer.
    return accept === "image/webp" ? "image" : "s3";
  }
  return kind === "poster" ? "poster" : "image";
}

function parseTransformations(tr) {
  var result = {};
  if (!tr) {
    return result;
  }
  var parts = tr.split(",");
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i];
    var dash = part.indexOf("-");
    if (dash < 1) {
      return null;
    }
    var name = part.slice(0, dash);
    if (!Object.prototype.hasOwnProperty.call(OPS, name)) {
      return null;
    }
    var value = parseValue(OPS[name], part.slice(dash + 1));
    if (value === null) {
      return null;
    }
    result[name] = value;
  }
  if (result.f === "jpeg") {
    result.f = "jpg";
  }
  return result;
}

function parseValue(spec, raw) {
  if (spec.type === "enum") {
    return spec.values.indexOf(raw) === -1 ? null : raw;
  }
  var pattern = spec.type === "int" ? /^\d+$/ : /^\d+(\.\d+)?$/;
  if (!pattern.test(raw)) {
    return null;
  }
  var number = Number(raw);
  return number < spec.min || number > spec.max ? null : number;
}

function stringifyTransformations(transformations) {
  var parts = [];
  for (var i = 0; i < ORDER.length; i++) {
    var name = ORDER[i];
    if (transformations[name] !== undefined) {
      parts.push(name + "-" + transformations[name]);
    }
  }
  return parts.join(",");
}

function splitPrefix(uri) {
  var slash = uri.indexOf("/", 1);
  if (slash !== -1 && PREFIXES.indexOf(uri.slice(1, slash)) !== -1) {
    return { prefix: uri.slice(1, slash), path: uri.slice(slash) };
  }
  return { prefix: "", path: uri };
}

function isVideo(path) {
  var dot = path.lastIndexOf(".");
  if (dot === -1 || dot < path.lastIndexOf("/")) {
    return false;
  }
  return VIDEO_EXTENSIONS.indexOf(path.slice(dot + 1).toLowerCase()) !== -1;
}
